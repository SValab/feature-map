'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEMA_VERSION } = require('../lib/store');
const { tmp, read, write, edit, fmap, validates, copy, repo, finishNextTask, F, E, claimedReaffirm } = require('../testing/harness');

test('a refactor is flagged for a second look and closes as implementation_only', () => {
  const { dir, commit } = repo();
  commit('map');
  fs.renameSync(path.join(dir, 'src/shared/rules.js'), path.join(dir, 'src/shared/supplier-rules.js'));
  for (const f of ['src/suppliers/supplier-service.js', 'src/orders/order-service.js']) {
    fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8').replace('../shared/rules', '../shared/supplier-rules'));
  }
  const head = commit('refactor: rename the shared rules file');
  assert.match(fmap(dir, 'stale').out, /ev\.shared-rules\.supplier-active\s+R100/);

  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  const rev = read(dir, revFile);
  const touched = rev.changes.map((c) => c.record).sort();
  // The import lines changed in both services, outside every cited line range, so only the moved file counts.
  assert.deepStrictEqual(touched, ['rule.supplier.active']);
  // A flagged workflow's outcomes are checked when the workflow is, so they are not listed.
  assert.deepStrictEqual(rev.indirect.map((i) => i.record).sort(), ['feat.order.submit', 'feat.supplier.suspend', 'flow.order.submit']);
  assert.match(rev.changes.find((c) => c.record === 'rule.supplier.active').hint, /only moved/);
  assert.deepStrictEqual(rev.outside_cited_lines, ['src/orders/order-service.js', 'src/suppliers/supplier-service.js'], 'a cited file changed outside its cited lines still gets read');
  assert.strictEqual(rev.tasks.length, 2, 'one task for the moved file, one for the files changed outside cited lines');
  // That task says where each file changed, and to follow a changed procedure to its callers.
  const outsideTask = read(dir, `.feature-map/exploration/tasks/${rev.tasks[1]}.json`);
  assert.match(outsideTask.objective, /src\/orders\/order-service\.js, line 2 at \w{7}, next to the lines cited for /);
  assert.match(outsideTask.objective, /find where it is called/);
  assert.ok(rev.changes.every((c) => c.classification === 'unclassified'), 'a diff alone classifies nothing');
  assert.strictEqual(rev.unmapped.added.length, 0);

  assert.match(fmap(dir, 'sync', 'complete').out, /is unclassified/);
  // A record laid out by hand keeps its layout when classify stamps the commit.
  const ruleFile = path.join(dir, '.feature-map/rules/rule.supplier.active.json');
  fs.writeFileSync(ruleFile, JSON.stringify(read(dir, '.feature-map/rules/rule.supplier.active.json'), null, 4));
  assert.strictEqual(fmap(dir, 'sync', 'classify', ...touched, 'implementation_only', '--note', 'Only the file name changed').code, 0);
  assert.strictEqual(read(dir, '.feature-map/rules/rule.supplier.active.json').provenance.last_assessed_commit, head);
  assert.match(fs.readFileSync(ruleFile, 'utf8'), /^ {4}"id"/m, 'classify leaves the layout alone');
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  for (let i = 0; i < rev.tasks.length; i++) finishNextTask(dir);
  const after = fmap(dir, 'task', 'next');
  assert.strictEqual(after.code, 4);
  assert.match(after.out, /Every task of revision rev\.\w+-\w+ is complete\. Classify the records/);
  const blocked = fmap(dir, 'sync', 'complete');
  assert.strictEqual(blocked.code, 1);
  assert.match(blocked.out, /Add evidence at the target commit that supersedes it/);

  // Reaffirming writes the successor, carried to the moved file; the old record stays as history.
  const again = fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active');
  assert.strictEqual(again.code, 0, again.out);
  const next = read(dir, `${E}ev.shared-rules.supplier-active.at-${head.slice(0, 7)}.json`);
  assert.strictEqual(next.supersedes, 'ev.shared-rules.supplier-active');
  assert.strictEqual(next.commit, head);
  assert.deepStrictEqual(next.sources.map((s) => s.path), ['src/shared/supplier-rules.js', 'src/orders/order-service.js']);
  const done = fmap(dir, 'sync', 'complete');
  assert.strictEqual(done.code, 0, done.out);
  assert.strictEqual(read(dir, '.feature-map/manifest.json').sync.last_synchronized_commit, head);
  assert.ok(fs.existsSync(path.join(dir, E + 'ev.shared-rules.supplier-active.json')));
  assert.match(fmap(dir, 'status').out, /Stale evidence: 0/);
  const impact = fmap(dir, 'sync', 'report', rev.id).stdout;
  assert.match(impact, /0 of the 1 record\(s\) that sync flagged changed in business terms/);
  assert.match(impact, /0 of the 3 record\(s\) that sync listed as possibly affected changed in business terms/);
  assert.match(impact, /0 new record\(s\) were added/);
  assert.match(impact, /Through Supplier must be active, flagged by a change to `src\/shared\/rules\.js`/);
});

