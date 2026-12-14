'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEMA_VERSION } = require('../lib/store');
const { audit } = require('../lib/schema');
const { spawnSync } = require('child_process');
const { PLACEHOLDER, tmp, read, write, edit, fmap, passes, refuses, copy, repo, rejects, validates, writeComponent, F, E, SUSPENDED, OFFERED, installed } = require('../testing/harness');

test('init creates a valid empty map that keeps the built folders out of Git', () => {
  const dir = tmp();
  assert.strictEqual(fmap(dir, 'init', '--name', 'Demo Product').code, 0);
  assert.strictEqual(read(dir, '.feature-map/manifest.json').product.id, 'product.demo-product');
  assert.strictEqual(fs.readFileSync(path.join(dir, '.feature-map/.gitignore'), 'utf8'), 'manual/\n*-manual-*.zip\nmanual-*/\n');
  assert.deepStrictEqual(read(dir, '.feature-map/drafts/draft.next.json').baseline.reader_text, {}, 'the first draft starts from an empty map');
  assert.strictEqual(fmap(dir, 'validate').code, 0);
  refuses(/manifest\.json already exists\./, dir, 'init', '--name', 'Again');
});

test('a map with no product summary, audience, or strengths warns until fmap summary and fmap about set them', () => {
  const dir = tmp();
  fmap(dir, 'init', '--name', 'Demo Product');
  const warned = fmap(dir, 'validate');
  assert.deepStrictEqual([warned.code, warned.out.split('\n').filter((l) => l.startsWith('WARNING'))], [0, [
    'WARNING .feature-map/manifest.json: product.summary: is empty, so the manual\'s home page opens with a blank line. Write one or two sentences on what the product does for its business, in the words of the product\'s users, and run fmap summary "<text>".',
    'WARNING .feature-map/manifest.json: product.audience: is empty, so the manual\'s About page shows "Not yet described" under "Who it is for". Write who uses the product and what for, as the code shows it, and run fmap about --audience "<text>".',
    'WARNING .feature-map/manifest.json: product.strengths: is empty, so the manual\'s About page shows "Not yet described" under "What sets it apart". Write what the product does that others in its field may not, as the code shows it, and run fmap about --strength "<text>" once for each.',
  ]]);
  const words = 'Lets suppliers bid on tenders.';
  assert.strictEqual(fmap(dir, 'summary', ...words.split(' ')).code, 0, 'fmap summary joins the words after it, quoted or not');
  assert.strictEqual(read(dir, '.feature-map/manifest.json').product.summary, words);
  passes(dir, 'about', '--audience', 'Buyers who run tenders', '--strength', 'Bids close on their own');
  assert.doesNotMatch(passes(dir, 'validate').out, /WARNING/);
});

test('fmap about prints what it holds, sets the fields its options name, and refuses an option with no text and one it does not set', () => {
  const dir = tmp();
  fmap(dir, 'init', '--name', 'Demo Product');
  const about = (...args) => { const r = fmap(dir, 'about', ...args); return [r.code, r.out]; };
  assert.deepStrictEqual(about(), [0, 'audience: not set\nstrengths: not set\nworks_with: not set\n']);
  assert.deepStrictEqual(about('--audience', 'Buyers who run tenders', '--strength', 'Bids close on their own'), [0, 'Set the audience and strengths of Demo Product.\n']);
  assert.deepStrictEqual(about('--strength', 'Late bids are refused', '--strength', 'Every bid is sealed until closing'), [0, 'Set the strengths of Demo Product.\n']);
  assert.deepStrictEqual(about(), [0, 'audience: Buyers who run tenders\nstrengths:\n  - Late bids are refused\n  - Every bid is sealed until closing\nworks_with: not set\n']);
  assert.deepStrictEqual(about('--strength'), [1, '--strength takes a text, in quotes when it has spaces.\n']);
  assert.deepStrictEqual(about('--works-with', 'The national tax register'), [1, 'fmap about does not set what the product works with. Use fmap works-with "<name>" [--summary <text>] [--area <domain id>]...\n']);
});

test('fmap works-with adds, changes, and removes one outside system at a time, and validate warns until each names the business areas that use it', () => {
  const dir = copy();
  const manifest = '.feature-map/manifest.json';
  edit(dir, manifest, (m) => void (m.product.works_with = ['The national tax register']));
  const run = (...args) => { const r = fmap(dir, 'works-with', ...args); return [r.code, r.out]; };
  const held = () => read(dir, manifest).product.works_with;
  const warned = () => fmap(dir, 'validate').out.split('\n').filter((l) => l.includes('works_with'));
  const unplaced = (name) => `WARNING .feature-map/manifest.json: product.works_with: "${name}" names no business area that uses it, so the manual's front picture draws it joined to nothing. Run fmap works-with "${name}" --area <domain id>, once for each area.`;

  assert.deepStrictEqual(warned(), [unplaced('The national tax register')]);
  assert.deepStrictEqual(run('Job scheduler', '--summary', 'Runs the expiry of stale orders'), [0, 'Job scheduler: Runs the expiry of stale orders\n']);
  assert.deepStrictEqual(warned(), [unplaced('The national tax register'), unplaced('Job scheduler')]);
  assert.deepStrictEqual(run('the national tax register', '--area', 'domain.supplier-management', '--area', 'domain.procurement'), [0, 'The national tax register [domain.supplier-management, domain.procurement]\n']);
  assert.deepStrictEqual(run('job scheduler', '--area', 'domain.procurement'), [0, 'Job scheduler: Runs the expiry of stale orders [domain.procurement]\n']);
  assert.deepStrictEqual(held(), [
    { name: 'The national tax register', areas: ['domain.supplier-management', 'domain.procurement'] },
    { name: 'Job scheduler', summary: 'Runs the expiry of stale orders', areas: ['domain.procurement'] },
  ]);
  assert.deepStrictEqual(warned(), []);
  assert.deepStrictEqual(run(), [0, 'The national tax register [domain.supplier-management, domain.procurement]\nJob scheduler: Runs the expiry of stale orders [domain.procurement]\n']);
  assert.deepStrictEqual(run('Job scheduler', '--area', 'domain.nowhere'), [1, 'domain.nowhere: not a live business area. The areas are domain.procurement, domain.supplier-management.\n']);
  assert.deepStrictEqual(run('The national tax register', '--remove'), [0, 'Removed The national tax register from what Supplier Platform works with.\n']);
  assert.deepStrictEqual(run('The national tax register', '--remove'), [1, 'Supplier Platform works with nothing named "The national tax register". fmap works-with prints what it holds.\n']);
  assert.deepStrictEqual(held().map((x) => x.name), ['Job scheduler']);
});

test('an outside system that names an area the map does not hold is an error', () => {
  rejects(/manifest\.json: product\.works_with: "Bank" names domain\.gone, which is not a live business area\. Run fmap works-with "Bank" --area <domain id>, once for each area that uses it\./, (d) => edit(d, '.feature-map/manifest.json', (m) => void (m.product.works_with = [{ name: 'Bank', areas: ['domain.gone'] }])));
});

test('the example map is valid, with no warning', () => {
  const v = fmap(copy(), 'validate');
  assert.deepStrictEqual([v.code, v.out.split('\n').filter((l) => l.startsWith('WARNING'))], [0, []], v.out);
});

test('documentation evidence warns that the map is built from code only, until evidence of the code or a stakeholder supersedes it', () => {
  const dir = copy();
  const id = 'ev.policy-document.order-rules';
  write(dir, `${E}${id}.json`, {
    schema_version: SCHEMA_VERSION, id, kind: 'evidence', type: 'documentation', sources: [{ path: 'docs/procurement-policy.md' }],
    claims: [{ record: 'rule.order.approval-threshold', claim: 'The policy says orders of 10 000 or more need approval.', aspect: 'intended' }],
    method: 'Read the document', observed_at: '2026-10-14T09:00:00Z',
  });
  const warned = fmap(dir, 'validate');
  assert.deepStrictEqual([warned.code, warned.out.split('\n').filter((l) => l.startsWith('WARNING'))], [0, [
    `WARNING ${E}${id}.json: type: documentation evidence takes its claims from a document, and the map is built from code only. Replace it with evidence of the code, or of what a person with authority over the business said: run fmap new evidence <id> --type source_trace --supersedes ${id}, or the same with --type stakeholder_confirmation.`,
  ]]);
  edit(dir, `${E}ev.policy.order-rules.json`, (e) => void (e.supersedes = id));
  assert.doesNotMatch(passes(dir, 'validate').out, /WARNING/);
});

test('a shared rule is one record that links the features using it', () => {
  const dir = copy();
  assert.match(fmap(dir, 'show', 'feat.supplier.suspend').out, /feat\.order\.submit .* shares_rule -> this\s+\[rule rule\.supplier\.active\]/);
  rejects(/rule\.supplier\.is-active\.json: name: "Supplier must be ACTIVE" duplicates .*rule\.supplier\.active\.json/, (d) =>
    write(d, '.feature-map/rules/rule.supplier.is-active.json', { ...read(d, '.feature-map/rules/rule.supplier.active.json'), id: 'rule.supplier.is-active', name: 'Supplier must be ACTIVE' })
  );
});

test('workflow branches are checked', () => {
  const flow = '.feature-map/workflows/flow.order.submit.json';
  const oneWayOut = (d) => edit(d, flow, (w) => void w.transitions.pop());
  rejects(/json: steps\.check-total: a decision needs at least two transitions out/, oneWayOut);
  rejects(/json: steps\.submitted: no path from an entry step reaches this step/, oneWayOut);
  rejects(/json: transitions\[0\]\.to: "nowhere" is not a step/, (d) => edit(d, flow, (w) => void (w.transitions[0].to = 'nowhere')));
  rejects(/json: steps\.check-supplier: every transition out of a decision needs a condition/, (d) => edit(d, flow, (w) => void delete w.transitions[0].condition));
  rejects(/json: steps\.submitted: an outcome step needs the id of its outcome record/, (d) => edit(d, flow, (w) => void delete w.steps[4].outcome));
  const route = (main) => (d) => edit(d, flow, (w) => void (w.diagram = { kind: 'flowchart', layout: 'top_down', main_route: main, fingerprint: 'x' }));
  rejects(/diagram\.main_route\[1\]: no transition leads from "check-supplier" to "total"\. The main route starts at an entry step and follows transitions\. Run fmap diagram flow\.order\.submit --main-route/, route(['check-supplier', 'total']));
  rejects(/diagram\.main_route\[0\]: "total" is not an entry step/, route(['total', 'check-total']));
  rejects(/entry_steps\[0\]: "nowhere" is not a step of this workflow/, (d) => edit(d, flow, (w) => void Object.assign(w, { entry_steps: ['nowhere'], diagram: { kind: 'sequence', layout: 'top_down', main_route: ['nowhere'], fingerprint: 'x' } })));
  const stages = (...list) => (d) => edit(d, flow, (w) => void (w.diagram = { kind: 'flowchart', layout: 'top_down', main_route: ['check-supplier'], fingerprint: 'x', stages: list.map(([id, steps]) => ({ id, name: id, steps })) }));
  rejects(/diagram\.stages: step "total" is in no stage\. Every step but an ending belongs to one stage\. Run fmap diagram flow\.order\.submit --stage <id>=<name>:<step>,<step>,\.\.\. once for each stage\./, stages(['checks', ['check-supplier', 'check-lines', 'check-total']]));
  rejects(/diagram\.stages: step "check-lines" is in 2 stages: checks, lines\. Every step but an ending/, stages(['checks', ['check-supplier', 'check-lines']], ['lines', ['check-lines', 'total', 'check-total']]));
  rejects(/diagram\.stages: stage "checks" lists "check-stock", which is not a step of this workflow\. Run fmap diagram flow\.order\.submit --stage <id>=<name>:<step>,<step>,\.\.\. once for each stage\./, stages(['checks', ['check-supplier', 'check-stock', 'check-lines']], ['pricing', ['total', 'check-total']]));
  rejects(/diagram\.stages: stage "finish" holds no step but endings\. Each stage holds at least one step that is not an ending\. Run fmap diagram flow\.order\.submit --stage <id>=<name>:<step>,<step>,\.\.\. once for each stage\./, stages(['checks', ['check-supplier', 'check-lines', 'total', 'check-total']], ['finish', ['submitted']]));
});

