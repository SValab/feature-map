'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEMA_VERSION } = require('../lib/store');
const { spawnSync } = require('child_process');
const { APP, tmp, read, write, edit, fmap, validates, git, repo, rejects, E, actionRepo, runs, P, folders, ran, mapChanges, RUN, ACCEPT, imports, acceptAndImport, mapApart } = require('../testing/harness');

test('an action whose cited source changed is listed by sync, and can be classified', () => {
  const { dir, base, commit } = repo();
  write(dir, '.feature-map/actions/act.order.submit.json', {
    schema_version: SCHEMA_VERSION,
    id: 'act.order.submit',
    kind: 'action',
    name: 'Submit a purchase order',
    feature: 'feat.order.submit',
    entry: 'entry.order.submit.api',
    outcome: 'outcome.order.pending-approval',
    navigate: 'act.order.submit/navigate.js',
    check: 'act.order.submit/check.js',
  });
  write(dir, E + 'ev.act-order-submit.source.json', {
    schema_version: SCHEMA_VERSION,
    id: 'ev.act-order-submit.source',
    kind: 'evidence',
    type: 'source_trace',
    commit: base,
    sources: [
      { path: 'src/orders/order-service.js', symbol: 'APPROVAL_THRESHOLD', lines: '4' },
      { path: 'src/orders/order-service.js', symbol: 'submitOrder', lines: '6-14' },
    ],
    claims: [{ record: 'act.order.submit', claim: 'The action submits an order and expects it to wait for approval above the threshold.', rests_on: ['submitOrder', 'APPROVAL_THRESHOLD'] }],
    method: 'Read the source the action drives',
    observed_at: '2026-10-25T15:50:00Z',
  });
  commit('map');
  const valid = fmap(dir, 'validate');
  assert.strictEqual(valid.code, 0, valid.out);
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 12000'));
  commit('raise the threshold');
  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.ok(rev.changes.some((c) => c.record === 'act.order.submit'), rev.changes.map((c) => c.record).join(', '));
  const classified = fmap(dir, 'sync', 'classify', 'act.order.submit', 'behaviour_changed', '--note', 'The threshold the action expects moved');
  assert.strictEqual(classified.code, 0, classified.out);
});

test('action run writes each run to its own run folder, and leaves the map as it was', () => {
  const { dir, commit } = actionRepo();
  const nav = path.join(dir, '.feature-map/actions/act.order.submit/navigate.js');
  fs.appendFileSync(nav, "\nconst go = module.exports;\nmodule.exports = async (input) => { if (input.reference === 'BROKEN') throw new Error('the order page is gone'); return go(input); };\n");
  commit('a navigate that can fail');
  const work = tmp();
  const args = ['action', 'run', 'act.order.submit', '--env', 'Node on a developer machine, fixture source', '--input', 'reference=PO-1', '--input', 'quantity=1'];
  const passed = fmap(dir, ...args, '--input', 'unitPrice=10001', { FMAP_WORK: work });
  assert.strictEqual(passed.code, 0, passed.out);
  assert.match(passed.out, /passed[\s\S]*"total": 10001/);
  assert.ok(passed.out.includes(folders(work)[0]), `the output names the run folder\n${passed.out}`);
  const [first] = ran(work);
  assert.strictEqual(first.type, 'api_response', 'an api entry point gives api_response evidence');
  assert.strictEqual(first.test.result, 'passed');
  assert.strictEqual(first.claims[0].record, 'act.order.submit');
  assert.deepStrictEqual(first.sources, [{ path: 'src/orders/order-service.js', symbol: 'submitOrder', lines: '6-14' }], 'the run cites the source the action rests on');

  const failed = fmap(dir, ...args, '--input', 'unitPrice=10000', { FMAP_WORK: work });
  assert.strictEqual(failed.code, 1, failed.out);
  assert.match(failed.out, /failed in check: order PO-1 is submitted/);
  assert.doesNotMatch(failed.out, /Queued/);
  const [, second] = ran(work);
  assert.strictEqual(second.test.result, 'failed');
  const broken = fmap(dir, ...args, '--input', 'unitPrice=10001', '--input', 'reference=BROKEN', { FMAP_WORK: work });
  assert.strictEqual(broken.code, 1, broken.out);
  assert.match(broken.out, /failed in navigate: the order page is gone/);
  assert.strictEqual(ran(work)[2].observed, 'navigate failed: the order page is gone');
  assert.strictEqual(mapChanges(dir), '', 'no run changed a file in the map, nor queued a task');
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: untested/, 'a run counts only once it is in the map');

  assert.strictEqual(fmap(dir, 'import', folders(work)[0]).code, 0);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: unaccepted/, 'a run alone does not show that the check can fail');
  const imported = fmap(dir, 'import', folders(work)[1]);
  assert.strictEqual(imported.code, 0, imported.out);
  assert.match(imported.out, /The run failed\. Queued task\.\S+ to repair act\.order\.submit/);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: broken/);
  const tasks = path.join(dir, '.feature-map/exploration/tasks');
  const [task] = fs.readdirSync(tasks).map((f) => read(dir, `.feature-map/exploration/tasks/${f}`)).filter((t) => t.work === 'reinvestigate');
  assert.strictEqual(task.target, 'act.order.submit');
  assert.match(task.objective, /with the inputs \{"reference":"PO-1","quantity":1,"unitPrice":10000\}: order PO-1 is submitted\. navigate finished, and act\.order\.submit\/check\.js found the outcome missing[\s\S]*import the passing run with fmap import <run folder>/);
  validates(dir);
});