test('sync finish runs task done, classify, complete, checkpoint, and the impact report in order, and stops at the first failure', () => {
  const { dir, commit } = repo();
  commit('map');
  fs.renameSync(path.join(dir, 'src/shared/rules.js'), path.join(dir, 'src/shared/supplier-rules.js'));
  for (const f of ['src/suppliers/supplier-service.js', 'src/orders/order-service.js']) {
    fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8').replace('../shared/rules', '../shared/supplier-rules'));
  }
  const head = commit('refactor: rename the shared rules file');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  finishNextTask(dir);
  const last = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  const judgements = path.join(tmp(), 'classify.json');
  fs.writeFileSync(judgements, JSON.stringify([{ records: ['rule.supplier.active'], classification: 'implementation_only', note: 'Only the file name changed' }]));
  const checkpoints = () => fs.readdirSync(path.join(dir, '.feature-map/exploration/checkpoints')).length;

  const before = checkpoints();
  const stopped = fmap(dir, 'sync', 'finish', '--task', last, '--from', judgements);
  assert.strictEqual(stopped.code, 1, stopped.out);
  assert.ok(stopped.out.includes(`did not run: fmap checkpoint, fmap sync report ${rev.id}.`), stopped.out);
  assert.match(stopped.out, /fmap sync finish stopped at "fmap sync complete", step 3 of 5/);
  assert.match(stopped.out, /Add evidence at the target commit that supersedes it/, 'the failed step\'s own message shows');
  assert.strictEqual(read(dir, `.feature-map/exploration/tasks/${last}.json`).state, 'complete', 'the steps before the failure ran');
  assert.strictEqual(read(dir, '.feature-map/rules/rule.supplier.active.json').provenance.last_assessed_commit, head);
  assert.strictEqual(checkpoints(), before + 1, 'only task done wrote a checkpoint; fmap checkpoint did not run');
  assert.doesNotMatch(stopped.out, /# Change impact/, 'fmap sync report did not run');

  assert.strictEqual(fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active').code, 0);
  const done = fmap(dir, 'sync', 'finish', '--from', judgements);
  assert.strictEqual(done.code, 0, done.out);
  assert.strictEqual(read(dir, '.feature-map/manifest.json').sync.last_synchronized_commit, head);
  assert.strictEqual(checkpoints(), before + 2);
  assert.ok(done.out.includes(`fmap sync finish: fmap sync report ${rev.id}\n# Change impact`), done.out);
  assert.match(done.out, /## How well the change detection did/);
});

test('sync report prints the open revision\'s report, and refuses when no revision is named or open, or the id is unknown', () => {
  const { dir, commit } = repo();
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  commit('a supplier on hold is not active');
  const none = fmap(dir, 'sync', 'report');
  assert.deepStrictEqual([none.code, none.out.trim()], [1, 'No revision is open. Run "fmap sync report <revision id>" with the id that "fmap sync complete" printed.']);
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const { open_revision: open } = read(dir, '.feature-map/manifest.json').sync;
  const report = fmap(dir, 'sync', 'report');
  assert.strictEqual(report.code, 0, report.out);
  assert.strictEqual(report.stdout, fmap(dir, 'sync', 'report', open).stdout);
  assert.match(report.stdout, /^# Change impact \w{7} to \w{7}\n\nStatus: \*\*open\*\*/);
  const unknown = fmap(dir, 'sync', 'report', 'rev.nope');
  assert.deepStrictEqual([unknown.code, unknown.out.trim()], [1, 'No revision has the id "rev.nope". Run "fmap sync report <revision id>" with the id that "fmap sync complete" printed.']);
});

test('reaffirm carries line ranges past inserted lines, and lines inserted just above a range mark it stale', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  const text = fs.readFileSync(service, 'utf8').split('\n');
  // A guard inserted directly above submitOrder, outside every cited line.
  text.splice(5, 0, '// Orders from the sandbox tenant are refused upstream.', '');
  fs.writeFileSync(service, text.join('\n'));
  const head = commit('note the sandbox guard');
  assert.match(fmap(dir, 'stale').out, /ev\.order-service\.submit\s+M\s+src\/orders\/order-service\.js/);
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit', 'ev.order-tests.submit');
  assert.strictEqual(r.code, 0, r.out);
  const next = read(dir, `${E}ev.order-service.submit.at-${head.slice(0, 7)}.json`);
  assert.deepStrictEqual(next.sources.map((s) => s.lines), ['4', '8-16'], 'ranges below the insertion move down by two lines');
  assert.strictEqual(fmap(dir, 'validate').code, 0, 'the symbols sit inside the carried ranges');
  assert.strictEqual(fmap(dir, 'reaffirm', 'ev.order-service.submit').code, 1, 'superseded evidence cannot be reaffirmed');

  assert.match(fmap(dir, 'reaffirm', 'ev.order-service.run-threshold').out, /runtime_execution evidence\. Repeat the test or the run/);
});

test('reaffirm can drop a claim, or write a draft to correct with set', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000'));
  const head = commit('lower the threshold');
  const next = `${E}ev.order-service.submit.at-${head.slice(0, 7)}.json`;
  assert.strictEqual(fmap(dir, 'reaffirm', 'ev.order-service.submit', '--drop', 'rule.nope').code, 1, 'a --drop that matches no claim is refused');
  const drafted = fmap(dir, 'reaffirm', '--draft', 'ev.order-service.submit');
  assert.strictEqual(drafted.code, 0, drafted.out);
  assert.match(drafted.out, /Wrote ev\.order-service\.submit\.at-\w+ as a draft[\s\S]*claims\.0 \(feat\.order\.submit\): /);
  // A draft fails validation until its TODO is replaced, and set corrects a claim in place.
  assert.match(read(dir, next).method, /^TODO: /);
  assert.match(fmap(dir, 'validate').out, /method: Replace the TODO/);
  const at = path.basename(next, '.json');
  assert.strictEqual(fmap(dir, 'set', at, 'claims.0.claim', 'Submits for approval above 5,000.').code, 0);
  assert.strictEqual(fmap(dir, 'set', at, 'method', 'Re-read the threshold, now 5,000.').code, 0);
  validates(dir);
  assert.strictEqual(read(dir, next).claims[0].claim, 'Submits for approval above 5,000.');
  // A successor already at the target is corrected in place with set, not reaffirmed again.
  assert.match(fmap(dir, 'reaffirm', at, '--draft').out, new RegExp(`${at.replace(/\./g, '\\.')} is already at \\w{7}\\. To correct it, run fmap set`));
  fs.rmSync(path.join(dir, next));
  const dropped = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--drop', 'rule.order.approval-threshold');
  assert.match(dropped.out, /Dropped these claims of ev\.order-service\.submit[\s\S]*"record": "rule\.order\.approval-threshold"/, '--drop prints what it left out');
  // The rule lost its only source evidence, so validation now asks for fresh evidence of the changed rule.
  assert.match(dropped.out, /Wrote ev\.order-service\.submit\.at-[\s\S]*ERROR .*rule\.order\.approval-threshold\.json: knowledge\.assessment: "code_supported" needs live evidence/);
  // That error is the expected next step after --drop, so the command still succeeds and a chain carries on.
  assert.match(dropped.out, /The errors on rule\.order\.approval-threshold follow from --drop\./);
  assert.strictEqual(dropped.code, 0, dropped.out);
  assert.deepStrictEqual(read(dir, next).claims.map((c) => c.record), ['feat.order.submit', 'flow.order.submit']);
  // --removed drops the claims and marks the record removed in one command, for functionality the change took away.
  fs.rmSync(path.join(dir, next));
  const gone = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--removed', 'rule.order.approval-threshold');
  assert.strictEqual(gone.code, 0, gone.out);
  assert.match(gone.out, /Marked rule\.order\.approval-threshold removed\. When a new record replaces it, run fmap set rule\.order\.approval-threshold lifecycle\.superseded_by <new id>\./);
  assert.strictEqual(read(dir, '.feature-map/rules/rule.order.approval-threshold.json').lifecycle.status, 'removed');
  assert.doesNotMatch(gone.out, /ERROR .*rule\.order\.approval-threshold\.json: knowledge\.assessment/);
  assert.match(fmap(dir, 'reaffirm', 'ev.order-tests.submit', '--removed', 'ev.order-tests.submit').out, /--removed takes the id of a domain, capability, module, component, feature, workflow, rule, or outcome, and/);
});

test('reaffirm keeps rests_on, and refuses to leave a claim resting on no source', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.order-service.submit.json', (e) => {
    e.claims.find((c) => c.record === 'flow.order.submit').rests_on = ['submitOrder'];
    e.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on = ['APPROVAL_THRESHOLD', 'submitOrder'];
  });
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 10000 '));
  const head = commit('a trailing space');
  const refused = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--drop-source', 'src/orders/order-service.js:submitOrder');
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, /the claim on flow\.order\.submit rests only on sources that --drop-source takes out/);
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--drop-source', 'src/orders/order-service.js:APPROVAL_THRESHOLD', '--add-source', 'src/orders/order-service.js:LIMIT:4');
  assert.match(r.out, /claims with rests_on do not rest on LIMIT\. To add it to one, run fmap set ev\.order-service\.submit\.at-\w{7} claims\.<number>\.rests_on\+ LIMIT/);
  const next = read(dir, `${E}ev.order-service.submit.at-${head.slice(0, 7)}.json`);
  assert.deepStrictEqual(next.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on, ['submitOrder']);
  assert.deepStrictEqual(next.claims.find((c) => c.record === 'flow.order.submit').rests_on, ['submitOrder']);
  const set = fmap(dir, 'set', next.id, 'claims.2.rests_on+', 'LIMIT');
  assert.strictEqual(set.code, 0, set.out);
  assert.deepStrictEqual(read(dir, `${E}${next.id}.json`).claims[2].rests_on, ['submitOrder', 'LIMIT']);
});

