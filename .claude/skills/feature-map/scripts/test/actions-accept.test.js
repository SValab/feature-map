'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ACCEPT_PROBE, RUN_FILE, SUMMARY_FILE } = require('../lib/action');
const { tmp, read, write, edit, fmap, actionRepo, runs, folders, ran, mapChanges, PROVES, ACCEPT, goodFolder, imports, acceptAndImport, mapApart, forbiddingRepo } = require('../testing/harness');

test('action accept writes its three runs to run folders, and changes only the accepted hash in the map', () => {
  const { dir } = actionRepo();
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
  const action = read(dir, '.feature-map/actions/act.order.submit.json');
  assert.match(action.accepted.check, /^[0-9a-f]{64}$/);
  assert.strictEqual(action.accepted.evidence, goodRecord.id, 'the acceptance names the good-input run');
  assert.ok(r.out.includes(`fmap import ${good}`), `the output says to import the good input run\n${r.out}`);
  const dangling = fmap(dir, 'validate');
  assert.strictEqual(dangling.code, 1, 'an acceptance names a run that the map holds');
  assert.match(dangling.out, new RegExp(`accepted\\.evidence: ${goodRecord.id.replace(/\./g, '\\.')} is no record in the map\\. Import the good input run of the acceptance with fmap import <run folder>`));
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: untested/, 'a run counts only once it is in the map');
  for (const f of [alone, bad]) assert.match(fmap(dir, 'import', f).out, /expected to fail, to show that the check can fail/, 'import refuses a probe run');
  imports(dir, good);
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: trusted/);

  // A changed check has not shown that it can fail.
  fs.appendFileSync(path.join(dir, '.feature-map/actions/act.order.submit/check.js'), '\n// reworded\n');
  assert.match(fmap(dir, 'show', 'act.order.submit').out, /Trust: unaccepted/);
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

