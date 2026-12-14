'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { tmp, read, write, edit, claims, fmap, git, repo, committedRepo, F, R, THRESHOLD, FIVE_THOUSAND, syncAndCommit, openSync, classify, released, twoReleaseLines } = require('../testing/harness');
const { SCHEMA_VERSION } = require('../lib/store');

const TWO_THOUSAND = 'An order of more than 2 000 needs approval.';
const REFUSED = '“Order order reference cannot be submitted.”';
const OLD_STEP = 'Ask an administrator to reactivate the supplier, or add at least one line to the order, then submit it again.';
const NEXT_STEP = 'Ask an administrator to reactivate the supplier, then submit the order again.';
const REL = '.feature-map/relationships/';
const SUSPEND_LINK = 'rel.supplier-suspend.affects.order-submit';
const APPROVE_LINK = 'rel.supplier-approve.enables.order-submit';
const APPROVED = 'rel.supplier-approved.triggers.order-submit';
const APPROVED_SUMMARY = 'Once staff approve a supplier, the supplier can submit purchase orders, which are refused from a supplier that is not active.';

const build = (r, out, warnings = []) => {
  const m = fmap(r.dir, 'manual', ...(out ? ['--out', out] : []));
  assert.strictEqual(m.code, 0, m.out);
  assert.deepStrictEqual(m.out.match(/^WARNING .*$/gm) || [], warnings, m.out);
  return out || path.join(r.dir, '.feature-map/manual');
};

const built = {};
before(() => {
  process.env.GIT_COMMITTER_DATE = '2026-01-01T10:00:00Z';
  const r = committedRepo();
  built.beforeFirst = build(r, path.join(tmp(), 'manual'));

  process.env.GIT_COMMITTER_DATE = '2026-01-15T10:00:00Z';
  syncAndCommit(r, [[R + THRESHOLD + '.json', (d) => void (d.statement = FIVE_THOUSAND)]], [[THRESHOLD, 'rule_changed', '--note', 'Orders over 5 000 now wait for approval.']]);
  released(r, '1.0');

  process.env.GIT_COMMITTER_DATE = '2026-03-20T10:00:00Z';
  syncAndCommit(r, [
    [F + 'feat.supplier.suspend.json', (d) => void (d.lifecycle.status = 'removed')],
    [F + 'feat.order.submit.json', (d) => {
      write(r.dir, F + 'feat.order.cancel.json', { ...d, id: 'feat.order.cancel', name: 'Cancel Purchase Order', summary: 'A supplier cancels an order it submitted.', entry_points: [{ id: 'entry.order.cancel.api', type: 'api', description: 'Order cancellation from the Supplier Desk' }], workflows: [], rules: [], knowledge: { coverage: 'partial', assessment: 'inferred' } });
      claims(r.dir, 'feat.order.cancel');
      d.summary = 'A supplier sends an order. Large orders wait for approval.';
    }],
    ['.feature-map/outcomes/outcome.order.rejected.json', (d) => void Object.assign(d, { summary: 'The order is not accepted, and the supplier is told why.', next_step: NEXT_STEP })],
    ['.feature-map/domains/domain.procurement.json', (d) => void (d.summary = 'Buying goods from suppliers.')],
    [R + THRESHOLD + '.json', (d) => void (d.statement = TWO_THOUSAND)],
    [REL + SUSPEND_LINK + '.json', (d) => void (d.summary = 'A suspended supplier cannot submit orders.')],
    [REL + APPROVED + '.json', (d) => void (d.carries = 'The approved supplier and its account')],
  ], [
    [THRESHOLD, 'rule_changed', '--note', 'Orders over 2 000 now wait for approval.'],
    ['feat.supplier.suspend', 'feature_removed', '--note', 'Staff no longer suspend suppliers here.'],
    ['feat.order.cancel', 'feature_added', '--note', 'Suppliers can now cancel an order.'],
    ['feat.order.submit', 'behaviour_changed', '--note', 'Submitting now says that large orders wait.'],
    ['outcome.order.rejected', 'behaviour_changed', '--note', 'A refused order now says why, and what to do.'],
    ['domain.procurement', 'map_corrected', '--note', 'The area covers buying goods.'],
    [SUSPEND_LINK, 'map_corrected', '--note', 'Suspending a supplier stops its orders.'],
    [APPROVED, 'map_corrected', '--note', 'An approved supplier also hands on its account.'],
  ]);
  released(r, '2.0');
  built.source = read(r.dir, '.feature-map/manifest.json').sync.last_synchronized_commit;
  built.atRelease = build(r, path.join(tmp(), 'manual'));

  process.env.GIT_COMMITTER_DATE = '2026-05-01T10:00:00Z';
  syncAndCommit(r, [
    [F + 'feat.supplier.register.json', (d) => void (d.summary = 'A company applies to become a supplier, and staff approve it.')],
    [F + 'feat.order.cancel.json', (d) => void (d.name = 'Cancel Order')],
    [REL + APPROVE_LINK + '.json', (d) => void (d.summary = 'Only an approved supplier may submit orders.')],
  ], [
    ['feat.supplier.register', 'behaviour_changed', '--note', 'Staff now approve each application.'],
    [APPROVE_LINK, 'behaviour_changed', '--note', 'Approval alone now lets a supplier order.'],
  ]);
  delete process.env.GIT_COMMITTER_DATE;
  built.root = build(r);
});