test('a reaffirmed successor whose claims changed must say what was re-read', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 10000 '));
  const head = commit('a trailing space');
  assert.strictEqual(fmap(dir, 'reaffirm', 'ev.order-service.submit').code, 0);
  const at = `ev.order-service.submit.at-${head.slice(0, 7)}`;
  assert.doesNotMatch(fmap(dir, 'validate').out, /still hold/);
  assert.strictEqual(fmap(dir, 'set', at, 'claims+', '{"record": "outcome.order.submitted", "claim": "An order at or under the threshold is submitted."}', '--json').code, 0);
  assert.match(fmap(dir, 'validate').out, new RegExp(`${at.replace(/\./g, '\\.')}\\.json: method: it says the claims still hold, and claims were added or changed since ev\\.order-service\\.submit\\. Say what you re-read and what you found`));
  assert.strictEqual(fmap(dir, 'set', at, 'method', 'Re-read the threshold, and the submitted outcome it leads to.').code, 0);
  assert.doesNotMatch(fmap(dir, 'validate').out, /still hold/);
});

test('a feature with no domain draws no warning while a classify task names it', () => {
  const dir = copy();
  edit(dir, F + 'feat.supplier.suspend.json', (f) => { delete f.classification.domain; });
  assert.match(fmap(dir, 'validate').out, /feat\.supplier\.suspend\.json: classification\.domain: the feature has no owning domain\. Name one with fmap set feat\.supplier\.suspend classification\.domain <domain id>, after fmap new domain <domain id>/, 'the warning gives the commands that clear it');
  const add = fmap(dir, 'task', 'add', '--target', 'feat.supplier.suspend', '--work', 'classify', '--objective', 'Settle the domain of suspending a supplier');
  assert.strictEqual(add.code, 0, add.out);
  assert.doesNotMatch(fmap(dir, 'validate').out, /no owning domain/);
});