test('a state machine choice needs a subject and a step status, and each if_status names a status that some step sets', () => {
  const flow = '.feature-map/workflows/flow.order.submit.json';
  const withIfStatus = (ifStatus) => (d) => edit(d, flow, (w) => {
    w.subject = 'Order';
    w.steps.find((s) => s.id === 'total').status = 'Priced';
    w.transitions.find((t) => t.from === 'check-total' && t.to === 'pending').if_status = ifStatus;
  });
  const dir = copy();
  withIfStatus('Priced')(dir);
  const chosen = fmap(dir, 'diagram', 'flow.order.submit', '--kind', 'state_machine', '--layout', 'top_down', '--main-route', 'check-supplier,check-lines,total,check-total,submitted');
  assert.strictEqual(chosen.code, 0, chosen.out);
  assert.match(chosen.out, /flow\.order\.submit draws as a state machine/);
  rejects(/flow\.order\.submit\.json: transitions\[5\]\.if_status: no step sets the status "Approved"\. Name a status that a step's status sets, or remove if_status\./, withIfStatus('Approved'));
  const stateMachine = (change) => (d) => edit(d, flow, (w) => {
    w.diagram = { kind: 'state_machine', layout: 'top_down', main_route: ['check-supplier'], fingerprint: 'x' };
    change(w);
  });
  rejects(/flow\.order\.submit\.json: subject: a state machine needs the thing that holds the status, such as a bid\. Run fmap set flow\.order\.submit subject "<thing>"\./, stateMachine((w) => void (w.steps.find((s) => s.id === 'total').status = 'Priced')));
  rejects(/flow\.order\.submit\.json: status: a state machine needs the statuses its steps set\. On each step that changes the status, run fmap set flow\.order\.submit steps\.<step>\.status "<status>"\./, stateMachine((w) => void (w.subject = 'Order')));
});

test('a timeline needs a step on a set day whose repeats read, and a service blueprint needs a layer on every step and at most six stages', () => {
  const flow = '.feature-map/workflows/flow.order.submit.json';
  const LAYERS = { 'check-supplier': 'behind', 'check-lines': 'behind', total: 'behind', 'check-total': 'behind', submitted: 'seen', pending: 'seen', 'refused-supplier': 'seen', 'refused-empty': 'seen' };
  const filledIn = (d) => edit(d, flow, (w) => {
    w.actors = ['supplier', 'Order service'];
    w.steps.forEach((s) => Object.assign(s, { layer: LAYERS[s.id], actor: 'Order service' }));
    w.steps.find((s) => s.id === 'total').when = { anchor: 'order date', offset_days: 0 };
  });
  const dir = copy();
  filledIn(dir);
  const route = ['--layout', 'top_down', '--main-route', 'check-supplier,check-lines,total,check-total,submitted'];
  const blueprint = fmap(dir, 'diagram', 'flow.order.submit', '--kind', 'service_blueprint', ...route, '--stage', 'checks=Check the order:check-supplier,check-lines', '--stage', 'pricing=Price the order:total,check-total');
  assert.strictEqual(blueprint.code, 0, blueprint.out);
  const timeline = fmap(dir, 'diagram', 'flow.order.submit', '--kind', 'timeline');
  assert.strictEqual(timeline.code, 0, timeline.out);

  const chosen = (kind, change) => (d) => {
    filledIn(d);
    edit(d, flow, (w) => {
      w.diagram = { kind, layout: 'top_down', main_route: ['check-supplier'], fingerprint: 'x' };
      change(w);
    });
  };
  const total = (w) => w.steps.find((s) => s.id === 'total');
  rejects(/flow\.order\.submit\.json: when: a timeline needs the day of each step that happens on a set day\. On each such step, run fmap set flow\.order\.submit steps\.<step>\.when '\{"anchor": "<date it counts from>", "offset_days": <days>\}' --json\./, chosen('timeline', (w) => void delete total(w).when));
  rejects(/flow\.order\.submit\.json: steps\.total\.when: repeat_until_days needs repeat_days, how many days apart the step repeats\. Run fmap set flow\.order\.submit steps\.total\.when\.repeat_days <days> --json\./, chosen('timeline', (w) => void (total(w).when.repeat_until_days = 5)));
  for (const until of [-2, 0]) rejects(new RegExp(`flow\\.order\\.submit\\.json: steps\\.total\\.when: the step repeats until day ${until}, which is not after its first day 0\\. Run fmap set flow\\.order\\.submit steps\\.total\\.when\\.repeat_until_days <day> --json, counting days from the anchor as offset_days does\\.`), chosen('timeline', (w) => void Object.assign(total(w).when, { repeat_days: 1, repeat_until_days: until })));
  rejects(/flow\.order\.submit\.json: layer: a service blueprint needs the layer of every step: person, seen, behind, or support\. Run fmap set flow\.order\.submit steps\.<step>\.layer <layer> for each of: total, pending\./, chosen('service_blueprint', (w) => ['total', 'pending'].forEach((id) => delete w.steps.find((s) => s.id === id).layer)));
  const oneStageEach = (...extra) => chosen('service_blueprint', (w) => {
    w.steps.push(...extra.map((id) => ({ id, type: 'action', description: `The order passes the ${id} check`, layer: 'behind', actor: 'Order service' })));
    const line = ['total', ...extra, 'check-total'];
    w.transitions = [...w.transitions.filter((t) => t.from !== 'total'), ...line.slice(1).map((to, i) => ({ from: line[i], to }))];
    w.diagram.stages = ['check-supplier', 'check-lines', ...line].map((id) => ({ id, name: id, steps: [id] }));
  });
  const six = copy();
  oneStageEach('tax', 'freight')(six);
  validates(six);
  rejects(/flow\.order\.submit\.json: diagram\.stages: a service blueprint draws its stages as columns, at most 6, and this one has 7\. Run fmap diagram flow\.order\.submit --stage <id>=<name>:<step>,<step>,\.\.\. once for each of at most 6 stages\./, oneStageEach('tax', 'freight', 'credit'));
});

test('a swimlane, process, sequence, or service blueprint choice needs every step to name one of the workflow\'s actors', () => {
  const flow = '.feature-map/workflows/flow.order.submit.json';
  const withActors = (kind, change) => (d) => edit(d, flow, (w) => {
    w.actors = ['Buyer', 'Larkfield'];
    w.steps.forEach((s) => void (s.actor = s.type === 'decision' ? 'Larkfield' : 'Buyer'));
    w.diagram = { kind, layout: 'top_down', main_route: ['check-supplier'], fingerprint: 'x' };
    change(w);
  });
  const total = (w) => w.steps.find((s) => s.id === 'total');
  const fix = 'Run fmap set flow\\.order\\.submit steps\\.total\\.actor "<actor>" with one of actors \\(Buyer, Larkfield\\), or fmap set flow\\.order\\.submit actors\\+ "<actor>" to add one\\.';
  const noActor = (w) => void delete total(w).actor;
  const unknown = (actor) => (w) => void (total(w).actor = actor);
  for (const [kind, message, change] of [
    ['swimlane', 'a swimlane names who does each step, and this step names no actor', noActor],
    ['process', '"Approver" is not one of the workflow\'s actors, and a process names who does each step from them', unknown('Approver')],
    ['sequence', 'a sequence names who does each step, and this step names no actor', noActor],
    ['service_blueprint', 'a service blueprint names who does each step, and this step names no actor', noActor],
    ['service_blueprint', '"Pricing" is not one of the workflow\'s actors, and a service blueprint names who does each step from them', unknown('Pricing')],
  ]) rejects(new RegExp(`flow\\.order\\.submit\\.json: steps\\.total\\.actor: ${message}\\. ${fix}`), withActors(kind, change));
  const dir = copy();
  withActors('process', () => {})(dir);
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
});

test('each setting of a workflow is complete, and each step, transition, and trigger uses only the settings and values it lists', () => {
  const flow = '.feature-map/workflows/flow.order.submit.json';
  const approval = () => ({
    id: 'order-approval', name: 'Large orders need approval', set_by: 'organisation', question: 'Must a large order be approved before the supplier gets it?',
    values: [{ id: 'on', name: 'On', tag: 'Approval on', answer: 'Yes', effect: 'A large order waits for a manager.' }, { id: 'off', name: 'Off', tag: 'Approval off', answer: 'No', effect: 'Every order goes to the supplier at once.' }],
  });
  const limit = () => ({ id: 'approval-limit', name: 'Approval limit', kind: 'value', set_by: 'organisation', read_from: 'Approval limit parameter', when_empty: 'No order waits for approval.' });
  const withSettings = (change) => (d) => edit(d, flow, (w) => {
    w.settings = [approval(), limit()];
    w.transitions.find((t) => t.to === 'pending').only_when = { 'order-approval': 'on' };
    w.triggers[0].only_when = [{ 'order-approval': 'on' }, { 'order-approval': 'off' }];
    w.steps.find((s) => s.id === 'check-total').shows = ['approval-limit'];
    change(w);
  });
  const dir = copy();
  withSettings(() => {})(dir);
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
  assert.deepStrictEqual(v.out.split('\n').filter((l) => l.includes('read_from')), [
    `WARNING .feature-map/workflows/flow.order.submit.json: settings.order-approval.read_from: say where the live value sits, so an agent can fill a setup's settings file. Run fmap set flow.order.submit settings.order-approval.read_from "<table and column, or where else it sits>".`,
  ]);
  const literally = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = (field) => literally(`Name a setting and one of its values from settings with fmap set flow.order.submit ${field} '{"<setting>": "<value>"}' --json, or `);
  const addSetting = (field, id, value) => `${name(field)}${literally(`add the setting with fmap set flow.order.submit settings+ '{"id":"${id}","name":"<name>","set_by":"setup","question":"<question>","values":[{"id":"${value}","name":"<name>","answer":"<answer>"}]}' --json.`)}`;
  const addValue = (field, value) => `${name(field)}${literally(`add the value with fmap set flow.order.submit settings.order-approval.values+ '{"id":"${value}","name":"<name>","answer":"<answer>"}' --json.`)}`;
  const pending = (w) => w.transitions.find((t) => t.to === 'pending');
  for (const [pattern, change] of [
    [`settings\\.order-approval\\.question: a setting needs the question the manual asks a reader who is not sure of it\\. Run fmap set flow\\.order\\.submit settings\\.order-approval\\.question "<question>"\\.`, (w) => void delete w.settings[0].question],
    [`settings\\.order-approval\\.values\\.off\\.answer: a setting's value needs the answer a reader picks for it\\. Run fmap set flow\\.order\\.submit settings\\.order-approval\\.values\\.off\\.answer "<answer>"\\.`, (w) => void delete w.settings[0].values[1].answer],
    [`transitions\\[5\\]\\.only_when: "order-approvals" is not one of the workflow's settings \\(order-approval, approval-limit\\)\\. ${addSetting('transitions.check-total->pending.only_when', 'order-approvals', 'on')}`, (w) => void (pending(w).only_when = { 'order-approvals': 'on' })],
    [`steps\\.total\\.only_when: "maybe" is not a value of the setting "order-approval" \\(on, off\\)\\. ${addValue('steps.total.only_when', 'maybe')}`, (w) => void (w.steps.find((s) => s.id === 'total').only_when = { 'order-approval': 'maybe' })],
    [`triggers\\[0\\]\\.only_when: "maybe" is not a value of the setting "order-approval" \\(on, off\\)\\. ${addValue('triggers.0.only_when', 'maybe')}`, (w) => void (w.triggers[0].only_when = [{ 'order-approval': 'on' }, { 'order-approval': 'maybe' }])],
    [`settings\\.order-approval\\.applies_when: "region" is not one of the workflow's settings \\(order-approval, approval-limit\\)\\. ${addSetting('settings.order-approval.applies_when', 'region', 'north')}`, (w) => void (w.settings[0].applies_when = { region: 'north' })],
    [`settings\\.order-approval\\.values: a choice setting needs the values it can take\\. Run fmap set flow\\.order\\.submit settings\\.order-approval\\.values\\+ '\\{"id":"<value>","name":"<name>","answer":"<answer>"\\}' --json once for each value\\.`, (w) => {
      delete w.settings[0].values;
      w.transitions.forEach((t) => delete t.only_when);
      delete w.triggers[0].only_when;
    }],
    [`steps\\.check-total\\.shows: "order-approval" is not one of the workflow's value or list settings \\(approval-limit\\)\\. Run fmap set flow\\.order\\.submit steps\\.check-total\\.shows '\\["<setting>"\\]' --json with a value or list setting\\.`, (w) => void (w.steps.find((s) => s.id === 'check-total').shows = ['order-approval'])],
    [`settings\\.approval-limit\\.when_empty: a value or list setting needs the words a reader sees when a setup leaves it empty\\. Run fmap set flow\\.order\\.submit settings\\.approval-limit\\.when_empty "<words>"\\.`, (w) => void delete w.settings[1].when_empty],
    [`steps\\.pending\\.only_when: the step moves the status from "Priced" to "Waiting" only when order-approval is off, and the status is "Priced" only when order-approval is on\\. The setting "order-approval" cannot be both, so the move never happens\\. ${literally(`Fix the step's only_when with fmap set flow.order.submit steps.pending.only_when '{"<setting>": "<value>"}' --json, or the only_when of the steps that set "Priced": total.`)}`, (w) => {
      Object.assign(w.steps.find((s) => s.id === 'total'), { status: 'Priced', only_when: { 'order-approval': 'on' } });
      Object.assign(w.steps.find((s) => s.id === 'check-total'), { status: 'Priced' });
      Object.assign(w.steps.find((s) => s.id === 'pending'), { status: 'Waiting', only_when: { 'order-approval': 'off' } });
    }],
  ]) rejects(new RegExp(`flow\\.order\\.submit\\.json: ${pattern}`), withSettings(change));
});

