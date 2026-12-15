'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ACCEPT_PROBE, RUN_FILE, SUMMARY_FILE } = require('../lib/action');
const { SCHEMA_VERSION } = require('../lib/store');
const { tmp, read, write, edit, fmap, validates, copy, rejects, actionRepo, folders, ran, mapChanges, RUN, PROVES, ACCEPT, goodFolder, imports, acceptAndImport, mapApart, forbiddingRepo } = require('../testing/harness');

const ACTION = '.feature-map/actions/act.order.submit.json';

test('action accept writes its three runs to run folders, and changes only the acceptance in the map', () => {
  const { dir, base, commit } = actionRepo();
  edit(dir, ACTION, (a) => void (a.since = base));
  commit('an action that applies since the first commit');
  const before = read(dir, ACTION);
  const work = tmp();
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', work);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /check alone: failed, as it should[\s\S]*bad input: failed, as it should[\s\S]*good input: passed[\s\S]*act\.order\.submit is accepted/);
  const [alone, bad, good] = folders(work);
  for (const f of [alone, bad, good]) assert.ok(r.out.includes(f), `the output names each run folder\n${r.out}`);
  assert.deepStrictEqual([alone, bad, good].map((f) => fs.existsSync(path.join(f, ACCEPT_PROBE))), [true, true, false], 'the two probe runs are marked');
  const summaries = [alone, bad, good].map((f) => fs.readFileSync(path.join(f, SUMMARY_FILE), 'utf8'));
  assert.deepStrictEqual(summaries.map((m) => m.match(/- Result: (\w+)/)[1]), ['failed', 'failed', 'passed'], 'each run folder holds its summary');
  assert.match(summaries[0], new RegExp(`- ${ACCEPT_PROBE} \\(`), 'the summary of a probe run lists its marker');
  const [aloneRecord, badRecord, goodRecord] = ran(work);
  assert.deepStrictEqual([aloneRecord, badRecord, goodRecord].map((x) => x.test.result), ['failed', 'failed', 'passed']);
  assert.strictEqual(new Set([aloneRecord, badRecord, goodRecord].map((x) => x.id)).size, 3, 'each run has its own id');
  assert.match(badRecord.runtime.conditions, /"unitPrice":10000/, 'the bad-input run records the bad input');
  assert.strictEqual(goodRecord.test.command, 'fmap action accept act.order.submit');
  assert.match(mapChanges(dir), /^M \.feature-map\/actions\/act\.order\.submit\.json$/, 'only the action record changed');
  const { accepted, ...rest } = read(dir, ACTION);
  assert.deepStrictEqual(rest, before, 'only the acceptance changed in the action record');
  assert.match(accepted.check, /^[0-9a-f]{64}$/);
  assert.strictEqual(accepted.evidence, goodRecord.id, 'the acceptance names the good-input run');
  assert.ok(r.out.includes(`fmap import ${good}`), `the output says to import the good input run\n${r.out}`);
  const dangling = fmap(dir, 'validate');
  assert.strictEqual(dangling.code, 1, 'an acceptance names a run that the map holds');
  assert.match(dangling.out, new RegExp(`accepted\\.evidence: ${goodRecord.id.replace(/\./g, '\\.')} is no record in the map\\. Import the good input run of the acceptance with fmap import <run folder>`));
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: untested/, 'a run counts only once it is in the map');
  imports(dir, good);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: trusted/);

  fs.appendFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), '\n// reworded\n');
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: unaccepted/, 'a changed check has not shown that it can fail');
});

test('action accept holds no lock on the map while its scripts run', () => {
  const { dir } = actionRepo();
  const nav = path.join(dir, '.feature-map/actions/act.order.submit/navigate.js');
  fs.appendFileSync(nav, "\nconst go = module.exports;\nmodule.exports = async (input) => { if (require('fs').existsSync('.feature-map/.lock')) throw new Error('the map is locked'); return go(input); };\n");
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!fs.existsSync(path.join(dir, '.feature-map/.lock')), 'the lock is released');
});

