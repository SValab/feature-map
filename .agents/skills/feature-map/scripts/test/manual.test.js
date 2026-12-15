'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { OLD_MAP, C, tmp, edit, write, fmap, copy, repo, manualLinkProblems, unzip, workMap, writeComponent } = require('../testing/harness');
const store = require('../lib/store');
const { SCHEMA_VERSION } = store;
const samples = require('../testing/samples');

const DEVELOPER = 'developer-security-problems-do-not-send';
const OPEN_ORDERS = { statement: 'A supplier suspended after an order is submitted still sees that order.', severity: 'low', impact: 'Suspended suppliers see orders they can no longer change.', security: false, recommendation: 'Hide submitted orders from suspended suppliers.' };
const OTHER_ORGS = { statement: 'Changing the order number in the address opens an order of another organisation.', severity: 'critical', impact: 'Any supplier can read the orders of its competitors.', security: true, recommendation: 'Check that the order belongs to the signed-in organisation.' };

const ORDER_APPROVAL = {
  id: 'order-approval',
  name: 'Large orders need approval',
  set_by: 'organisation',
  question: 'Must a large order be approved before the supplier gets it?',
  values: [
    { id: 'on', name: 'On', tag: 'Approval on', answer: 'Yes', effect: 'An order above the threshold waits for a procurement manager.' },
    { id: 'off', name: 'Off', tag: 'Approval off', answer: 'No' },
  ],
};

const PRICING = {
  id: 'pricing',
  name: 'Where orders are priced',
  set_by: 'organisation',
  question: 'Does Larkfield price each order?',
  values: [{ id: 'here', name: 'In Larkfield', tag: 'Priced here', answer: 'Yes' }, { id: 'elsewhere', name: 'In another system', tag: 'Priced elsewhere', answer: 'No' }],
};

const LIMIT = { id: 'approval-limit', name: 'Approval limit', kind: 'value', set_by: 'organisation', read_from: 'Approval limit parameter', when_empty: 'No order waits for approval.' };
const OUR_SETTINGS = [
  { ...ORDER_APPROVAL, read_from: 'Approval switch in the organisation settings', values: [ORDER_APPROVAL.values[0], { ...ORDER_APPROVAL.values[1], effect: 'Every order goes to the supplier at once.' }] },
  { ...PRICING, read_from: 'Pricing column of the organisation table' },
  {
    id: 'supplier-check', name: 'Supplier status check', set_by: 'setup', question: 'Is the supplier’s status checked before an order is accepted?', read_from: 'Status check switch',
    values: [{ id: 'checked', name: 'Checked', tag: 'Status checked', answer: 'Yes' }, { id: 'unchecked', name: 'Not checked', tag: 'Not checked', answer: 'No' }],
  },
  {
    id: 'quote', name: 'A quote comes with the order', set_by: 'tender', question: 'Must the supplier attach a quote?',
    values: [{ id: 'needed', name: 'Needed', answer: 'Yes', effect: 'The supplier attaches a quote.' }, { id: 'not-needed', name: 'Not needed', answer: 'No', effect: 'No quote is asked for.' }],
  },
  LIMIT,
  { id: 'documents', name: 'Documents the supplier sends', kind: 'list', set_by: 'organisation', grouped_by: 'quote', read_from: 'Order document types table', when_empty: 'The supplier sends no documents.' },
  { id: 'approvers', name: 'Who approves a large order, in order', kind: 'list', set_by: 'organisation', grouped_by: 'quote', read_from: 'Approval chain table', when_empty: 'Nobody approves it.' },
  { id: 'order-note', name: 'Note on every order', kind: 'value', set_by: 'organisation', read_from: 'Order note parameter', when_empty: 'No note goes with the order.' },
  { id: 'delivery-days', name: 'Days the supplier has to deliver', kind: 'value', set_by: 'organisation', read_from: 'Delivery days parameter', when_empty: 'The supplier delivers when it can.' },
  {
    id: 'approval-reminder', name: 'Approvers get reminders', set_by: 'organisation', applies_when: { 'order-approval': 'on' }, question: 'Does an approver get a reminder?', read_from: 'Reminder switch',
    values: [{ id: 'on', name: 'On', answer: 'Yes' }, { id: 'off', name: 'Off', answer: 'No' }],
  },
];
const EXPIRY = { id: 'expiry', name: 'Stale orders expire', set_by: 'organisation', question: 'Do stale draft orders expire?', read_from: 'Expiry switch', values: [{ id: 'on', name: 'On', answer: 'Yes' }, { id: 'off', name: 'Off', answer: 'No' }] };
const RFQ = 'Request for quotation';
const OUR_FILE = {
  setup: 'Northwind Council',
  settings_read_on: '2026-11-30',
  settings: [
    { workflow: 'flow.order.submit', setting: 'order-approval', value: 'off' },
    { workflow: 'flow.order.submit', setting: 'supplier-check', value: 'sometimes' },
    { workflow: 'flow.order.submit', setting: 'quote', value: { [RFQ]: 'needed', 'Open tender': 'needed' } },
    { workflow: 'flow.order.submit', setting: 'approval-limit', value: '25 000 rand' },
    { workflow: 'flow.order.submit', setting: 'documents', value: { [RFQ]: ['Quote', 'Tax clearance'], 'Open tender': [] } },
    { workflow: 'flow.order.submit', setting: 'order-note', value: '' },
    { workflow: 'flow.order.submit', setting: 'approvers', value: { [RFQ]: ['Buyer', 'Procurement manager'], 'Open tender': ['Bid committee', 'Accounting officer'] } },
    { workflow: 'flow.order.expire', setting: 'expiry', value: 'off' },
  ],
};

const ORDERING = {
  id: 'ordering', name: 'Suppliers order here', set_by: 'organisation', question: 'Do suppliers send their orders through Larkfield?', read_from: 'Ordering switch',
  values: [{ id: 'on', name: 'On', tag: 'Ordering on', answer: 'Yes', effect: 'Suppliers submit their orders here.' }, { id: 'off', name: 'Off', tag: 'Ordering off', answer: 'No', effect: 'Suppliers send their orders another way.' }],
};

const FLOW_PART = 'Who approves an order that waits for approval, and how';
const SHARED_PART = 'An order from a supplier suspended while it waits';
const built = {};
const ours = {};
const developer = {};
const outgrown = {};
const staged = {};
const kinds = {};
const alongTheWay = {};
const gated = {};
const about = {};
const today = () => new Date().toISOString().slice(0, 10);
before(() => {
  Object.assign(built, repo());
  edit(built.dir, '.feature-map/features/feat.order.submit.json', (f) => void Object.assign(f, {
    observations: [OPEN_ORDERS, OTHER_ORGS, { statement: 'A submitted order cannot be printed.', recommendation: 'Offer a printable copy of each submitted order.' }],
    not_seen_working: [`${FLOW_PART}.`],
  }));
  for (const rule of ['rule.supplier.active', 'rule.order.approval-threshold']) edit(built.dir, `.feature-map/rules/${rule}.json`, (r) => void (r.not_seen_working = [SHARED_PART]));
  edit(built.dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => void (o.not_seen_working = [SHARED_PART]));
  edit(built.dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void Object.assign(r, { parameters: [{ name: 'Days before a draft expires', value: 30, unit: 'days', setting: 'Expiry days in the system settings', set_by: 'organisation' }], discrepancy: { status: 'resolved' }, recommendation: 'Warn the supplier a week before a draft expires.' }));
  edit(built.dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = [ORDER_APPROVAL, LIMIT];
    w.not_seen_working = [FLOW_PART];
    w.transitions.find((t) => t.to === 'pending').only_when = { 'order-approval': 'on' };
    w.steps.find((s) => s.id === 'check-total').shows = ['approval-limit'];
  });
  let r;
  do {
    built.date = today();
    r = fmap(built.dir, 'manual');
    assert.strictEqual(r.code, 0, r.out);
  } while (today() !== built.date);
  built.root = path.join(built.dir, '.feature-map/manual');
  const d = fmap(built.dir, 'manual', '--developer', '--zip');
  assert.strictEqual(d.code, 0, d.out);
  developer.root = path.join(built.dir, `.feature-map/manual-${DEVELOPER}`);

  outgrown.dir = copy();
  const choice = fmap(outgrown.dir, 'diagram', 'flow.order.submit', '--kind', 'flowchart', '--layout', 'spine_and_exits', '--main-route', 'check-supplier,check-lines,total,check-total,pending');
  assert.strictEqual(choice.code, 0, choice.out);
  edit(outgrown.dir, '.feature-map/workflows/flow.order.submit.json', (w) => void w.actors.push('approver'));
  edit(outgrown.dir, '.feature-map/features/feat.order.expire-stale.json', (f) => void delete f.classification.domain);
  edit(outgrown.dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.entry_points[0].type = 'ui'));
  edit(outgrown.dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => ({ ...o, id: 'outcome.order.cancelled', name: 'Order cancelled' }));
  fs.renameSync(path.join(outgrown.dir, '.feature-map/outcomes/outcome.order.rejected.json'), path.join(outgrown.dir, '.feature-map/outcomes/outcome.order.cancelled.json'));
  const again = fmap(outgrown.dir, 'manual', '--developer');
  assert.strictEqual(again.code, 0, again.out);
  outgrown.root = path.join(outgrown.dir, `.feature-map/manual-${DEVELOPER}`);

  staged.dir = copy();
  edit(staged.dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = [PRICING];
    w.transitions.find((t) => t.to === 'total').only_when = { pricing: 'here' };
    w.transitions.push({ from: 'check-lines', to: 'submitted', condition: 'Yes', only_when: { pricing: 'elsewhere' } });
  });
  const stages = fmap(staged.dir, 'diagram', 'flow.order.submit', '--kind', 'flowchart', '--layout', 'top_down', '--main-route', 'check-supplier,check-lines,total,check-total,submitted',
    '--stage', 'checks=Check the order:check-supplier,check-lines', '--stage', 'pricing=Price the order: total, check-total');
  assert.strictEqual(stages.code, 0, stages.out);
  staged.said = stages.out;
  write(staged.dir, '.feature-map/outcomes/outcome.supplier.suspended.json', { schema_version: SCHEMA_VERSION, id: 'outcome.supplier.suspended', kind: 'outcome', name: 'Supplier suspended', summary: 'The supplier can no longer trade.', result: 'success' });
  const suspension = (id, name, act, setting) => write(staged.dir, `.feature-map/workflows/${id}.json`, { schema_version: SCHEMA_VERSION, id, kind: 'workflow', name, entry_steps: ['act'],
    settings: [{ kind: 'value', set_by: 'organisation', ...setting }],
    steps: [{ id: 'act', type: 'action', description: act }, { id: 'done', type: 'outcome', description: 'The supplier is suspended', outcome: 'outcome.supplier.suspended' }], transitions: [{ from: 'act', to: 'done' }] });
  suspension('flow.supplier.suspend', 'Suspend a supplier', 'An administrator suspends the supplier and records why',
    { id: 'notice-days', name: 'Days of notice before a suspension', read_from: 'Notice days parameter', when_empty: 'The supplier gets no notice.' });
  suspension('flow.supplier.lapse', 'When a supplier\'s papers lapse', 'Each night, the system suspends a supplier whose papers have lapsed',
    { id: 'grace-days', name: 'Days of grace after papers lapse', read_from: 'Grace days parameter', when_empty: 'No grace is given.' });
  edit(staged.dir, '.feature-map/features/feat.supplier.suspend.json', (f) => void (f.workflows = ['flow.supplier.suspend', 'flow.supplier.lapse']));
  const third = fmap(staged.dir, 'manual');
  assert.strictEqual(third.code, 0, third.out);
  staged.root = path.join(staged.dir, '.feature-map/manual');
  const stagedForDevelopers = fmap(staged.dir, 'manual', '--developer');
  assert.strictEqual(stagedForDevelopers.code, 0, stagedForDevelopers.out);
  staged.developerRoot = path.join(staged.dir, `.feature-map/manual-${DEVELOPER}`);

  kinds.dir = copy();
  const { invoice, guidance } = samples;
  write(kinds.dir, `.feature-map/workflows/${invoice.id}.json`, { schema_version: SCHEMA_VERSION, ...invoice, diagram: { ...invoice.diagram, stages: samples.STAGES[invoice.id] } });
  write(kinds.dir, `.feature-map/workflows/${guidance.id}.json`, { schema_version: SCHEMA_VERSION, ...guidance });
  edit(kinds.dir, '.feature-map/features/feat.supplier.approve.json', (f) => void (f.workflows = [invoice.id]));
  edit(kinds.dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.workflows = [guidance.id]));
  edit(kinds.dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (w.diagram = { kind: 'state_machine', layout: 'top_down', main_route: ['check-supplier', 'check-lines', 'total', 'check-total', 'submitted'] }));
  const kindsBuilt = fmap(kinds.dir, 'manual');
  assert.strictEqual(kindsBuilt.code, 0, kindsBuilt.out);
  kinds.root = path.join(kinds.dir, '.feature-map/manual');

  alongTheWay.dir = workMap(samples.purchasing);
  const fourth = fmap(alongTheWay.dir, 'manual');
  assert.strictEqual(fourth.code, 0, fourth.out);
  alongTheWay.root = path.join(alongTheWay.dir, '.feature-map/manual');

  ours.dir = copy();
  edit(ours.dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = OUR_SETTINGS;
    w.transitions.find((t) => t.to === 'pending').only_when = { 'order-approval': 'on' };
    w.transitions.find((t) => t.to === 'total').only_when = { pricing: 'here' };
    w.transitions.push({ from: 'check-lines', to: 'submitted', condition: 'Yes', only_when: { pricing: 'elsewhere' } });
    w.transitions.find((t) => t.to === 'refused-supplier').only_when = { 'supplier-check': 'checked' };
    w.steps.find((s) => s.id === 'check-total').shows = ['approval-limit'];
    w.steps.find((s) => s.id === 'check-lines').shows = ['documents'];
    w.steps.find((s) => s.id === 'total').shows = ['order-note'];
    w.steps.find((s) => s.id === 'check-supplier').shows = ['delivery-days'];
  });
  write(ours.dir, '.feature-map/workflows/flow.order.expire.json', {
    schema_version: SCHEMA_VERSION, id: 'flow.order.expire', kind: 'workflow', name: 'Expire stale orders', settings: [EXPIRY],
    triggers: [{ type: 'schedule', description: 'Each night', only_when: { expiry: 'on' } }],
    entry_steps: ['expire'], steps: [{ id: 'expire', type: 'action', description: 'Draft orders past the limit expire' }],
  });
  edit(ours.dir, '.feature-map/features/feat.order.expire-stale.json', (f) => void (f.workflows = ['flow.order.expire']));
  ours.template = path.join(tmp(), 'northwind.json');
  const blank = fmap(ours.dir, 'manual', '--setup-template', ours.template);
  assert.strictEqual(blank.code, 0, blank.out);
  ours.blank = blank.out;
  ours.file = path.join(tmp(), 'northwind-filled.json');
  fs.writeFileSync(ours.file, JSON.stringify(OUR_FILE));
  const fifth = fmap(ours.dir, 'manual', '--setup', ours.file, '--zip');
  assert.strictEqual(fifth.code, 0, fifth.out);
  ours.built = fifth.out;
  ours.root = path.join(ours.dir, '.feature-map/manual');
  const sixth = fmap(ours.dir, 'manual', '--setup', ours.file, '--developer');
  assert.strictEqual(sixth.code, 0, sixth.out);
  ours.developerRoot = path.join(ours.dir, `.feature-map/manual-${DEVELOPER}`);

  gated.dir = copy();
  edit(gated.dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = [ORDERING];
    w.steps.find((s) => s.id === 'check-supplier').only_when = { ordering: 'on' };
  });
  const seventh = fmap(gated.dir, 'manual', '--out', path.join(gated.dir, 'plain'));
  assert.strictEqual(seventh.code, 0, seventh.out);
  gated.root = path.join(gated.dir, 'plain');
  const setUp = (value) => {
    const file = path.join(tmp(), `ordering-${value}.json`);
    fs.writeFileSync(file, JSON.stringify({ setup: 'Southwind Council', settings_read_on: '2026-12-01', settings: [{ workflow: 'flow.order.submit', setting: 'ordering', value }] }));
    const r = fmap(gated.dir, 'manual', '--setup', file, '--out', path.join(gated.dir, value));
    assert.strictEqual(r.code, 0, r.out);
    return path.join(gated.dir, value);
  };
  gated.offRoot = setUp('off');
  gated.onRoot = setUp('on');

  about.dir = copy();
  edit(about.dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (w.settings = [ORDER_APPROVAL, PRICING, LIMIT]));
  write(about.dir, '.feature-map/workflows/flow.order.expire.json', {
    schema_version: SCHEMA_VERSION, id: 'flow.order.expire', kind: 'workflow', name: 'Expire stale orders', settings: [EXPIRY, ORDER_APPROVAL, PRICING],
    entry_steps: ['expire'], steps: [{ id: 'expire', type: 'action', description: 'Draft orders past the limit expire' }],
  });
  edit(about.dir, '.feature-map/features/feat.order.expire-stale.json', (f) => void (f.workflows = ['flow.order.expire']));
  edit(about.dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.parameters[0] = { ...r.parameters[0], setting: 'Expiry days in the system settings', set_by: 'organisation' }));
  edit(about.dir, '.feature-map/rules/rule.order.approval-threshold.json', (r) => void (r.parameters[0].setting = 'Approval threshold in the system settings'));
  const plain = fmap(about.dir, 'manual');
  assert.strictEqual(plain.code, 0, plain.out);
  about.root = path.join(about.dir, '.feature-map/manual');
  const file = path.join(tmp(), 'northwind-about.json');
  fs.writeFileSync(file, JSON.stringify({ setup: 'Northwind Council', settings_read_on: '2026-11-30', settings: [
    { workflow: 'flow.order.submit', setting: 'order-approval', value: 'off' },
    { workflow: 'flow.order.expire', setting: 'order-approval', value: 'off' },
    { workflow: 'flow.order.submit', setting: 'pricing', value: 'here' },
    { workflow: 'flow.order.expire', setting: 'pricing', value: 'elsewhere' },
    { workflow: 'flow.order.submit', setting: 'approval-limit', value: '25 000 rand' },
  ] }));
  const northwind = fmap(about.dir, 'manual', '--setup', file, '--out', path.join(about.dir, 'northwind'));
  assert.strictEqual(northwind.code, 0, northwind.out);
  about.setupRoot = path.join(about.dir, 'northwind');
});
const pages = (root = built.root) => fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.html')).map((f) => f.split(path.sep).join('/')).sort();
const page = (rel, root = built.root) => fs.readFileSync(path.join(root, rel), 'utf8');