const page = (rel, root = built.root) => fs.readFileSync(path.join(root, rel), 'utf8');
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ \./g, '.').trim();
const column = (html) => html.match(/<main class="column">([\s\S]*?)<\/main>/)[1];

test('the Versions page opens with the changes since the last version, then lists the versions newest first, dated by their source commit', () => {
  assert.strictEqual(text(column(page('versions/index.html'))), 'Start Versions Changes since 2.0 Not released yet. 2.0 2026-03-20 1.0 2026-01-15');
  assert.match(page('versions/index.html'), /<a href="changes-since\.html">Changes since 2\.0<\/a>[\s\S]*<a href="release\.2\.0\.html">2\.0<\/a>[\s\S]*<a href="release\.1\.0\.html">1\.0<\/a>/);
  assert.strictEqual(text(column(page('versions/index.html', built.beforeFirst))), 'Start Versions Changes since 2026-12-08 Not released yet. No version has been released yet.');
  assert.match(page('index.html'), /<a href="versions\/index\.html">Versions<\/a>/);
});

test('the Versions page lists only the releases on the first-parent history of the code repository, not those merged in from another line', () => {
  const r = repo();
  process.env.GIT_COMMITTER_DATE = '2026-02-01T10:00:00Z';
  twoReleaseLines(r);
  delete process.env.GIT_COMMITTER_DATE;

  const apart = tmp();
  fs.cpSync(path.join(r.dir, '.feature-map'), path.join(apart, '.feature-map'), { recursive: true });
  edit(apart, '.feature-map/manifest.json', (m) => void (m.source = path.relative(apart, r.dir)));
  git(apart, 'init', '-q');
  git(apart, 'add', '-A');
  git(apart, 'commit', '-q', '-m', 'the map in a repository of its own');

  const lost = tmp();
  fs.cpSync(apart, lost, { recursive: true });
  edit(lost, '.feature-map/manifest.json', (m) => void (m.source = 'no-such-repository'));
  const shallow = path.join(tmp(), 'shallow');
  git(r.dir, 'clone', '-q', '--depth', '1', pathToFileURL(r.dir).href, shallow);

  const unsure = 'WARNING The Versions page lists every release, as the manual cannot tell which are on this release line: the code repository at';
  for (const [name, root, listed, warnings] of [
    ['a map inside the code repository', r.dir, '1.0 2026-01-01', []],
    ['a map in a repository of its own', apart, '1.0 2026-01-01', []],
    ['a map whose code repository cannot be read', lost, '1.0.1 2026-02-01 1.0 2026-01-01', [`${unsure} ${path.join(lost, 'no-such-repository')} could not be read.`]],
    ['a map in a shallow clone of its code repository', shallow, '1.0.1 2026-02-01 1.0 2026-01-01', [`${unsure} ${shallow} holds only part of its history. Run "git fetch --unshallow" there to fetch all of it.`]],
  ]) {
    const out = build({ dir: root }, path.join(tmp(), 'manual'), warnings);
    assert.strictEqual(text(column(page('versions/index.html', out))), `Start Versions Changes since 1.0 Not released yet. ${listed}`, name);
  }
});