test('action accept refuses a check that passes without the action or on bad input', () => {
  const { dir, commit } = actionRepo();
  assert.strictEqual(fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp()).code, 0);
  fs.writeFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), 'module.exports = () => ({ ok: true });\n');
  commit('accepted, with a check that always passes');
  const work = tmp();
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', { FMAP_WORK: work });
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /check alone: passed, and it should fail[\s\S]*bad input: passed, and it should fail[\s\S]*not accepted/);
  assert.strictEqual(read(dir, '.feature-map/actions/act.order.submit.json').accepted, undefined, 'a failed accept takes away the earlier acceptance');
  assert.match(mapChanges(dir), /^M \.feature-map\/actions\/act\.order\.submit\.json$/, 'only the action record changed');
  assert.deepStrictEqual(ran(work).map((x) => x.test.result), ['passed', 'passed', 'passed'], 'FMAP_WORK names the work folder, and each run has its folder');
  imports(dir, goodFolder(work));
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: unaccepted/);
  const rows = [
    ['passes only without the action', "if (order && order.status !== 'pending_approval') throw new Error('not pending');", ['check alone']],
    ['passes only on the bad input', "if (!order) throw new Error('no order');", ['bad input']],
  ];
  assert.deepStrictEqual(rows.map(([name, body]) => {
    fs.writeFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), `module.exports = (input, order) => { ${body} return {}; };\n`);
    const one = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
    return [name, [...one.out.matchAll(/^(.*): passed, and it should fail/gm)].map((m) => m[1]), one.code, read(dir, ACTION).accepted];
  }), rows.map(([name, , passed]) => [name, passed, 1, undefined]));
});

test('action accept does not count a check that crashes without navigate as failing', () => {
  const { dir } = actionRepo();
  fs.writeFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), "module.exports = (input, order) => { if (order.status !== 'pending_approval') throw new Error('not pending'); return {}; };\n");
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /check alone: crashed, so it did not look for the outcome[\s\S]*throw an error of its own[\s\S]*not accepted/);
});

test('action accept sets since to the commit it ran on when the action has none', () => {
  const { dir, map, head } = mapApart();
  const r = fmap(map, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp(), '--source', dir);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(read(map, '.feature-map/actions/act.order.submit.json').since, head);
});

test('the coverage report lists each action with its trust, and each entry point that has no action', () => {
  const { dir } = actionRepo();
  const coverage = () => {
    const r = fmap(dir, 'coverage');
    assert.strictEqual(r.code, 0, r.out);
    return r.stdout;
  };
  const before = coverage();
  assert.match(before, /## Actions\n[\s\S]*- \*\*untested\*\* Submit a purchase order \(`act\.order\.submit`\) — performs Submit Purchase Order \(`feat\.order\.submit`\) through Order submission from the Supplier Desk/);
  const [, missing] = before.match(/## Entry points with no action\n([\s\S]*?)\n## /);
  assert.doesNotMatch(missing, /Order submission from the Supplier Desk/, 'an entry point an action drives is not listed');
  assert.match(missing, /Approve Supplier \(`feat\.supplier\.approve`\)/);
  acceptAndImport(dir);
  assert.match(coverage(), /- \*\*trusted\*\* Submit a purchase order/);
});

test('the proves sentence of an acceptance holds until the check changes', () => {
  const { dir } = actionRepo();
  const noProves = ACCEPT.slice(0, -2);
  assert.strictEqual(fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp()).code, 0);
  const file = '.feature-map/actions/act.order.submit.json';
  const { accepted } = read(dir, file);
  assert.deepStrictEqual(accepted.proves, { sentence: PROVES, check: accepted.check }, 'the sentence is sealed with the hash of the check it was written for');
  const again = fmap(dir, ...noProves, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(again.code, 0, again.out);
  assert.strictEqual(read(dir, file).accepted.proves.sentence, PROVES, 'an unchanged check keeps its sentence');
  fs.appendFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), '\n// reworded\n');
  const edited = fmap(dir, ...noProves, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(edited.code, 1, edited.out);
  assert.match(edited.out, /check changed since its proves sentence was written/);
  const work = tmp();
  const fresh = fmap(dir, ...noProves, '--bad-input', 'unitPrice=10000', '--work', work, '--proves', 'An order waits for approval.');
  assert.strictEqual(fresh.code, 0, fresh.out);
  assert.strictEqual(read(dir, file).accepted.proves.sentence, 'An order waits for approval.');
  imports(dir, goodFolder(work));
  edit(dir, file, (a) => void delete a.accepted.proves);
  const warned = fmap(dir, 'validate');
  assert.strictEqual(warned.code, 0, 'an Action accepted before proves existed is still valid');
  assert.match(warned.out, /accepted\.proves: the acceptance has no proves sentence/);
});

const query = 'grep -rn /admin/suppliers src';
const withForbid = (forbid) => (dir) => write(dir, ACTION, {
  schema_version: SCHEMA_VERSION, id: 'act.order.submit', kind: 'action', name: 'Submit a purchase order', feature: 'feat.order.submit', entry: 'entry.order.submit.api', outcome: 'outcome.order.pending-approval', forbid,
});
function acceptsForbid(forbid) {
  const dir = copy();
  withForbid(forbid)(dir);
  validates(dir);
}

test('an action record names each direct route to a forbidden target, or why the route does not apply, each backed by a query that shows it', () => {
  const page = {
    target: '/admin/suppliers', kind: 'page', lands_on: '/sign-in',
    typed_url: { node: '/admin/suppliers', query },
    direct_post: { na: 'no-form', query },
  };
  acceptsForbid(page);
  acceptsForbid({ target: '/admin/suppliers', kind: 'procedure', direct_post: page.direct_post });
  for (const [pattern, change] of [
    [/forbid\.lands_on: a page target needs lands_on/, { lands_on: undefined }],
    [/forbid\.direct_proc\.na: "no-reason" is not one of no-form, page-gate, no-page/, { direct_proc: { na: 'no-reason', query } }],
    [/forbid\.direct_proc: give exactly one of node, what the route tries, or na/, { direct_proc: { node: 'approve_supplier', na: 'no-page', query } }],
    [/forbid\.direct_proc: missing required property "query"/, { direct_proc: { node: 'approve_supplier' } }],
    [/forbid\.typed_url: a page target needs a typed_url slot/, { typed_url: undefined }],
  ]) rejects(pattern, withForbid({ ...page, ...change }));
});

test('each page route of a forbid block may name its own lands_on, and the block\'s lands_on is the default', () => {
  const page = {
    target: '/admin/suppliers', kind: 'page',
    typed_url: { node: '/admin/suppliers', query, lands_on: '/sign-in' },
    direct_post: { node: '/admin/suppliers', query, lands_on: '/choose-preference' },
  };
  const unnamed = { direct_post: { node: '/admin/suppliers', query } };
  acceptsForbid(page);
  acceptsForbid({ ...page, ...unnamed, lands_on: '/sign-in' });
  rejects(/forbid\.lands_on: a page target needs lands_on[^\n]*direct_post/, withForbid({ ...page, ...unnamed }));
  rejects(/forbid\.direct_proc\.lands_on: a procedure call lands on no page/, withForbid({ ...page, direct_proc: { node: 'approve_supplier', query, lands_on: '/sign-in' } }));
});

test('action accept refuses a forbidding check whose good run does not show the typed URL landing on lands_on', () => {
  const { dir } = forbiddingRepo('http://localhost:3000/error');
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /good input: passed, but the typed URL landed on http:\/\/localhost:3000\/error, not on \/sign-in[\s\S]*not accepted/);
  assert.strictEqual(read(dir, ACTION).accepted, undefined);
});