test('evidence must carry its provenance and back the assessment it supports', () => {
  rejects(/ev\.order-service\.submit\.json: commit: source_trace evidence needs the exact commit/, (d) => edit(d, E + 'ev.order-service.submit.json', (e) => void delete e.commit));
  rejects(/feat\.supplier\.register\.json: knowledge\.assessment: "runtime_verified" needs live evidence of type browser_observation/, (d) => edit(d, F + 'feat.supplier.register.json', (f) => void (f.knowledge.assessment = 'runtime_verified')));
  rejects(/feat\.order\.expire-stale\.json: knowledge\.assessment: "code_supported" needs live evidence/, (d) => fs.rmSync(path.join(d, E + 'ev.expire-job.source.json')));
  rejects(/ev\.manager\.said\.json: claims\[0\]\.aspect: .*not proof of implemented behaviour/, (d) =>
    write(d, E + 'ev.manager.said.json', {
      schema_version: SCHEMA_VERSION, id: 'ev.manager.said', kind: 'evidence', type: 'stakeholder_confirmation', method: 'Interview', observed_at: '2026-10-14T10:00:00Z',
      claims: [{ record: 'rule.order.approval-threshold', claim: 'It works that way.' }],
    })
  );
  rejects(/feat\.order\.submit\.json: knowledge\.scope: scoped_complete needs a statement of the scope/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.knowledge.coverage = 'scoped_complete')));
  rejects(/feat\.order\.submit\.json: review: unknown property/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.review = { state: 'provisional' })));
});

test('executed_test evidence without its test block is a validation error that names the record and the field, not a crash', () => {
  const dir = copy();
  write(dir, E + 'ev.order.submit.test-run.json', {
    schema_version: SCHEMA_VERSION, id: 'ev.order.submit.test-run', kind: 'evidence', type: 'executed_test', method: 'Ran the order tests', observed_at: '2026-10-14T10:00:00Z',
    commit: PLACEHOLDER, observed: 'All passed', sources: [{ path: 'src/orders/order-service.js' }],
    claims: [{ record: 'feat.order.submit', claim: 'An order is submitted.' }],
  });
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.knowledge.assessment = 'test_supported'));
  const r = fmap(dir, 'validate');
  assert.strictEqual(r.code, 1, r.out);
  assert.doesNotMatch(r.out, /TypeError|\n\s+at /, 'no stack trace');
  assert.match(r.out, /ev\.order\.submit\.test-run\.json: test: executed_test evidence needs test: \{ name, command, result \}, and it has no test/);
  edit(dir, E + 'ev.order.submit.test-run.json', (e) => void (e.test = { name: 'order tests' }));
  assert.match(fmap(dir, 'validate').out, /ev\.order\.submit\.test-run\.json: test: [^\n]*lacks test\.result/);
});

test('graph integrity errors are caught', () => {
  rejects(/feat\.order\.submit\.json: rules\[0\]: "rule\.nope" does not exist/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.rules = ['rule.nope'])));
  rejects(/feat\.order\.submit\.json: classification\.domain: "rule\.supplier\.active" is a rule; this place takes a domain/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.classification.domain = 'rule.supplier.active')));
  rejects(/rel\.supplier-approve\.enables\.order-submit\.json: from: "domain\.procurement" is a domain; this place takes a feature or workflow or outcome/, (d) => edit(d, '.feature-map/relationships/rel.supplier-approve.enables.order-submit.json', (r) => void (r.from = 'domain.procurement')));
  rejects(/feat\.order\.submit\.json: parent: the feature hierarchy loops/, (d) => {
    edit(d, F + 'feat.order.submit.json', (f) => void (f.parent = 'feat.supplier.approve'));
    edit(d, F + 'feat.supplier.approve.json', (f) => void (f.parent = 'feat.order.submit'));
  });
  rejects(/rel\.dup\.json: repeats an edge that a record field already states/, (d) =>
    write(d, '.feature-map/relationships/rel.dup.json', { schema_version: SCHEMA_VERSION, id: 'rel.dup', kind: 'relationship', type: 'produces', from: 'flow.order.submit', to: 'outcome.order.submitted' })
  );
  rejects(/rel\.gov\.json: type: "governed_by" is not one of/, (d) =>
    write(d, '.feature-map/relationships/rel.gov.json', { schema_version: SCHEMA_VERSION, id: 'rel.gov', kind: 'relationship', type: 'governed_by', from: 'feat.order.submit', to: 'rule.supplier.active' })
  );
  rejects(/feat\.order\.submit\.json: id: "feat\.order\.send" does not match the file name/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.id = 'feat.order.send')));
  rejects(/feat\.order\.submit\.json: provenance\.evidence: unknown property/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.provenance.evidence = [])));
  rejects(/feat\.order\.submit\.json: is not valid JSON/, (d) => fs.writeFileSync(path.join(d, F + 'feat.order.submit.json'), '<<<<<<< HEAD\n{}'));
  rejects(/feat\.supplier\.approve\.json: aliases: "feat\.order\.submit" is the id of/, (d) => edit(d, F + 'feat.supplier.approve.json', (f) => void (f.aliases = ['feat.order.submit'])));
  rejects(/json: stop_reason: a blocked task needs a stop reason/, (d) => {
    const file = '.feature-map/exploration/tasks/' + fs.readdirSync(path.join(d, '.feature-map/exploration/tasks'))[0];
    edit(d, file, (t) => void (t.state = 'blocked'));
  });
});

test('a component delivers modules and uses other components, each once and never itself', () => {
  const uses = (...to) => ({ uses: to.map((id) => ({ to: id, how: 'Closes stale drafts' })) });
  const job = (fields) => (d) => {
    writeComponent(d, 'orders', 'store');
    writeComponent(d, 'expiry', 'job', fields);
  };
  const rows = [
    [{ modules: ['feat.order.submit'] }, /component\.expiry\.json: modules\[0\]: "feat\.order\.submit" is a feature; this place takes a module\./],
    [uses('module.supplier-desk'), /component\.expiry\.json: uses\[0\]\.to: "module\.supplier-desk" is a module; this place takes a component\./],
    [uses('component.nope'), /component\.expiry\.json: uses\[0\]\.to: "component\.nope" does not exist\./],
    [uses('component.expiry'), /component\.expiry\.json: uses\[0\]\.to: a component cannot use itself\. Take this link out\./],
    [uses('component.orders', 'component.orders'), /component\.expiry\.json: uses\[1\]\.to: "component\.orders" is also the target of uses\[0\]\. Say everything it is used for in one link\./],
    [{ uses: [{ to: 'component.orders' }] }, /component\.expiry\.json: uses\[0\]: missing required property "how"/],
    [{ type: 'library' }, /component\.expiry\.json: type: "library" is not one of app, service, job, store, external/],
    [{ type: undefined }, /component\.expiry\.json: \$: missing required property "type"/],
  ];
  for (const [fields, refused] of rows) rejects(refused, job(fields));
  const dir = copy();
  job({ modules: ['module.background-processing'], ...uses('component.orders') })(dir);
  validates(dir);
  const edgesOf = (id) => fmap(dir, 'show', id).out.split('\n').filter((l) => /component\.expiry|uses_component|delivers_module/.test(l) && / -> /.test(l));
  assert.deepStrictEqual(edgesOf('component.expiry'), [
    '  delivers_module -> module.background-processing (Background Processing)  [modules]',
    '  uses_component -> component.orders (orders)  [uses]',
  ]);
  assert.deepStrictEqual(edgesOf('component.orders'), ['  component.expiry (expiry) uses_component -> this  [uses]']);
  assert.deepStrictEqual(edgesOf('module.background-processing'), [
    '  component.expiry (expiry) delivers_module -> this  [modules]',
    '  component.order-expiry (Order expiry job) delivers_module -> this  [modules]',
  ]);
});