test('fmap import copies a run record into the map without its files, and supersedes the live run before it', () => {
  const { dir, commit } = actionRepo();
  const nav = path.join(dir, '.feature-map/actions/act.order.submit/navigate.js');
  fs.writeFileSync(nav, `require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, 'trace.txt'), 'trace');\n${fs.readFileSync(nav, 'utf8')}`);
  commit('a navigate that writes a file');
  const work = tmp();
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  const [first, second] = ran(work);
  const r = fmap(dir, 'import', folders(work)[0]);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`Imported ${first.id.replace(/\./g, '\\.')}`));
  const { artifacts, check_hash: hash, ...rest } = first;
  assert.deepStrictEqual(artifacts, ['trace.txt']);
  assert.match(hash, /^[0-9a-f]{64}$/, 'the run folder keeps the hash of the check that ran');
  assert.deepStrictEqual(read(dir, E + `${first.id}.json`), rest, 'the map holds the record without its files or the check\'s hash');
  assert.ok(fs.existsSync(path.join(folders(work)[0], 'trace.txt')), 'the files stay in the run folder');

  // A record written before the first import supersedes nothing; the map now holds a run it replaces.
  assert.strictEqual(second.supersedes, undefined);
  assert.strictEqual(fmap(dir, 'import', folders(work)[1]).code, 0);
  assert.strictEqual(read(dir, E + `${second.id}.json`).supersedes, first.id, 'import works out the run it replaces from the map');
  validates(dir);
});

test('a run leaves out a source whose symbol a later change took out of its carried lines', () => {
  const { dir, commit } = actionRepo();
  edit(dir, E + 'ev.act-order-submit.source.json', (e) => void e.sources.push({ path: 'src/orders/order-service.js', symbol: 'EMPTY_ORDER', lines: '8' }));
  commit('cite the empty order check');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace("throw new Error('EMPTY_ORDER')", "throw new Error('NO_LINES')"));
  commit('rename the empty order error');
  const work = tmp();
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  const [run] = ran(work);
  assert.deepStrictEqual(run.sources, [{ path: 'src/orders/order-service.js', symbol: 'submitOrder', lines: '6-14' }]);
  const r = fmap(dir, 'import', folders(work)[0]);
  assert.strictEqual(r.code, 0, r.out);
  validates(dir);
});

test('fmap import of an older run after a newer one leaves the newer run the one that counts', () => {
  const { dir } = actionRepo();
  const work = tmp();
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  assert.strictEqual(fmap(dir, ...RUN.slice(0, -1), 'unitPrice=10000', '--work', work).code, 1);
  const [older, newer] = ran(work);
  // An abbreviated, upper-case commit that the repository holds is read as the full commit.
  edit(folders(work)[0], require('../lib/action').RUN_FILE, (r) => void (r.commit = r.commit.slice(0, 10).toUpperCase()));
  assert.strictEqual(fmap(dir, 'import', folders(work)[1]).code, 0);
  const r = fmap(dir, 'import', folders(work)[0]);
  assert.strictEqual(r.code, 0, r.out);
  const imported = read(dir, E + `${older.id}.json`);
  assert.strictEqual(imported.commit, older.commit, 'the map holds the full commit');
  assert.strictEqual(imported.supersedes, undefined, 'the older run supersedes no newer run');
  assert.strictEqual(read(dir, E + `${newer.id}.json`).supersedes, undefined);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: broken/, 'the newer, failed run still counts');
});