test('a page route shows its refusal only by landing on its own lands_on, given as a URL path or as a grapher node ID', () => {
  const { dir } = actionRepo();
  const work = tmp();
  for (const price of ['10000', '10001']) fmap(dir, ...RUN.slice(0, -1), `unitPrice=${price}`, '--work', work);
  const [failed, passed] = folders(work);
  const typed = { node: '/admin/suppliers', query };
  const oneRoute = { target: '/admin/suppliers', kind: 'page', lands_on: '/sign-in', typed_url: typed };
  const twoRoutes = { ...oneRoute, direct_post: { ...typed, lands_on: '/choose-preference' } };
  const byNode = { target: 'web/app/home.asp', kind: 'page', lands_on: 'web/app/security/renew-password.asp', typed_url: { node: 'web/app/home.asp', query: 'node web/app/home.asp' } };
  const at = (slot, url) => ({ slot, target: '/admin/suppliers', refused: true, ...(url ? { landed: { url, status: 200 } } : {}) });
  const signIn = at('typed_url', 'http://localhost:3000/sign-in');
  const rows = [
    ['no page', oneRoute, [at('typed_url')], "the check's typed_url route names no page it landed on. Pass landed: { url, status } to forbid()"],
    ['the page under an application folder, in other case, with a query', oneRoute, [at('typed_url', 'http://localhost:3000/app/Sign-In/?from=admin')], null],
    ['the second route on the default page', twoRoutes, [signIn, at('direct_post', 'http://localhost:3000/sign-in')], "the direct_post route landed on http://localhost:3000/sign-in, not on /choose-preference, the page the direct_post route's lands_on names"],
    ['the second route on no page', twoRoutes, [signIn, at('direct_post')], "the check's direct_post route names no page it landed on. Pass landed: { url, status } to forbid()"],
    ['each route on its own page', twoRoutes, [signIn, at('direct_post', 'http://localhost:3000/choose-preference')], null],
    ['the page a node ID ends with', byNode, [at('typed_url', 'http://localhost:3000/security/renew-password.asp')], null],
    ['another page in the folder of the node ID', byNode, [at('typed_url', 'http://localhost:3000/security/expired.asp')], "the typed URL landed on http://localhost:3000/security/expired.asp, not on web/app/security/renew-password.asp, the page the typed_url route's lands_on names"],
  ];
  assert.deepStrictEqual(rows.map(([name, forbid, forbids]) => {
    edit(dir, ACTION, (a) => void (delete a.accepted, a.forbid = forbid));
    edit(passed, RUN_FILE, (r) => void (r.forbids = forbids));
    const r = fmap(dir, 'action', 'accept', 'act.order.submit', '--failed-run', failed, '--passed-run', passed, '--proves', PROVES);
    return [name, r.code, r.code ? r.out : null, 'accepted' in read(dir, ACTION)];
  }), rows.map(([name, , , why]) => [name, why ? 1 : 0, why && `act.order.submit is not accepted: ${why}.\n`, !why]));
});