test('no relationship record joins a component, because readers see relationships and never a component', () => {
  const link = (type, from, to) => (d) => {
    writeComponent(d, 'orders', 'store');
    writeComponent(d, 'old-orders', 'store');
    write(d, '.feature-map/relationships/rel.link.json', { schema_version: SCHEMA_VERSION, id: 'rel.link', kind: 'relationship', type, from, to });
  };
  const refused = (at, id) => new RegExp(`rel\\.link\\.json: ${at}: "${id.replace('.', '\\.')}" is a component; this place takes a domain or capability or module or feature or workflow or rule or outcome\\.`);
  rejects(refused('from', 'component.orders'), link('related_to', 'component.orders', 'feat.order.submit'));
  rejects(refused('to', 'component.orders'), link('related_to', 'feat.order.submit', 'component.orders'));
  rejects(refused('from', 'component.orders'), link('supersedes', 'component.orders', 'component.old-orders'));
});

test('a business question finds the records that answer it', () => {
  const dir = copy();
  const hit = fmap(dir, 'find', 'suspended');
  assert.match(hit.out, /feat\.order\.submit/);
  assert.match(hit.out, /rule\.supplier\.active/);
  assert.match(fmap(dir, 'find', 'payroll').out, /No record mentions/);
  const narrow = fmap(dir, 'find', 'order', 'threshold').out;
  assert.match(narrow, /rule\.order\.approval-threshold/);
  assert.doesNotMatch(narrow, /feat\.order\.expire-stale/, 'a record holding only one of the words is left out');
  assert.match(fmap(dir, 'find', 'exactly').out, /rule\.order\.approval-threshold.*\n\s+exceptions: "An order of exactly the threshold amount is submitted without approval\."/, 'a hit shows the sentence that holds the word');
  assert.match(fmap(dir, 'show', 'rule.order.approval-threshold').out, /ev\.policy\.order-rules \[stakeholder_confirmation, intended\]/);
});

test('a source added by hand shows where its range starts and ends', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.appendFileSync(service, '// end of file\n');
  commit('touch the service');
  const r = passes(dir, 'reaffirm', 'ev.shared-rules.supplier-active', '--add-source', 'src/orders/order-service.js:submitOrder:4-14');
  assert.match(r.out, /NOTE lines 4-14 of src\/orders\/order-service\.js start with "const APPROVAL_THRESHOLD = 10000;" and end with "[^"]*"\. When the claim rests on a whole procedure, the range runs from its first line to its last\. To correct it, run fmap set ev\.shared-rules\.supplier-active\.at-\w+ sources\.2\.lines "<lines>"\./);
  fs.rmSync(path.join(dir, E, fs.readdirSync(path.join(dir, E)).find((f) => f.startsWith('ev.shared-rules.supplier-active.at-'))));
  const whole = passes(dir, 'reaffirm', 'ev.shared-rules.supplier-active', '--add-source', 'src/orders/order-service.js:submitOrder:6-14');
  assert.doesNotMatch(whole.out, /NOTE lines 6-14/, 'a range that starts on its symbol draws no note');
  const w = fmap(dir, 'reaffirm', 'ev.admin-routes.exposure');
  assert.match(w.out, /which supersedes ev\.admin-routes\.exposure: src\/admin\/routes\.js\./, 'a source with no lines is listed too');
});

test('a removed record needs no live evidence for its assessment', () => {
  const dir = copy();
  edit(dir, `${E}ev.expire-job.source.json`, (e) => void (e.claims = e.claims.filter((c) => c.record !== 'rule.order.stale-expiry')));
  assert.match(fmap(dir, 'validate').out, /rule\.order\.stale-expiry\.json: knowledge\.assessment: "code_supported" needs live evidence/);
  edit(dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.lifecycle = { status: 'removed' }));
  validates(dir);
});

test('a source of one line added by hand draws no note on where its range starts and ends', () => {
  const { dir, commit } = repo();
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/orders/order-service.js'), '// end of file\n');
  commit('touch the service');
  const r = fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active', '--add-source', 'src/orders/order-service.js:submitOrder:6');
  assert.strictEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /start with/);
});

test('each command prints its own usage with --help', () => {
  for (const [command, usage] of [
    [['task', 'add'], /^Usage: node fmap\.js task add --target <t> --work <w>/],
    [['find'], /^Usage: node fmap\.js find <words\.\.\.>/],
    [['set'], /^Usage: node fmap\.js set <id> <field> <value>/],
  ]) {
    const r = passes(tmp(), ...command, '--help');
    assert.match(r.out, usage);
    assert.doesNotMatch(r.out, /task next/);
  }
});

test('status names the validation problems it counts', () => {
  const dir = copy();
  write(dir, F + 'feat.half.json', { schema_version: SCHEMA_VERSION, id: 'feat.half', kind: 'feature' });
  assert.match(fmap(dir, 'status').out, /Validation: [1-9]\d* error\(s\).*\n {2}ERROR .*feat\.half\.json/);
});

test('weak locations, placeholder values, and unanchored runs are reported', () => {
  const dir = repo().dir;
  edit(dir, E + 'ev.order-service.submit.json', (e) => void (e.sources[1].symbol = 'order'));
  assert.match(fmap(dir, 'validate').out, /WARNING .*"order" appears on \d+ lines of src\/orders\/order-service\.js/);
  edit(dir, E + 'ev.order-tests.submit.json', (e) => void (e.sources = [{ path: 'src/orders/order-service.js', symbol: 'order' }]));
  assert.doesNotMatch(fmap(dir, 'validate').out, /ev\.order-tests\.submit\.json: sources\[0\]\.symbol/, 'a test names its subject on many lines by nature');
  rejects(/rule\.order\.approval-threshold\.json: parameters\[0\]\.value: "unknown" is not a value/, (d) => edit(d, '.feature-map/rules/rule.order.approval-threshold.json', (r) => void (r.parameters[0].value = 'unknown')));
  const run = { schema_version: SCHEMA_VERSION, id: 'ev.order.run', kind: 'evidence', type: 'runtime_execution', method: 'Called submitOrder from a script', observed: 'Status pending_approval', observed_at: '2026-10-14T10:00:00Z', runtime: { environment: 'Local Node, no database' }, claims: [{ record: 'rule.order.approval-threshold', claim: 'An order of 20 000 waits for approval.' }] };
  const loose = copy();
  write(loose, `${E}ev.order.run.json`, run);
  assert.match(fmap(loose, 'validate').out, /WARNING .*ev\.order\.run\.json: sources: cite the product code/);
  rejects(/ev\.order\.run\.json: commit: sources need the commit/, (d) => write(d, `${E}ev.order.run.json`, { ...run, sources: [{ path: 'src/orders/order-service.js' }] }));
});

test('a symbol on many lines is not warned when a declaration list names it', () => {
  const cases = [
    ['dim objBanner, rstState, blOrdersOpen', false],
    ['var a = 1, blOrdersOpen', false],
    ['var a = check(b, blOrdersOpen)', true],
    ['const x = [a, blOrdersOpen]', true],
    ['const o = { a, blOrdersOpen }', true],
    ['var msg = "x, blOrdersOpen"', true],
    ['Dim a , b , blOrdersOpen', false],
    ['var a = 1 , blOrdersOpen', false],
    ['var ' + 'a = 1 , '.repeat(40), true],
  ];
  const { dir, commit } = repo();
  for (const [declaration, warned] of cases) {
    fs.writeFileSync(path.join(dir, 'src/orders/banner.asp'), [declaration, ...Array(7).fill('if blOrdersOpen then')].join('\n'));
    const sha = commit(declaration);
    edit(dir, E + 'ev.order-service.submit.json', (e) => {
      e.commit = sha;
      e.sources = [{ path: 'src/orders/banner.asp', symbol: 'blOrdersOpen' }];
    });
    const out = fmap(dir, 'validate').out;
    assert.strictEqual(/WARNING .*"blOrdersOpen" appears on \d+ lines/.test(out), warned, `${declaration}\n${out}`);
  }
});

test('find lists every record that answers, unless --limit caps the list', () => {
  const dir = copy();
  const rule = read(dir, '.feature-map/rules/rule.supplier.active.json');
  for (let i = 1; i <= 25; i++) write(dir, `.feature-map/rules/rule.zebra.r${i}.json`, { ...rule, id: `rule.zebra.r${i}`, name: `Zebra rule ${i}`, aliases: [] });
  const all = fmap(dir, 'find', 'zebra').out;
  assert.strictEqual(all.match(/^rule\.zebra\.r\d+ /gm).length, 25, all);
  assert.doesNotMatch(all, /Showing/);
  const some = fmap(dir, 'find', 'zebra', '--limit', '5').out;
  assert.strictEqual(some.match(/^rule\.zebra\.r\d+ /gm).length, 5, some);
  assert.match(some, /Showing 5 of 25/);
});

test('find matches word forms', () => {
  const dir = copy();
  assert.match(fmap(dir, 'find', 'approving').out, /rule\.order\.approval-threshold/);
});

test('a schema keyword the checker ignores is refused', () => {
  assert.throws(() => audit({ type: 'string', format: 'email' }, 'x.schema.json', '#'), /does not check the keyword "format"/);
});

test('an assumption in evidence appears among the limitations of the record it backs', () => {
  const guess = 'The approval limit is assumed to come from the finance settings.';
  const dir = copy();
  edit(dir, E + 'ev.order-service.submit.json', (e) => void (e.claims[0].assumption = guess));
  assert.strictEqual(fmap(dir, 'validate').code, 0, 'the record need not copy the assumption');
  assert.match(fmap(dir, 'coverage').stdout, new RegExp(`Submit .*: ${guess}`));
  edit(dir, F + 'feat.order.submit.json', (f) => void Object.assign(f, { knowledge: { ...f.knowledge, limitations: [guess] }, not_seen_working: [] }));
  const once = fmap(dir, 'coverage');
  assert.strictEqual(once.code, 0, once.out);
  assert.strictEqual(once.stdout.split(guess).length, 2, 'a record that already copied the assumption lists it once');
});