test('fmap import of a passing run marks the outcome of its action as assessed at the run\'s commit', () => {
  const { dir, base, commit } = actionRepo();
  const O = '.feature-map/outcomes/outcome.order.pending-approval.json';
  const work = tmp();
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  const older = git(dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'later.txt'), 'A later change.\n');
  const later = commit('a later change');
  assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  assert.strictEqual(fmap(dir, ...RUN.slice(0, -1), 'unitPrice=10000', '--work', work).code, 1);
  const [atOlder, atLater, failed] = folders(work);

  // An outcome with no provenance gets the run's commit as both.
  assert.strictEqual(fmap(dir, 'import', atLater).code, 0);
  assert.deepStrictEqual(read(dir, O).provenance, { first_observed_commit: later, last_assessed_commit: later });
  // An older run moves first_observed_commit back, and leaves last_assessed_commit at the newer commit.
  assert.strictEqual(fmap(dir, 'import', atOlder).code, 0);
  assert.deepStrictEqual(read(dir, O).provenance, { first_observed_commit: older, last_assessed_commit: later });
  // A failed run assesses nothing.
  edit(dir, O, (o) => void (o.provenance = { first_observed_commit: base, last_assessed_commit: base }));
  assert.strictEqual(fmap(dir, 'import', failed).code, 0);
  assert.deepStrictEqual(read(dir, O).provenance, { first_observed_commit: base, last_assessed_commit: base });
});

test('fmap import refuses a repeat, an unknown action, an unknown commit, an acceptance probe, and a folder with no run', () => {
  const { dir } = actionRepo();
  const work = tmp();
  for (let n = 0; n < 4; n++) assert.strictEqual(fmap(dir, ...RUN, '--work', work).code, 0);
  const [once, nowhere, unknown, probe] = folders(work);
  const F = require('../lib/action').RUN_FILE;
  edit(nowhere, F, (r) => void (r.test.name = 'act.order.gone'));
  edit(unknown, F, (r) => void (r.commit = 'f'.repeat(40)));
  fs.writeFileSync(path.join(probe, 'accept-probe'), '');
  const refusals = [
    [nowhere, /the map has no action with that id/],
    [unknown, /f{40}, which is no commit in this repository/],
    [probe, /expected to fail, to show that the check can fail/],
    [tmp(), /holds no run\.json/],
  ];
  for (const [folder, why] of refusals) {
    const r = fmap(dir, 'import', folder);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, why);
  }
  assert.strictEqual(mapChanges(dir), '', 'a refused import leaves the map as it was');
  assert.strictEqual(fmap(dir, 'import', once).code, 0);
  const again = fmap(dir, 'import', once);
  assert.strictEqual(again.code, 1, again.out);
  assert.match(again.out, /already holds ev\.order\.submit\.run\.\S+\. A run is imported once/);
});