test('a listed record changed by another file counts as found by re-investigation', () => {
  const { dir, commit } = repo();
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  fs.writeFileSync(path.join(dir, 'src/orders/notice.js'), 'module.exports = "Orders over the limit wait for approval.";\n');
  commit('a supplier on hold is not active; a notice on orders');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  assert.deepStrictEqual(read(dir, revFile).changes.find((c) => c.record === 'rule.supplier.active').paths, ['src/shared/rules.js']);
  assert.match(read(dir, revFile).changes.find((c) => c.record === 'rule.supplier.active').reasons[0], /lines 4-6 of src\/shared\/rules\.js changed \(line 5 edited\)/, 'the reason names the changed line inside the cited range');
  assert.match(fmap(dir, 'sync', 'classify', 'feat.order.submit', 'behaviour_changed', '--cause', 'src/nope.js').out, /did not change between/);
  // A file of judgements does the work of one command per group.
  write(dir, 'judgements.json', [{ records: ['feat.order.submit'], classification: 'behaviour_changed', note: 'Shows a notice', cause: 'src/orders/notice.js' }]);
  const batch = fmap(dir, 'sync', 'classify', '--from', 'judgements.json');
  assert.strictEqual(batch.code, 0, batch.out);
  const entry = read(dir, revFile).changes.find((c) => c.record === 'feat.order.submit');
  assert.strictEqual(entry.cause, 'src/orders/notice.js');
  assert.strictEqual(entry.unflagged, true, 'the flag through the supplier rule was a coincidence');
  const impact = fmap(dir, 'sync', 'report', read(dir, revFile).id).stdout;
  assert.match(impact, /Caused by a change to `src\/orders\/notice\.js`, not by the change that flagged it/);
  const listed = impact.split('## Records that may be affected through a shared rule or workflow')[1].split('## ')[0];
  assert.match(listed, /\*\*.*\(`feat\.order\.submit`\) — behaviour changed/, 'a listed record keeps its place on the page once classified');
  assert.doesNotMatch(impact.split('## Records whose evidence changed')[1].split('## ')[0], /feat\.order\.submit/);
  // Once complete, the counts say why a listed record that changed is not counted as listed.
  edit(dir, revFile, (r) => void (r.status = 'complete'));
  const done = fmap(dir, 'sync', 'report', read(dir, revFile).id).stdout;
  // notice.js is a new file, and sync listed it as one.
  assert.match(done, /1 existing record\(s\) changed through a file that sync listed as new or with no evidence referring to it[^\n]*1 of those was flagged or listed, but a change to another file made the difference, so they count here and not above/);
});