test('the changes since the last version list what is not released yet', () => {
  assert.strictEqual(text(column(page('versions/changes-since.html'))), [
    'Versions', 'Changes since 2.0', 'Not released yet.',
    'At a glance', '0 new', '2 changed', '0 removed', '0 corrections to this manual',
    'Supplier Management',
    'Approve Supplier', 'Changed Link from Approve Supplier to Submit Purchase Order', 'Approval alone now lets a supplier order.',
    'Changed Register Supplier', 'Affects: supplier', 'Staff now approve each application.',
    'Corrections to this manual', 'None.',
  ].join(' '));
});

test('the first version says it is the first one the manual describes', () => {
  const first = 'This is the first version this manual describes.';
  assert.deepStrictEqual([page('versions/release.1.0.html'), page('versions/release.2.0.html')].map((html) => html.includes(first)), [true, false]);
});

test('the stamp and the "Report a problem" panel name the release a build is at, and the last release before an unreleased build', () => {
  for (const [root, says] of [[built.atRelease, '2.0'], [built.root, 'Unreleased, after release 2.0'], [built.beforeFirst, 'Unreleased, no release yet']]) {
    assert.match(page('versions/index.html', root), new RegExp(`<footer class="footer"><p class="stamp">${says.replace(/\./g, '\\.')} · Source commit`), says);
    assert.strictEqual(page('versions/index.html', root).match(/<aside class="report"[^>]* data-release="([^"]*)"/)[1], says);
  }
});

test('a feature split into one task per choice shows under the corrections, not as new tasks and a removed one', () => {
  const r = committedRepo();
  const SUBMIT = 'feat.order.submit';
  const task = (d, id, name, summary) => write(r.dir, `${F}${id}.json`, { ...d, id, name, summary, entry_points: [{ id: `entry.${id.slice(5)}.api`, type: 'api', description: `${name} from the Supplier Desk` }], workflows: [], knowledge: { coverage: 'partial', assessment: 'inferred' } });
  const supersedes = (from) => {
    const id = `rel.${from.slice(5).replace('.', '-')}.supersedes.order-submit`;
    write(r.dir, `${REL}${id}.json`, { schema_version: SCHEMA_VERSION, id, kind: 'relationship', type: 'supersedes', from, to: SUBMIT });
  };
  openSync(r, [[`${F}${SUBMIT}.json`, (d) => {
    task(d, 'feat.order.place', 'Place Purchase Order', 'A supplier places a new order.');
    task(d, 'feat.order.repeat', 'Repeat Purchase Order', 'A supplier orders the lines of an earlier order again.');
    claims(r.dir, 'feat.order.place', 'feat.order.repeat');
    supersedes('feat.order.place');
    supersedes('feat.order.repeat');
    d.lifecycle.status = 'removed';
  }]]);
  classify(r, 'feat.order.place', 'feat.order.repeat', 'feature_added', '--note', 'Placing an order and repeating one are two tasks.');
  classify(r, SUBMIT, 'feature_removed', '--note', 'Its two tasks now have a page each.');
  assert.strictEqual(fmap(r.dir, 'main-route').code, 0, 'the split task carried the handover on the main route');
  const done = fmap(r.dir, 'sync', 'complete');
  assert.strictEqual(done.code, 0, done.out);
  r.commit('map: synced');
  assert.doesNotMatch(fmap(r.dir, 'validate').out, /supersedes points at/);
  released(r, '1.0');
  const html = page('versions/release.1.0.html', build(r, path.join(tmp(), 'manual')));
  assert.strictEqual(text(column(html)).replace(/^.*?At a glance/, 'At a glance'), [
    'At a glance', '0 new', '0 changed', '0 removed', '3 corrections to this manual',
    'Corrections to this manual',
    'Place Purchase Order', 'Placing an order and repeating one are two tasks.', 'Now: A supplier places a new order.',
    'Repeat Purchase Order', 'Placing an order and repeating one are two tasks.', 'Now: A supplier orders the lines of an earlier order again.',
    'Submit Purchase Order', 'Its two tasks now have a page each.', 'Before: A supplier submits an order. Large orders wait for approval.',
  ].join(' '));

  syncAndCommit(r, [[`${F}feat.order.place.json`, (d) => void (d.summary = 'A supplier places a new order, which waits for approval.')]], [['feat.order.place', 'behaviour_changed', '--note', 'Every new order now waits for approval.']]);
  assert.match(text(column(page('versions/changes-since.html', build(r, path.join(tmp(), 'manual'))))), /At a glance 0 new 1 changed 0 removed 0 corrections to this manual Procurement Changed Place Purchase Order/);
});