test('action run from another folder, with --root, leaves the map as it was', () => {
  const { dir } = actionRepo();
  const [elsewhere, work] = [tmp(), tmp()];
  const r = fmap(elsewhere, 'action', 'run', 'act.order.submit', '--root', dir, '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(ran(work)[0].test.result, 'passed');
  assert.strictEqual(mapChanges(dir), '');
  assert.deepStrictEqual(fs.readdirSync(elsewhere), [], 'the run wrote nothing in the folder it ran from');
});

test('the work folder comes from --work, then FMAP_WORK, then the temp directory', () => {
  const { dir } = actionRepo();
  const [option, variable, temp] = [tmp(), tmp(), tmp()];
  const args = ['action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001'];
  const env = { TEMP: temp, TMP: temp, TMPDIR: temp };
  assert.strictEqual(fmap(dir, ...args, '--work', option, { ...env, FMAP_WORK: variable }).code, 0);
  assert.deepStrictEqual([folders(option).length, folders(variable).length], [1, 0], '--work wins over FMAP_WORK');
  assert.match(path.basename(folders(option)[0]), /^act\.order\.submit-\d{8}t\d{9}z$/, 'the run folder is named for the action and the time');
  assert.strictEqual(fmap(dir, ...args, { ...env, FMAP_WORK: variable }).code, 0);
  assert.strictEqual(folders(variable).length, 1);
  assert.strictEqual(fmap(dir, ...args, { ...env, FMAP_WORK: '' }).code, 0);
  assert.strictEqual(ran(path.join(temp, 'fmap-work')).length, 1, 'without either, the run goes to the temp directory');
});

test('navigate, check, and the version script get the run folder in FMAP_RUN_DIR, and what they write there stays', () => {
  const { dir, base, commit } = actionRepo();
  const A = path.join(dir, '.feature-map/actions');
  const writes = (name) => `require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, '${name}.txt'), '${name}');\n`;
  for (const s of ['navigate', 'check']) {
    const file = path.join(A, `act.order.submit/${s}.js`);
    fs.writeFileSync(file, writes(s) + fs.readFileSync(file, 'utf8'));
  }
  fs.writeFileSync(path.join(A, 'act.order.submit/version.js'), `${writes('version')}module.exports = async () => '${base}';\n`);
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.version = 'act.order.submit/version.js'));
  commit('scripts that write to the run folder');
  const work = tmp();
  const r = fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work);
  assert.strictEqual(r.code, 0, r.out);
  const [folder] = folders(work);
  for (const s of ['navigate', 'check', 'version']) assert.strictEqual(fs.readFileSync(path.join(folder, `${s}.txt`), 'utf8'), s);
  assert.deepStrictEqual(ran(work)[0].artifacts, ['check.txt', 'navigate.txt', 'version.txt'], 'the run record lists the files the scripts wrote');
  assert.strictEqual(mapChanges(dir), '');
});

test('each run folder holds a summary of the run, with every file in the folder and its size', () => {
  const { dir, commit } = actionRepo();
  const chk = path.join(dir, '.feature-map/actions/act.order.submit/check.js');
  fs.writeFileSync(chk, "require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, 'shot.png'), '12345');\n" + fs.readFileSync(chk, 'utf8'));
  commit('a check that writes a file');
  const work = tmp();
  const args = ['action', 'run', 'act.order.submit', '--env', 'Node, fixture source', '--input', 'reference=PO-1', '--input', 'quantity=1'];
  assert.strictEqual(fmap(dir, ...args, '--input', 'unitPrice=10001', '--work', work).code, 0);
  assert.strictEqual(fmap(dir, ...args, '--input', 'unitPrice=10000', '--work', work).code, 1);
  const [pass, fail] = folders(work).map((f) => fs.readFileSync(path.join(f, 'summary.md'), 'utf8'));
  const head = git(dir, 'rev-parse', 'HEAD');
  for (const s of [pass, fail]) {
    assert.match(s, /act\.order\.submit/);
    assert.match(s, /"reference":"PO-1"/, 'the summary holds the inputs');
    assert.ok(s.includes(head), 'the summary holds the commit');
    assert.match(s, /Node, fixture source/, 'the summary holds the environment');
    assert.match(s, /shot\.png \(5 bytes, written by the scripts\)/);
    assert.match(s, /run\.json \(\d+ bytes\)/);
  }
  assert.match(pass, /Result: passed\. Submit a purchase order reached/);
  assert.match(pass, /"total":10001/, 'the summary holds the outputs');
  assert.match(fail, /Result: failed\. Submit a purchase order did not reach/);
  assert.match(fail, /check failed: order PO-1 is submitted/, 'the summary names the script that failed and its error');
});

test('a script that exits with no result is named in the run record and the summary', () => {
  const { dir, commit } = actionRepo();
  const chk = path.join(dir, '.feature-map/actions/act.order.submit/check.js');
  fs.writeFileSync(chk, 'module.exports = () => process.exit(3);\n');
  commit('a check that exits');
  const work = tmp();
  const r = fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work);
  assert.strictEqual(r.code, 1, r.out);
  assert.doesNotMatch(r.out, /@@fmap/, 'the runner marks stay out of the output');
  assert.match(ran(work)[0].observed, /^check failed: the scripts exited with code 3 and no result/);
  assert.match(fs.readFileSync(path.join(folders(work)[0], 'summary.md'), 'utf8'), /check failed: the scripts exited with code 3/);
});