test('reaffirm fails only on errors in what it wrote or the records it backs', () => {
  const { dir, commit } = repo();
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' "));
  commit('spacing');
  // Another agent's record, half written.
  write(dir, F + 'feat.half.json', { schema_version: SCHEMA_VERSION, id: 'feat.half', kind: 'feature' });
  const r = fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /other validation error\(s\) are in records this command did not touch/);
});

test('fmap new evidence --supersedes starts a replacement with a claim to write per record', () => {
  const dir = copy();
  const r = fmap(dir, 'new', 'evidence', 'ev.order-service.threshold-check', '--supersedes', 'ev.order-service.submit');
  assert.strictEqual(r.code, 0, r.out);
  const draft = JSON.parse(r.stdout);
  assert.strictEqual(draft.supersedes, 'ev.order-service.submit');
  assert.deepStrictEqual(draft.claims.map((c) => c.claim), draft.claims.map(() => ''));
  assert.ok(draft.claims.some((c) => c.record === 'rule.order.approval-threshold'));
  assert.match(fmap(dir, 'new', 'evidence', 'ev.x', '--supersedes', 'ev.nope').out, /No evidence record has the id "ev\.nope"/);
  // A second check the change added replaces the same evidence, while the first replacement sits at this commit.
  write(dir, E + 'ev.order-service.threshold-check.json', { ...draft, sources: [{ path: 'src/orders/order-service.js' }], claims: [{ record: 'rule.order.approval-threshold', claim: 'Checks the threshold.' }], method: 'Read it.' });
  assert.strictEqual(fmap(dir, 'new', 'evidence', 'ev.order-service.limit-check', '--supersedes', 'ev.order-service.submit').code, 0);
  edit(dir, E + 'ev.order-service.threshold-check.json', (e) => void (e.commit = 'an older commit'));
  assert.match(fmap(dir, 'new', 'evidence', 'ev.y', '--supersedes', 'ev.order-service.submit').out, /superseded by evidence at another commit/);
});