test('action accept refuses an acceptance with no proves sentence, and an edit to the check voids the sentence', () => {
  const { dir } = actionRepo();
  const noProves = ACCEPT.slice(0, -2);
  const refused = fmap(dir, ...noProves, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, /needs --proves/);
  assert.deepStrictEqual(runs(dir), [], 'nothing ran');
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

test('an action record names each direct route to a forbidden target, or why the route does not apply, each backed by a query that shows it', () => {
  const { dir } = actionRepo();
  const file = '.feature-map/actions/act.order.submit.json';
  const query = (q) => `grep -rn ${q} src`;
  edit(dir, file, (a) => Object.assign(a, {
    forbid: {
      target: '/admin/suppliers', kind: 'page', lands_on: '/sign-in',
      typed_url: { node: '/admin/suppliers', query: query('/admin/suppliers') },
      direct_post: { na: 'no-form', query: query('/admin/suppliers') },
    },
  }));
  const valid = fmap(dir, 'validate');
  assert.strictEqual(valid.code, 0, valid.out);
  edit(dir, file, (a) => void delete a.forbid.lands_on);
  assert.match(fmap(dir, 'validate').out, /forbid\.lands_on: a page target needs lands_on/);
  edit(dir, file, (a) => void (a.forbid.lands_on = '/sign-in'));
  edit(dir, file, (a) => void (a.forbid.direct_proc = { na: 'no-reason', query: query('x') }));
  assert.match(fmap(dir, 'validate').out, /forbid\.direct_proc\.na: "no-reason" is not one of no-form, page-gate, no-page/);
  edit(dir, file, (a) => void (a.forbid.direct_proc = { node: 'approve_supplier', na: 'no-page', query: query('x') }));
  assert.match(fmap(dir, 'validate').out, /forbid\.direct_proc: give exactly one of node, what the route tries, or na/);
  edit(dir, file, (a) => void (a.forbid.direct_proc = { node: 'approve_supplier' }));
  assert.match(fmap(dir, 'validate').out, /forbid\.direct_proc: missing required property "query"/);
  edit(dir, file, (a) => void (delete a.forbid.direct_proc, delete a.forbid.typed_url));
  const noUrl = fmap(dir, 'validate');
  assert.notStrictEqual(noUrl.code, 0);
  assert.match(noUrl.out, /forbid\.typed_url: a page target needs a typed_url slot/);
  edit(dir, file, (a) => void (a.forbid.kind = 'procedure', delete a.forbid.lands_on));
  assert.strictEqual(fmap(dir, 'validate').code, 0, 'a procedure target needs no typed_url and no lands_on');
});

test('each page route of a forbid block may name its own lands_on, and the block\'s lands_on is the default', () => {
  const { dir } = actionRepo();
  const file = '.feature-map/actions/act.order.submit.json';
  const query = 'grep -rn /admin/suppliers src';
  edit(dir, file, (a) => Object.assign(a, {
    forbid: {
      target: '/admin/suppliers', kind: 'page',
      typed_url: { node: '/admin/suppliers', query, lands_on: '/sign-in' },
      direct_post: { node: '/admin/suppliers', query, lands_on: '/choose-preference' },
    },
  }));
  const valid = fmap(dir, 'validate');
  assert.strictEqual(valid.code, 0, valid.out);
  edit(dir, file, (a) => void delete a.forbid.direct_post.lands_on);
  assert.match(fmap(dir, 'validate').out, /forbid\.lands_on: a page target needs lands_on[^\n]*direct_post/);
  edit(dir, file, (a) => void (a.forbid.lands_on = '/sign-in'));
  assert.strictEqual(fmap(dir, 'validate').code, 0, 'the block\'s lands_on serves the route that names none');
  edit(dir, file, (a) => void (a.forbid.direct_proc = { node: 'approve_supplier', query, lands_on: '/sign-in' }));
  assert.match(fmap(dir, 'validate').out, /forbid\.direct_proc\.lands_on: a procedure call lands on no page/);
});

test('action accept refuses a forbidding check whose good run does not show the typed URL landing on lands_on', () => {
  const error = forbiddingRepo('http://localhost:3000/error');
  const r = fmap(error.dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /good input: passed, but the typed URL landed on http:\/\/localhost:3000\/error, not on \/sign-in[\s\S]*not accepted/);
  assert.strictEqual(read(error.dir, '.feature-map/actions/act.order.submit.json').accepted, undefined);
  const silent = forbiddingRepo(null);
  assert.match(fmap(silent.dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp()).out, /names no page it landed on\. Pass landed: \{ url, status \} to forbid\(\)/);
  const right = forbiddingRepo('http://localhost:3000/app/Sign-In/?from=admin');
  const ok = fmap(right.dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(ok.code, 0, ok.out);
});

test('action accept checks every page route\'s landing against that route\'s own lands_on', () => {
  const query = 'grep -rn /admin/suppliers src';
  const forbid = {
    target: '/admin/suppliers', kind: 'page', lands_on: '/sign-in',
    typed_url: { node: '/admin/suppliers', query },
    direct_post: { node: '/admin/suppliers', query, lands_on: '/choose-preference' },
  };
  const routes = (posted) => [
    { slot: 'typed_url', target: '/admin/suppliers', refused: true, landed: { url: 'http://localhost:3000/sign-in', status: 200 } },
    { slot: 'direct_post', target: '/admin/suppliers', refused: true, ...(posted ? { landed: { url: posted, status: 200 } } : {}) },
  ];
  const accept = (posted) => fmap(forbiddingRepo(null, { forbid, forbids: routes(posted) }).dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  const onDefault = accept('http://localhost:3000/sign-in');
  assert.strictEqual(onDefault.code, 1, onDefault.out);
  assert.match(onDefault.out, /the direct_post route landed on http:\/\/localhost:3000\/sign-in, not on \/choose-preference/);
  assert.match(accept(null).out, /the check's direct_post route names no page it landed on/);
  const ok = accept('http://localhost:3000/choose-preference');
  assert.strictEqual(ok.code, 0, ok.out);
});

test('a lands_on given as a grapher node ID matches the page at the end of its path', () => {
  const r = forbiddingRepo('http://localhost:3000/security/renew-password.asp', {
    forbid: { target: 'web/app/home.asp', kind: 'page', lands_on: 'web/app/security/renew-password.asp', typed_url: { node: 'web/app/home.asp', query: 'node web/app/home.asp' } },
  });
  const ok = fmap(r.dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp());
  assert.strictEqual(ok.code, 0, ok.out);
  const elsewhere = forbiddingRepo('http://localhost:3000/security/expired.asp', {
    forbid: { target: 'web/app/home.asp', kind: 'page', lands_on: 'web/app/security/renew-password.asp', typed_url: { node: 'web/app/home.asp', query: 'node web/app/home.asp' } },
  });
  assert.strictEqual(fmap(elsewhere.dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', tmp()).code, 1, 'another page in the same folder is another page');
});

test('action accept --failed-run and --passed-run accept from a run that failed in its check and one that passed, with no script run', () => {
  const { dir, map, head } = mapApart();
  const work = tmp();
  const run = (price) => fmap(map, 'action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', `unitPrice=${price}`, '--work', work, '--source', dir);
  assert.strictEqual(run(10000).code, 1);
  assert.strictEqual(run(10001).code, 0);
  const [failed, passed] = folders(work);
  assert.match(read(passed, RUN_FILE).check_hash, /^[0-9a-f]{64}$/, 'a run records the hash of its check');
  const from = (f, p, ...more) => fmap(map, 'action', 'accept', 'act.order.submit', '--failed-run', f, '--passed-run', p, '--source', dir, ...more);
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
  assert.deepStrictEqual(folders(work), [failed, passed], 'no script ran');
  assert.strictEqual(fmap(map, 'import', passed, '--source', dir).code, 0);
  assert.ok(!('check_hash' in runs(map)[0]), 'the hash stays in the run folder');
  fs.appendFileSync(path.join(map, '.feature-map/actions/act.order.submit/check.js'), '\n// reworded\n');
  assert.match(from(failed, passed, '--proves', PROVES).out, /ran another check than act\.order\.submit\/check\.js holds now/);
  const old = read(failed, RUN_FILE);
  delete old.check_hash;
  write(failed, RUN_FILE, old);
  assert.match(from(failed, passed, '--proves', PROVES).out, /does not record the hash of the check it ran\. Run act\.order\.submit again with fmap action run, which records the hash, and pass that run\./);
});

test('action accept needs a bad input that differs from the good one', () => {
  const { dir } = actionRepo();
  assert.match(fmap(dir, ...ACCEPT).out, /needs --bad-input/);
  const bare = fmap(dir, ...ACCEPT.slice(0, -2)).out;
  assert.match(bare, /needs --bad-input[\s\S]*rule\.order\.approval-threshold: Approval threshold = 10000 currency units/, 'the rule values show before --proves is given');
  assert.doesNotMatch(bare, /needs --proves/);
  assert.match(fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10001').out, /the same as the good input/);
  assert.deepStrictEqual(runs(dir), [], 'nothing ran');
});