test('a run first deletes the run folders older than the keep period, by the time in their run records', () => {
  const { dir } = actionRepo();
  const work = tmp();
  const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
  const runRecord = (when) => ({ kind: 'evidence', id: 'ev.order.submit.run.20200101t000000000z', test: { name: 'act.order.submit' }, observed_at: when });
  // Each folder is named for a time long ago, so only the time in its run record can keep it.
  const plant = (parent, name, record) => {
    fs.mkdirSync(path.join(parent, name), { recursive: true });
    if (record) write(parent, `${name}/run.json`, record);
    fs.writeFileSync(path.join(parent, name, 'notes.txt'), 'x');
  };
  const W = path.join(work, P);
  plant(W, 'act.order.submit-20200101t000000000z', runRecord(ago(6)));
  plant(W, 'act.order.submit-20200102t000000000z', runRecord(ago(4)));
  plant(W, 'act.order.submit-20200103t000000000z', runRecord('never'));
  plant(W, 'act.order.submit-20200104t000000000z', { observed_at: ago(30) });
  plant(W, 'not-a-run-folder', undefined);
  plant(path.join(work, 'product.other'), 'act.order.submit-20200101t000000000z', runRecord(ago(30)));
  const args = ['action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work];
  const old = () => folders(work).map((f) => path.basename(f)).filter((n) => n.startsWith('act.order.submit-2020') || n === 'not-a-run-folder');

  assert.strictEqual(fmap(dir, ...args, { FMAP_KEEP_DAYS: '' }).code, 0);
  assert.deepStrictEqual(old(), ['act.order.submit-20200102t000000000z', 'act.order.submit-20200103t000000000z', 'act.order.submit-20200104t000000000z', 'not-a-run-folder'],
    'the keep period is 5 days by default; a folder without a run record, with a record that gives no time, or with a record fmap did not write stays');
  assert.ok(fs.existsSync(path.join(work, 'product.other', 'act.order.submit-20200101t000000000z')), 'the cleanup leaves the run folders of other maps alone');
  assert.strictEqual(fmap(dir, ...args, { FMAP_KEEP_DAYS: '3' }).code, 0);
  assert.deepStrictEqual(old(), ['act.order.submit-20200103t000000000z', 'act.order.submit-20200104t000000000z', 'not-a-run-folder'], 'FMAP_KEEP_DAYS sets the keep period');
  assert.strictEqual(folders(work).length - old().length, 2, 'the cleanup keeps the new runs');
  const bad = fmap(dir, ...args, { FMAP_KEEP_DAYS: 'soon' });
  assert.strictEqual(bad.code, 1);
  assert.match(bad.out, /FMAP_KEEP_DAYS/);
});

test('an action whose source changed after its last passing run shows as suspect', () => {
  const { dir, commit } = actionRepo();
  acceptAndImport(dir);
  commit('run');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace("throw new Error('EMPTY_ORDER')", "throw new Error('NO_LINES')"));
  commit('rename the error');
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: suspect/);
  const work = tmp();
  const again = fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'Node, fixture source', '--input', 'reference=PO-2', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work);
  assert.strictEqual(again.code, 0, again.out);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: suspect/, 'a run counts only once it is imported');
  assert.strictEqual(fmap(dir, 'import', folders(work)[0]).code, 0);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: trusted/, 'a passing run after the change trusts the action again');
});

test('a version script names the commit a run is recorded at', () => {
  const { dir, base, commit } = actionRepo();
  const A = path.join(dir, '.feature-map/actions');
  const file = path.join(A, 'act.order.submit.json');
  fs.writeFileSync(path.join(A, 'act.order.submit/version.js'), `module.exports = async () => '${base}';\n`);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), version: 'act.order.submit/version.js' }));
  commit('version');
  const args = ['action', 'run', 'act.order.submit', '--env', 'staging', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001'];
  const work = tmp();
  assert.strictEqual(fmap(dir, ...args, '--work', work).code, 0);
  assert.strictEqual(ran(work)[0].commit, base, 'the run is at the commit the version script returned');
  fs.writeFileSync(path.join(A, 'act.order.submit/version.js'), "module.exports = () => 'not-a-commit';\n");
  assert.match(fmap(dir, ...args, '--work', work).out, /returned "not-a-commit", which is no commit in this repository/);
  assert.strictEqual(folders(work).length, 1, 'a run that stops before its scripts run leaves no run folder');
});