test('reaffirm repeats a warning that a carried claim drew', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => {
    e.claims[0].absence = true;
    e.claims[0].claim = 'The rule does not read the HOLDS setting.';
    e.sources = [{ path: 'src/shared/rules.js' }];
  });
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/shared/rules.js'), '\n');
  commit('touch the rules');
  assert.match(fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active').out, /WARNING .*supplier-active\.at-\w+\.json: claims\[0\]\.claim: this claim of absence says what the code does not read.* Reword the claim with fmap set\./);
});

test('reaffirm notes a range that grew because lines were added inside it', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  const text = fs.readFileSync(service, 'utf8').split('\n');
  text.splice(9, 0, '  // A new helper call lands inside the cited range.');
  fs.writeFileSync(service, text.join('\n'));
  commit('add a line inside submitOrder');
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--draft');
  assert.match(r.out, /NOTE lines 6-14 of src\/orders\/order-service\.js grew to 6-15, because 1 line\(s\) were added inside them\. New or rewritten: 10\. The rest of the range: 6-9 and 11-15\. .*: fmap set ev\.order-service\.submit\.at-\w+ sources\.1\.lines "<lines>"/);
  // The command the NOTE gives corrects the successor reaffirm wrote.
  const id = r.out.match(/Wrote (\S+) as a draft/)[1];
  assert.strictEqual(fmap(dir, 'set', id, 'sources.1.lines', '6-14').code, 0);
  assert.strictEqual(read(dir, `.feature-map/evidence/${id}.json`).sources[1].lines, '6-14');
});

test('reaffirm notes a symbol that left its carried range', () => {
  const { dir, commit } = repo();
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replaceAll('APPROVAL_THRESHOLD', 'APPROVAL_LIMIT'));
  commit('rename the threshold');
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--draft');
  assert.match(r.out, /NOTE "APPROVAL_THRESHOLD" is no longer in lines 4 of src\/orders\/order-service\.js\. Cite where it is now: fmap set (\S+) sources\.0\.lines "<lines>"\. Or take the source out: fmap set \1 sources- src\/orders\/order-service\.js:APPROVAL_THRESHOLD\./);
  // A source is named by path and symbol, so the command the NOTE gives takes it out.
  const id = r.out.match(/Wrote (\S+) as a draft/)[1];
  assert.strictEqual(fmap(dir, 'set', id, 'sources-', 'src/orders/order-service.js:APPROVAL_THRESHOLD').code, 0);
  assert.ok(!read(dir, `.feature-map/evidence/${id}.json`).sources.some((x) => x.symbol === 'APPROVAL_THRESHOLD'));
});