test('the manual is a folder whose every link leads to a file inside it', () => {
  assert.deepStrictEqual(pages(), [
    'a-to-z.html',
    'about.html',
    'areas/domain.procurement.html',
    'areas/domain.supplier-management.html',
    'index.html',
    'messages/domain.procurement.html',
    'messages/domain.supplier-management.html',
    'rules/domain.procurement.html',
    'rules/domain.supplier-management.html',
    'search.html',
    'tasks/feat.order.expire-stale.html',
    'tasks/feat.order.submit.html',
    'tasks/feat.supplier.approve.html',
    'tasks/feat.supplier.register.html',
    'tasks/feat.supplier.suspend.html',
    'versions/changes-since.html',
    'versions/index.html',
  ]);
  for (const root of [built.root, developer.root, staged.root, kinds.root]) assert.deepStrictEqual(manualLinkProblems(root), [], root);
});

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('only the A to Z list and the home page link every task, and the home page links to the A to Z list', () => {
  const tasks = (rel) => new Set([...page(rel).matchAll(/href="([^"#]*tasks\/[^"#]+\.html)/g)].map(([, to]) => path.posix.join(path.posix.dirname(rel), to)));
  const every = pages().filter((p) => p.startsWith('tasks/'));
  assert.deepStrictEqual([...tasks('a-to-z.html')].sort(), every);
  assert.deepStrictEqual(pages().filter((p) => tasks(p).size === every.length), ['a-to-z.html', 'index.html']);
  assert.match(page('index.html'), /<a href="a-to-z\.html">All tasks, A to Z<\/a>/);
  assert.strictEqual(text(page('a-to-z.html').match(/<main class="column">([\s\S]*?)<\/main>/)[1]), 'All tasks, A to Z A E R S A Approve Supplier · Supplier Management E Expire Stale Orders · Procurement R Register Supplier · Supplier Management S Submit Purchase Order · Procurement Suspend Supplier · Supplier Management');
});

test('the side list shows every area and opens only the current one', () => {
  const side = (rel) => text(page(rel).match(/<nav class="side"[^>]*>([\s\S]*?)<\/nav>/)[1]);
  assert.strictEqual(side('tasks/feat.order.submit.html'), 'Start · All tasks, A to Z · About this product Business areas Procurement 2 Expire Stale Orders Submit Purchase Order Rules Messages and problems Supplier Management 3');
  assert.strictEqual(side('rules/domain.supplier-management.html'), 'Start · All tasks, A to Z · About this product Business areas Procurement 2 Supplier Management 3 Approve Supplier Register Supplier Suspend Supplier Rules Messages and problems');
  assert.match(page('tasks/feat.order.submit.html'), /<a href="feat\.order\.submit\.html" aria-current="page">Submit Purchase Order<\/a>/);
  assert.ok(!page('index.html').includes('<nav class="side"'), 'the home page has the picture instead');
});

test('a task chapter numbers the steps of its usual route', () => {
  const html = page('tasks/feat.order.submit.html');
  const steps = html.match(/<ol class="steps">([\s\S]*?)<\/ol>/)[1].split(/<li(?: class="end")?>(?=<strong>|[A-Z])/).filter(Boolean).map(text);
  assert.deepStrictEqual(steps, [
    'Check: Is the supplier active? Yes: carry on. No: The order is refused: the supplier is not active',
    'Check: Does the order have at least one line? Yes: carry on. No: The order is refused: it has no lines',
    'The order total is calculated',
    'Check: Is the total above the approval threshold? No: carry on. Approval limit: Each organisation sets its own. Whoever looks after the settings can tell you yours. [Approval on] Yes: The order waits for approval',
    'The order is submitted',
  ]);
});

test('a task chapter lists the rules the task follows', () => {
  assert.match(page('tasks/feat.order.submit.html'), /<h2 id="rules" data-records="rule\.supplier\.active rule\.order\.approval-threshold">Rules this task follows<\/h2><dl class="qa"><dt><a href="\.\.\/rules\/domain\.procurement\.html#rule\.supplier\.active">Supplier must be active<\/a><\/dt><dd>Only a supplier whose status is active may submit orders or be suspended\./);
});

const section = (html, id) => text(html.match(new RegExp(`<section>(<h2 id="${id}"[\\s\\S]*?)</section>`))[1]);
const uncaptioned = (html) => html.replace(/<figcaption class="drawing-kind">[\s\S]*?<\/figcaption>/g, '');

test('a task chapter draws each of its workflows', () => {
  assert.match(uncaptioned(page('tasks/feat.order.submit.html')), /<h2 id="flow\.order\.submit" data-records="flow\.order\.submit">How it goes<\/h2><form class="questions">[\s\S]*?<\/form><figure class="diagram"><svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" [^>]*><title id="[^"]+">Submit a purchase order<\/title>[\s\S]*?<\/svg><\/figure><ol class="steps">/);
});

test('a task whose route depends on settings names each setting, who sets it, its question, and what each value changes, after the steps of its one workflow', () => {
  const html = page('tasks/feat.order.submit.html');
  assert.deepStrictEqual(headings(html), ['Before this', 'How it goes', 'Settings that change this task', 'Rules this task follows', 'Messages you may see', 'Known problems']);
  const panel = html.match(/<\/ol>(?:<p class="(?:doubt|meta)">.*?<\/p>)*(<h2 id="flow\.order\.submit\.settings" data-records="flow\.order\.submit">[\s\S]*?<\/dl>)/)[1];
  assert.strictEqual(text(panel), 'Settings that change this task This task does not run the same way everywhere. It depends on the settings below, and whoever looks after them can tell you how yours are set. Large orders need approval Set by each organisation Must a large order be approved before the supplier gets it? On: An order above the threshold waits for a procurement manager. Off: Not yet described Approval limit Set by each organisation Each organisation sets its own. Whoever looks after the settings can tell you yours.');
  assert.ok(!/<dd><\/dd>/.test(panel), 'no setting leaves its description empty');
});

test('a task that a setting turns off, because every step it starts at runs only under some answers, says under its settings which answers it needs, unless a setup build settles that it runs', () => {
  const panel = (root) => text(page('tasks/feat.order.submit.html', root).match(/<h2 id="flow\.order\.submit\.settings"[\s\S]*?<\/dl>/)[0]);
  assert.strictEqual(panel(gated.root), 'Settings that change this task This task does not run the same way everywhere. It depends on the settings below, and whoever looks after them can tell you how yours are set. Only setups that answer “Yes” to “Do suppliers send their orders through Larkfield?” have this task. Suppliers order here Set by each organisation Do suppliers send their orders through Larkfield? On: Suppliers submit their orders here. Off: Suppliers send their orders another way.');
  assert.strictEqual(panel(gated.onRoot), 'Settings that change this task This page shows the task as Southwind Council runs it, with the settings read on 2026-12-01. Other setups may work differently. Suppliers order here Set by each organisation On: Suppliers submit their orders here.');
  const lead = (root) => text(page('tasks/feat.order.submit.html', root).match(/<h2 id="flow\.order\.submit\.settings"[\s\S]*?(?=<dl class="settings">)/)[0]);
  const build = (dir, ...args) => {
    const r = fmap(dir, 'manual', ...args, '--out', path.join(dir, String(args.length)));
    assert.strictEqual(r.code, 0, r.out);
    return path.join(dir, String(args.length));
  };
  const orderingOn = path.join(tmp(), 'ordering-on.json');
  fs.writeFileSync(orderingOn, JSON.stringify({ setup: 'Southwind Council', settings_read_on: '2026-12-01', settings: [{ workflow: 'flow.order.submit', setting: 'ordering', value: 'on' }] }));
  const [ordering, approval] = ['“Do suppliers send their orders through Larkfield?”', '“Must a large order be approved before the supplier gets it?”'];
  for (const [onlyWhen, everySetup] of [
    [[{ ordering: 'on', 'order-approval': 'on' }, { ordering: 'off' }], `answer “Yes” to ${ordering} and answer “Yes” to ${approval}, or answer “No” to ${ordering}`],
    [[{ ordering: 'off', 'order-approval': 'off' }, { ordering: 'on', 'order-approval': 'on' }], `answer “No” to ${ordering} and answer “No” to ${approval}, or answer “Yes” to ${ordering} and answer “Yes” to ${approval}`],
  ]) {
    const dir = copy();
    edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
      w.settings = [ORDERING, ORDER_APPROVAL];
      w.steps.find((s) => s.id === 'check-supplier').only_when = onlyWhen;
    });
    assert.strictEqual(lead(build(dir)), `Settings that change this task This task does not run the same way everywhere. It depends on the settings below, and whoever looks after them can tell you how yours are set. Only setups that ${everySetup} have this task.`);
    assert.strictEqual(lead(build(dir, '--setup', orderingOn)), `Settings that change this task This page shows the task as Southwind Council runs it, with the settings read on 2026-12-01. Other setups may work differently. Only setups that answer “Yes” to ${approval} have this task.`, JSON.stringify(onlyWhen));
  }
});

test('the whole drawing of a task that a setting turns off names the answers the task needs to run', () => {
  const drawings = (root) => [...uncaptioned(page('tasks/feat.order.submit.html', root)).matchAll(/<figure class="([^"]+)"[^>]*>(<svg [^>]*>)/g)]
    .map(([, kind, svg]) => [kind, (svg.match(/ data-only-when="([^"]*)"/) || [])[1]]);
  assert.deepStrictEqual(drawings(gated.root), [['diagram', '[{&quot;ordering&quot;:&quot;on&quot;}]']]);
  assert.deepStrictEqual(drawings(built.root), [['diagram', undefined], ['diagram route', undefined], ['diagram route', undefined]]);
});

test('a task whose route depends on settings shows its full drawing first, and keeps back a drawing for each route, or a note for a stage the route skips, with the answers it stands for', () => {
  const figures = [...uncaptioned(page('tasks/feat.order.submit.html')).matchAll(/<figure class="([^"]+)"([^>]*)><svg [^>]*><title id="([^"]+)">/g)].map(([, kind, attrs, title]) => [kind, attrs, title]);
  assert.deepStrictEqual(figures, [
    ['diagram', '', 'flow-order-submit-t'],
    ['diagram route', ' data-route="1" data-answers="[{&quot;order-approval&quot;:&quot;on&quot;}]" hidden', 'flow-order-submit-route-1-t'],
    ['diagram route', ' data-route="2" data-answers="[{&quot;order-approval&quot;:&quot;off&quot;}]" hidden', 'flow-order-submit-route-2-t'],
  ]);
  assert.match(uncaptioned(page('tasks/feat.order.submit.html', staged.root)), /<figure class="diagram"><svg [^>]*><title id="flow-order-submit-2-t">[\s\S]*?<\/figure><figure class="diagram route" data-route="1" data-stage="pricing" data-answers="\[\{&quot;pricing&quot;:&quot;here&quot;\}\]" hidden>[\s\S]*?<\/figure><p class="route-skips" data-route="2" data-stage="pricing" data-answers="\[\{&quot;pricing&quot;:&quot;elsewhere&quot;\}\]" hidden>With these settings, this stage is skipped\.<\/p><h3 /);
});

test('the coverage page lists each workflow whose diagram kind is not chosen', () => {
  assert.strictEqual(section(page('coverage.html', developer.root), 'not-chosen'), 'Diagram kind not chosen These workflows draw as a top-down flowchart until an agent chooses how to draw them. Submit a purchase order');
  assert.strictEqual(section(page('coverage.html', staged.developerRoot), 'not-chosen'), 'Diagram kind not chosen These workflows draw as a top-down flowchart until an agent chooses how to draw them. When a supplier\'s papers lapse Suspend a supplier');
});

test('the home page ends with one line of links, and only the developer copy\'s line links the page on how the product is built and the coverage page', () => {
  const last = (root) => column(page('index.html', root)).trim().split('\n').pop();
  const line = '<p class="meta"><a href="a-to-z.html">All tasks, A to Z</a> · <a href="about.html">About this product</a> · <a href="versions/index.html">Versions</a>';
  assert.deepStrictEqual([last(built.root), last(developer.root)], [`${line}</p></section>`, `${line} · <a href="technical.html">How the product is built</a> · <a href="coverage.html">What this manual does not show yet</a></p></section>`]);
});

const aboutParts = (root) => {
  const html = column(page('about.html', root));
  const at = html.indexOf('<h2 id="settings-you-can-change"');
  return { top: html.slice(0, at), settings: html.slice(at) };
};

test('the About page opens with the product\'s summary, then says who the product is for, what sets it apart, where people use it, with each module\'s trust mark and its task count in each area it opens, and what it works with, or "Not yet described" for each the map leaves empty', () => {
  assert.match(page('about.html'), /<title>About Supplier Platform · Supplier Platform manual<\/title>/);
  const { top } = aboutParts(built.root);
  assert.strictEqual(text(top), 'About Supplier Platform Lets suppliers register and take purchase orders, and lets staff control which suppliers may trade. Who it is for Suppliers, who register and submit purchase orders, and administrators, who approve and suspend suppliers. What sets it apart A supplier can trade only once an administrator approves it, and stops when an administrator suspends it. An order above the approval threshold waits for approval before it goes ahead. Draft orders that nobody touches for 30 days expire on their own. '
    + `Where people use it Administration Portal Staff-only area for controlling suppliers. ${READ_WORDS} Leads to: Supplier Management (2 tasks) `
    + `Background Processing Work the product does on a schedule, with no screen. ${ASSUMED_WORDS} Leads to: Procurement (1 task) `
    + `Supplier Desk Self-service area where suppliers act for themselves. ${READ_WORDS} Leads to: Procurement (1 task), Supplier Management (1 task) `
    + 'What it works with Job scheduler: Runs the expiry of stale draft orders.');
  assert.deepStrictEqual([...top.matchAll(/<h2 id="([^"]+)" data-records="([^"]*)">/g)].map(([, id, records]) => `${id} ${records}`), ['who-it-is-for product.supplier-platform', 'what-sets-it-apart product.supplier-platform', 'where-people-use-it module.administration-portal module.background-processing module.supplier-desk', 'what-it-works-with product.supplier-platform']);
  const empty = copy();
  edit(empty, '.feature-map/manifest.json', (m) => void (m.product = { id: m.product.id, name: m.product.name, summary: '' }));
  for (const m of ['administration-portal', 'background-processing', 'supplier-desk']) fs.rmSync(path.join(empty, `.feature-map/modules/module.${m}.json`));
  for (const f of fs.readdirSync(path.join(empty, '.feature-map/features'))) edit(empty, `.feature-map/features/${f}`, (x) => void delete x.classification.modules);
  for (const f of fs.readdirSync(path.join(empty, C))) edit(empty, `${C}${f}`, (x) => void delete x.modules);
  const r = fmap(empty, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(text(column(page('about.html', path.join(empty, '.feature-map/manual')))), 'About Supplier Platform Not yet described Who it is for Not yet described What sets it apart Not yet described Where people use it Not yet described What it works with Not yet described Settings you can change Not yet described');
});

const BUILT_FROM = 'technical.html';
const developerBuild = (dir) => {
  const r = fmap(dir, 'manual', '--developer');
  assert.strictEqual(r.code, 0, r.out);
  return path.join(dir, `.feature-map/manual-${DEVELOPER}`);
};
const filesOf = (root) => fs.readdirSync(root, { recursive: true }).map((f) => path.join(root, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
const componentsOf = (dir) => fs.readdirSync(path.join(dir, C)).map((f) => JSON.parse(fs.readFileSync(path.join(dir, C, f), 'utf8')));

test('the developer copy has a page on how the product is built: a picture of the parts, then each part by type with what it does, where people meet it, what it uses and how, and what uses it', () => {
  assert.deepStrictEqual(pages(developer.root).filter((p) => !pages().includes(p)), ['coverage.html', BUILT_FROM]);
  const html = column(page(BUILT_FROM, developer.root));
  const [svg] = html.match(/<svg[\s\S]*?<\/svg>/);
  assert.strictEqual(text(html.replace(svg, '')), [
    'Start How the product is built For developers: the parts Supplier Platform is built from, and what each one uses the others for.',
    'How the parts work together Each arrow names what one part uses another for. Click a box to read about that part.',
    'Apps',
    `Administration Portal Takes a staff member's decision to approve or suspend a supplier and passes it on. Where people meet it: Administration Portal Uses: Supplier service : Approves and suspends suppliers Used by: None recorded. ${READ_WORDS}`,
    `Supplier Desk Takes a supplier's registration or order and passes it to the service that handles it. Where people meet it: Supplier Desk Uses: Supplier service : Registers a new supplier Order service : Submits an order Used by: None recorded. ${READ_WORDS}`,
    'Services',
    `Order service Takes an order from the part that calls it, and submits it. Where people meet it: None recorded. Uses: None recorded. Used by: Supplier Desk : Submits an order ${READ_WORDS} Agent notes: No data store is in this repository. Orders are passed in, so where the product keeps them was not found.`,
    `Supplier service Registers, approves, and suspends suppliers. Where people meet it: None recorded. Uses: None recorded. Used by: Administration Portal : Approves and suspends suppliers Supplier Desk : Registers a new supplier ${READ_WORDS} Agent notes: No data store is in this repository. Suppliers are passed in, so where the product keeps them was not found.`,
    'Jobs',
    `Order expiry job Expires draft orders that have gone stale. Where people meet it: Background Processing Uses: None recorded. Used by: Job scheduler : Starts the job ${READ_WORDS} Agent notes: No data store is in this repository. Orders are passed in, so where the job finds them was not found.`,
    'Outside systems',
    `Job scheduler Starts the order expiry job. Where people meet it: None recorded. Uses: Order expiry job : Starts the job Used by: None recorded. ${ASSUMED_WORDS} Agent notes: The scheduler is not in this repository, so what it is and how often it starts the job were not found.`,
  ].join(' '));
  const ids = ['administration-portal', 'job-scheduler', 'order-expiry', 'order-service', 'supplier-desk', 'supplier-service'].map((s) => `component.${s}`);
  assert.deepStrictEqual([...svg.matchAll(/<a href="#([^"]+)">/g)].map(([, id]) => id).sort(), ids);
  assert.deepStrictEqual([...html.matchAll(/<h3 id="([^"]+)" data-records="([^"]+)">/g)].map(([, id, records]) => [id, records]).sort(), ids.map((id) => [id, id]));
  assert.match(html, /<strong>Where people meet it:<\/strong> <a href="about\.html#module\.background-processing">Background Processing<\/a>/);
});

test('the developer copy\'s side list links the page on how the product is built, and marks it on its own page', () => {
  const side = (rel) => page(rel, developer.root).match(/<nav class="side"[^>]*><p>([\s\S]*?)<\/p>/)[1];
  assert.match(side('tasks/feat.order.submit.html'), / · <a href="\.\.\/technical\.html">How the product is built<\/a> · /);
  assert.match(side(BUILT_FROM), /<a href="technical\.html" aria-current="page">How the product is built<\/a>/);
});

test('no file of a reader copy holds a component, its links, or a link to the page on how the product is built, and the developer copy\'s search index holds no component', () => {
  const dir = copy();
  writeComponent(dir, 'ledger', 'store', { name: 'Ledger database', summary: 'Keeps every payment.', not_seen_working: ['Old payments leave the ledger'], knowledge: { coverage: 'partial', assessment: 'inferred', limitations: ['Nothing shows how long a payment is kept.'] } });
  edit(dir, `${C}component.order-service.json`, (c) => void (c.uses = [{ to: 'component.ledger', how: 'Books each payment' }]));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const shown = componentsOf(dir).flatMap((c) => [c.id, c.summary, ...(c.uses || []).map((u) => u.how), ...(c.not_seen_working || []), ...c.knowledge.limitations || []]);
  const names = ['Ledger database', 'Order service', 'Supplier service', 'Order expiry job'];
  const secret = [...shown, ...names, BUILT_FROM, 'How the product is built'];
  const heldBy = (files) => secret.filter((s) => files.some((f) => f.includes(s)));
  assert.deepStrictEqual(heldBy(filesOf(path.join(dir, '.feature-map/manual'))), []);
  const root = developerBuild(dir);
  const inColumns = pages(root).map((p) => page(p, root));
  assert.deepStrictEqual(secret.filter((s) => !heldBy(inColumns).includes(s)), ['Old payments leave the ledger'], 'the developer copy shows them all, but for a part not seen working that its mark already covers');
  const index = fs.readFileSync(path.join(root, 'search-index.js'), 'utf8');
  assert.deepStrictEqual(heldBy([index]), []);
});

test('past 9 parts, the page heads each picture with its part\'s name, each link on the page leads to a part or a module, and no removed part shows', () => {
  const dir = copy();
  for (const name of ['orders-store', 'suppliers-store', 'audit-log', 'price-list']) writeComponent(dir, name, 'store', { name });
  writeComponent(dir, 'old-importer', 'job', { name: 'Old importer', lifecycle: { status: 'removed' }, uses: [{ to: 'component.orders-store', how: 'Loads orders from a file' }] });
  edit(dir, `${C}component.order-service.json`, (c) => void (c.uses = [{ to: 'component.orders-store', how: 'Keeps each order' }, { to: 'component.old-importer', how: 'Asks for a reload' }]));
  const root = developerBuild(dir);
  const html = column(page(BUILT_FROM, root));
  assert.doesNotMatch(html, /old-importer|Old importer|Loads orders from a file|Asks for a reload/);
  assert.match(text(html), /How the parts work together The product has more parts than one picture can show, so each app, service, and job that works with another has its own\. Each arrow names what one part uses another for\. Click a box to read about that part\./);
  assert.match(html, /<h3 id="component\.order-service\.picture" data-records="[^"]+">Order service<\/h3><figure class="diagram"><svg/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  assert.deepStrictEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no id is on the page twice');
  assert.deepStrictEqual(manualLinkProblems(root), []);
});

test('a map with no components builds the page on how the product is built with "Not yet described", and the developer copy\'s coverage page lists the gap', () => {
  const gap = 'Parts not described The page on how the product is built stays empty until an agent records the apps, services, jobs, data stores, and outside systems that the code shows.';
  assert.strictEqual(section(page('coverage.html', developer.root), 'parts-not-described'), `${gap} None.`);
  const dir = copy();
  fs.rmSync(path.join(dir, C), { recursive: true });
  const root = developerBuild(dir);
  assert.strictEqual(text(column(page(BUILT_FROM, root))), 'Start How the product is built For developers: the parts Supplier Platform is built from, and what each one uses the others for. Not yet described');
  assert.strictEqual(section(page('coverage.html', root), 'parts-not-described'), `${gap} How the product is built`);
});

test('in a setup build, the About page counts only the tasks the setup uses in each module, and the front page only those in each area, and each says when it has none', () => {
  const dir = copy();
  edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = [ORDERING];
    w.steps.find((s) => s.id === 'check-supplier').only_when = { ordering: 'on' };
  });
  edit(dir, '.feature-map/features/feat.order.expire-stale.json', (f) => void (f.classification.domain = 'domain.supplier-management'));
  edit(dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.classification.modules = ['module.administration-portal']));
  const file = path.join(tmp(), 'southwind.json');
  fs.writeFileSync(file, JSON.stringify({ setup: 'Southwind Council', settings_read_on: '2026-12-01', settings: [{ workflow: 'flow.order.submit', setting: 'ordering', value: 'off' }] }));
  const r = fmap(dir, 'manual', '--setup', file);
  assert.strictEqual(r.code, 0, r.out);
  const root = path.join(dir, '.feature-map/manual');
  const words = text(column(page('about.html', root)));
  assert.strictEqual(words.slice(words.indexOf('Administration Portal'), words.indexOf(' What it works with')), [
    `Administration Portal Staff-only area for controlling suppliers. ${READ_WORDS} Leads to: Supplier Management (3 tasks)`,
    `Background Processing Work the product does on a schedule, with no screen. ${ASSUMED_WORDS} Leads to: Supplier Management (1 task)`,
    `Supplier Desk Self-service area where suppliers act for themselves. ${READ_WORDS} Southwind Council uses no task here.`,
  ].join(' '));
  assert.deepStrictEqual([...column(page('index.html', root)).matchAll(/<a class="cover" data-go="domain[^>]*>(.*?)<\/a>/g)].map(([, cover]) => text(cover)), [
    'Procurement Placing purchase orders with suppliers and keeping the order book tidy. 0 tasks',
    'Supplier Management Bringing suppliers onto the platform and controlling whether they may trade. 4 tasks',
  ]);
});

test('the About page lists each setting of the tasks and rules the manual shows once, by name, with who sets it, what it decides, the ways it can be set, and links to what it applies to', () => {
  const { settings } = aboutParts(about.root);
  assert.strictEqual(text(settings).replace(/ ,/g, ','), [
    'Settings you can change',
    'Approval limit Set by each organisation A value the task shows. Applies to: Submit Purchase Order',
    'Approval threshold Not yet described A value this rule uses. Applies to: Large orders need approval',
    'Days before a draft expires Set by each organisation A value this rule uses. Applies to: Abandoned drafts expire',
    'Large orders need approval Set by each organisation Must a large order be approved before the supplier gets it? Ways it can be set: On; Off Applies to: Expire Stale Orders, Submit Purchase Order',
    'Stale orders expire Set by each organisation Do stale draft orders expire? Ways it can be set: On; Off Applies to: Expire Stale Orders',
    'Where orders are priced Set by each organisation Does Larkfield price each order? Ways it can be set: In Larkfield; In another system Applies to: Expire Stale Orders, Submit Purchase Order',
  ].join(' '));
  assert.strictEqual(settings.match(/^<h2 id="settings-you-can-change" data-records="([^"]*)">/)[1], 'flow.order.submit rule.order.approval-threshold rule.order.stale-expiry flow.order.expire');
  assert.deepStrictEqual([...settings.matchAll(/href="([^"]+)"/g)].map(([, to]) => to), [
    'tasks/feat.order.submit.html',
    'rules/domain.procurement.html#rule.order.approval-threshold',
    'rules/domain.procurement.html#rule.order.stale-expiry',
    'tasks/feat.order.expire-stale.html', 'tasks/feat.order.submit.html',
    'tasks/feat.order.expire-stale.html',
    'tasks/feat.order.expire-stale.html', 'tasks/feat.order.submit.html',
  ]);
});

test('a setup build\'s About page shows how the setup has a setting only when every task that has it reads the same value', () => {
  const rows = text(aboutParts(about.setupRoot).settings).replace(/ ,/g, ',');
  assert.strictEqual(rows, [
    'Settings you can change',
    'Approval limit Set by each organisation A value the task shows. As Northwind Council has it set: 25 000 rand Applies to: Submit Purchase Order',
    'Approval threshold Not yet described A value this rule uses. Applies to: Large orders need approval',
    'Days before a draft expires Set by each organisation A value this rule uses. Applies to: Abandoned drafts expire',
    'Large orders need approval Set by each organisation Must a large order be approved before the supplier gets it? Ways it can be set: On; Off As Northwind Council has it set: Off Applies to: Expire Stale Orders, Submit Purchase Order',
    'Stale orders expire Set by each organisation Do stale draft orders expire? Ways it can be set: On; Off Applies to: Expire Stale Orders',
    'Where orders are priced Set by each organisation Does Larkfield price each order? Ways it can be set: In Larkfield; In another system Applies to: Expire Stale Orders, Submit Purchase Order',
  ].join(' '));
});

test('the coverage page lists each diagram choice that its workflow outgrew', () => {
  assert.strictEqual(section(page('coverage.html', outgrown.root), 'out-of-date'), 'Diagram choice out of date These workflows changed shape since their diagram was chosen. Submit a purchase order');
  assert.strictEqual(section(page('coverage.html', staged.developerRoot), 'out-of-date'), 'Diagram choice out of date These workflows changed shape since their diagram was chosen. None.');
});

test('the coverage page lists each record that reaches no area page', () => {
  assert.strictEqual(section(page('coverage.html', outgrown.root), 'unreached'),'Not reached from any area No area page links to these. A task needs a business area; a rule, a task that applies it; a message, a workflow that ends in it. Task: Expire Stale Orders Rule: Abandoned drafts expire Message: Order cancelled');
});

test('the numbered steps follow the main route of the diagram choice', () => {
  const html = page('tasks/feat.order.submit.html', outgrown.root);
  const steps = html.match(/<ol class="steps">([\s\S]*?)<\/ol>/)[1].split(/<li(?: class="end")?>(?=<strong>|[A-Z])/).filter(Boolean).map(text);
  assert.deepStrictEqual(steps, [
    'Check: Is the supplier active? Yes: carry on. No: The order is refused: the supplier is not active',
    'Check: Does the order have at least one line? Yes: carry on. No: The order is refused: it has no lines',
    'The order total is calculated',
    'Check: Is the total above the approval threshold? Yes: carry on. No: The order is submitted',
    'The order waits for approval',
  ]);
});

test('fmap diagram says the kind, layout, main route, and stages it chose', () => {
  assert.match(staged.said, /flow\.order\.submit draws as a flowchart, top down, along check-supplier, check-lines, total, check-total, submitted, in 2 stages: Check the order, Price the order\./);
});

test('a workflow in stages draws an overview and a diagram per stage, and numbers its steps under the stage names', () => {
  const chapter = uncaptioned(page('tasks/feat.order.submit.html', staged.root)).match(/<h2 id="flow\.order\.submit"[\s\S]*?(?=<h2 id="rules")/)[0];
  assert.deepStrictEqual([...chapter.matchAll(/<figure class="diagram"(?: id="[^"]+")?><svg [^>]*><title id="[^"]+">([^<]*)<\/title>/g)].map(([, title]) => title), [
    'Submit a purchase order: the stages',
    'Submit a purchase order, stage 1: Check the order',
    'Submit a purchase order, stage 2: Price the order',
  ]);
  const groups = [...chapter.matchAll(/<h3 [^>]*>([^<]*)<\/h3><ol class="steps" start="(\d+)">([\s\S]*?)<\/ol>/g)]
    .map(([, name, start, items]) => [name, start, items.split(/<li(?: class="end")?>(?=<strong>|[A-Z])/).filter(Boolean).map(text)]);
  assert.deepStrictEqual(groups, [
    ['Check the order', '1', [
      'Check: Is the supplier active? Yes: carry on. No: The order is refused: the supplier is not active',
      'Check: Does the order have at least one line? [Priced here] Yes: carry on. No: The order is refused: it has no lines [Priced elsewhere] Yes: The order is submitted',
    ]],
    ['Price the order', '3', [
      'The order total is calculated',
      'Check: Is the total above the approval threshold? No: carry on. Yes: The order waits for approval',
      'The order is submitted',
    ]],
  ]);
});

const drawings = (html) => [...html.matchAll(/(?:<span class="diagram-anchor" id="([^"]+)"><\/span>)?<figure class="([^"]+)"(?: id="([^"]+)")?[^>]*><figcaption class="drawing-kind">([\s\S]*?)<\/figcaption>([\s\S]*?)<\/figure>/g)]
  .map(([, anchor = '', kind, id = '', caption, svg]) => ({ anchor, kind, id, caption, svg }));
const linksIn = (html) => [...html.matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)].map(([, to, words]) => `${text(words)} -> ${to}`);

test('in a workflow in stages, the overview links each stage to its diagram, a box for another stage links to that stage\'s diagram, and each stage diagram says which stage it is and links back to the overview', () => {
  const [stages, checks, pricing] = ['stages', 'stage-checks', 'stage-pricing'].map((id) => `#flow.order.submit.${id}`);
  const all = `All stages -> ${stages}`;
  assert.deepStrictEqual(drawings(page('tasks/feat.order.submit.html', staged.root)).map((d) => [d.anchor, d.kind, d.id, text(d.caption), [...linksIn(d.caption), ...linksIn(d.svg)]]), [
    ['', 'diagram', 'flow.order.submit.stages', 'Flowchart The stages. Click a stage to open its diagram.', [`Stage 1: Check the order -> ${checks}`, `Stage 2: Price the order -> ${pricing}`]],
    ['flow.order.submit.stage-checks', 'diagram', '', 'Flowchart Stage 1 of 2: Check the order · All stages', [all, `Continues in stage 2: Price the order -> ${pricing}`]],
    ['', 'diagram route', '', 'Flowchart Stage 1 of 2: Check the order · All stages', [all, `Continues in stage 2: Price the order -> ${pricing}`]],
    ['', 'diagram route', '', 'Flowchart Stage 1 of 2: Check the order · All stages', [all]],
    ['flow.order.submit.stage-pricing', 'diagram', '', 'Flowchart Stage 2 of 2: Price the order · All stages', [all, `From stage 1: Check the order -> ${checks}`]],
    ['', 'diagram route', '', 'Flowchart Stage 2 of 2: Price the order · All stages', [all, `From stage 1: Check the order -> ${checks}`]],
  ]);
});

test('each diagram\'s caption names the kind it is drawn as, with how to read that kind, and a chosen kind its steps do not fit yet is named a flowchart', () => {
  const tags = (rel, root) => drawings(page(rel, root)).map((d) => d.caption.match(/<span class="kind-tag" title="[^"]+">([^<]+)<\/span>/)[1]);
  assert.deepStrictEqual([
    tags('tasks/feat.order.submit.html', built.root),
    tags('tasks/feat.order.submit.html', kinds.root),
    tags('tasks/feat.supplier.approve.html', kinds.root),
    tags('tasks/feat.supplier.register.html', kinds.root),
  ], [
    ['Flowchart', 'Flowchart', 'Flowchart'],
    ['Flowchart'],
    ['Swimlane', 'Swimlane', 'Swimlane', 'Swimlane'],
    ['Sequence'],
  ]);
  const [overview] = drawings(page('tasks/feat.supplier.approve.html', kinds.root));
  assert.strictEqual(text(overview.caption), 'Swimlane The stages. Click a stage to open its diagram.');
  const hint = (rel, root) => drawings(page(rel, root))[0].caption.match(/<span class="kind-tag" title="([^"]+)">/)[1];
  assert.deepStrictEqual([hint('tasks/feat.order.submit.html', built.root), hint('tasks/feat.supplier.approve.html', kinds.root), hint('tasks/feat.supplier.register.html', kinds.root)], [
    'Follow the arrows from the start: each box is a step, and at each check the way splits by the answer.',
    'Each column is a person, team, or system, and each step sits in the column of whoever does it. A darker arrow passes the work to another column.',
    'Each line down the page is a person or system. Read the rows from top to bottom: an arrow from one line to another is a message between them.',
  ]);
});

test('a second workflow, for a start no person chooses, shows on its task chapter under its own heading, with its own settings under that heading after its steps, and adds no entry to the A to Z list', () => {
  const chapter = page('tasks/feat.supplier.suspend.html', staged.root);
  const workflows = /<h2 id="(flow\.[^"]+)"[^>]*>([^<]*)<\/h2><figure class="diagram">[\s\S]*?<ol class="steps">([\s\S]*?)<\/ol>(?:<p class="(?:doubt|meta)">.*?<\/p>)*<h3 id="\1\.settings"[^>]*>([^<]*)<\/h3>([\s\S]*?)(?=\n|$)/g;
  const perOrganisation = 'This task does not run the same way everywhere. It depends on the settings below, and whoever looks after them can tell you how yours are set.';
  const setting = (name) => `${name} Set by each organisation Each organisation sets its own. Whoever looks after the settings can tell you yours.`;
  assert.deepStrictEqual([...chapter.matchAll(workflows)].map(([, id, title, steps, panel, settings]) => [id, title, panel, text(settings), text(steps)]), [
    ['flow.supplier.suspend', 'How it goes: Suspend a supplier', 'Settings that change this task', `${perOrganisation} ${setting('Days of notice before a suspension')}`, 'An administrator suspends the supplier and records why The supplier is suspended'],
    ['flow.supplier.lapse', 'How it goes: When a supplier\'s papers lapse', 'Settings that change this task', `${perOrganisation} ${setting('Days of grace after papers lapse')}`, 'Each night, the system suspends a supplier whose papers have lapsed The supplier is suspended'],
  ]);
  const az = page('a-to-z.html', staged.root);
  assert.deepStrictEqual([az.match(/tasks\/feat\.supplier\.suspend\.html/g).length, /papers lapse/.test(az)], [1, false]);
});

test('a task chapter says who does the task right under its summary, and its crumbs name the capability only when the area page heads its tasks by capability, linked to that heading', () => {
  const opening = (rel, root) => {
    const html = column(page(rel, root));
    return [linksIn((html.match(/<p class="crumbs">([\s\S]*?)<\/p>/) || ['', ''])[1]), text(html.match(/<p class="lead">[^<]*<\/p>(<p class="meta">Who: [^<]*<\/p>)?/)[1] || '')];
  };
  assert.deepStrictEqual(opening('tasks/feat.order.submit.html', built.root), [
    ['Process Purchase Orders -> ../areas/domain.procurement.html#cap.purchase-orders'],
    'Who: supplier',
  ]);
  assert.deepStrictEqual(opening('tasks/feat.purchasing.raise-order.html', alongTheWay.root), [[], '']);
});

test('a task chapter links each failure it can end in under "Messages you may see"', () => {
  assert.match(page('tasks/feat.order.submit.html'), /<h2 id="messages" data-records="outcome\.order\.rejected">Messages you may see<\/h2><dl class="qa"><dt><a href="\.\.\/messages\/domain\.procurement\.html#outcome\.order\.rejected">Order refused<\/a><\/dt>/);
});

test('an outcome that is not a failure is listed as a message, on its task chapter, its messages page, and in search, only when it has a message', () => {
  const dir = copy();
  edit(dir, '.feature-map/outcomes/outcome.order.pending-approval.json', (o) => void (o.message = 'Order {order reference} waits for approval.'));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const listed = (root) => {
    const index = fs.readFileSync(path.join(root, 'search-index.js'), 'utf8');
    const task = page('tasks/feat.order.submit.html', root);
    return {
      step: task.includes('<a href="../messages/domain.procurement.html#outcome.order.pending-approval">The order waits for approval</a>'),
      task: task.match(/<h2 id="messages" data-records="([^"]*)">/)[1],
      messages: [...page('messages/domain.procurement.html', root).matchAll(/<section class="entry"><h2 id="([^"]*)"/g)].map(([, id]) => id),
      search: JSON.parse(index.slice(index.indexOf('=') + 1).replace(/;\s*$/, '')).filter((row) => row[1] === 'm').map((row) => row.slice(0, 4)),
    };
  };
  const REJECTED = ['Order {order reference} cannot be submitted.', 'm', 'Procurement', 'messages/domain.procurement.html#outcome.order.rejected'];
  assert.deepStrictEqual(listed(built.root), { step: false, task: 'outcome.order.rejected', messages: ['outcome.order.rejected'], search: [REJECTED] });
  assert.deepStrictEqual(listed(path.join(dir, '.feature-map/manual')), {
    step: true,
    task: 'outcome.order.rejected outcome.order.pending-approval',
    messages: ['outcome.order.rejected', 'outcome.order.pending-approval'],
    search: [REJECTED, ['Order {order reference} waits for approval.', 'm', 'Procurement', 'messages/domain.procurement.html#outcome.order.pending-approval']],
  });
  const entry = page('messages/domain.procurement.html', path.join(dir, '.feature-map/manual')).split('<section class="entry">').find((s) => s.includes('id="outcome.order.pending-approval"'));
  assert.doesNotMatch(entry, /What to do/, 'a message that is not a failure and has no next step asks the reader to do nothing');
});

test('a task with no workflow says its steps are not yet described, whether it starts on screen or not', () => {
  for (const root of [built.root, outgrown.root]) assert.match(page('tasks/feat.supplier.register.html', root), /<h2 id="how-it-goes" data-records="feat\.supplier\.register">How it goes<\/h2><p><span class="not-yet">Not yet described<\/span><\/p>/, root);
});

test('a task with no area is found under "No area yet", and so are the rules and messages only it reaches', () => {
  const dir = copy();
  edit(dir, '.feature-map/features/feat.order.submit.json', (f) => ({ ...f, classification: { ...f.classification, domain: undefined } }));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const root = path.join(dir, '.feature-map/manual');
  const index = fs.readFileSync(path.join(root, 'search-index.js'), 'utf8');
  const rows = JSON.parse(index.slice(index.indexOf('=') + 1).replace(/;\s*$/, ''));
  assert.deepStrictEqual(rows.filter((row) => row[2] === 'No area yet').map((row) => row.slice(0, 4)), [
    ['Submit Purchase Order', 't', 'No area yet', 'tasks/feat.order.submit.html'],
    ['Order {order reference} cannot be submitted.', 'm', 'No area yet','tasks/feat.order.submit.html#messages'],
    ['Large orders need approval', 'r', 'No area yet', 'tasks/feat.order.submit.html#rules'],
  ]);
  assert.deepStrictEqual(manualLinkProblems(root), []);
});

test('only the developer copy says that a rule is only shown on screen and left unchecked', () => {
  const dir = copy();
  edit(dir, '.feature-map/rules/rule.supplier.active.json', (d) => ({ ...d, enforcement: 'display' }));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const rule = fs.readFileSync(path.join(dir, '.feature-map/manual/rules/domain.procurement.html'), 'utf8').match(/<section class="entry"><h2 id="rule\.supplier\.active"[\s\S]*?<\/section>/)[0];
  assert.strictEqual(text(rule), 'Supplier must be active Only a supplier whose status is active may submit orders or be suspended. Applies to: Submit Purchase Order');
  assert.match(text(page('rules/domain.procurement.html', developerBuild(dir))), /Supplier must be active Only a supplier whose status is active may submit orders or be suspended\. The screen shows this, and the system does not check it\./);
});

test('the front page draws each person, area, task, and outside system once, each area and task linked to its page, and says the same in words, with who does each task, how it ends, and what it leads to', () => {
  const html = column(page('index.html'));
  const [picture, words] = [html.slice(html.indexOf('<section class="stage"'), html.indexOf('<section class="words"')), html.slice(html.indexOf('<section class="words"'), html.indexOf('<section class="notes"'))];
  const drawn = (selector) => [...picture.matchAll(new RegExp(`<(?:div|button)[^>]* class="${selector}"[^>]*>`, 'g'))].map(([tag]) => tag.match(/ (?:data-id|id)="([^"]+)"/)[1]);
  const areas = ['domain.procurement', 'domain.supplier-management'];
  const tasks = ['feat.order.expire-stale', 'feat.order.submit', 'feat.supplier.approve', 'feat.supplier.register', 'feat.supplier.suspend'];
  assert.deepStrictEqual(['person', 'system', 'zone', 'task'].map(drawn), [['person-1', 'person-2', 'person-3'], ['system-1'], areas, tasks]);
  const covers = [...picture.matchAll(/<a class="cover" data-go="([^"]+)" href="([^"]+)"/g)].map(([, id, to]) => [id, to]).sort();
  assert.deepStrictEqual(covers, [...areas.map((id) => [id, `areas/${id}.html`]), ...tasks.map((id) => [id, `tasks/${id}.html`])]);
  assert.match(picture, /<button type="button" class="system"[^>]*data-areas="domain\.procurement"[^>]*title="Runs the expiry of stale draft orders\."/);
  const submit = picture.match(/<div class="inside detail"[^>]*><strong class="title">Submit Purchase Order<\/strong>([\s\S]*?)<a class="full" href="([^"]+)"/);
  assert.deepStrictEqual([text(submit[1]), submit[2]], [
    'A supplier submits an order. Large orders wait for approval. How it starts A supplier submits an order in the Supplier Desk Approve Supplier The approved supplier How it can end Order submitted 1 way it can be refused or fail What comes next Nothing is recorded after this task.',
    'tasks/feat.order.submit.html',
  ]);
  assert.strictEqual(text(words.slice(words.indexOf('<section class="in-areas"'))).replace(/ \./g, '.'), [
    'Procurement Placing purchase orders with suppliers and keeping the order book tidy. 2 tasks Works with: Job scheduler.',
    'Expire Stale Orders Draft orders that nobody has touched for a month are expired automatically. Who: scheduler.',
    'Submit Purchase Order A supplier submits an order. Large orders wait for approval. Who: supplier. Ends well as: Order submitted. Can also end: in 1 refusal or failure.',
    'Supplier Management Bringing suppliers onto the platform and controlling whether they may trade. 3 tasks',
    'Approve Supplier Staff approve a pending supplier, who may then trade. Who: administrator. Leads to: Submit Purchase Order.',
    'Register Supplier A company applies to become a supplier. The application waits for approval. Who: supplier.',
    'Suspend Supplier Staff stop an active supplier from trading and record why. Who: administrator.',
  ].join(' '));
});

const ARROWS = {
  'link main': 'handover on the main route',
  link: 'handover',
  'link opens': 'makes possible',
};
const arrowsBetweenAreas = (root) => [...page('index.html', root).match(/<svg class="far"[^>]*>([\s\S]*?)<\/svg>/)[1].matchAll(/<path class="(link[^"]*)"/g)].map(([, kind]) => ARROWS[kind]);
const builtFrom = (change, ...args) => {
  const dir = copy();
  change(dir);
  const r = fmap(dir, 'manual', ...args);
  assert.strictEqual(r.code, 0, r.out);
  return path.join(dir, '.feature-map/manual');
};
const SUBMIT = '.feature-map/features/feat.order.submit.json';
const MANIFEST = '.feature-map/manifest.json';

test('the front picture tells apart a handover on the main route, even when the route starts at a task that is gone, any other handover, and a task that only makes another possible', () => {
  const route = (order) => (dir) => edit(dir, MANIFEST, (m) => void (m.main_route.order = order));
  const enables = (dir) => edit(dir, '.feature-map/relationships/rel.supplier-approved.triggers.order-submit.json', (r) => {
    r.type = 'enables';
    delete r.carries;
    delete r.tests;
  });
  assert.deepStrictEqual([built.root, ...[
    route(['domain.procurement', 'domain.supplier-management']),
    route(['feat.gone', 'feat.supplier.approve', 'feat.order.submit']),
    enables,
  ].map((change) => builtFrom(change))].map(arrowsBetweenAreas), [['handover on the main route'], ['handover'], ['handover on the main route'], ['makes possible']]);
});

test('the front picture draws an actor once however its name is capitalised, and as an outside system, joined to the areas of its tasks, when the product works with it', () => {
  const root = builtFrom((dir) => {
    edit(dir, SUBMIT, (f) => void (f.actors = ['Supplier', 'Job Scheduler']));
    edit(dir, MANIFEST, (m) => void (m.product.works_with = ['Job scheduler']));
  });
  const html = page('index.html', root);
  const named = (kind) => [...html.matchAll(new RegExp(`<button type="button" class="${kind}"[^>]*>([\\s\\S]*?)</button>`, 'g'))].map(([tag, words]) => [text(words), [...tag.matchAll(/<i style="[^"]*" title="([^"]+)"/g)].map(([, area]) => area)]);
  assert.deepStrictEqual([named('person'), named('system')], [
    [['Scheduler', ['Procurement']], ['Supplier', ['Procurement', 'Supplier Management']], ['Administrator', ['Supplier Management']]],
    [['Job scheduler', ['Procurement']]],
  ]);
});

test('a map whose tasks name a removed area still builds its front page, without those tasks', () => {
  const root = builtFrom((dir) => edit(dir, '.feature-map/domains/domain.procurement.json', (d) => void (d.lifecycle = { status: 'removed' })));
  const html = page('index.html', root);
  assert.deepStrictEqual([...html.matchAll(/<div class="(?:zone|task)" data-id="([^"]+)"/g)].map(([, id]) => id), ['domain.supplier-management', 'feat.supplier.approve', 'feat.supplier.register', 'feat.supplier.suspend']);
});

test('in a setup build, the front picture starts and ends a task only as the setup\'s settings allow', () => {
  const file = path.join(tmp(), 'southwind.json');
  fs.writeFileSync(file, JSON.stringify({ setup: 'Southwind Council', settings_read_on: '2026-12-01', settings: [{ workflow: 'flow.order.submit', setting: 'ordering', value: 'off' }] }));
  const root = builtFrom((dir) => edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    w.settings = [ORDERING];
    w.triggers = [{ type: 'api_call', description: 'A supplier orders here', only_when: { ordering: 'on' } }, { type: 'api_call', description: 'Staff enter the order', only_when: { ordering: 'off' } }];
    w.transitions.find((t) => t.to === 'refused-supplier').only_when = { ordering: 'on' };
    w.transitions.find((t) => t.to === 'refused-empty').only_when = { ordering: 'on' };
  }), '--setup', file);
  const [, detail] = page('index.html', root).match(/<strong class="title">Submit Purchase Order<\/strong>([\s\S]*?)<a class="full"/);
  assert.match(text(detail), /How it starts Staff enter the order Approve Supplier The approved supplier How it can end Order submitted What comes next/);
});

test('a manual of a product with no area yet has a front page with no picture, and the words "Not yet described"', () => {
  const dir = tmp();
  for (const command of [['init', '--name', 'Demo Product'], ['manual']]) assert.strictEqual(fmap(dir, ...command).code, 0);
  const html = column(page('index.html', path.join(dir, '.feature-map/manual')));
  assert.ok(!html.includes('class="stage"') && !html.includes('class="choices"'));
  assert.match(html, /<\/div><p><span class="not-yet">Not yet described<\/span><\/p><\/section>/);
});

test('each area page and task page shows where it sits in the product, and zooms out to its own place on the front page', () => {
  const strip = (rel) => {
    const [, html] = page(rel).match(/<nav class="zoom-strip"[^>]*>([\s\S]*?)<\/nav>/);
    return [...html.matchAll(/href="([^"]+)"[^>]*?( aria-current="true")?>([^<]*)</g)].map(([, to, here, words]) => [to, words, !!here]);
  };
  const bars = [['../index.html#domain.procurement', 'Procurement', true], ['../index.html#domain.supplier-management', '', false]];
  assert.deepStrictEqual(strip('tasks/feat.order.submit.html'), [['../index.html#feat.order.submit', '&minus; Zoom out', false], ...bars]);
  assert.deepStrictEqual(strip('areas/domain.procurement.html'), [['../index.html#domain.procurement', '&minus; Zoom out', false], ...bars]);
});

test('an area has its rules, and its messages with what to do before when they happen', () => {
  const rules = page('rules/domain.procurement.html');
  assert.deepStrictEqual([...rules.matchAll(/<h2 id="([^"]+)"/g)].map(([, id]) => id), ['rule.order.stale-expiry', 'rule.supplier.active', 'rule.order.approval-threshold']);
  assert.match(text(rules), /Large orders need approval An order whose total is above the approval threshold waits for approval instead of being submitted\. The system checks this\. Except: An order of exactly the threshold amount is submitted without approval\. Known problem: An order of exactly 10 000 reaches the supplier without a procurement manager's approval\. Few orders hit the threshold exactly\. Applies to: Submit Purchase Order/);
  assert.strictEqual(text(page('messages/domain.procurement.html').match(/<section class="entry">([\s\S]*?)<\/section>/)[1]), 'Order refused What you see: “Order order reference cannot be submitted.” What it means: The order is not accepted. What to do: Ask an administrator to reactivate the supplier, or add at least one line to the order, then submit it again. When it happens: Submit Purchase Order : at “Is the supplier active?”, the answer is “No” Submit Purchase Order : at “Does the order have at least one line?”, the answer is “No”');
});

const taskCards = (html) => [...column(html).matchAll(/<a class="card" href="([^"]*tasks\/[^"]+)"><strong>([^<]*)<\/strong><span>([^<]*)<\/span><\/a>/g)].map(([, to, name, words]) => `${name}: ${words} -> ${to}`);

test('an area page heads its tasks by capability only when a capability holds two or more of them, shows each task as a card, and closes with cards for its rules and its messages', () => {
  const procurement = page('areas/domain.procurement.html');
  assert.deepStrictEqual(headings(procurement), ['Process Purchase Orders', 'Work arrives from', 'Rules and messages']);
  assert.deepStrictEqual(taskCards(procurement), [
    'Expire Stale Orders: Draft orders that nobody has touched for a month are expired automatically. -> ../tasks/feat.order.expire-stale.html',
    'Submit Purchase Order: A supplier submits an order. -> ../tasks/feat.order.submit.html',
  ]);
  const purchasing = page('areas/domain.purchasing.html', alongTheWay.root);
  assert.deepStrictEqual(headings(purchasing), ['Tasks', 'Work arrives from', 'Work goes on to', 'Rules and messages']);
  assert.deepStrictEqual(taskCards(purchasing), ['raise order: Staff raise order. -> ../tasks/feat.purchasing.raise-order.html', 'send order: Staff send order. -> ../tasks/feat.purchasing.send-order.html']);
  const closing = (html) => {
    const part = column(html).match(/<h2 id="rules-and-messages"[\s\S]*$/)[0];
    return [text(part), [...part.matchAll(/href="([^"]+)"/g)].map(([, to]) => to)];
  };
  assert.deepStrictEqual([closing(procurement), closing(purchasing)], [
    ['Rules and messages Rules 3 rules Messages and problems 1 message', ['../rules/domain.procurement.html', '../messages/domain.procurement.html']],
    ['Rules and messages Rules 0 rules Messages and problems 0 messages', ['../rules/domain.purchasing.html', '../messages/domain.purchasing.html']],
  ]);
});

const column = (html) => html.match(/<main class="column(?: front)?"[^>]*>([\s\S]*?)<\/main>/)[1];
const headings = (html) => [...column(html).matchAll(/<h2 [^>]*>(.*?)<\/h2>/g)].map(([, h]) => text(h));

test('fmap main-route names each handover the front picture darkens, and each pair of neighbours on the route with no handover between them', () => {
  for (const [route, said] of [
    [['domain.supplier-management', 'domain.procurement'], [
      'The main route runs through the areas Supplier Management, then Procurement. The front picture darkens the handovers along it:',
      '  Approve Supplier to Submit Purchase Order',
    ]],
    [['domain.procurement', 'domain.supplier-management'], [
      'The main route runs through the areas Procurement, then Supplier Management.',
      'No handover runs from Procurement to Supplier Management, so the front picture shows a gap there. If the product passes work on there, record the handover by "Find handovers" in protocols/explore.md, then run `fmap main-route` again. If it does not, choose a route through other areas or tasks.',
    ]],
  ]) {
    const chosen = fmap(copy(), 'main-route', ...route);
    assert.strictEqual(chosen.code, 0, chosen.out);
    assert.deepStrictEqual(chosen.out.trim().split('\n'), said);
  }
});

const handoverList = (html, heading) => {
  const found = html.match(new RegExp(`<h2 id="[^"]+" data-records="([^"]*)">${heading}</h2><ul class="handovers">([\\s\\S]*?)</ul>`));
  return found && [found[1], [...found[2].matchAll(/<li>(.*?)<\/li>/g)].map(([, item]) => text(item))];
};

test('an area page shows the work that arrives from and goes on to other areas, naming what passes', () => {
  const HANDOVER = 'rel.supplier-approved.triggers.order-submit';
  assert.deepStrictEqual(['Work arrives from', 'Work goes on to'].map((h) => handoverList(page('areas/domain.procurement.html'), h)), [
    [HANDOVER, ['The approved supplier, from Approve Supplier in Supplier Management , to Submit Purchase Order']],
    null,
  ]);
  assert.deepStrictEqual(['Work arrives from', 'Work goes on to'].map((h) => handoverList(page('areas/domain.supplier-management.html'), h)), [
    null,
    [HANDOVER, ['The approved supplier, from Approve Supplier , to Submit Purchase Order in Procurement']],
  ]);
});

test('a task page shows "Before this" and "What comes next" only where the task has a handover', () => {
  const HANDOVER = 'rel.supplier-approved.triggers.order-submit';
  const tasks = pages().filter((p) => p.startsWith('tasks/'));
  const shown = (heading) => Object.fromEntries(tasks.map((p) => [p, handoverList(page(p), heading)]).filter(([, list]) => list));
  assert.deepStrictEqual([shown('Before this'), shown('What comes next')], [
    { 'tasks/feat.order.submit.html': [HANDOVER, ['The approved supplier comes from Approve Supplier , in Supplier Management.']] },
    { 'tasks/feat.supplier.approve.html': [HANDOVER, ['The approved supplier goes on to Submit Purchase Order , in Procurement.']] },
  ]);
});

test('a failure, on its messages page and its task chapter, shows its message and next step, "Nothing tells you" when nothing shows, and "Not yet described" for one still to fill', () => {
  const REJECTED = '.feature-map/outcomes/outcome.order.rejected.json';
  const silent = () => builtFrom((dir) => edit(dir, REJECTED, (o) => void Object.assign(o, { shown: false, message: undefined })));
  const migrated = () => {
    const dir = tmp();
    fs.cpSync(OLD_MAP, path.join(dir, '.feature-map'), { recursive: true });
    for (const command of ['migrate', 'manual']) assert.strictEqual(fmap(dir, command).code, 0, command);
    return path.join(dir, '.feature-map/manual');
  };
  const MESSAGES = 'messages/domain.procurement.html';
  const NEXT = 'Ask an administrator to reactivate the supplier, or add at least one line to the order, then submit it again.';
  for (const [root, at, seen, todo] of [
    [silent, MESSAGES, 'Nothing tells you', NEXT],
    [migrated, MESSAGES, 'Not yet described', 'Not yet described'],
    [() => built.root, 'tasks/feat.order.submit.html', '“Order order reference cannot be submitted.”', NEXT],
  ]) {
    const html = page(at, root());
    assert.deepStrictEqual([/<strong>What you see:<\/strong> (.*?)<\/p>/, /<strong>What to do:<\/strong> (.*?)<\/p>/].map((re) => text(html.match(re)[1])), [seen, todo], `${root.name} ${at}`);
  }
});

test('a message shows each part that changes in italics without its braces', () => {
  const seen = (rel) => page(rel).match(/<strong>What you see:<\/strong> (.*?)<\/p>/)[1];
  assert.deepStrictEqual(['messages/domain.procurement.html', 'tasks/feat.order.submit.html'].map(seen), Array(2).fill('“Order <var>order reference</var> cannot be submitted.”'));
  assert.deepStrictEqual(pages().filter((p) => /[{}]/.test(text(page(p)))), []);
});

test('a messages page says once what the italics mean, and only when one of its messages has a part that changes', () => {
  const ITALICS = 'In a message, the words in italics change from case to case, such as a name or a reason.';
  assert.deepStrictEqual(['messages/domain.procurement.html', 'messages/domain.supplier-management.html'].map((rel) => text(page(rel)).split(ITALICS).length - 1), [1, 0]);
});

test('the answers under "When it happens" are in quotes, not italics', () => {
  const whenLists = pages().filter((p) => p.startsWith('messages/')).flatMap((p) => [...page(p).matchAll(/<strong>When it happens:<\/strong><\/p><ul>([\s\S]*?)<\/ul>/g)].map(([, ul]) => ul));
  assert.deepStrictEqual(whenLists.flatMap((ul) => ul.match(/<(em|i|cite|dfn)\b[^>]*>/g) || []), []);
  assert.ok(whenLists.some((ul) => ul.includes('the answer is “No”')));
});

test('every page is stamped with the release, the source commit, the build date, and a link to how sure the manual is when the home page says it, in its footer only', () => {
  const stamp = (p) => `<p class="stamp">Unreleased, no release yet · Source commit <code>${built.base.slice(0, 7)}</code> · Built ${built.date} · <a href="${'../'.repeat(p.split('/').length - 1)}index.html#how-sure">How sure this manual is</a></p>`;
  for (const p of pages()) assert.deepStrictEqual([page(p).includes(`<footer class="footer">${stamp(p)}</footer>`), page(p).split('class="stamp"').length], [true, 2], p);
  assert.deepStrictEqual(pages(alongTheWay.root).filter((p) => page(p, alongTheWay.root).includes('How sure this manual is')), [], 'a manual that says no mark has neither the section nor the link');
});

test('a mark that every task, rule, message, business area, or module in the manual carries shows once, on the home page under "How sure this manual is", and modules whose marks differ each carry their own where they are listed', () => {
  const [, records, section] = column(page('index.html')).match(/<h2 id="how-sure" data-records="([^"]*)">([\s\S]*?)(?=<h2|\n)/);
  assert.deepStrictEqual([records, text(section)], ['product.supplier-platform', 'How sure this manual is Read from the code Nobody has seen this work in the product yet. This holds for every task and rule in this manual. Assumed This is worked out from what is around it, and nobody has checked it yet. This holds for every business area in this manual.']);
  const marked = (root) => pages(root).filter((p) => /Nobody has seen this work|worked out from what is around it/.test(page(p, root)));
  assert.deepStrictEqual(marked(), ['about.html', 'index.html']);
  const dir = copy();
  for (const m of ['administration-portal', 'supplier-desk']) edit(dir, `.feature-map/modules/module.${m}.json`, (d) => void (d.knowledge.assessment = 'inferred'));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const root = path.join(dir, '.feature-map/manual');
  assert.match(howSure(root), new RegExp(`${ASSUMED_WORDS} This holds for every business area and module in this manual\\.`));
  assert.deepStrictEqual(marked(root), ['index.html']);
});

test('the reader copy leaves out what only agents read and security defects, the developer copy shows them all, and neither shows a screen', () => {
  const records = fs.readdirSync(path.join(built.dir, '.feature-map'), { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(built.dir, '.feature-map', f), 'utf8')));
  const agentOnly = records.flatMap((d) => [d.intended && d.intended.statement, d.discrepancy && d.discrepancy.description, d.recommendation, ...((d.knowledge && d.knowledge.limitations) || []), ...((d.observations || []).map((o) => o.recommendation))]).filter(Boolean);
  const screens = records.flatMap((d) => (d.entry_points || []).map((e) => e.screen)).filter(Boolean);
  const hidden = [...agentOnly, OTHER_ORGS.statement, OTHER_ORGS.impact];
  assert.strictEqual(hidden.length, 17, 'two intended statements, a discrepancy, five recommendations (one on a rule with no open discrepancy, one on an observation with no severity), seven limitations, and a security defect\'s two sentences');
  assert.strictEqual(screens.length, 1, 'the fixture holds a screen');
  const files = filesOf(built.root);
  assert.deepStrictEqual([...hidden, ...screens].filter((t) => files.some((f) => f.includes(t))), []);
  const everywhere = pages(developer.root).map((p) => page(p, developer.root)).join('\n');
  assert.deepStrictEqual(hidden.filter((t) => !everywhere.includes(t)), []);
  assert.deepStrictEqual(screens.filter((t) => filesOf(developer.root).some((f) => f.includes(t))), []);
});

test('a defect shows as a known problem with its impact, and the developer copy marks a security problem and adds the recommendation', () => {
  const known = (root) => text(page('tasks/feat.order.submit.html', root).match(/<h2 id="known-problems" data-records="feat\.order\.submit">([\s\S]*?)(?=<h2|<\/main>)/)[1]);
  assert.strictEqual(known(built.root), 'Known problems Known problem: A supplier suspended after an order is submitted still sees that order. Suspended suppliers see orders they can no longer change.');
  assert.strictEqual(known(developer.root), 'Known problems Known problem: A supplier suspended after an order is submitted still sees that order. Suspended suppliers see orders they can no longer change. Recommendation: Hide submitted orders from suspended suppliers. Known security problem: Changing the order number in the address opens an order of another organisation. Any supplier can read the orders of its competitors. Recommendation: Check that the order belongs to the signed-in organisation.');
});

test('a setting shows who sets it, never a value', () => {
  const rule = page('rules/domain.procurement.html').match(/<section class="entry"><h2 id="rule\.order\.stale-expiry"[\s\S]*?<\/section>/)[0];
  assert.match(text(rule), /^Abandoned drafts expire A draft order that is more than 30 days old is expired\. The system checks this\. Days before a draft expires: Set by each organisation /);
  assert.deepStrictEqual([...rule.matchAll(/<p class="setting">(.*?)<\/p>/g)].map(([, p]) => text(p)), ['Days before a draft expires: Set by each organisation']);
});

test('the developer copy says on every page, in its folder name, and in its zip name that it holds security problems', () => {
  const warning = '<p class="warning">Developer copy: it holds security problems. Do not send it outside the team.</p>';
  for (const p of pages(developer.root)) assert.deepStrictEqual([page(p, developer.root).includes(`</header>\n${warning}\n<div class="layout`), page(p, developer.root).split(warning).length], [true, 2], `${p} has its warning once, in a strip under the masthead`);
  assert.deepStrictEqual(pages().filter((p) => page(p).includes('Developer copy')), [], 'the reader copy carries no warning');
  assert.deepStrictEqual(fs.readdirSync(path.join(built.dir, '.feature-map')).filter((f) => f.includes('manual')).sort(), ['manual', `manual-${DEVELOPER}`, `supplier-platform-manual-unreleased-${DEVELOPER}.zip`]);
  assert.ok(fs.readFileSync(path.join(built.dir, '.feature-map/.gitignore'), 'utf8').split('\n').includes('manual-*/'), 'a map whose .gitignore predates the developer copy now ignores it');
  const where = tmp();
  const r = fmap(built.dir, 'manual', '--developer', '--out', path.join(where, 'review'));
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(fs.readdirSync(where), [`review-${DEVELOPER}`]);
});

const MARKED = 'rule.supplier.active';
const MID_ORDER = 'A supplier suspended mid-order';
test('a page marks only the doubt in each part: the words of the record\'s assessment, and each part it lists as not seen working unless its assessment already says nobody has seen it work', () => {
  const marks = (part) => [...part.matchAll(/<p class="doubt"><strong>(.*?)<\/strong> (.*?)<\/p>/g)].map(([, word, note]) => `${word}: ${note}`);
  const id = MARKED.replace(/\./g, '\\.');
  const READ = 'Read from the code: Nobody has seen this work in the product yet.';
  const ASSUMED = 'Assumed: This is worked out from what is around it, and nobody has checked it yet.';
  const unseen = `Not seen working: ${MID_ORDER}`;
  for (const [assessment, parts, expected] of [
    ['runtime_verified', [MID_ORDER], [unseen]],
    ['test_supported', [MID_ORDER], [unseen]],
    ['code_supported', [MID_ORDER], [READ]],
    ['inferred', [MID_ORDER], [ASSUMED]],
    ['discovered', [], [ASSUMED]],
    ['unknown', [MID_ORDER], [ASSUMED]],
    ['contradicted', ['Whether a suspended supplier may finish an order'], ['Not settled: What the product does here is in doubt, and the team is looking into it.', 'Not seen working: Whether a suspended supplier may finish an order']],
  ]) {
    const dir = copy();
    for (const other of ['rule.order.approval-threshold', 'rule.order.stale-expiry']) edit(dir, `.feature-map/rules/${other}.json`, (r) => void (r.knowledge.assessment = 'runtime_verified'));
    edit(dir, `.feature-map/rules/${MARKED}.json`, (r) => void Object.assign(r, { knowledge: { ...r.knowledge, assessment }, not_seen_working: parts }));
    const r = fmap(dir, 'manual');
    assert.strictEqual(r.code, 0, r.out);
    const at = (rel) => fs.readFileSync(path.join(dir, '.feature-map/manual', rel), 'utf8');
    assert.deepStrictEqual(marks(at('rules/domain.procurement.html').match(new RegExp(`id="${id}"[\\s\\S]*?(?=</section>)`))[0]), expected, `${assessment}: the rule's entry`);
    assert.deepStrictEqual(marks(at('tasks/feat.order.submit.html').match(new RegExp(`${id}">[^<]*</a></dt><dd>[\\s\\S]*?</dd>`))[0]), expected, `${assessment}: the task's rules part`);
  }
});

test('a task page prints a part not seen working once in each list, without a closing full stop, and a part a list\'s entries share after them, with what it applies to, and drops the parts of a record whose assessment, or for a message its workflow\'s, says nobody has seen it work', () => {
  const parts = (root) => [...page('tasks/feat.order.submit.html', root).matchAll(/<p class="doubt"><strong>Not seen working<\/strong> (.*?)<\/p>/g)].map(([, part]) => part);
  const dir = copy();
  const seen = (d) => void (d.knowledge.assessment = 'test_supported');
  edit(dir, '.feature-map/features/feat.order.submit.json', (f) => void (seen(f), f.not_seen_working = [`${FLOW_PART}.`]));
  edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (seen(w), w.not_seen_working = [FLOW_PART]));
  for (const rule of ['rule.supplier.active', 'rule.order.approval-threshold']) edit(dir, `.feature-map/rules/${rule}.json`, (r) => void (seen(r), r.not_seen_working = [SHARED_PART]));
  edit(dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => void (o.not_seen_working = [SHARED_PART]));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual([parts(path.join(dir, '.feature-map/manual')), parts(built.root)], [[FLOW_PART, `${SHARED_PART} · Applies to: Supplier must be active; Large orders need approval`, SHARED_PART], []]);
});

const NOTE = 'No test covers this.';
const OWN_NOTE = 'Only the server check was read.';
const READ_WORDS = 'Read from the code Nobody has seen this work in the product yet.';
const ASSUMED_WORDS = 'Assumed This is worked out from what is around it, and nobody has checked it yet.';
const marksIn = (html) => [...html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map(([, p]) => text(p));
const marksAfterSteps = (html) => marksIn(html.match(/<ol class="steps"[^>]*>[\s\S]*<\/ol>((?:<p class="(?:doubt|meta)">.*?<\/p>)*)/)[1]);
const titleMarks = (html) => marksIn(column(html).match(/<p class="lead">[^<]*<\/p>(?:<p class="meta">Who: [^<]*<\/p>)?((?:<p class="(?:doubt|meta)">.*?<\/p>)*)/)[1]);
const howSure = (root) => text(column(page('index.html', root)).match(/<h2 id="how-sure"[\s\S]*?(?=<h2|\n)/)[0]);
const shared = {};
const mixed = {};
before(() => {
  shared.dir = copy();
  const known = (d) => void (d.knowledge = { ...d.knowledge, assessment: 'code_supported', limitations: [NOTE] });
  for (const rule of ['rule.supplier.active', 'rule.order.approval-threshold', 'rule.order.stale-expiry']) edit(shared.dir, `.feature-map/rules/${rule}.json`, known);
  edit(shared.dir, '.feature-map/rules/rule.order.approval-threshold.json', (r) => void r.knowledge.limitations.push(OWN_NOTE));
  edit(shared.dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.knowledge.assessment = 'test_supported'));
  edit(shared.dir, '.feature-map/outcomes/outcome.order.rejected.json', known);
  edit(shared.dir, '.feature-map/outcomes/outcome.order.pending-approval.json', (o) => void (known(o), o.message = 'Order {order reference} waits for approval.'));
  edit(shared.dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (w.knowledge.assessment = 'inferred'));
  write(shared.dir, '.feature-map/capabilities/cap.supplier-onboarding.json', { schema_version: SCHEMA_VERSION, id: 'cap.supplier-onboarding', kind: 'capability', name: 'Onboard Suppliers', summary: 'Take a new supplier in.', domain: 'domain.supplier-management', knowledge: { coverage: 'partial', assessment: 'inferred' } });
  edit(shared.dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.classification.capability = 'cap.supplier-onboarding'));
  const r = fmap(shared.dir, 'manual', '--developer');
  assert.strictEqual(r.code, 0, r.out);
  shared.root = path.join(shared.dir, `.feature-map/manual-${DEVELOPER}`);

  mixed.dir = copy();
  edit(mixed.dir, '.feature-map/features/feat.supplier.approve.json', (f) => void (f.knowledge.assessment = 'runtime_verified'));
  const m = fmap(mixed.dir, 'manual');
  assert.strictEqual(m.code, 0, m.out);
  mixed.root = path.join(mixed.dir, '.feature-map/manual');
});

test('a mark that every rule, message, or business area carries, an agent\'s note among them, shows once on the home page with the groups it holds for, a mark only a list\'s entries share shows once at the top of that list, and a record keeps its other notes', () => {
  assert.strictEqual(howSure(shared.root), `How sure this manual is ${READ_WORDS} This holds for every message in this manual. ${ASSUMED_WORDS} This holds for every business area in this manual. Agent notes: ${NOTE} This holds for every rule and message in this manual.`);
  const seen = (rel) => {
    const html = column(page(rel, shared.root));
    const words = text(html);
    return [[...html.matchAll(/<div class="shared">([\s\S]*?)<\/div>/g)].map(([, s]) => text(s)), ...[READ_WORDS, ASSUMED_WORDS, NOTE, OWN_NOTE].map((mark) => words.split(mark).length - 1)];
  };
  assert.deepStrictEqual(Object.fromEntries(['index.html', 'rules/domain.procurement.html', 'messages/domain.procurement.html', 'tasks/feat.order.submit.html', 'areas/domain.supplier-management.html', 'rules/domain.supplier-management.html'].map((rel) => [rel, seen(rel)])), {
    'index.html': [[], 1, 1, 1, 0],
    'rules/domain.procurement.html': [[], 2, 0, 0, 1],
    'messages/domain.procurement.html': [[], 0, 0, 0, 0],
    'tasks/feat.order.submit.html': [[`For every rule below: ${READ_WORDS}`], 2, 1, 0, 1],
    'areas/domain.supplier-management.html': [[], 0, 0, 0, 0],
    'rules/domain.supplier-management.html': [[], 1, 0, 0, 0],
  });
});

test('once one record of a group differs from the rest, the home page stops saying that group\'s marks, and that group\'s pages mark each record again', () => {
  assert.strictEqual(howSure(mixed.root), `How sure this manual is ${READ_WORDS} This holds for every rule in this manual. ${ASSUMED_WORDS} This holds for every business area in this manual.`);
  assert.deepStrictEqual(['tasks/feat.order.submit.html', 'tasks/feat.supplier.approve.html'].map((p) => [titleMarks(page(p)), titleMarks(page(p, mixed.root))]), [[[], [READ_WORDS]], [[], []]]);
});

test('a workflow\'s own mark shows after its steps only when it differs from the task\'s mark under the title', () => {
  assert.deepStrictEqual([marksAfterSteps(page('tasks/feat.order.submit.html', mixed.root)), marksAfterSteps(page('tasks/feat.order.submit.html', shared.root))], [
    [],
    [ASSUMED_WORDS, 'Agent notes: Who approves a waiting order, and how, has not been found.'],
  ]);
});

test('every page has a "Report a problem" panel', () => {
  assert.deepStrictEqual(pages().filter((p) => !/<aside class="report"[^>]*><details><summary>Report a problem<\/summary>/.test(page(p))), []);
});

test('every section heading that lists something maps to record ids', () => {
  const headings = (p) => [...column(page(p)).matchAll(/<h([2-6])\b([^>]*)>(.*?)<\/h\1>((?:(?!<h[2-6]\b)[\s\S])*)/g)];
  const unmapped = pages().flatMap((p) => headings(p)
    .filter(([, , attrs, , section]) => !/ data-records="[^"\s]/.test(attrs) && !section.includes('<p>None.</p>'))
    .map(([, , , heading]) => `${p}: ${text(heading)}`));
  assert.deepStrictEqual(unmapped, ['versions/changes-since.html: At a glance'], 'a count of no changes names no record');
});

test('--out writes the manual to another folder, and --zip writes the same files to a zip beside it', () => {
  const dir = copy();
  const where = tmp();
  const out = path.join(where, 'manual');
  const r = fmap(dir, 'manual', '--out', out, '--zip');
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!fs.existsSync(path.join(dir, '.feature-map/manual')), 'nothing goes to .feature-map/manual/');
  const files = new Map(fs.readdirSync(out, { recursive: true }).filter((f) => fs.statSync(path.join(out, f)).isFile()).map((f) => [f.split(path.sep).join('/'), fs.readFileSync(path.join(out, f))]));
  assert.ok(files.has('index.html') && files.has('manual.css'));
  assert.deepStrictEqual(fs.readdirSync(where).sort(), ['manual', 'supplier-platform-manual-unreleased.zip']);
  assert.deepStrictEqual(unzip(path.join(where, 'supplier-platform-manual-unreleased.zip')), files);
});