test('action run refuses a missing environment, a missing input, and an unknown input before it runs', () => {
  const { dir } = actionRepo();
  const work = tmp();
  const W = { FMAP_WORK: work };
  const base = ['action', 'run', 'act.order.submit', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001'];
  assert.match(fmap(dir, ...base, W).out, /Missing --env/);
  assert.match(fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', W).out, /needs --input quantity=<number>/);
  assert.match(fmap(dir, ...base, '--env', 'x', '--input', 'colour=red', W).out, /takes no input "colour"/);
  assert.match(fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=lots', '--input', 'unitPrice=1', W).out, /quantity takes a number/);
  assert.match(fmap(dir, ...base, '--env', 'x', '--input', 'quantity=Infinity', W).out, /quantity takes a number/);
  assert.match(fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice').out, /--bad-input takes key=value/);
  const file = path.join(dir, '.feature-map/actions/act.order.submit.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), navigate: '../../src/orders/order-service.js' }));
  assert.match(fmap(dir, ...base, '--env', 'x', W).out, /is outside \.feature-map\/actions\//);
  assert.deepStrictEqual(runs(dir), [], 'nothing ran');
  assert.deepStrictEqual(folders(work), [], 'no run folder was made');
});

test('graph-diff reads the history of a map that sits in a subfolder of its repository', () => {
  const top = tmp();
  const map = path.join(top, 'maps', 'app');
  fs.cpSync(path.join(APP, '.feature-map'), path.join(map, '.feature-map'), { recursive: true });
  git(top, 'init', '-q');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'map');
  edit(map, '.feature-map/rules/rule.supplier.active.json', (r) => void (r.name = 'Supplier must be active to order'));
  assert.match(fmap(map, 'graph-diff', 'HEAD').out, /^changed {2}rule\.supplier\.active: name\n1 record\(s\) differ/);
});

test('a map reads its repository through --source, or the manifest source, and by default its own folder', () => {
  const { dir, map, head } = mapApart();
  assert.match(fmap(map, 'status').out, /Checked-out commit: not a Git repository/, 'by default the map reads the folder it sits in');
  assert.match(fmap(map, 'status', '--source', dir).out, new RegExp(`Checked-out commit: ${head}`));
  const v = fmap(map, 'validate', '--source', dir);
  assert.strictEqual(v.code, 0, v.out);
  const work = tmp();
  // navigate loads the order service from its working directory, so it passes only when that is the source.
  const r = fmap(map, ...RUN, '--source', dir, '--work', work);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(ran(work)[0].commit, head, 'the run is at the commit the source has checked out');
  assert.strictEqual(fmap(map, 'import', folders(work)[0], '--source', dir).code, 0);
  edit(map, '.feature-map/manifest.json', (m) => void (m.source = path.relative(map, dir)));
  assert.match(fmap(map, 'status').out, new RegExp(`Checked-out commit: ${head}`), 'a relative manifest source is read from the map root');
  assert.strictEqual(fmap(map, 'validate').code, 0);
});

test('an action applies to a branch only when its since commit is an ancestor of the branch tip', () => {
  const { dir, map, base, head } = mapApart();
  git(dir, 'branch', 'old', base);
  const A = '.feature-map/actions/act.order.submit.json';
  edit(map, A, (a) => void (a.since = head));
  assert.strictEqual(fmap(map, 'validate', '--source', dir).code, 0, 'since is a field of an action');
  const on = (branch) => fmap(map, 'action', 'applies', 'act.order.submit', branch, '--source', dir);
  assert.match(on('HEAD').out, /act\.order\.submit applies to HEAD/);
  assert.match(on('old').out, /act\.order\.submit does not apply to old/);
  edit(map, A, (a) => void delete a.since);
  assert.match(on('HEAD').out, /act\.order\.submit has no since commit/);
});

test('the guard compares old evidence with the checked-out commit of the manifest source', () => {
  const { dir, map, base, head } = mapApart();
  edit(map, '.feature-map/manifest.json', (m) => void (m.source = path.relative(map, dir)));
  const guard = (commit) => {
    edit(map, E + 'ev.act-order-submit.source.json', (e) => void (e.commit = commit));
    const input = { tool_name: 'Edit', cwd: map, tool_input: { file_path: path.join(map, E, 'ev.act-order-submit.source.json'), old_string: 'a', new_string: 'b' } };
    return spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'guard.js'), 'pre'], { input: JSON.stringify(input), encoding: 'utf8' }).stdout;
  };
  assert.match(guard(base), /was observed at .* and HEAD is /);
  assert.strictEqual(guard(head), '');
});

test('an action record takes facts, a Trigger, and words for watched values, watched rows, codes, and new rows', () => {
  const { dir } = actionRepo();
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => Object.assign(a, {
    facts: { 'supplier.active': { 0: 'was suspended', 1: 'was active' }, 'order.total': 'totalled {value}' },
    trigger: { key: 'job:expire-orders', sentence: 'the nightly order expiry runs' },
    watched: { status: 'order status', reference: 'Order' },
    watched_rows: { name: 'reference', about: 'kind', plural: 'orders' },
    codes: { status: { pending_approval: 'waiting for approval' } },
    new_rows: { orders: 'a new order {reference}' },
  }));
  const valid = fmap(dir, 'validate');
  assert.strictEqual(valid.code, 0, valid.out);
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.facts['order.total'] = 'totalled an amount'));
  assert.match(fmap(dir, 'validate').out, /facts\.order\.total: one sentence for every value must hold \{value\}/);
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.facts['order.total'] = 'totalled {value}', a.trigger = { key: 'job:expire-orders' }));
  assert.match(fmap(dir, 'validate').out, /trigger[^\n]*sentence/);
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.trigger.sentence = 'the nightly order expiry runs', delete a.watched_rows.plural));
  assert.match(fmap(dir, 'validate').out, /watched_rows[^\n]*plural/);
});