test('action accept --failed-run and --passed-run accept from a run that failed in its check and one that passed, with no script run', () => {
  const { dir, map, base, head } = mapApart();
  const work = tmp();
  const run = (price) => fmap(map, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', `unitPrice=${price}`, '--work', work, '--source', dir);
  assert.strictEqual(run(10000).code, 1);
  assert.strictEqual(run(10001).code, 0);
  const [failed, passed] = folders(work);
  assert.match(read(passed, RUN_FILE).check_hash, /^[0-9a-f]{64}$/, 'a run records the hash of its check');
  const from = (f, p, ...more) => fmap(map, 'action', 'accept', 'act.order.submit', '--failed-run', f, '--passed-run', p, '--source', dir, ...more, { FMAP_WORK: work });
  const ranAgain = path.join(tmp(), 'ran-again');
  fs.writeFileSync(path.join(map, '.feature-map/actions/act.order.submit/navigate.js'), `require('fs').writeFileSync(${JSON.stringify(ranAgain)}, '');\n`);
  assert.match(from(failed, passed).out, /needs --proves/);
  assert.match(from(passed, passed, '--proves', PROVES).out, /must fail in its check, with the check's own error, and it passed/);
  assert.match(from(failed, failed, '--proves', PROVES).out, /The passed run [^\n]* must pass/);
  const r = from(failed, passed, '--proves', PROVES);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /act\.order\.submit is accepted: its check failed in/);
  const action = read(map, '.feature-map/actions/act.order.submit.json');
  assert.strictEqual(action.accepted.evidence, read(passed, RUN_FILE).id);
  assert.strictEqual(action.accepted.proves.sentence, PROVES);
  assert.strictEqual(action.since, head);
  assert.deepStrictEqual([folders(work), fs.existsSync(ranAgain)], [[failed, passed], false], 'no script ran');
  edit(map, ACTION, (a) => void (a.since = base));
  assert.strictEqual(from(failed, passed, '--proves', PROVES).code, 0);
  assert.strictEqual(read(map, ACTION).since, base, 'a since commit the action has stays');
  fs.appendFileSync(path.join(map, '.feature-map/actions/act.order.submit/check.js'), '\n// reworded\n');
  assert.match(from(failed, passed, '--proves', PROVES).out, /ran another check than act\.order\.submit\/check\.js holds now/);
  const old = read(failed, RUN_FILE);
  delete old.check_hash;
  write(failed, RUN_FILE, old);
  assert.match(from(failed, passed, '--proves', PROVES).out, /does not record the hash of the check it ran\. Run act\.order\.submit again with fmap action run, which records the hash, and pass that run\./);
});

test('action accept runs no script without a proves sentence, or without a bad input that differs from the good one', () => {
  const { dir } = actionRepo();
  const work = tmp();
  const refused = (...args) => {
    const r = fmap(dir, ...args, { FMAP_WORK: work });
    assert.strictEqual(r.code, 1, r.out);
    return r.out;
  };
  const noProves = ACCEPT.slice(0, -2);
  assert.match(refused(...ACCEPT), /needs --bad-input/);
  const bare = refused(...noProves);
  assert.match(bare, /needs --bad-input[\s\S]*rule\.order\.approval-threshold: Approval threshold = 10000 currency units/, 'the rule values show before --proves is given');
  assert.doesNotMatch(bare, /needs --proves/);
  assert.match(refused(...noProves, '--bad-input', 'unitPrice=10000'), /needs --proves/);
  assert.match(refused(...ACCEPT, '--bad-input', 'unitPrice=10001'), /the same as the good input/);
  assert.deepStrictEqual(folders(work), [], 'nothing ran');
});