test('fmap new prints a skeleton, or writes one whose empty fields fail until filled', () => {
  const dir = copy();
  const printed = fmap(dir, 'new', 'rule', 'rule.order.cancel-window');
  assert.match(printed.out, /Write this to \.feature-map\/rules\/rule\.order\.cancel-window\.json/);
  assert.match(printed.out, /"statement": ""/);
  assert.ok(!fs.existsSync(path.join(dir, '.feature-map/rules/rule.order.cancel-window.json')), 'printing writes nothing');
  const wrote = fmap(dir, 'new', 'feature', 'feat.order.cancel', '--name', 'Cancel Order', '--write');
  assert.strictEqual(wrote.code, 0, wrote.out);
  assert.match(wrote.out, / entry_points\[0\]\.type takes one of: ui, api, job, schedule, message, event, integration, file_import, cli, other\./, 'the skeleton names the values an empty field takes');
  refuses(/A feature id starts with "feat\."/, dir, 'new', 'feature', 'rule.wrong');
  const feature = read(dir, F + 'feat.order.cancel.json');
  assert.ok(!('review' in feature), JSON.stringify(feature));
  assert.strictEqual(feature.knowledge.assessment, 'discovered');
  const skeleton = fmap(dir, 'validate').out;
  assert.match(skeleton, /feat\.order\.cancel\.json: summary: must not be empty/);
  assert.ok('classification' in feature && 'entry_points' in feature && 'rules' in feature, 'a feature skeleton holds every field a feature may have');
  assert.strictEqual(fmap(dir, 'new', 'evidence', 'ev.cancel.source', '--write').code, 0);
  const v = fmap(dir, 'validate');
  assert.match(v.out, /ev\.cancel\.source\.json: claims\[0\]\.claim: must not be empty/);
  assert.match(v.out, /ev\.cancel\.source\.json: method: must not be empty/);
  assert.match(read(dir, E + 'ev.cancel.source.json').observed_at, /^\d{4}-\d{2}-\d{2}T/);
  const browser = JSON.parse(fmap(dir, 'new', 'evidence', 'ev.cancel.page', '--type', 'browser_observation').stdout);
  assert.deepStrictEqual(Object.keys(browser.runtime), ['environment', 'conditions']);
  assert.ok('observed' in browser && Array.isArray(browser.artifacts), 'a browser skeleton holds what verify.md requires of a run');
});

test('fmap new starts a component, and names the types it may have', () => {
  const printed = fmap(copy(), 'new', 'component', 'component.order-archive', '--name', 'Order archive job');
  assert.deepStrictEqual(JSON.parse(printed.stdout), {
    schema_version: SCHEMA_VERSION, id: 'component.order-archive', kind: 'component', type: '', name: 'Order archive job', summary: '', modules: [], uses: [], aliases: [],
    lifecycle: { status: 'active' }, knowledge: { coverage: 'unexplored', assessment: 'inferred', limitations: [] }, provenance: { first_observed_commit: null, last_assessed_commit: null },
  });
  assert.match(printed.out, /Write this to \.feature-map\/components\/component\.order-archive\.json, .* type takes one of: app, service, job, store, external\./);
});

test('fmap new without --write says how to write the record', () => {
  const printed = fmap(copy(), 'new', 'rule', 'rule.order.cancel-window');
  assert.match(printed.out, /or run the command again with --write/);
});

test('fmap schema prints a kind\'s fields, marks the required ones, and expands nested fields', () => {
  const r = fmap(tmp(), 'schema', 'rule');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^\* statement: text/m);
  assert.match(r.out, /^ {2}aliases: list of text/m);
  assert.match(r.out, /^ {2}enforcement: one of display, server, both, not_applicable, unknown/m);
  assert.match(r.out, /^ {4}\* status: one of unknown, stated, approved/m);
  assert.match(r.out, /^ {2}parameters: list of object/m);
  assert.match(r.out, /^ {4}\* name: text/m);
  assert.match(fmap(tmp(), 'schema', 'workflow').out, /^ {2}transitions: list of object\n(?: {4}.*\n)*? {6}carries: text/m);
  const bad = fmap(tmp(), 'schema', 'nope');
  assert.strictEqual(bad.code, 1);
  assert.match(bad.out, /Usage: fmap schema <domain\|capability\|/);
});

test('a rule enforced only on screen is called out for stakeholders', () => {
  const dir = copy();
  edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void (r.enforcement = 'display'));
  assert.match(fmap(dir, 'coverage').stdout, /## Concerns\n[\s\S]*- \*\*not rated\*\* Supplier must be active \(`rule\.supplier\.active`\) — enforced only on screen/);
});

test('a feature observation can carry a severity, an impact, and a recommended action', () => {
  const dir = copy();
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.observations = ['Orders keep their lines in the order entered.', OFFERED]));
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
  const r = fmap(dir, 'set', 'feat.order.submit', 'observations-', 'The screen offers Submit');
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(read(dir, F + 'feat.order.submit.json').observations, ['Orders keep their lines in the order entered.']);
  rejects(/observations\[0\]\.impact: a severity needs an impact/, (d) => edit(d, F + 'feat.order.submit.json', (f) => void (f.observations = [{ statement: 'Odd.', severity: 'low' }])));
});

test('validate warns about a rule enforced only on screen or with an open discrepancy that has no severity, and still passes', () => {
  const rows = [
    ['rule.supplier.active', (r) => void (r.enforcement = 'display'), 'is enforced only on screen'],
    ['rule.order.approval-threshold', (r) => void (delete r.severity, delete r.impact), 'has a suspected discrepancy'],
  ];
  for (const [id, change, why] of rows) {
    const dir = copy();
    edit(dir, `.feature-map/rules/${id}.json`, change);
    const v = fmap(dir, 'validate');
    assert.deepStrictEqual([v.code, v.out.split('\n').filter((l) => l.startsWith('WARNING'))], [0, [
      `WARNING .feature-map/rules/${id}.json: severity: the rule ${why}, but has no severity, so fmap coverage lists it last as not rated. Rate it as "Concerns" in references/taxonomy.md describes, with fmap set ${id} severity <critical, high, medium, or low> impact "<who is affected and the consequence for the business>".`,
    ]], id);
  }
});

test('fmap new domain writes a skeleton with no parent, which only a sub-domain needs', () => {
  const dir = copy();
  assert.strictEqual(fmap(dir, 'new', 'domain', 'domain.billing', '--name', 'Billing', '--write').code, 0);
  assert.ok(!('parent' in read(dir, '.feature-map/domains/domain.billing.json')));
  assert.doesNotMatch(fmap(dir, 'validate').out, /domain\.billing\.json: parent/);
});

const SUPPLIER_ACTIVE = '.feature-map/rules/rule.supplier.active.json';
const SUBMIT_FLOW = '.feature-map/workflows/flow.order.submit.json';

test('fmap set changes one field and reports the errors it leaves', () => {
  const dir = copy();
  passes(dir, 'set', 'rule.supplier.active', 'statement', 'A supplier must be active and not on hold.');
  assert.strictEqual(read(dir, SUPPLIER_ACTIVE).statement, 'A supplier must be active and not on hold.');
  passes(dir, 'set', 'rule.supplier.active', 'knowledge.limitations', '--add', 'Holds were not read.');
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE).knowledge.limitations, ['Holds were not read.']);
  const bad = fmap(dir, 'set', 'rule.supplier.active', 'enforcement', 'sometimes');
  assert.strictEqual(bad.code, 0, 'the change is written; validation refuses it later');
  assert.match(bad.out, /ERROR .*rule\.supplier\.active\.json: enforcement/);
});

test('fmap set refuses to change the id of a record, and writes nothing', () => {
  const dir = copy();
  const before = read(dir, SUPPLIER_ACTIVE);
  refuses(/id names the record\. Write a new record instead\./, dir, 'set', 'rule.supplier.active', 'id', 'rule.x');
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE), before);
  assert.strictEqual(fs.existsSync(path.join(dir, '.feature-map/rules/rule.x.json')), false);
});

test('fmap set adds a list item after the one --after names, and takes out the one --remove names', () => {
  const dir = copy();
  const step = JSON.stringify({ id: 'check-hold', type: 'decision', description: 'Is the supplier on hold?' });
  assert.match(passes(dir, 'set', 'flow.order.submit', 'steps', step, '--json', '--add', '--after', 'check-supplier').out, /ERROR .*flow\.order\.submit\.json/, 'a step with no transitions yet is an error to fix, and is written');
  assert.strictEqual(read(dir, SUBMIT_FLOW).steps[1].id, 'check-hold');
  const t = JSON.stringify(read(dir, SUBMIT_FLOW).transitions[0]);
  const hop = { from: 'check-supplier', to: 'check-hold', condition: 'Yes' };
  passes(dir, 'set', 'flow.order.submit', 'transitions', JSON.stringify(hop), '--json', '--add', '--after', t);
  assert.deepStrictEqual(read(dir, SUBMIT_FLOW).transitions[1], hop, '--after names a transition by its whole value');
  passes(dir, 'set', 'flow.order.submit', 'transitions', t, '--json', '--remove');
  assert.ok(!read(dir, SUBMIT_FLOW).transitions.some((x) => JSON.stringify(x) === t));
  passes(dir, 'set', 'flow.order.submit', 'steps', 'check-hold', '--remove');
  assert.ok(!read(dir, SUBMIT_FLOW).steps.some((s) => s.id === 'check-hold'));
  refuses(/No item of steps is "nope"/, dir, 'set', 'flow.order.submit', 'steps', 'nope', '--remove');
  passes(dir, 'set', 'flow.order.submit', 'transitions', 'check-supplier->check-hold', '--remove');
  assert.ok(!read(dir, SUBMIT_FLOW).transitions.some((x) => x.from === hop.from && x.to === hop.to), '--remove names a transition by its two ends');
});

test('fmap set reaches a field of a list item through the item\'s id or its two ends', () => {
  const dir = copy();
  passes(dir, 'set', 'flow.order.submit', 'transitions.check-lines->refused-empty.condition', 'No lines');
  assert.strictEqual(read(dir, SUBMIT_FLOW).transitions.find((x) => x.from === 'check-lines' && x.to === 'refused-empty').condition, 'No lines');
  passes(dir, 'set', 'flow.order.submit', 'steps.check-supplier.description', 'Is the supplier still active?');
  assert.strictEqual(read(dir, SUBMIT_FLOW).steps.find((s) => s.id === 'check-supplier').description, 'Is the supplier still active?');
  refuses(/No item of steps is "nope"/, dir, 'set', 'flow.order.submit', 'steps.nope.description', 'x');
});

test('fmap set reads a JSON value from the file that --json @<file> names', () => {
  const dir = copy();
  const value = path.join(dir, 'value.json');
  fs.writeFileSync(value, JSON.stringify(["The supplier's hold is not read."]));
  passes(dir, 'set', 'rule.supplier.active', 'knowledge.limitations', '--json', `@${value}`);
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE).knowledge.limitations, ["The supplier's hold is not read."]);
});

test('fmap set names a value that split into several arguments as the cause, and writes nothing', () => {
  const dir = copy();
  const before = read(dir, SUPPLIER_ACTIVE);
  refuses(/got 4 argument\(s\): .*split into several/, dir, 'set', 'rule.supplier.active', 'statement', 'A', 'supplier');
  refuses(/supplier is not a field of this kind of record/, dir, 'set', 'rule.supplier.active', 'statement', 'A', 'supplier', 'is');
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE), before);
});

test('fmap set changes several fields in one command, and takes a field the record lacks but its kind has', () => {
  const dir = copy();
  const both = passes(dir, 'set', 'rule.supplier.active', 'statement', 'Active and not on hold.', 'enforcement', 'display');
  assert.match(both.out, /Set statement, enforcement of rule\.supplier\.active\./);
  assert.deepStrictEqual([read(dir, SUPPLIER_ACTIVE).statement, read(dir, SUPPLIER_ACTIVE).enforcement], ['Active and not on hold.', 'display']);
  edit(dir, SUPPLIER_ACTIVE, (r) => void delete r.intended);
  passes(dir, 'set', 'rule.supplier.active', 'intended.status', 'stated', 'intended.statement', 'Only active suppliers order.');
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE).intended, { status: 'stated', statement: 'Only active suppliers order.' });
});