test('one evidence record may supersede several', () => {
  const dir = copy();
  const a = read(dir, `${E}ev.order-service.submit.json`);
  const b = read(dir, `${E}ev.order-tests.submit.json`);
  write(dir, `${E}ev.order.merged.json`, { ...a, id: 'ev.order.merged', claims: [...a.claims, ...b.claims], supersedes: [a.id, b.id] });
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
  assert.doesNotMatch(fmap(dir, 'show', 'feat.order.submit').out, /ev\.order-tests\.submit /, 'superseded evidence no longer counts');
});

test('classify takes several causes, and map_corrected is counted apart', () => {
  const { dir, commit } = repo();
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  fs.writeFileSync(path.join(dir, 'src/orders/notice.js'), 'module.exports = "Orders over the limit wait for approval.";\n');
  commit('a supplier on hold is not active; a notice on orders');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const r = fmap(dir, 'sync', 'classify', 'feat.order.submit', 'behaviour_changed', '--cause', 'src/shared/rules.js', '--cause', 'src/orders/notice.js');
  assert.strictEqual(r.code, 0, r.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  const entry = read(dir, revFile).changes.find((c) => c.record === 'feat.order.submit');
  assert.deepStrictEqual(entry.cause, ['src/shared/rules.js', 'src/orders/notice.js']);
  assert.ok(!entry.unflagged, 'one of the causes is the file that flagged it');
  assert.strictEqual(fmap(dir, 'sync', 'classify', 'rule.supplier.active', 'map_corrected', '--note', 'The record named the wrong status').code, 0);
  // A record that changed, and was also wrong before, keeps its change and says so.
  assert.strictEqual(fmap(dir, 'sync', 'classify', 'feat.supplier.suspend', 'rule_changed', '--corrected', '--note', 'Suspension needs approval now').code, 0);
  assert.strictEqual(read(dir, revFile).changes.find((c) => c.record === 'feat.supplier.suspend').corrected, true);
  assert.strictEqual(fmap(dir, 'validate').code, 0);
  edit(dir, revFile, (rev) => void (rev.status = 'complete'));
  const page = fmap(dir, 'sync', 'report', read(dir, revFile).id).stdout;
  assert.match(page, /Caused by a change to `src\/shared\/rules\.js` and `src\/orders\/notice\.js`/);
  assert.match(page, /2 record\(s\) were missing from the map or wrong before the change, and re-investigation corrected them: Supplier must be active, Suspend Supplier/);
  assert.match(page, /The record was missing from the map or wrong before the change, and re-investigation corrected it/);
});

test('an existing feature first mapped during sync counts as a correction, not as a new record', () => {
  const { dir, commit } = repo();
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  commit('a supplier on hold is not active');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const suspend = read(dir, F + 'feat.supplier.suspend.json');
  write(dir, F + 'feat.supplier.reinstate.json', { ...suspend, id: 'feat.supplier.reinstate', name: 'Reinstate Supplier', knowledge: { ...suspend.knowledge, assessment: 'inferred' } });
  const r = fmap(dir, 'sync', 'classify', 'feat.supplier.reinstate', 'map_corrected', '--note', 'Reinstating was there before the change, and the map lacked it');
  assert.strictEqual(r.code, 0, r.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  edit(dir, revFile, (rev) => void (rev.status = 'complete'));
  const page = fmap(dir, 'sync', 'report', read(dir, revFile).id).stdout;
  assert.match(page, /0 new record\(s\) were added\./);
  assert.match(page, /1 record\(s\) were missing from the map or wrong before the change, and re-investigation corrected them: Reinstate Supplier/);
});

test('a record changed through a file that sync listed with no evidence is not counted as missed', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/orders/notice.js'), 'module.exports = "Orders wait for approval.";\n');
  const withNotice = commit('notice');
  edit(dir, '.feature-map/manifest.json', (m) => void (m.sync.last_synchronized_commit = withNotice));
  commit('map');
  fs.writeFileSync(path.join(dir, 'src/orders/notice.js'), 'module.exports = "Orders over the limit wait for approval.";\n');
  commit('a clearer notice');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const suspend = read(dir, F + 'feat.supplier.suspend.json');
  write(dir, F + 'feat.order.notice.json', { ...suspend, id: 'feat.order.notice', name: 'Order Notice', knowledge: { ...suspend.knowledge, assessment: 'inferred' } });
  const r = fmap(dir, 'sync', 'classify', 'feat.order.notice', 'behaviour_changed', '--corrected', '--cause', 'src/orders/notice.js');
  assert.strictEqual(r.code, 0, r.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  assert.deepStrictEqual(read(dir, revFile).unmapped.modified, ['src/orders/notice.js']);
  edit(dir, revFile, (rev) => void (rev.status = 'complete'));
  const page = fmap(dir, 'sync', 'report', read(dir, revFile).id).stdout;
  assert.match(page, /0 existing record\(s\) changed for a reason sync did not flag/);
  assert.match(page, /1 existing record\(s\) changed through a file that sync listed as new or with no evidence referring to it, and re-investigation found them: Order Notice/);
  assert.match(page, /corrected them: Order Notice\. 1 of those also changed in this range, so a line above counts them too\./);
});

test('a second replacement of the same evidence starts only with the records still to claim', () => {
  const { dir, commit } = repo();
  const head = commit('map');
  write(dir, E + 'ev.order-service.threshold-check.json', {
    schema_version: SCHEMA_VERSION, id: 'ev.order-service.threshold-check', kind: 'evidence', type: 'source_trace', commit: head,
    sources: [{ path: 'src/orders/order-service.js' }], claims: [{ record: 'rule.order.approval-threshold', claim: 'Checks the threshold.' }],
    method: 'Read it.', observed_at: '2026-01-01T00:00:00Z', supersedes: 'ev.order-service.submit',
  });
  const r = fmap(dir, 'new', 'evidence', 'ev.order-service.limit-check', '--supersedes', 'ev.order-service.submit');
  assert.strictEqual(r.code, 0, r.out);
  const draft = JSON.parse(r.stdout);
  assert.ok(!draft.claims.some((c) => c.record === 'rule.order.approval-threshold'));
  assert.ok(draft.claims.some((c) => c.record === 'feat.order.submit'));
});

test('task done does not stop on a warning that a claim carried unchanged from the evidence it supersedes drew', () => {
  const { dir, id, successor } = claimedReaffirm('The rule does not read the HOLDS setting.');
  fmap(dir, 'set', successor, 'method', 'Re-read the rules file; only a blank line was added.');
  const r = fmap(dir, 'task', 'done', id, '--done', 'Re-read the rules');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /1 warning\(s\) on claims carried unchanged from the evidence they supersede/);
});

test('task done does not stop on a long range that reaffirm carried and widened from the evidence it supersedes', () => {
  const { dir, commit } = repo();
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.appendFileSync(service, '\n'.repeat(60));
  const head = commit('pad the service');
  edit(dir, E + 'ev.order-service.submit.json', (e) => void ((e.commit = head), (e.sources[1].lines = '6-55')));
  commit('map');
  const text = fs.readFileSync(service, 'utf8').split('\n');
  text.splice(9, 0, ...Array.from({ length: 11 }, (_, i) => `  // step ${i + 1}`));
  fs.writeFileSync(service, text.join('\n'));
  commit('add steps inside submitOrder');
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '1');
  fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'reinvestigate', '--objective', 'Re-read submitOrder', '--importance', '5');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  const draft = fmap(dir, 'reaffirm', 'ev.order-service.submit', '--draft');
  const successor = draft.out.match(/Wrote (\S+) as a draft/)[1];
  fmap(dir, 'set', successor, 'method', 'Re-read submitOrder; the added lines are comments.');
  const r = fmap(dir, 'task', 'done', id, '--done', 'Re-read submitOrder');
  assert.match(r.out, /lines 6-66 of src\/orders\/order-service\.js are 61 lines/);
  assert.strictEqual(r.code, 0, r.out);
});