test('an action record says how it sets each value a line converts or null-tests, or why it cannot, and which log errors it expects', () => {
  const { dir } = actionRepo();
  const file = '.feature-map/actions/act.order.submit.json';
  edit(dir, file, (a) => Object.assign(a, {
    boundary_inputs: { 'req.body.qty': { input: 'qty' }, 'req.session.supplier': { cannot: 'the action signs in as one supplier' } },
    expected_errors: ['ORDER_LIMIT'],
    generated_columns: { app: { orders: ['created_at'] } },
  }));
  const valid = fmap(dir, 'validate');
  assert.strictEqual(valid.code, 0, valid.out);
  edit(dir, file, (a) => void (a.boundary_inputs['req.body.qty'] = { how: 'qty' }));
  assert.match(fmap(dir, 'validate').out, /boundary_inputs[^\n]*unknown property/);
  edit(dir, file, (a) => void (a.boundary_inputs['req.body.qty'] = {}));
  const empty = fmap(dir, 'validate');
  assert.notStrictEqual(empty.code, 0);
  assert.match(empty.out, /boundary_inputs\.req\.body\.qty: give exactly one of input/);
  edit(dir, file, (a) => void (a.boundary_inputs['req.body.qty'] = { input: 'qty', cannot: 'both' }));
  assert.match(fmap(dir, 'validate').out, /boundary_inputs\.req\.body\.qty: give exactly one of input/);
  edit(dir, file, (a) => void (a.boundary_inputs['req.body.qty'] = { input: 'qty' }, a.expected_errors = ['']));
  assert.match(fmap(dir, 'validate').out, /expected_errors/);
  edit(dir, file, (a) => void (a.expected_errors = ['ORDER_LIMIT'], a.generated_columns = { app: { orders: [] } }));
  assert.match(fmap(dir, 'validate').out, /generated_columns[^\n]*at least 1/);
});