test('among several fields, field+ adds an item to a list and field- takes out the one its start names', () => {
  const dir = copy();
  refuses(/change one field\. Among other fields, end a list field with \+ to add an item, or with - to take out/, dir, 'set', 'rule.supplier.active', 'statement', 'x', 'enforcement', 'server', '--add');
  edit(dir, SUPPLIER_ACTIVE, (r) => void (r.knowledge.limitations = ['Only the code was read.']));
  passes(dir, 'set', 'rule.supplier.active', 'statement', 'Active.', 'knowledge.limitations+', 'Holds were not read.', 'exceptions+', 'A supplier on hold.');
  const { statement, knowledge, exceptions } = read(dir, SUPPLIER_ACTIVE);
  assert.deepStrictEqual([statement, knowledge.limitations, exceptions], ['Active.', ['Only the code was read.', 'Holds were not read.'], ['A supplier on hold.']], 'field+ makes the list when the record has none');
  passes(dir, 'set', 'rule.supplier.active', 'exceptions-', 'A supplier on', 'exceptions+', 'A supplier under review.');
  assert.deepStrictEqual(read(dir, SUPPLIER_ACTIVE).exceptions, ['A supplier under review.']);
  passes(dir, 'set', 'rule.supplier.active', 'exceptions+', 'A supplier under appeal.');
  refuses(/2 items of exceptions start with "A supplier under"\. Give more of the text\./, dir, 'set', 'rule.supplier.active', 'exceptions-', 'A supplier under');
});

test('fmap set stamps the current time on evidence for the value now, given as text or as JSON', () => {
  const dir = copy();
  for (const [id, args] of [
    ['ev.shared-rules.supplier-active', ['observed_at', 'now']],
    ['ev.order-service.submit', ['observed_at', '"now"', 'method', '"Re-read."', '--json']],
  ]) {
    const before = new Date().toISOString();
    passes(dir, 'set', id, ...args);
    const after = new Date().toISOString();
    const { observed_at: at } = read(dir, `${E}${id}.json`);
    assert.ok(before <= at && at <= after, `${id}: ${at} lies between ${before} and ${after}`);
  }
});

test('set keeps a number a number, and text text', () => {
  const dir = copy();
  const rule = 'rule.order.approval-threshold';
  const r = fmap(dir, 'set', rule, 'parameters.0.value', '5000', 'parameters.0.unit', '2024');
  assert.strictEqual(r.code, 0, r.out);
  const p = read(dir, '.feature-map/rules/rule.order.approval-threshold.json').parameters[0];
  assert.strictEqual(p.value, 5000);
  assert.strictEqual(p.unit, '2024', 'a field that held text keeps text');
});

test('a claim is taken out by the start of its text, and a claim added as plain text is refused', () => {
  const dir = copy();
  const EV = `${E}ev.order-service.submit.json`;
  const r = fmap(dir, 'set', 'ev.order-service.submit', 'claims-', 'The threshold is 10 000');
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(read(dir, EV).claims.map((c) => c.record), ['feat.order.submit', 'flow.order.submit']);
  const plain = fmap(dir, 'set', 'ev.order-service.submit', 'claims+', 'The threshold is 5 000.');
  assert.strictEqual(plain.code, 1);
  assert.match(plain.out, /A claim names its record\. Run fmap set ev\.order-service\.submit claims\+ '\{"record": "<id>", "claim": "<text>"\}' --json/);
  assert.strictEqual(read(dir, EV).claims.length, 2, 'nothing is written');
});

test('a field path names a claim by the start of its text, and refuses a start two claims share', () => {
  const dir = copy();
  const EV = `${E}ev.order-service.submit.json`;
  const r = fmap(dir, 'set', 'ev.order-service.submit', 'claims.The supplier check.record', 'feat.order.submit');
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(read(dir, EV).claims.map((c) => c.record), ['feat.order.submit', 'feat.order.submit', 'rule.order.approval-threshold']);
  const shared = fmap(dir, 'set', 'ev.order-service.submit', 'claims.The .record', 'flow.order.submit');
  assert.strictEqual(shared.code, 1);
  assert.match(shared.out, /2 items of claims start with "The "\. Give more of the text\./);
  assert.deepStrictEqual(read(dir, EV).claims.map((c) => c.record), ['feat.order.submit', 'feat.order.submit', 'rule.order.approval-threshold'], 'nothing is written');
});

const PATH_REFUSALS = [
  {
    name: 'a start that runs past its first dot',
    id: 'ev.order-service.submit',
    field: 'claims.The supplier check comes first, then the empty-order check, then the threshold check. Extra.record',
    file: `${E}ev.order-service.submit.json`,
    message: /Give the start before its first dot\./,
  },
  {
    name: 'a key past a plain-text item',
    id: 'rule.order.approval-threshold',
    field: 'exceptions.An order of exactly the threshold.x',
    file: '.feature-map/rules/rule.order.approval-threshold.json',
    message: /exceptions-.* and exceptions\+/,
  },
  {
    name: 'a position past the end of the list',
    id: 'ev.order-service.submit',
    field: 'claims.9.record',
    file: `${E}ev.order-service.submit.json`,
    message: /claims has 3 items, so there is no item 9\./,
  },
  {
    name: 'a start that names no item of a list of objects with text',
    id: 'ev.order-service.submit',
    field: 'claims.Nothing starts so.record',
    file: `${E}ev.order-service.submit.json`,
    message: /No item of claims is "Nothing starts so"\. .*give the start before its first dot/,
  },
];

for (const row of PATH_REFUSALS) {
  test(`set refuses ${row.name} and writes nothing`, () => {
    const dir = copy();
    const before = fs.readFileSync(path.join(dir, row.file), 'utf8');
    const r = fmap(dir, 'set', row.id, row.field, 'feat.x');
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, row.message);
    assert.ok(!/TypeError|\n\s+at /.test(r.out), 'no stack trace');
    assert.strictEqual(fs.readFileSync(path.join(dir, row.file), 'utf8'), before, 'nothing is written');
  });
}

test('the refusal for a missing list item offers the start of its text only for a list with text', () => {
  const dir = copy();
  assert.doesNotMatch(fmap(dir, 'set', 'flow.order.submit', 'steps.nope.description', 'x').out, /first dot/);
});

test('a new outcome skeleton carries provenance, and validation asks for its result', () => {
  const dir = copy();
  assert.strictEqual(fmap(dir, 'new', 'outcome', 'outcome.order.held', '--name', 'Order held', '--write').code, 0);
  const draft = read(dir, '.feature-map/outcomes/outcome.order.held.json');
  assert.ok(draft.provenance && draft.lifecycle && !('review' in draft), JSON.stringify(draft));
  assert.ok(!('knowledge' in draft), 'an outcome that ends a workflow is assessed through it');
  assert.strictEqual(fmap(dir, 'set', 'outcome.order.held', 'summary', 'The order waits.').code, 0);
  assert.match(fmap(dir, 'validate').out, /outcome\.order\.held\.json: result: the outcome has no result\. Ask whether the person did what they set out to do in this workflow, and run fmap set outcome\.order\.held result success, failure, or neutral\./);
});

test('one broken transition reads as one unreachable error', () => {
  const dir = copy();
  edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (w.transitions = w.transitions.filter((t) => !(t.from === 'check-lines' && t.to === 'total'))));
  const { code, out } = fmap(dir, 'validate');
  assert.strictEqual(code, 1, out);
  assert.strictEqual(out.match(/no path from an entry step/g).length, 1, out);
  assert.match(out, /^ERROR .*flow\.order\.submit\.json: steps\.total: no path from an entry step reaches this step, nor the 3 step\(s\) after it: check-total, /m);
});

test('set reads several JSON values, and a JSON list adds each item', () => {
  const dir = copy();
  const FLOW = '.feature-map/workflows/flow.order.submit.json';
  const steps = [{ id: 'hold', type: 'action', description: 'The order is held' }, { id: 'held', type: 'outcome', description: 'The order is held', outcome: 'outcome.order.pending-approval' }];
  const added = fmap(dir, 'set', 'flow.order.submit', 'steps', JSON.stringify(steps), '--json', '--add');
  assert.strictEqual(added.code, 0, added.out);
  assert.deepStrictEqual(read(dir, FLOW).steps.slice(-2).map((s) => s.id), ['hold', 'held']);
  const both = fmap(dir, 'set', 'flow.order.submit', 'actors', '["supplier","buyer"]', 'entry_steps', '["check-supplier"]', '--json');
  assert.strictEqual(both.code, 0, both.out);
  assert.deepStrictEqual(read(dir, FLOW).actors, ['supplier', 'buyer']);
  const transitions = [{ from: 'check-total', to: 'hold', condition: 'held' }, { from: 'hold', to: 'held' }];
  const plus = fmap(dir, 'set', 'flow.order.submit', 'transitions+', JSON.stringify(transitions), 'summary', '"Submitting an order."', '--json');
  assert.strictEqual(plus.code, 0, plus.out);
  assert.deepStrictEqual(read(dir, FLOW).transitions.slice(-2), transitions, 'among pairs, + adds each item of a JSON list');
  const mixed = fmap(dir, 'set', 'flow.order.submit', 'summary', 'What happens when an order is sent.', 'actors', '["supplier"]', '--json');
  assert.strictEqual(mixed.code, 0, mixed.out);
  assert.deepStrictEqual([read(dir, FLOW).summary, read(dir, FLOW).actors], ['What happens when an order is sent.', ['supplier']], 'plain text among JSON values stays text');
  refuses(/--json: \["supplier" is not JSON/, dir, 'set', 'flow.order.submit', 'actors', '["supplier"', '--json');
});

test('show prints the limitations of each evidence record', () => {
  assert.match(fmap(copy(), 'show', 'rule.order.stale-expiry').out, /ev\.expire-job\.source .*\n    Limitation: Age is measured from creation/);
});

test('show prints, for an outcome with no knowledge block, the evidence of the workflow that ends in it', () => {
  assert.match(fmap(copy(), 'show', 'outcome.order.submitted').out, /Evidence of flow\.order\.submit \([^)]*\), which ends in this outcome:\n  ev\.\S+ \[/);
});

test('set with JSON null takes a field out', () => {
  const dir = copy();
  const r = fmap(dir, 'set', 'rule.order.approval-threshold', 'exceptions', 'null', '--json');
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual('exceptions' in read(dir, '.feature-map/rules/rule.order.approval-threshold.json'), false);
});

test('set --add refuses text that is a JSON object for a list of objects', () => {
  const dir = copy();
  const r = fmap(dir, 'set', 'ev.order-service.submit', 'sources', '{"path": "src/orders/routes.js"}', '--add');
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /sources takes objects, and .* is JSON\. Run the command again with --json\./);
});

test('set --after takes the start of a text item', () => {
  const dir = copy();
  fmap(dir, 'set', 'rule.order.stale-expiry', 'exceptions', 'First exception', '--add');
  fmap(dir, 'set', 'rule.order.stale-expiry', 'exceptions', 'Second exception', '--add');
  const after = fmap(dir, 'set', 'rule.order.stale-expiry', 'exceptions', 'Between', '--add', '--after', 'First');
  assert.strictEqual(after.code, 0, after.out);
  const list = read(dir, '.feature-map/rules/rule.order.stale-expiry.json').exceptions;
  assert.deepStrictEqual(list.slice(list.indexOf('First exception')), ['First exception', 'Between', 'Second exception']);
});