test('a version page opens with a count at a glance, lists each change by area and task with its mark, roles, and before and after text, and ends with the corrections', () => {
  const html = page('versions/release.2.0.html');
  assert.strictEqual(text(column(html)), [
    'Versions', '2.0', `Released 2026-03-20, from source commit ${built.source.slice(0, 7)}.`, 'Changes since 1.0.',
    'At a glance', '1 new', '3 changed', '1 removed', '3 corrections to this manual',
    'Procurement',
    'New Cancel Purchase Order', 'Affects: supplier', 'Suppliers can now cancel an order.',
    'Changed Submit Purchase Order', 'Affects: supplier', 'Submitting now says that large orders wait.',
    'Changed Order refused', 'Affects: supplier', 'A refused order now says why, and what to do.', 'Before: The order is not accepted.', REFUSED, `What to do: ${OLD_STEP}`, 'Now: The order is not accepted, and the supplier is told why.', REFUSED, `What to do: ${NEXT_STEP}`,
    'Changed Large orders need approval', 'Affects: supplier', 'Orders over 2 000 now wait for approval.', `Before: ${FIVE_THOUSAND}`, `Now: ${TWO_THOUSAND}`,
    'Supplier Management',
    'Removed Suspend Supplier', 'Affects: administrator', 'Staff no longer suspend suppliers here.', 'Last summary: Staff stop an active supplier from trading and record why.',
    'Corrections to this manual',
    'Procurement', 'The area covers buying goods.', 'Before: Placing purchase orders with suppliers and keeping the order book tidy.', 'Now: Buying goods from suppliers.',
    'Link from Supplier approved to Submit Purchase Order', 'An approved supplier also hands on its account.', `Before: ${APPROVED_SUMMARY} Passes on: The approved supplier`, `Now: ${APPROVED_SUMMARY} Passes on: The approved supplier and its account`,
    'Link from Suspend Supplier to Submit Purchase Order', 'Suspending a supplier stops its orders.', 'Before: A suspended supplier can no longer submit orders.', 'Now: A suspended supplier cannot submit orders.',
  ].join(' '));
  assert.match(html, /<a href="\.\.\/tasks\/feat\.order\.cancel\.html">Cancel Purchase Order<\/a>/);
  assert.match(html, /<a href="\.\.\/messages\/domain\.procurement\.html#outcome\.order\.rejected">Order refused<\/a>/);
  assert.match(html, /“Order <var>order reference<\/var> cannot be submitted\.”/);
  assert.match(html, /<strong class="mark">Removed<\/strong> Suspend Supplier</);
  assert.deepStrictEqual(html.match(/<h2 id="at-a-glance" data-records="([^"]*)"/)[1].split(' ').sort(), ['domain.procurement', 'feat.order.cancel', 'feat.order.submit', 'feat.supplier.suspend', 'outcome.order.rejected', SUSPEND_LINK, APPROVED, THRESHOLD].sort());
});
