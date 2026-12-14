'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEMA_VERSION } = require('../lib/store');
const { OLD_MAP, tmp, read, edit, fmap, passes, validates, git, repo } = require('../testing/harness');

function oldMap() {
  const dir = tmp();
  fs.cpSync(OLD_MAP, path.join(dir, '.feature-map'), { recursive: true });
  return dir;
}

function oldRepoWithTrackedView() {
  const r = repo(OLD_MAP);
  fs.mkdirSync(path.join(r.dir, '.feature-map/views'));
  fs.writeFileSync(path.join(r.dir, '.feature-map/views/overview.md'), '# Overview\n');
  r.commit('map at 0.1');
  return r;
}

const records = (dir) => fs.readdirSync(path.join(dir, '.feature-map'), { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => read(dir, path.join('.feature-map', f)));

test('migrate drops review from every record and sets its schema version, and the map is valid', () => {
  const dir = oldMap();
  passes(dir, 'migrate');
  const all = records(dir);
  assert.deepStrictEqual(all.filter((d) => 'review' in d || d.schema_version !== SCHEMA_VERSION), []);
  assert.strictEqual(all.length, 38, 'the manifest, every record, four fill tasks, a check of the rule with exceptions, and the draft');
  validates(dir);
});

test('migrate keeps the built folders out of Git, and removes the old views, tracked or not', () => {
  const { dir } = oldRepoWithTrackedView();
  fs.writeFileSync(path.join(dir, '.feature-map/views/overview.md'), '# Overview, rebuilt since the commit\n');
  fs.writeFileSync(path.join(dir, '.feature-map/views/.fingerprint'), 'untracked\n');
  const r = passes(dir, 'migrate');
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, '.feature-map/.gitignore'), 'utf8').split('\n'), ['manual/', '*-manual-*.zip', 'manual-*/', '']);
  assert.match(r.out, /Removed \.feature-map\/views\/, which fmap no longer builds\. "fmap coverage" prints the coverage report\./);
  assert.strictEqual(git(dir, 'ls-files', '.feature-map/views'), '');
  assert.ok(!fs.existsSync(path.join(dir, '.feature-map/views')), 'the views are gone from disk');
  validates(dir);
});

const fillTasks = (dir) => records(dir).filter((d) => d.kind === 'exploration-task' && d.work === 'fill');

test('migrate queues one fill task per record with gaps, whose objective lists each gap', () => {
  const dir = oldMap();
  edit(dir, '.feature-map/outcomes/outcome.order.submitted.json', (o) => void delete o.result);
  edit(dir, '.feature-map/features/feat.supplier.approve.json', (f) => void (f.entry_points[0].type = 'ui'));
  edit(dir, '.feature-map/features/feat.supplier.suspend.json', (f) => void ((f.entry_points[0].type = 'ui'), delete f.classification.domain));
  edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => void (w.summary += ' The supplier sees the result at once. Large orders wait.'));
  edit(dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.parameters = [{ name: 'Days before a draft expires', setting: 'Expiry days in the system settings' }]));
  const r = fmap(dir, 'migrate');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Listed the gaps of 8 record\(s\), such as a failure's missing message, in fill tasks\. Run fmap task list to see them\./);
  const tasks = fillTasks(dir).sort((a, b) => a.target.localeCompare(b.target));
  assert.deepStrictEqual(tasks.map((t) => [t.target, t.scope, t.origin, t.gaps, t.priority.importance, t.mandatory, t.state]), [
    ['feat.order.expire-stale', 'domain.procurement', 'migration', ['not_seen_working'], 4, false, 'queued'],
    ['feat.supplier.approve', 'domain.supplier-management', 'migration', ['workflows'], 4, false, 'queued'],
    ['feat.supplier.suspend', 'domain.supplier-management', 'migration', ['workflows'], 4, false, 'queued'],
    ['flow.order.submit', 'domain.procurement', 'migration', ['not_seen_working', 'summary'], 4, false, 'queued'],
    ['outcome.order.rejected', 'domain.procurement', 'migration', ['message', 'next_step'], 4, false, 'queued'],
    ['outcome.order.submitted', 'domain.procurement', 'migration', ['result'], 4, false, 'queued'],
    ['rule.order.approval-threshold', 'domain.procurement', 'migration', ['security'], 4, false, 'queued'],
    ['rule.order.stale-expiry', 'domain.procurement', 'migration', ['set_by'], 4, false, 'queued'],
  ]);
  for (const t of tasks) for (const g of t.gaps) assert.ok(t.objective.includes(`${g}: `), `${t.target}: the objective names ${g}: ${t.objective}`);
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
});

test('migrate queues a check of each rule with exceptions, since a defect may hide among them, and only once', () => {
  const dir = oldMap();
  const first = fmap(dir, 'migrate');
  assert.match(first.out, /Queued a check of the exceptions of 1 rule\(s\), since fmap cannot tell a defect from an exception the business intends\./);
  const verifying = () => records(dir).filter((d) => d.kind === 'exploration-task' && d.work === 'verify' && d.origin === 'migration');
  const checks = () => verifying().map((t) => [t.target, t.scope, t.priority.importance, t.state]);
  assert.deepStrictEqual(checks(), [['rule.order.approval-threshold', 'domain.procurement', 4, 'queued']]);
  const [task] = verifying();
  edit(dir, `.feature-map/exploration/tasks/${task.id}.json`, (t) => void (t.state = 'complete'));
  assert.doesNotMatch(fmap(dir, 'migrate').out, /Queued a check/);
  assert.deepStrictEqual(checks(), [['rule.order.approval-threshold', 'domain.procurement', 4, 'complete']]);
});