test('a printed command quotes a symbol that holds spaces or shell characters', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.order-service.submit.json', (e) => {
    for (const c of e.claims) c.rests_on = ['submitOrder'];
  });
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 10000 '));
  commit('a trailing space');
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--add-source', 'src/orders/order-service.js:!order.lines || order.lines:8');
  assert.match(r.out, /rests_on\+ '!order\.lines \|\| order\.lines'\./);
});

test('an added source can name a symbol that holds a colon', () => {
  const { dir, commit } = repo();
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/orders/order-service.js'), '// end of file\n');
  commit('touch the service');
  const symbol = "total > APPROVAL_THRESHOLD ? 'pending_approval' : 'submitted'";
  const r = fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active', '--add-source', `src/orders/order-service.js:${symbol}:11`);
  assert.strictEqual(r.code, 0, r.out);
  const successor = fs.readdirSync(path.join(dir, E)).find((f) => f.startsWith('ev.shared-rules.supplier-active.at-'));
  assert.deepStrictEqual(read(dir, E + successor).sources.at(-1), { path: 'src/orders/order-service.js', symbol, lines: '11' });
});

test('set names a source by its path and symbol when the path holds a dot', () => {
  const dir = copy();
  const r = fmap(dir, 'set', 'ev.order-service.submit', 'sources.src/orders/order-service.js:submitOrder.lines', '6-15');
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(read(dir, E + 'ev.order-service.submit.json').sources[1].lines, '6-15');
});

test('attach copies a run outside the repository into the map, and validate warns about a path left outside', () => {
  const dir = copy();
  const run = tmp();
  fs.writeFileSync(path.join(run, 'report.md'), '# Run\n');
  const id = 'ev.order-service.run-threshold';
  edit(dir, E + id + '.json', (e) => void (e.artifacts = [path.join(run, 'report.md')]));
  assert.match(fmap(dir, 'validate').out, /WARNING .*artifacts\[0\].*lies outside the repository/);
  const r = fmap(dir, 'attach', id, path.join(run, 'report.md'));
  assert.strictEqual(r.code, 0, r.out);
  fs.rmSync(run, { recursive: true });
  assert.strictEqual(fs.readFileSync(path.join(dir, `.feature-map/artifacts/${id}/report.md`), 'utf8'), '# Run\n');
  assert.ok(read(dir, E + id + '.json').artifacts.includes(`.feature-map/artifacts/${id}/report.md`));
  refuses(/artifacts\/ev\.order-service\.run-threshold\/report\.md already exists\. Rename the file, or delete the copy first\./, dir, 'attach', id, path.join(dir, `.feature-map/artifacts/${id}/report.md`));
});

test('a severity needs an impact, and comes from the fixed scale', () => {
  rejects(/rule\.supplier\.active\.json: impact: a severity needs an impact/, (dir) => edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void (r.severity = 'high')));
  rejects(/rule\.supplier\.active\.json: severity: "severe" is not one of critical, high, medium, low/, (dir) => edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void Object.assign(r, SUSPENDED, { severity: 'severe' })));
});

const REJECTED = '.feature-map/outcomes/outcome.order.rejected.json';

test('a failure needs the words the person sees, or shown false, and a next step', () => {
  for (const [pattern, change] of [
    [/outcome\.order\.rejected\.json: message: a failure needs the exact words the person sees/, (o) => void delete o.message],
    [/outcome\.order\.rejected\.json: message: a failure needs the exact words the person sees/, (o) => void (o.shown = false)],
    [/outcome\.order\.rejected\.json: next_step: a failure needs what the person does next/, (o) => void delete o.next_step],
  ]) rejects(pattern, (dir) => edit(dir, REJECTED, change));
});

test('a handover starts at a success outcome, and names what passes on and the tests it meets', () => {
  const HANDOVER = '.feature-map/relationships/rel.supplier-approved.triggers.order-submit.json';
  for (const [pattern, change] of [
    [/rel\.supplier-approved\.triggers\.order-submit\.json: from: a handover starts at the success outcome of the task that passes work on, and outcome\.order\.rejected is a failure outcome\. Run fmap set rel\.supplier-approved\.triggers\.order-submit from <success outcome id>/, (r) => void (r.from = 'outcome.order.rejected')],
    [/rel\.supplier-approved\.triggers\.order-submit\.json: from: a handover starts at the success outcome of the task that passes work on, and feat\.supplier\.approve is a feature\./, (r) => void (r.from = 'feat.supplier.approve')],
    [/rel\.supplier-approved\.triggers\.order-submit\.json: carries: a handover names what passes on to the next task\. Run fmap set rel\.supplier-approved\.triggers\.order-submit carries "<what passes on>"\./, (r) => void delete r.carries],
    [/rel\.supplier-approved\.triggers\.order-submit\.json: tests: a handover names each test it meets: leads_to, queues_for, or requires\. Run fmap set rel\.supplier-approved\.triggers\.order-submit tests '\["<test>"\]' --json\./, (r) => void delete r.tests],
  ]) rejects(pattern, (dir) => edit(dir, HANDOVER, change));
});

test('a record with limitations needs its reader list, a defect its security mark, and a setting who sets it', () => {
  const THRESHOLD = '.feature-map/rules/rule.order.approval-threshold.json';
  for (const [pattern, file, change] of [
    [/feat\.order\.submit\.json: not_seen_working: it is marked test_supported, and its limitations may name parts .*not_seen_working\+ "<part>", or run fmap set feat\.order\.submit not_seen_working \[\] --json/, F + 'feat.order.submit.json', (f) => void Object.assign(f, { knowledge: { ...f.knowledge, assessment: 'test_supported', limitations: ['The approval step was read, not run.'] } })],
    [/feat\.order\.expire-stale\.json: not_seen_working: it is not marked runtime_verified or test_supported, so the manual already marks it as not seen working\. Run fmap set feat\.order\.expire-stale not_seen_working \[\] --json\.$/m,F + 'feat.order.expire-stale.json', (f) => void delete f.not_seen_working],
    [/rule\.order\.approval-threshold\.json: security: a defect needs a security mark.*fmap set rule\.order\.approval-threshold discrepancy\.security/, THRESHOLD, (r) => void delete r.discrepancy.security],
    [/feat\.order\.submit\.json: security: a defect needs a security mark.*fmap set feat\.order\.submit observations\.0\.security/, F + 'feat.order.submit.json', (f) => void (f.observations = [{ statement: 'A suspended supplier still sees its open orders.', severity: 'low', impact: 'Suppliers see orders they can no longer change.' }])],
    [/rule\.order\.stale-expiry\.json: set_by: .*"Days before a draft expires".*fmap set rule\.order\.stale-expiry parameters\.0\.set_by/, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.parameters = [{ name: 'Days before a draft expires', setting: 'Expiry days in the system settings' }])],
  ]) rejects(pattern, (dir) => edit(dir, file, change));
});

test('a seen-working record whose limitations name no unseen part needs only an empty reader list', () => {
  const dir = copy();
  write(dir, E + 'ev.order.submit.test-run.json', {
    schema_version: SCHEMA_VERSION, id: 'ev.order.submit.test-run', kind: 'evidence', type: 'executed_test', method: 'Ran the order tests', observed_at: '2026-10-14T10:00:00Z',
    commit: PLACEHOLDER, observed: 'All passed', sources: [{ path: 'src/orders/order-service.js' }], test: { name: 'order tests', command: 'npm test', result: 'passed' },
    claims: [{ record: 'feat.order.submit', claim: 'An order is submitted.' }],
  });
  edit(dir, F + 'feat.order.submit.json', (f) => void Object.assign(f, { knowledge: { ...f.knowledge, assessment: 'test_supported', limitations: ['Run on a copy of the database, not on a live system.'] }, not_seen_working: [] }));
  const r = fmap(dir, 'validate');
  assert.doesNotMatch(r.out, /not_seen_working:/);
  assert.strictEqual(r.code, 0, r.out);
});

test('a failure that nothing on screen tells needs no message', () => {
  const dir = copy();
  edit(dir, REJECTED, (o) => void Object.assign(o, { shown: false, message: undefined }));
  const r = fmap(dir, 'validate');
  assert.strictEqual(r.code, 0, r.out);
});

const wordsLong = (n) => `An order ${Array(n - 2).fill('waits').join(' ')}.`;
const THREE_SENTENCES = 'The order waits. Someone approves it. Then it goes to the supplier.';

test('a summary or rule statement runs to two sentences and 60 words at most', () => {
  const SHORT = [
    [F + 'feat.order.submit.json', 'summary', THREE_SENTENCES, '3 sentences and 12 words'],
    ['.feature-map/workflows/flow.order.submit.json', 'summary', wordsLong(61), '1 sentence and 61 words'],
    ['.feature-map/outcomes/outcome.order.submitted.json', 'summary', THREE_SENTENCES, '3 sentences and 12 words'],
    ['.feature-map/rules/rule.supplier.active.json', 'statement', wordsLong(61), '1 sentence and 61 words'],
  ];
  for (const [file, field, long, counted] of SHORT) {
    const id = path.basename(file, '.json');
    rejects(new RegExp(`${file.replace(/\./g, '\\.')}: ${field}: it runs to ${counted}\\. Cut it to 2 sentences and 60 words at most, of purpose in the business's words\\. Move each edge case to its rule or failure\\. Put what a person sees or does along the way in the workflow step where it happens\\. Drop detail a business reader does not need\\. Run fmap set ${id.replace(/\./g, '\\.')} ${field} "<words>"\\.`), (dir) => edit(dir, file, (d) => void (d[field] = long)));
  }
  const dir = copy();
  for (const [file, field] of SHORT) edit(dir, file, (d) => void (d[field] = `The order waits for approval. ${wordsLong(55)}`));
  const r = fmap(dir, 'validate');
  assert.strictEqual(r.code, 0, r.out);
});

test('a task a person performs on screen needs a workflow with steps, and a task started only by a call, a job, or a schedule needs none', () => {
  const onScreen = (f) => void (f.entry_points[0].type = 'ui');
  rejects(/feat\.supplier\.approve\.json: workflows: a task a person performs on screen needs a workflow with steps/, (dir) => edit(dir, F + 'feat.supplier.approve.json', onScreen));
  rejects(/feat\.supplier\.approve\.json: workflows: a task a person performs on screen needs a workflow with steps/, (dir) => {
    write(dir, '.feature-map/workflows/flow.supplier.approve.json', { schema_version: SCHEMA_VERSION, id: 'flow.supplier.approve', kind: 'workflow', name: 'Approve a supplier' });
    edit(dir, F + 'feat.supplier.approve.json', (f) => {
      onScreen(f);
      f.workflows = ['flow.supplier.approve'];
    });
  });
  const dir = copy();
  edit(dir, F + 'feat.supplier.approve.json', (f) => void (f.entry_points[0].type = 'job'));
  const r = fmap(dir, 'validate');
  assert.strictEqual(r.code, 0, r.out);
});