test('a run records the trigger key, the roles of role inputs, and the facts, sign-ins, and captions the scripts noted', () => {
  const { dir, commit } = actionRepo();
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => Object.assign(a, {
    inputs: { ...a.inputs, buyer: 'role = buyer' },
    trigger: { key: 'job:expire-orders', sentence: 'the nightly order expiry runs' },
  }));
  const nav = path.join(dir, '.feature-map/actions/act.order.submit/navigate.js');
  fs.appendFileSync(nav, [
    '',
    'const go = module.exports;',
    "module.exports = async (input) => { require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, 'record.json'), JSON.stringify({ facts: [{ key: 'supplier.active', value: 1 }], signins: [{ site: 'supplier-desk', user: 'Buyer', role: 'buyer' }], shots: [{ file: '001-a.png', caption: 'The order' }], forbids: [{ slot: 'typed_url', target: '/admin/suppliers', refused: true }], commit: 'not mine' })); if (process.env.FMAP_TRIGGER !== 'job:expire-orders') throw new Error('FMAP_TRIGGER is ' + process.env.FMAP_TRIGGER); return go(input); };",
    '',
  ].join('\n'));
  commit('a navigate that notes facts');
  const work = tmp();
  const base = ['action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--work', work];
  assert.match(fmap(dir, ...base, '--input', 'buyer=chief buyer').out, /buyer takes a role, and "chief buyer" is not a role name with no spaces, such as admin/);
  const r = fmap(dir, ...base, '--input', 'buyer=buyer');
  assert.strictEqual(r.code, 0, r.out);
  const [record] = ran(work);
  assert.strictEqual(record.trigger, 'job:expire-orders');
  assert.deepStrictEqual(record.roles, { buyer: 'buyer' });
  assert.deepStrictEqual(record.facts, [{ key: 'supplier.active', value: 1 }]);
  assert.deepStrictEqual(record.signins, [{ site: 'supplier-desk', user: 'Buyer', role: 'buyer' }]);
  assert.deepStrictEqual(record.shots, [{ file: '001-a.png', caption: 'The order' }]);
  assert.deepStrictEqual(record.forbids, [{ slot: 'typed_url', target: '/admin/suppliers', refused: true }]);
  assert.notStrictEqual(record.commit, 'not mine', 'record.json adds only its own fields');
  imports(dir, folders(work)[0]);
  const imported = runs(dir)[0];
  for (const k of ['trigger', 'roles', 'facts', 'signins', 'shots', 'forbids']) assert.ok(!(k in imported), `${k} stays in the run folder`);
  fs.writeFileSync(nav, "module.exports = async () => { require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, 'record.json'), '{not json'); return {}; };\n");
  assert.match(fmap(dir, ...base, '--input', 'buyer=buyer').out, /reading the run record the scripts wrote in [^\n]*record\.json failed/);
});

test('an input with a default may be left out, so a caller from before the input was added still runs', () => {
  const { dir } = actionRepo();
  edit(dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.inputs.quantity = 'number = 1'));
  validates(dir);
  const work = tmp();
  const run = fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'unitPrice=10001', '--work', work);
  assert.strictEqual(run.code, 0, run.out);
  assert.match(ran(work)[0].runtime.conditions, /"quantity":1/, 'the run records the default it used');
  const given = fmap(dir, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'unitPrice=5001', '--input', 'quantity=3', '--work', work);
  assert.strictEqual(given.code, 0, given.out);
  assert.match(given.out, /"total": 15003/, 'a given value overrides the default');
});

test('an input declaration that is not a type, or whose default does not fit its type, is refused', () => {
  const action = { schema_version: SCHEMA_VERSION, id: 'act.order.submit', kind: 'action', name: 'Submit a purchase order', feature: 'feat.order.submit', entry: 'entry.order.submit.api', outcome: 'outcome.order.pending-approval' };
  rejects(/inputs\.quantity: "integer" does not match/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, inputs: { quantity: 'integer' } }));
  rejects(/inputs\.quantity: the default "lots" is not a number/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, inputs: { quantity: 'number = lots' } }));
  rejects(/inputs\.rush: the default "yes" is not true or false/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, inputs: { rush: 'boolean = yes' } }));
});

test('fmap find lists an action, and fmap new prints an action skeleton', () => {
  const { dir } = actionRepo();
  assert.match(fmap(dir, 'find', 'submit', 'purchase').out, /act\.order\.submit/);
  const skeleton = fmap(dir, 'new', 'action', 'act.order.approve');
  assert.strictEqual(skeleton.code, 0, skeleton.out);
  assert.strictEqual(JSON.parse(skeleton.stdout).kind, 'action');
});

test('an action that names a missing feature, entry point, or outcome is refused', () => {
  const action = { schema_version: SCHEMA_VERSION, id: 'act.order.submit', kind: 'action', name: 'Submit a purchase order', feature: 'feat.order.submit', entry: 'entry.order.submit.api', outcome: 'outcome.order.pending-approval' };
  rejects(/feature: "feat\.nope" does not exist/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, feature: 'feat.nope' }));
  rejects(/outcome: "outcome\.nope" does not exist/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, outcome: 'outcome.nope' }));
  rejects(/entry: feat\.order\.submit has no entry point "entry\.nope"/, (dir) => write(dir, '.feature-map/actions/act.order.submit.json', { ...action, entry: 'entry.nope' }));
});