test('a run scoped to one business area claims that area\'s migrated tasks and no other', () => {
  const dir = oldMap();
  edit(dir, '.feature-map/features/feat.supplier.approve.json', (f) => void (f.entry_points[0].type = 'ui'));
  fmap(dir, 'migrate');
  fmap(dir, 'explore', 'start', '--runtime', 'none: a test', '--scope', 'domain.supplier-management');
  const first = fmap(dir, 'task', 'next');
  assert.strictEqual(first.code, 0, first.out);
  const task = JSON.parse(first.stdout.slice(first.stdout.indexOf('{')));
  assert.deepStrictEqual([task.target, task.work, task.origin], ['feat.supplier.approve', 'fill', 'migration']);
  fmap(dir, 'task', 'set', task.id, '--state', 'blocked', '--stop-reason', 'set aside to claim the next');
  const second = fmap(dir, 'task', 'next');
  assert.deepStrictEqual([second.code, second.out.trim()], [4, 'The frontier holds no ready task in scope "domain.supplier-management".']);
});

test('a later migrate adds a gap it finds to the open fill task of that record', () => {
  const dir = oldMap();
  const REJECTED = '.feature-map/outcomes/outcome.order.rejected.json';
  edit(dir, REJECTED, (o) => void (o.next_step = 'Ask an administrator.'));
  fmap(dir, 'migrate');
  edit(dir, REJECTED, (o) => void delete o.next_step);
  const r = fmap(dir, 'migrate');
  assert.strictEqual(r.code, 0, r.out);
  const [task, ...more] = fillTasks(dir).filter((t) => t.target === 'outcome.order.rejected');
  assert.deepStrictEqual([task.gaps, more], [['message', 'next_step'], []]);
  assert.match(task.objective, / next_step: a failure needs what the person does next\./);
  assert.strictEqual(fmap(dir, 'validate').code, 0);
});

test('a record that a sync re-investigates gets no fill task, because its re-investigation covers its gaps', () => {
  const { dir, commit } = repo();
  edit(dir, '.feature-map/evidence/ev.order-service.submit.json', (e) => void e.claims.push({ record: 'outcome.order.rejected', claim: 'An inactive supplier or an empty order is refused.' }));
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace("throw new Error('EMPTY_ORDER')", "throw new Error('NO_LINES')"));
  commit('rename the empty-order error');
  const synced = fmap(dir, 'sync');
  assert.strictEqual(synced.code, 0, synced.out);
  edit(dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => void delete o.message);
  const r = fmap(dir, 'migrate');
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(fillTasks(dir), []);
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
});

test('a second migrate changes nothing', () => {
  const { dir, commit } = oldRepoWithTrackedView();
  fmap(dir, 'migrate');
  commit('migrated');
  const r = fmap(dir, 'migrate');
  assert.deepStrictEqual([r.code, r.out.trim()], [0, `The map is at schema ${SCHEMA_VERSION}. Nothing changed.`]);
  assert.strictEqual(git(dir, 'status', '--porcelain'), '');
});

test('migrate captures the draft baseline of a map migrated without one, and changes nothing else', () => {
  const { dir, base, commit } = oldRepoWithTrackedView();
  fmap(dir, 'migrate');
  fs.rmSync(path.join(dir, '.feature-map/drafts'), { recursive: true });
  commit('migrated by an fmap with no drafts');
  const r = fmap(dir, 'migrate');
  assert.deepStrictEqual([r.code, r.out.trim()], [0, 'Captured the reader-facing text of every record in .feature-map/drafts/draft.next.json. The first release\'s draft compares against it.\nCommit the map.']);
  assert.strictEqual(git(dir, 'status', '--porcelain'), '?? .feature-map/drafts/');
  const { baseline } = read(dir, '.feature-map/drafts/draft.next.json');
  assert.deepStrictEqual([baseline.commit, baseline.reader_text['rule.supplier.active']], [base, {
    name: 'Supplier must be active', summary: null, statements: ['Only a supplier whose status is active may submit orders or be suspended.'], messages: [],
  }]);
});

const COMMANDS = [['validate'], ['status'], ['coverage'], ['task', 'list'], ['find', 'order'], ['set', 'rule.supplier.active', 'statement', 'A supplier must be active.']];
const refuse = (dir, commands, message) => {
  for (const args of commands) {
    const r = fmap(dir, ...args);
    assert.deepStrictEqual([r.code, message.test(r.out)], [1, true], `fmap ${args.join(' ')}: ${r.out}`);
  }
};
const toNewer = (d) => void (d.schema_version = SCHEMA_VERSION.replace(/\d+$/, (minor) => Number(minor) + 8));

test('every command but migrate refuses an older map, and names fmap migrate', () => {
  const dir = oldMap();
  const before = records(dir);
  refuse(dir, COMMANDS, /This map is at schema 0\.1\. Run "fmap migrate"/);
  assert.deepStrictEqual(records(dir), before, 'the map is left as it is');
});

test('every command, migrate too, refuses a newer map and leaves it as it is', () => {
  const { dir, commit } = repo();
  edit(dir, '.feature-map/manifest.json', toNewer);
  commit('map at a version whose text sorts before this skill\'s but whose number is higher');
  refuse(dir, [['migrate'], ...COMMANDS], /This map is newer than this skill\. Update the skill\./);
  assert.strictEqual(git(dir, 'status', '--porcelain'), '');
});

test('migrate keeps a newer record at its version', () => {
  const { dir } = repo();
  const RULE = '.feature-map/rules/rule.order.stale-expiry.json';
  edit(dir, RULE, toNewer);
  const newer = read(dir, RULE);
  assert.match(passes(dir, 'migrate').out, /Commit the map\./);
  assert.deepStrictEqual(read(dir, RULE), newer);
});