test('an open fill task that lists a gap, or an open trace task on the record, lets validation pass until it is complete', () => {
  const rows = [
    ['fill', 'outcome.order.rejected', REJECTED, (o) => void delete o.message, /outcome\.order\.rejected\.json: message: /],
    ['trace', 'feat.order.submit', F + 'feat.order.submit.json', (f) => void (f.workflows = []), /feat\.order\.submit\.json: workflows: /],
  ];
  for (const [work, target, file, open, gap] of rows) {
    const dir = copy();
    edit(dir, file, open);
    const added = fmap(dir, 'task', 'add', '--target', target, '--work', work, '--objective', 'Fill the gap');
    assert.strictEqual(added.code, 0, added.out);
    const covered = fmap(dir, 'validate');
    assert.strictEqual(covered.code, 0, `${work}: ${covered.out}`);
    const id = added.out.match(/task\.[a-z0-9-]+/)[0];
    edit(dir, `.feature-map/exploration/tasks/${id}.json`, (t) => void (t.state = 'complete'));
    assert.match(fmap(dir, 'validate').out, gap, work);
  }
});

const USERS = 'flow.user.manage';
const SPLIT_ADVICE = 'split the feature by "One task per choice" in protocols/explore.md.';
function usersFlow(dir, { startsAtChoice, rejoinsAtSave }) {
  const ending = (id, name) => write(dir, `.feature-map/outcomes/outcome.user.${id}.json`, { schema_version: SCHEMA_VERSION, id: `outcome.user.${id}`, kind: 'outcome', name, summary: `${name}.`, result: 'success' });
  ending('added', 'User added');
  ending('changed', 'User details changed');
  ending('saved', 'User saved');
  const step = (id, type, description, outcome) => ({ id, type, description, ...(outcome ? { outcome: `outcome.user.${outcome}` } : {}) });
  const lead = startsAtChoice ? [step('open', 'action', 'An administrator opens the list of users'), step('choose', 'decision', 'What does the administrator do?')] : [];
  const work = [step('add', 'action', 'The administrator fills in a new user'), step('change', 'action', 'The administrator changes a user\'s details')];
  const ends = rejoinsAtSave
    ? { steps: [step('save', 'action', 'The user is saved'), step('saved', 'outcome', 'The user is saved', 'saved')], links: [['add', 'save'], ['change', 'save'], ['save', 'saved']] }
    : { steps: [step('added', 'outcome', 'The user is added', 'added'), step('changed', 'outcome', 'The user\'s details are changed', 'changed')], links: [['add', 'added'], ['change', 'changed']] };
  const choice = startsAtChoice ? [{ from: 'open', to: 'choose' }, { from: 'choose', to: 'add', condition: 'Add a user' }, { from: 'choose', to: 'change', condition: 'Change a user' }] : [];
  write(dir, `.feature-map/workflows/${USERS}.json`, {
    schema_version: SCHEMA_VERSION, id: USERS, kind: 'workflow', name: 'Manage users', entry_steps: startsAtChoice ? ['open'] : ['add', 'change'],
    steps: [...lead, ...work, ...ends.steps], transitions: [...choice, ...ends.links.map(([from, to]) => ({ from, to }))],
  });
}

test('a workflow that may hide several tasks draws a warning: a choice whose routes never meet again and each end in a different success, or entry steps whose routes never meet', () => {
  const at = `.feature-map/workflows/${USERS}.json`;
  for (const [shape, expected] of [
    [{ startsAtChoice: true, rejoinsAtSave: false }, [`WARNING ${at}: hidden_tasks: decision "choose" leads to routes, from "add" and "change", that never meet again and each end in a different success. If a person makes this choice, each route is a task of its own: ${SPLIT_ADVICE} If the product makes the check, the workflow stays whole: complete a fill task on ${USERS} that lists hidden_tasks, saying so. fmap task add --target ${USERS} --work fill adds one.`]],
    [{ startsAtChoice: true, rejoinsAtSave: true }, []],
    [{ startsAtChoice: false, rejoinsAtSave: false }, [`WARNING ${at}: separate_starts: entry steps "add" and "change" start routes that never meet. If a person chooses where to start, each route is a task of its own: ${SPLIT_ADVICE} A start no person chooses, such as a nightly job, becomes a second workflow on the feature. If the routes share a step in the product that the workflow leaves out, add that step to the workflow, and the warning goes. If none of these fits, the workflow stays whole: complete a fill task on ${USERS} that lists separate_starts, saying so. fmap task add --target ${USERS} --work fill adds one.`]],
    [{ startsAtChoice: false, rejoinsAtSave: true }, []],
  ]) {
    const dir = copy();
    usersFlow(dir, shape);
    const r = fmap(dir, 'validate');
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(r.out.split('\n').filter((l) => l.includes(at)), expected, JSON.stringify(shape));
  }
});

test('a fill task that judged a workflow whole keeps its warning quiet once complete', () => {
  const dir = copy();
  usersFlow(dir, { startsAtChoice: true, rejoinsAtSave: false });
  const added = fmap(dir, 'task', 'add', '--target', USERS, '--work', 'fill', '--objective', 'Judge whether a person makes the choice');
  assert.strictEqual(added.code, 0, added.out);
  const closed = fmap(dir, 'task', 'close', added.out.match(/task\.[a-z0-9-]+/)[0], '--done', 'The product makes the check, so the workflow stays whole');
  assert.strictEqual(closed.code, 0, closed.out);
  assert.doesNotMatch(fmap(dir, 'validate').out, /hidden_tasks/);
});

const LARGE = 'flow.order.large';
function chainFlow(dir, kind, { steps, actors = ['supplier'], stages }) {
  const ids = Array.from({ length: steps }, (_, i) => `s${i + 1}`);
  write(dir, `.feature-map/workflows/${LARGE}.json`, {
    schema_version: SCHEMA_VERSION, id: LARGE, kind: 'workflow', name: 'Handle a large order', actors, entry_steps: ['s1'],
    steps: [
      ...ids.map((id, i) => ({ id, type: 'action', actor: actors[i % actors.length], description: `Step ${i + 1} of the order is done` })),
      { id: 'done', type: 'outcome', actor: actors[0], description: 'The order is submitted', outcome: 'outcome.order.submitted' },
    ],
    transitions: [...ids.slice(1), 'done'].map((to, i) => ({ from: ids[i], to })),
    ...(kind ? { diagram: { kind, layout: 'top_down', main_route: [...ids, 'done'], fingerprint: 'chosen', ...(stages ? { stages } : {}) } } : {}),
  });
}

test('a diagram past its kind\'s budget with no stages draws a warning, until it has stages or an open task covers it', () => {
  const at = `.feature-map/workflows/${LARGE}.json`;
  const past = (drawn, budget, choose = '') => [`WARNING ${at}: stages: its diagram draws ${drawn}, past the budget of ${budget}, and has no stages, so the manual draws it whole and too large to read. Split it into stages by "Stages" in references/diagrams.md: run fmap diagram ${LARGE}${choose} --stage <id>=<name>:<step>,<step>,... once for each stage.`];
  const flowBudget = '9 boxes and 12 links';
  const two = ['supplier', 'buyer'];
  const six = ['supplier', 'buyer', 'approver', 'finance', 'stores', 'auditor'];
  const addTask = (dir) => {
    const added = fmap(dir, 'task', 'add', '--target', LARGE, '--work', 'fill', '--objective', 'Add stages');
    assert.strictEqual(added.code, 0, added.out);
    return added.out.match(/task\.[a-z0-9-]+/)[0];
  };
  const closeTask = (dir) => {
    const closed = fmap(dir, 'task', 'close', addTask(dir), '--done', 'Added stages');
    assert.strictEqual(closed.code, 0, closed.out);
  };
  for (const [what, kind, shape, expected, also = () => {}] of [
    ['a flowchart past 9 boxes', 'flowchart', { steps: 10 }, past('10 boxes', flowBudget)],
    ['a workflow with no diagram choice, drawn as a flowchart', undefined, { steps: 10 }, past('10 boxes', flowBudget, ' --kind <kind> --layout <layout> --main-route <step>,<step>,...')],
    ['a flowchart that only its ending takes past 9 boxes', 'flowchart', { steps: 9 }, []],
    ['a swimlane past 9 boxes', 'swimlane', { steps: 10, actors: two }, past('10 boxes', flowBudget)],
    ['a process past 9 boxes', 'process', { steps: 10, actors: two }, past('10 boxes', flowBudget)],
    ['a sequence past 5 lifelines', 'sequence', { steps: 6, actors: six }, past('6 lifelines', '5 lifelines and 12 messages')],
    ['a sequence past 12 messages', 'sequence', { steps: 14, actors: two }, past('13 messages', '5 lifelines and 12 messages')],
    ['a sequence past 9 boxes and within its own budget', 'sequence', { steps: 12, actors: two }, []],
    ['a flowchart past its budget with stages', 'flowchart', { steps: 10, stages: [{ id: 'one', name: 'Prepare', steps: ['s1', 's2', 's3', 's4', 's5'] }, { id: 'two', name: 'Send', steps: ['s6', 's7', 's8', 's9', 's10'] }] }, []],
    ['a timeline, which has no budget', 'timeline', { steps: 10 }, []],
    ['a flowchart past its budget that an open fill task covers', 'flowchart', { steps: 10 }, [], addTask],
    ['a flowchart past its budget whose fill task completed with no stages added', 'flowchart', { steps: 10 }, past('10 boxes', flowBudget), closeTask],
  ]) {
    const dir = copy();
    chainFlow(dir, kind, shape);
    also(dir);
    assert.deepStrictEqual(fmap(dir, 'validate').out.split('\n').filter((l) => l.includes(`${at}: stages:`)), expected, what);
  }
});

test('validate warns when the installed skill differs from the feature-map repo beside the map', () => {
  const { repoSkill, copySkill, run } = installed();
  assert.doesNotMatch(run(copySkill).out, /copy the skill again/i, 'an identical copy draws no warning');
  fs.appendFileSync(path.join(repoSkill, 'SKILL.md'), '\nA newer line.\n');
  fs.mkdirSync(path.join(copySkill, 'fixture', 'extra'), { recursive: true });
  fs.writeFileSync(path.join(copySkill, 'fixture', 'extra', 'x.txt'), 'x');
  const r = run(copySkill);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /WARNING .*SKILL\.md.*copy the skill again/i);
  assert.doesNotMatch(r.out, /x\.txt/, 'the fixture folder is ignored');
  assert.doesNotMatch(run(repoSkill).out, /copy the skill again/i, 'the repo copy itself is not checked');
});

test('validate warns of a differing skill for a map that sits in a folder below the repo beside the feature-map repo', () => {
  const { repoSkill, copySkill } = installed();
  const app = path.join(copySkill, '..', '..', '..');
  const map = path.join(app, 'maps', 'web');
  fs.cpSync(path.join(app, '.feature-map'), path.join(map, '.feature-map'), { recursive: true });
  fs.appendFileSync(path.join(repoSkill, 'SKILL.md'), '\nA newer line.\n');
  const r = spawnSync(process.execPath, [path.join(copySkill, 'scripts', 'fmap.js'), 'validate'], { cwd: map, encoding: 'utf8' });
  assert.match(r.stdout, /WARNING .*SKILL\.md.*copy the skill again/i);
});