test('--out refuses a folder that holds other files, and leaves them as they are', () => {
  const dir = copy();
  const where = tmp();
  fs.writeFileSync(path.join(where, 'notes.txt'), 'mine');
  const refused = fmap(dir, 'manual', '--out', where);
  assert.deepStrictEqual([refused.code, fs.readFileSync(path.join(where, 'notes.txt'), 'utf8')], [1, 'mine'], refused.out);
  assert.match(refused.out, /holds files and no manual\. Name a new or empty folder with --out\./);
});

test('--setup-template writes a blank settings file that lists every workflow setting with its kind, allowed values, where its value sits, and what to write', () => {
  const ONE_VALUE = 'The id of one allowed value.';
  const PER_TENDER_TYPE = 'For each tender type, its rows in the order a person sees them: {"<tender type>": ["<row>", ...]}, with [] for a type that has none. A row names a role or a rule, never a person.';
  const TEXT = 'The value as a person sees it in the product, as text, or "" when the setup leaves it empty.';
  const ON_OFF = { on: 'On', off: 'Off' };
  const entry = (workflow, setting, name, kind, set_by, read_from, rest) => ({ workflow, setting, name, kind, set_by, read_from, ...rest, value: null });
  const { about, ...blank } = JSON.parse(fs.readFileSync(ours.template, 'utf8'));
  assert.deepStrictEqual(blank, {
    setup: '',
    settings_read_on: '',
    settings: [
      entry('flow.order.expire', 'expiry', 'Stale orders expire', 'choice', 'organisation', 'Expiry switch', { allowed_values: ON_OFF, value_format: ONE_VALUE }),
      entry('flow.order.submit', 'order-approval', 'Large orders need approval', 'choice', 'organisation', 'Approval switch in the organisation settings', { allowed_values: ON_OFF, value_format: ONE_VALUE }),
      entry('flow.order.submit', 'pricing', 'Where orders are priced', 'choice', 'organisation', 'Pricing column of the organisation table', { allowed_values: { here: 'In Larkfield', elsewhere: 'In another system' }, value_format: ONE_VALUE }),
      entry('flow.order.submit', 'supplier-check', 'Supplier status check', 'choice', 'setup', 'Status check switch', { allowed_values: { checked: 'Checked', unchecked: 'Not checked' }, value_format: ONE_VALUE }),
      entry('flow.order.submit', 'quote', 'A quote comes with the order', 'choice', 'tender', null, { allowed_values: { needed: 'Needed', 'not-needed': 'Not needed' }, value_format: 'For each tender type, the id of the allowed value a new tender of that type starts with: {"<tender type>": "<value id>"}.' }),
      entry('flow.order.submit', 'approval-limit', 'Approval limit', 'value', 'organisation', 'Approval limit parameter', { value_format: TEXT }),
      entry('flow.order.submit', 'documents', 'Documents the supplier sends', 'list', 'organisation', 'Order document types table', { value_format: PER_TENDER_TYPE }),
      entry('flow.order.submit', 'approvers', 'Who approves a large order, in order', 'list', 'organisation', 'Approval chain table', { value_format: PER_TENDER_TYPE }),
      entry('flow.order.submit', 'order-note', 'Note on every order', 'value', 'organisation', 'Order note parameter', { value_format: TEXT }),
      entry('flow.order.submit', 'delivery-days', 'Days the supplier has to deliver', 'value', 'organisation', 'Delivery days parameter', { value_format: TEXT }),
      entry('flow.order.submit', 'approval-reminder', 'Approvers get reminders', 'choice', 'organisation', 'Reminder switch', { allowed_values: ON_OFF, value_format: ONE_VALUE }),
    ],
  });
  assert.match(about, /Leave a value null when you cannot find it: the manual then asks that setting's question and lists it under "Not yet described"\. Keep this file outside the repository, because it names a customer\./);
  assert.strictEqual(ours.blank.trim(), `Wrote a blank settings file for 11 settings to ${ours.template}. Fill it in as its "about" line says, then run fmap manual --setup ${ours.template}.`);
});

test('the setup commands refuse a template inside the repository or over an existing file, and a settings file without the setup\'s name and read date', () => {
  for (const [args, refusal] of [
    [['--setup-template', path.join(ours.dir, 'northwind.json')], /is inside the repository, and a filled settings file names a customer\. Run fmap manual --setup-template <file> with a file outside /],
    [['--setup-template', ours.template], /already exists, and may hold filled settings\. Run fmap manual --setup-template <file> with a new file\./],
    [['--setup', ours.template], /needs the setup's name in setup and the date its settings were read in settings_read_on\. Fill them in, then run fmap manual --setup .+ again\./],
  ]) {
    const r = fmap(ours.dir, 'manual', ...args);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, refusal);
  }
  assert.ok(!fs.existsSync(path.join(ours.dir, 'northwind.json')));
});

const OURS = 'Built for Northwind Council, settings read on 2026-11-30';

test('a setup build stamps every page with the setup and the date its settings were read, and names the setup in its zip', () => {
  for (const p of pages(ours.root)) assert.match(page(p, ours.root), new RegExp(`<footer class="footer"><p class="stamp">[^<]*<code>[^<]*</code> · Built [0-9-]+ · ${OURS} · <a href="(?:\\.\\.\\/)?index\\.html#how-sure">How sure this manual is<\\/a></p></footer>`), p);
  assert.deepStrictEqual(fs.readdirSync(path.join(ours.dir, '.feature-map')).filter((f) => f.endsWith('.zip')), ['supplier-platform-manual-unreleased-northwind-council.zip']);
});

test('a setup build gives no page to a task its setup turns off, by its triggers or by every step it starts at, names it once, on the home page under "Not part of this setup", and leaves its rules off the developer copy\'s "Not reached from any area"', () => {
  assert.strictEqual(section(page('coverage.html', ours.developerRoot), 'unreached'), 'Not reached from any area No area page links to these. A task needs a business area; a rule, a task that applies it; a message, a workflow that ends in it. None.');
  for (const [root, task, name, setup] of [
    [ours.root, 'feat.order.expire-stale', 'Expire Stale Orders', 'Northwind Council'],
    [gated.offRoot, 'feat.order.submit', 'Submit Purchase Order', 'Southwind Council'],
  ]) {
    assert.ok(!pages(root).includes(`tasks/${task}.html`), task);
    assert.deepStrictEqual(manualLinkProblems(root), []);
    assert.deepStrictEqual(pages(root).filter((p) => page(p, root).includes(name)), ['index.html']);
    const home = column(page('index.html', root));
    assert.strictEqual(text(home.match(/<h2 id="not-part-of-this-setup"[\s\S]*?<\/ul>/)[0]), `Not part of this setup ${setup} does not use these tasks. ${name}`);
  }
});

const ourTask = () => page('tasks/feat.order.submit.html', ours.root);

test('a setup build states the settings it read as facts, says once that other setups may work differently, and keeps a tender setting\'s default per tender type in the settings panel', () => {
  const panel = ourTask().match(/<h2 id="flow\.order\.submit\.settings"[\s\S]*?<\/dl>/)[0];
  assert.strictEqual(text(panel), [
    'Settings that change this task',
    'This page shows the task as Northwind Council runs it, with the settings read on 2026-11-30. Other setups may work differently.',
    'Large orders need approval Set by each organisation Off: Every order goes to the supplier at once.',
    'Where orders are priced Set by each organisation Does Larkfield price each order? In Larkfield: Not yet described In another system: Not yet described',
    'Supplier status check Set for the whole system Is the supplier’s status checked before an order is accepted? Checked: Not yet described Not checked: Not yet described',
    'A quote comes with the order Follows from the type of tender Must the supplier attach a quote? Needed: The supplier attaches a quote. A new Request for quotation or Open tender starts this way. Not needed: No quote is asked for.',
    'Approval limit Set by each organisation Shown below, as Northwind Council has it set.',
    'Documents the supplier sends Set by each organisation Shown below, as Northwind Council has it set.',
    'Who approves a large order, in order Set by each organisation Shown below, as Northwind Council has it set.',
    'Note on every order Set by each organisation Shown below, as Northwind Council has it set.',
    'Days the supplier has to deliver Set by each organisation Shown below, as Northwind Council has it set.',
    'Approvers get reminders Set by each organisation Does an approver get a reminder? On: Not yet described Off: Not yet described',
  ].join(' '));
  assert.strictEqual(ourTask().split('Other setups may work differently').length, 2);
  assert.ok(!/The order waits for approval|\[Approval o/.test(ourTask()), 'the route an approval setting of "off" rules out is not drawn or listed, and no tag names the setting');
});

test('a setup build prints a value in its step\'s text, a list inside its step, grouped by tender type, its words for an empty value or list, "Not yet described" for one the file leaves out, and a list no step shows under the drawing', () => {
  const steps = ourTask().slice(ourTask().indexOf('<ol class="steps">'));
  const printed = (after) => text(steps.match(new RegExp(`${after}[\\s\\S]*?<div class="printed">([\\s\\S]*?)</div>`))[1]);
  assert.strictEqual(printed('Is the total above the approval threshold\\?'), 'Approval limit: 25 000 rand');
  assert.strictEqual(printed('Does the order have at least one line\\?'), 'Documents the supplier sends: Request for quotation Quote Tax clearance Open tender The supplier sends no documents.');
  assert.strictEqual(printed('The order total is calculated'), 'Note on every order: No note goes with the order.');
  assert.strictEqual(printed('Is the supplier active\\?'), 'Days the supplier has to deliver: Not yet described');
  const under = ourTask().match(/(?:<\/figure>|<\/p>)<div class="printed under-drawing">([\s\S]*?)<\/div><ol class="steps">/);
  assert.strictEqual(text(under[1]), 'Who approves a large order, in order: Request for quotation Buyer Procurement manager Open tender Bid committee Accounting officer');
});

test('a setting the settings file leaves out, or gives a value the map does not list, keeps its question at "Not sure" with every route, and is listed under "Not yet described" unless the settled answers rule it out', () => {
  const html = ourTask();
  const asked = [...html.matchAll(/<fieldset class="question" data-setting="([^"]+)">[\s\S]*?value="([^"]*)" checked>/g)].map(([, id, value]) => [id, value]);
  assert.deepStrictEqual(asked, [['pricing', ''], ['supplier-check', '']], 'a setting no step or link depends on, such as the quote, gets no question, as its answer cannot change the drawing');
  assert.deepStrictEqual([...html.matchAll(/<figure class="diagram route" data-route="\d+" data-answers="([^"]+)"/g)].map(([, answers]) => JSON.parse(answers.replace(/&quot;/g, '"'))), [
    [{ pricing: 'here', 'supplier-check': 'checked' }],
    [{ pricing: 'here', 'supplier-check': 'unchecked' }],
    [{ pricing: 'elsewhere', 'supplier-check': 'checked' }],
    [{ pricing: 'elsewhere', 'supplier-check': 'unchecked' }],
  ]);
  assert.strictEqual(text(html.match(/<h3 id="flow\.order\.submit\.not-yet-described"[\s\S]*?<\/ul>/)[0]), 'Not yet described These settings were not read for Northwind Council, so this page shows every way they can go. Where orders are priced Supplier status check Days the supplier has to deliver');
  assert.strictEqual(ours.built.split('\n').filter((l) => l.startsWith('Not yet described')).join('\n'), 'Not yet described for Northwind Council: flow.order.submit pricing, flow.order.submit supplier-check, flow.order.submit delivery-days.');
});

test('a setup build\'s "Report a problem" panel carries no value from the settings file', () => {
  const values = OUR_FILE.settings.flatMap((s) => (typeof s.value === 'object' ? [...Object.keys(s.value), ...Object.values(s.value).flat()] : [s.value])).filter(Boolean);
  for (const p of pages(ours.root)) {
    const html = page(p, ours.root);
    const panel = html.match(/<aside class="report"[^>]*>/)[0];
    const parts = [...column(html).matchAll(/<h([1-6])[^>]* data-records="[^"]*"[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, , t]) => text(t));
    assert.deepStrictEqual(values.filter((v) => [panel, ...parts].some((x) => x.includes(v))), [], p);
  }
});
