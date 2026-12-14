'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SCHEMA_VERSION } = require('../lib/store');
const { PLACEHOLDER, read, write, edit, claims, fmap, passes, validates, git, copy, repo, committedRepo, explorationTasks, rejects, openSync, F, E } = require('../testing/harness');

test('a claim that rests on some sources is flagged only by a change to them', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.order-service.submit.json', (e) => {
    delete e.paths;
    e.claims.find((c) => c.record === 'feat.order.submit').rests_on = [];
    e.claims.find((c) => c.record === 'flow.order.submit').rests_on = ['submitOrder'];
    e.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on = ['APPROVAL_THRESHOLD'];
  });
  edit(dir, E + 'ev.order-service.run-threshold.json', (e) => { e.claims[0].rests_on = ['APPROVAL_THRESHOLD']; });
  validates(dir);
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8')
    .replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000')
    .replace('module.exports = { submitOrder, APPROVAL_THRESHOLD };', 'module.exports = { submitOrder, APPROVAL_THRESHOLD, version: 2 };'));
  commit('lower the threshold and export a version');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  const outside = read(dir, `.feature-map/exploration/tasks/${rev.tasks.at(-1)}.json`).objective;
  assert.match(outside, /line 16 at \w{7}, next to the lines cited for feat\.order\.submit, flow\.order\.submit\./, 'only the claims that rest on the nearest range are named');
  const flagged = rev.changes.map((c) => c.record);
  assert.ok(flagged.includes('rule.order.approval-threshold'), flagged.join(', '));
  assert.ok(flagged.includes('feat.order.submit'), 'a claim with an empty rests_on rests on every source');
  assert.ok(!flagged.includes('flow.order.submit'), flagged.join(', '));
});

test('a changed line that names a symbol other evidence cites names the records of that evidence in the exploration task', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => void (e.sources.length = 1));
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8')
    .replace('if (!isSupplierActive(supplier))', 'if (supplier.blocked)')
    .replace('module.exports = { submitOrder, APPROVAL_THRESHOLD };', 'module.exports = { submitOrder, APPROVAL_THRESHOLD, version: 2 };'));
  commit('a blocked supplier cannot order');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const all = explorationTasks(dir);
  const task = all.find((t) => t.work === 'reinvestigate' && t.target === 'src/orders/order-service.js');
  assert.match(task.objective, /Changed lines name isSupplierActive, which other evidence cites for rule\.supplier\.active\. Check whether the change alters those records too\./);
  assert.match(task.objective, /Search the repository for each file's name, configuration files included, to find what reaches it\./);
  assert.match(task.objective, /Search also for each way an import can name the file: by the end of its path without the extension, after an alias that stands for a folder, or with dots in place of the slashes, relative to the file that imports it\./);
  assert.match(task.objective, /For each rule you find changed, run fmap find with the words of what it decides, and check each record that states that behaviour, such as in its exceptions\./);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.ok(!rev.changes.some((c) => c.record === 'rule.supplier.active'), 'the record is named in the task, not flagged');
  const outside = all.find((t) => t.target.startsWith('outside-cited-lines@'));
  assert.doesNotMatch(outside.objective, /isSupplierActive/, 'the outside-cited-lines task counts only the changed lines it covers');
});

test('a change outside every cited range that names a symbol other evidence cites names its records', () => {
  const { dir, commit } = committedRepo();
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('module.exports = { submitOrder, APPROVAL_THRESHOLD };', 'module.exports = { submitOrder, APPROVAL_THRESHOLD, isSupplierActive };'));
  commit('export the supplier check');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const outside = explorationTasks(dir).find((t) => t.target.startsWith('outside-cited-lines@'));
  assert.match(outside.objective, /Changed lines name isSupplierActive, which other evidence cites for rule\.supplier\.active\./);
  assert.match(outside.objective, /For each rule you find changed, run fmap find/);
});

test('a symbol whose use the change kept, or that only a long new block names, is not named', () => {
  const kept = repo();
  edit(kept.dir, E + 'ev.shared-rules.supplier-active.json', (e) => void (e.sources.length = 1));
  kept.commit('map');
  const service = path.join(kept.dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace("throw new Error('SUPPLIER_NOT_ACTIVE')", "throw new Error('SUPPLIER_INACTIVE')"));
  kept.commit('rename the error code');
  assert.strictEqual(fmap(kept.dir, 'sync').code, 0);
  for (const t of explorationTasks(kept.dir)) assert.doesNotMatch(t.objective, /Changed lines name isSupplierActive/, `${t.target}: the edited line calls the check before and after`);
  const block = committedRepo();
  const other = path.join(block.dir, 'src/orders/order-service.js');
  fs.appendFileSync(other, ['function canReorder(supplier) {', ...Array.from({ length: 10 }, (_, i) => `  // step ${i + 1}`), '  return isSupplierActive(supplier);', '}', ''].join('\n'));
  block.commit('a helper nothing calls yet');
  assert.strictEqual(fmap(block.dir, 'sync').code, 0);
  for (const t of explorationTasks(block.dir)) assert.doesNotMatch(t.objective, /Changed lines name isSupplierActive/, t.target);
});

test('rests_on names the symbol of one source of the same evidence', () => {
  rejects(/claims\[1\]\.rests_on\[0\]: "submitOrdr" names no source of this evidence\. Name the symbol of a source the claim rests on, or the path of a source with no symbol\./, (dir) => edit(dir, E + 'ev.order-service.submit.json', (e) => {
    e.claims[1].rests_on = ['submitOrdr'];
  }));
  rejects(/claims\[1\]\.rests_on\[0\]: two sources have the symbol "submitOrder"/, (dir) => edit(dir, E + 'ev.order-service.submit.json', (e) => {
    e.sources[0].symbol = 'submitOrder';
    e.claims[1].rests_on = ['submitOrder'];
  }));
});

test('rests_on names a source by path and symbol when two sources share the symbol, and follows a moved file', () => {
  const { dir, commit } = repo();
  const share = (names) => edit(dir, E + 'ev.order-service.submit.json', (e) => {
    delete e.paths;
    e.sources = e.sources.filter((s) => s.path !== 'src/portal/routes.js').concat({ path: 'src/portal/routes.js', symbol: 'submitOrder', lines: '8' });
    e.claims.find((c) => c.record === 'feat.order.submit').rests_on = [names[0]];
    e.claims.find((c) => c.record === 'flow.order.submit').rests_on = [names[1]];
    e.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on = ['APPROVAL_THRESHOLD'];
  });
  share(['submitOrder', 'submitOrder']);
  assert.match(fmap(dir, 'validate').out, /two sources have the symbol "submitOrder", so rests_on cannot tell them apart\. Name each by its path and symbol, such as "src\/orders\/order-service\.js:submitOrder"/);
  share(['src/portal/routes.js:submitOrder', 'src/orders/order-service.js:submitOrder']);
  validates(dir);
  commit('map');
  git(dir, 'mv', 'src/portal/routes.js', 'src/portal/order-routes.js');
  const routes = path.join(dir, 'src/portal/order-routes.js');
  fs.writeFileSync(routes, fs.readFileSync(routes, 'utf8').replace("path: '/orders'", "path: '/orders/submit'"));
  const head = commit('move the order route');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  const flagged = rev.changes.map((c) => c.record);
  assert.ok(flagged.includes('feat.order.submit'), flagged.join(', '));
  assert.ok(!flagged.includes('flow.order.submit'), 'the claim rests on the handler in the other file');
  fmap(dir, 'reaffirm', 'ev.order-service.submit');
  const next = read(dir, `${E}ev.order-service.submit.at-${head.slice(0, 7)}.json`);
  assert.deepStrictEqual(next.claims.find((c) => c.record === 'feat.order.submit').rests_on, ['src/portal/order-routes.js:submitOrder']);
});

test('rests_on names a source with no symbol, such as a compiled library, by its path', () => {
  const { dir, commit } = repo();
  const dll = path.join(dir, 'bin/portal.dll');
  fs.mkdirSync(path.dirname(dll));
  fs.writeFileSync(dll, Buffer.from([0, 1, 2, 0, 255]));
  const built = commit('add the compiled library');
  edit(dir, E + 'ev.order-service.submit.json', (e) => {
    e.commit = built;
    delete e.paths;
    e.sources.push({ path: 'bin/portal.dll' });
    e.claims.find((c) => c.record === 'feat.order.submit').rests_on = ['bin/portal.dll'];
    e.claims.find((c) => c.record === 'flow.order.submit').rests_on = ['submitOrder'];
    e.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on = ['APPROVAL_THRESHOLD'];
  });
  validates(dir);
  commit('map');
  fs.writeFileSync(dll, Buffer.from([0, 1, 3, 0, 255]));
  commit('rebuild the library');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.deepStrictEqual(rev.changes.map((c) => c.record), ['feat.order.submit']);
});

test('reaffirm carries a rests_on path to the new path of a moved file with no symbol', () => {
  const { dir, commit } = repo();
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin/portal.dll'), Buffer.from([0, 1, 2, 0, 255]));
  const built = commit('add the compiled library');
  edit(dir, E + 'ev.order-service.submit.json', (e) => {
    e.commit = built;
    delete e.paths;
    e.sources.push({ path: 'bin/portal.dll' });
    e.claims.find((c) => c.record === 'feat.order.submit').rests_on = ['bin/portal.dll'];
    e.claims.find((c) => c.record === 'flow.order.submit').rests_on = ['bin/portal.dll', 'submitOrder'];
    e.claims.find((c) => c.record === 'rule.order.approval-threshold').rests_on = ['APPROVAL_THRESHOLD'];
  });
  validates(dir);
  commit('map');
  git(dir, 'mv', 'bin/portal.dll', 'bin/orders.dll');
  const head = commit('rename the library');
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit');
  assert.strictEqual(r.code, 0, r.out);
  const next = read(dir, `${E}ev.order-service.submit.at-${head.slice(0, 7)}.json`);
  assert.deepStrictEqual(next.claims.map((c) => [c.record, c.rests_on]), [
    ['feat.order.submit', ['bin/orders.dll']],
    ['flow.order.submit', ['bin/orders.dll', 'submitOrder']],
    ['rule.order.approval-threshold', ['APPROVAL_THRESHOLD']],
  ]);
});

test('fmap set takes a claim with an empty rests_on', () => {
  const dir = copy();
  const r = fmap(dir, 'set', 'ev.order-service.submit', 'claims+', JSON.stringify({ record: 'feat.order.submit', claim: 'An empty order is refused.', rests_on: [] }), '--json');
  assert.strictEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ERROR/);
  assert.strictEqual(fmap(dir, 'validate').code, 0);
});

test('a source that no claim rests on draws a warning, because a change to it flags nothing', () => {
  const dir = copy();
  edit(dir, E + 'ev.order-service.submit.json', (e) => { for (const c of e.claims) c.rests_on = ['submitOrder']; });
  assert.match(fmap(dir, 'validate').out, /ev\.order-service\.submit\.json: sources\[0\]: no claim rests on APPROVAL_THRESHOLD, so a change to it flags no record\. Name its symbol in the rests_on of each claim that rests on it, or take the source out\./);
  edit(dir, E + 'ev.order-service.submit.json', (e) => { e.sources[0] = { path: 'src/shared/rules.js' }; });
  assert.match(fmap(dir, 'validate').out, /ev\.order-service\.submit\.json: sources\[0\]: no claim rests on src\/shared\/rules\.js, so a change to it flags no record\. Name its path in the rests_on of each claim that rests on it, or take the source out\.\n/);
});

test('a long cited range that backs claims on several records draws a warning until each claim names what it rests on', () => {
  const dir = copy();
  fs.writeFileSync(path.join(dir, 'src/orders/order-service.js'), fs.readFileSync(path.join(dir, 'src/orders/order-service.js'), 'utf8') + '\n'.repeat(80));
  edit(dir, E + 'ev.order-service.submit.json', (e) => { e.sources[1].lines = '6-90'; });
  assert.match(fmap(dir, 'validate').out, /ev\.order-service\.submit\.json: sources\[1\]: lines 6-90 of src\/orders\/order-service\.js are 85 lines, and back claims on 3 records\. Cite the lines each claim rests on as a source of its own, with a symbol, and list those symbols in the claim's rests_on/);
  edit(dir, E + 'ev.order-service.submit.json', (e) => { for (const c of e.claims) c.rests_on = ['submitOrder']; });
  assert.doesNotMatch(fmap(dir, 'validate').out, /are 85 lines/);
});

test('a long block added next to a cited range is read in the outside-cited-lines task, not flagged', () => {
  const { dir, commit } = committedRepo();
  const service = path.join(dir, 'src/orders/order-service.js');
  const text = fs.readFileSync(service, 'utf8').split('\n');
  text.splice(5, 0, ...Array.from({ length: 12 }, (_, i) => `// helper line ${i + 1}`));
  fs.writeFileSync(service, text.join('\n'));
  commit('add a helper above submitOrder');
  assert.doesNotMatch(fmap(dir, 'stale').out, /ev\.order-service\.submit\s/);
  fmap(dir, 'sync');
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.ok(rev.outside_cited_lines.includes('src/orders/order-service.js'));
  const task = read(dir, `.feature-map/exploration/tasks/${rev.tasks.at(-1)}.json`);
  assert.match(task.objective, /src\/orders\/order-service\.js, lines 6-17 at \w{7}, next to the lines cited for [\w., -]*rule\.order\.approval-threshold/);
  const inside = fs.readFileSync(service, 'utf8').split('\n');
  inside.splice(20, 0, ...Array.from({ length: 12 }, (_, i) => `  // new branch line ${i + 1}`));
  fs.writeFileSync(service, inside.join('\n'));
  commit('add a long branch inside submitOrder');
  assert.match(fmap(dir, 'stale', 'HEAD').out, /ev\.order-service\.submit\s+M/, 'a block inserted inside the range changes it, however long the block is');
});

test('a change outside every cited range is read in the outside-cited-lines task, with the records cited nearest it', () => {
  const { dir, commit } = repo();
  write(dir, `${E}ev.order-service.imports.json`, {
    schema_version: SCHEMA_VERSION, id: 'ev.order-service.imports', kind: 'evidence', type: 'source_trace', commit: git(dir, 'rev-parse', 'HEAD'),
    sources: [{ path: 'src/orders/order-service.js', symbol: 'isSupplierActive', lines: '2' }],
    claims: [{ record: 'rule.supplier.active', claim: 'Orders use the shared supplier check.' }],
    method: 'Read the source', observed_at: '2026-10-14T10:00:00Z',
  });
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8')
    .replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000')
    .replace('module.exports = { submitOrder, APPROVAL_THRESHOLD };', 'module.exports = { submitOrder, APPROVAL_THRESHOLD, version: 2 };'));
  commit('lower the threshold and export a version');
  fmap(dir, 'sync');
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.ok(rev.outside_cited_lines.includes('src/orders/order-service.js'), 'a flagged file can still change outside its cited lines');
  const task = read(dir, `.feature-map/exploration/tasks/${rev.tasks.at(-1)}.json`);
  assert.match(task.objective, /src\/orders\/order-service\.js, line 16 at \w{7}, next to the lines cited for [\w., -]*rule\.order\.approval-threshold/);
  assert.doesNotMatch(task.objective, /line 4\b/, 'the change a flag reported is not repeated');
  assert.doesNotMatch(task.objective, /rule\.supplier\.active/, 'records cited far from the change are not named');
});

test('a change far from every cited range names no record', () => {
  const { dir, commit } = repo();
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.appendFileSync(service, Array.from({ length: 40 }, (_, i) => `// note ${i + 1}`).join('\n') + '\n');
  const padded = commit('notes at the end');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('// note 40', '// note forty'));
  commit('edit the last note');
  assert.strictEqual(fmap(dir, 'sync', padded, 'HEAD').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  const task = read(dir, `.feature-map/exploration/tasks/${rev.tasks.at(-1)}.json`);
  assert.match(task.objective, /src\/orders\/order-service\.js, line 56 at \w{7}, 42 lines from the nearest cited line, so no record is named/);
  assert.doesNotMatch(task.objective, /rule\.order\.approval-threshold/);
});

test('the contents of synchronize.md give the lines of each section, so an agent reads only the one it needs', () => {
  const lines = fs.readFileSync(path.join(__dirname, '..', '..', 'protocols', 'synchronize.md'), 'utf8').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const headings = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /^#{2,} /.test(l) && !/^## Contents$/.test(l));
  const listed = lines.map((l) => l.match(/^- Lines (\d+)-(\d+): (.+?)(, part of step \d)?$/)).filter(Boolean)
    .map((m) => [Number(m[1]), Number(m[2]), m[3]]);
  assert.deepStrictEqual(listed.map(([from, , title]) => [from, title]), headings.map(([n, l]) => [n, l.replace(/^#+ /, '')]), 'each section is listed at the line of its heading');
  assert.deepStrictEqual(listed.map(([, to]) => to), [...headings.slice(1).map(([n]) => n - 1), lines.length], 'each section ends where the next begins');
});

test('a record flagged only by a claim of absence reaches no other record', () => {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => void (e.claims[0].absence = true));
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  commit('a supplier on hold is not active');
  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.ok(rev.changes.some((c) => c.record === 'rule.supplier.active'), 'the record the absence claim supports is flagged');
  assert.deepStrictEqual(rev.indirect, [], 'the records that use it are not listed');
});

test('sync queues no exploration task for an ignored path and one for the new files of a folder, and fmap ignore closes the tasks it covers', () => {
  const { dir, commit } = repo();
  edit(dir, '.feature-map/manifest.json', (m) => void (m.ignore = ['docs/', '**/*.log']));
  commit('map');
  for (const f of ['notes/a.js', 'notes/b.js', 'notes/c.js', 'docs/guide.md', 'src/run.log', 'src/new.js']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x\n');
  }
  commit('new files');
  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.deepStrictEqual(rev.unmapped.added.sort(), ['notes/a.js', 'notes/b.js', 'notes/c.js', 'src/new.js']);
  const discover = explorationTasks(dir).filter((t) => t.work === 'discover');
  assert.deepStrictEqual(discover.map((t) => t.target).sort(), ['notes/', 'src/new.js']);
  const notes = discover.find((t) => t.target === 'notes/');
  assert.match(notes.objective, /^New files in notes\/: notes\/a\.js, notes\/b\.js, notes\/c\.js\. /);
  edit(dir, `.feature-map/exploration/tasks/${notes.id}.json`, (t) => void (t.state = 'scoped'));
  const ignore = fmap(dir, 'ignore', 'notes/', 'docs/');
  assert.strictEqual(ignore.code, 0, ignore.out);
  assert.match(ignore.out, /Added notes\/ to the manifest's ignore list\./);
  assert.match(ignore.out, /Closed task\.\w+: the manifest's ignore list covers notes\./);
  assert.strictEqual(read(dir, `.feature-map/exploration/tasks/${notes.id}.json`).state, 'complete', 'a claimed task is closed too');
  assert.deepStrictEqual(read(dir, '.feature-map/manifest.json').ignore, ['docs/', '**/*.log', 'notes/']);
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '5');
  const next = fmap(dir, 'task', 'next');
  assert.match(next.out, /Claimed task\.\w+\.[\s\S]*"target": "src\/new\.js"/);
});

test('a claim of absence draws a warning when it names two missing checks, or a value the code does not read', () => {
  const dir = copy();
  for (const [name, claim, warned] of [
    ['two missing checks', 'The rule does not check the supplier status or the expiry date.', ['names more than one missing check ("the supplier status or the expiry date")']],
    ['"check" as a noun, with no negation before it', 'The rule does not refuse a lapsed supplier. The check admits only an active or pending supplier.', []],
    ['a value the code does not read', 'The rule does not read the HOLDS setting.', ['says what the code does not read']],
  ]) {
    edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => {
      Object.assign(e.claims[0], { absence: true, claim });
      e.sources = [{ path: 'src/shared/rules.js' }];
    });
    const warnings = passes(dir, 'validate').out.matchAll(/^WARNING \S+\/ev\.shared-rules\.supplier-active\.json: claims\[0\]\.claim: this claim of absence ([^.]*)\./gm);
    assert.deepStrictEqual([...warnings].map((m) => m[1]), warned, name);
  }
});

test('a cited symbol matches whole words in any case', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/portal/auth.txt'), [
    '      async signIn({ user, account }) {',
    "      signin: '/auth/sign/in',",
    '  createMemberSignInToken,',
    'path="/common/error?code=403"',
  ].join('\n'));
  const head = commit('sign-in pages');
  write(dir, E + 'ev.portal.auth.json', {
    schema_version: SCHEMA_VERSION, id: 'ev.portal.auth', kind: 'evidence', type: 'source_trace', commit: head,
    sources: [['signIn', '1'], ['signIn', '2'], ['signIn', '3'], ['?code=403', '4']].map(([symbol, lines]) => ({ path: 'src/portal/auth.txt', symbol, lines })),
    claims: [{ record: 'rule.supplier.active', claim: 'A supplier signs in first.' }],
    method: 'Read the source', observed_at: '2026-10-14T10:00:00Z',
  });
  assert.deepStrictEqual(fmap(dir, 'validate').out.match(/^ERROR .*$/gm), [
    `ERROR .feature-map/evidence/ev.portal.auth.json: sources[2]: "signIn" is not in lines 3 of src/portal/auth.txt at ${head.slice(0, 7)}. It appears at line(s) 1, 2; correct the range.`,
  ]);
});

test('an assessment resting only on stale evidence draws a warning and a count in status, and is an error when made at the checked-out commit', () => {
  const { dir, commit } = committedRepo();
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000').replace("'EMPTY_ORDER'", "'NO_LINES'"));
  const head = commit('lower the threshold, rename an error');
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, 'stale support alone is a warning: sync re-assesses it');
  assert.match(v.out, /WARNING .*feat\.order\.submit\.json: knowledge\.assessment: "code_supported" rests only on stale evidence \(ev\.order-service\.submit\)/);
  assert.match(fmap(dir, 'status').out, /Records whose assessment rests only on stale evidence: 2\./);
  const base = read(dir, '.feature-map/manifest.json').sync.last_synchronized_commit;
  assert.match(fmap(dir, 'status').out, new RegExp(`The source is at ${head.slice(0, 7)}, and the map was last synchronized at ${base.slice(0, 7)}\\. Stale evidence, assessments, and the coverage report are measured at ${head.slice(0, 7)}`), 'status says why the warnings may not hold at the synchronized commit');
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.provenance.last_assessed_commit = head));
  assert.match(fmap(dir, 'validate').out, /ERROR .*feat\.order\.submit\.json: .*assessed at the checked-out commit, but the code changed under all of its evidence/);
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.provenance.last_assessed_commit = null));
  assert.match(fmap(dir, 'sync').out, /ev\.order-service\.submit: lines 4, 6-14 of src\/orders\/order-service\.js changed/, 'every changed range is named');
});

test('an edit that adds lines just above a cited range marks it stale', () => {
  const { dir, commit } = committedRepo();
  const service = path.join(dir, 'src/orders/order-service.js');
  const text = fs.readFileSync(service, 'utf8').split('\n');
  // Line 5 is blank. Git shows its replacement by a guard as an edit of line 5, not as an insertion.
  text[4] = 'const SANDBOX = "sandbox";\nconst refuseSandbox = (s) => s.tenant === SANDBOX;';
  fs.writeFileSync(service, text.join('\n'));
  commit('add a sandbox guard above submitOrder');
  assert.match(fmap(dir, 'stale').out, /ev\.order-service\.submit\s+M\s+src\/orders\/order-service\.js/);
  assert.match(fmap(dir, 'sync').out, /lines 4, 6-14 of src\/orders\/order-service\.js changed \(line 5 edited and 1 line added, between the cited ranges\)/, 'the reason says where the change sits');
});

test('many unmapped files are split into exploration tasks of a readable size', () => {
  const { dir, commit } = repo();
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(dir, `src/extra-${i}.js`), `module.exports = ${i};\n`);
  const extras = commit('map and extras');
  edit(dir, '.feature-map/manifest.json', (m) => void (m.sync.last_synchronized_commit = extras));
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(dir, `src/extra-${i}.js`), `module.exports = ${i + 1};\n`);
  commit('change the extras');
  fmap(dir, 'sync');
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.strictEqual(rev.unmapped.modified.length, 10);
  const objectives = rev.tasks.map((id) => read(dir, `.feature-map/exploration/tasks/${id}.json`).objective);
  const batches = objectives.map((o) => o.match(/no evidence refers to: (.+?)\. Check/)[1].split(', '));
  assert.deepStrictEqual(batches.map((b) => b.length), [8, 2]);
  assert.deepStrictEqual(batches.flat(), Array.from({ length: 10 }, (_, i) => `src/extra-${i}.js`));
  assert.match(objectives[0], /Search the repository for each file's name, configuration files included, to find what reaches it\./);
});

test('a behaviour change reaches the right records and no others', () => {
  const { dir, commit } = committedRepo();
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000'));
  fs.writeFileSync(path.join(dir, 'src/portal/cancel-order.js'), 'module.exports = (order) => { order.status = "cancelled"; return order; };\n');
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin/portal.dll'), Buffer.from([0, 1, 2, 0, 255]));
  commit('lower the approval threshold; add order cancellation; rebuild the binary');

  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  const rev = read(dir, revFile);
  assert.deepStrictEqual(rev.changes.map((c) => c.record).sort(), ['feat.order.submit', 'flow.order.submit', 'rule.order.approval-threshold']);
  assert.deepStrictEqual(rev.unmapped.added, ['src/portal/cancel-order.js'], 'a binary file is not unmapped functionality');
  assert.deepStrictEqual(rev.unmapped.binaries, ['bin/portal.dll'], 'it is listed apart, so the agent checks that it was rebuilt');
  assert.match(run.out, /## Changed binary files\s+A build made these from source\. Check that each was rebuilt[\s\S]*- `bin\/portal\.dll`/);
  assert.strictEqual(rev.tasks.length, 2, 'one task for the changed file, one for the new file');
  assert.match(run.out, /New files the map has never examined\s+- `src\/portal\/cancel-order\.js`/);
  const second = fmap(dir, 'sync');
  assert.deepStrictEqual([second.code, second.out.trim()], [1, `Revision ${rev.id} is still open. Finish it with "fmap sync complete" first.`]);

  assert.strictEqual(fmap(dir, 'sync', 'classify', 'rule.order.approval-threshold', 'rule_changed', '--note', 'Threshold fell from 10 000 to 5 000').code, 0);
  assert.strictEqual(fmap(dir, 'sync', 'classify', 'feat.order.submit', 'nonsense').code, 1);
  const stillOpen = fmap(dir, 'sync', 'complete');
  assert.strictEqual(stillOpen.code, 1);
  assert.match(stillOpen.out, /is queued\. Complete it first/);
  assert.match(fmap(dir, 'sync', 'report', rev.id).stdout, /Large orders need approval.*rule changed/);

  commit('map: open revision');
  edit(dir, '.feature-map/rules/rule.order.approval-threshold.json', (r) => void (r.parameters[0].value = 5000));
  assert.match(fmap(dir, 'graph-diff', 'HEAD').out, /changed {2}rule\.order\.approval-threshold: parameters\n1 record\(s\) differ/);
});

test('a change to the code of one component flags that component, and no component that it uses', () => {
  const { dir, commit } = committedRepo();
  const routes = path.join(dir, 'src/portal/routes.js');
  fs.writeFileSync(routes, fs.readFileSync(routes, 'utf8').replace("'/suppliers'", "'/registrations'"));
  commit('rename the registration address');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.deepStrictEqual(rev.changes.map((c) => c.record).sort(), ['component.supplier-desk', 'module.supplier-desk']);
  const judged = fmap(dir, 'sync', 'classify', 'component.supplier-desk', 'implementation_only', '--note', 'The portal calls the same two services.');
  assert.strictEqual(judged.code, 0, judged.out);
});

test('a cited symbol must sit inside its cited lines at the evidence commit', () => {
  const { dir } = repo();
  const file = E + 'ev.order-service.submit.json';
  edit(dir, file, (e) => void (e.sources[1].lines = '1-3'));
  const wrong = fmap(dir, 'validate');
  assert.strictEqual(wrong.code, 1);
  assert.match(wrong.out, /"submitOrder" is not in lines 1-3 of src\/orders\/order-service\.js .* It appears at line\(s\) 6, 16/);
  edit(dir, file, (e) => void (e.sources[1].lines = '6-99'));
  assert.match(fmap(dir, 'validate').out, /ERROR .*runs past the end of src\/orders\/order-service\.js, which has 17 lines/);
});

test('a claim of absence cites a whole procedure or a whole file', () => {
  const absent = (e) => void (e.claims[0].absence = true);
  rejects(/a claim of absence rests on a whole procedure or a whole file/, (d) =>
    edit(d, E + 'ev.order-service.submit.json', (e) => void (absent(e), delete e.sources[1].symbol))
  );
  const { dir } = repo();
  edit(dir, E + 'ev.order-service.submit.json', absent);
  const whole = fmap(dir, 'validate');
  assert.strictEqual(whole.code, 0, `ranges that start at each declaration cover whole procedures\n${whole.out}`);
  edit(dir, E + 'ev.order-service.submit.json', (e) => void (e.sources[1].lines = '7-14'));
  assert.match(fmap(dir, 'validate').out, /ERROR .*"7-14" must start at the line that declares it, or at the first of the lines directly above it that mark it, such as decorators\. "submitOrder" appears at line\(s\) 6/);
  const decorated = repo();
  const service = path.join(decorated.dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('function submitOrder', '@audited\n@role_required("buyer")\nfunction submitOrder'));
  const head = decorated.commit('decorate submitOrder');
  edit(decorated.dir, E + 'ev.order-service.submit.json', (e) => void (absent(e), delete e.paths, (e.commit = head), (e.sources[1].lines = '6-16')));
  const under = fmap(decorated.dir, 'validate');
  assert.strictEqual(under.code, 0, `the range may start at the first decorator\n${under.out}`);
  edit(decorated.dir, E + 'ev.order-service.submit.json', (e) => void (e.sources[1].lines = '5-16'));
  assert.match(fmap(decorated.dir, 'validate').out, /ERROR .*"5-16" must start at the line that declares it/);
  const files = copy();
  edit(files, E + 'ev.expire-job.source.json', absent);
  assert.strictEqual(fmap(files, 'validate').code, 0, 'a source with no lines watches the whole file');
});

test('fmap new evidence --repo names the other repository and its commit, and refuses changed tracked files by name', () => {
  const { dir } = repo();
  const other = repo();
  git(other.dir, 'remote', 'add', 'origin', 'https://example.com/templates.git');
  const untracked = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir);
  assert.strictEqual(untracked.code, 0, `the other repository's untracked map changes no file at its commit\n${untracked.out}`);
  assert.ok(untracked.stdout.includes(`"commit": "${other.base}"`), untracked.stdout);
  fs.appendFileSync(path.join(other.dir, 'src/orders/order-service.js'), '\n');
  const changed = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir);
  assert.strictEqual(changed.code, 1, changed.out);
  assert.match(changed.out, /has changes to tracked files, so no commit matches what you read: src\/orders\/order-service\.js\. Cite a clean checkout made with `git worktree add <path> HEAD` in that repository\./);
  const otherHead = other.commit('map');
  const skeleton = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir).stdout;
  assert.match(skeleton, /"repository": "https:\/\/example\.com\/templates\.git"/);
  assert.ok(skeleton.includes(`"commit": "${otherHead}"`), skeleton);
});

test('evidence read in another repository is never stale, and the coverage report lists it by the URL of that repository', () => {
  const { dir } = repo();
  const other = committedRepo();
  git(other.dir, 'remote', 'add', 'origin', 'https://example.com/templates.git');
  const skeleton = passes(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir).stdout;
  write(dir, E + 'ev.templates.pdf.json', {
    ...JSON.parse(skeleton),
    sources: [{ path: 'templates/pdf.htm', symbol: 'ANSWERED', lines: '5-9' }],
    claims: [{ record: 'feat.order.submit', claim: 'The PDF lists approved answers.' }],
    method: 'Read the template.',
  });
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
  assert.doesNotMatch(fmap(dir, 'stale').out, /ev\.templates\.pdf/);
  const coverage = fmap(dir, 'coverage').stdout;
  assert.match(coverage, /Evidence from other repositories[\s\S]*`ev\.templates\.pdf` — https:\/\/example\.com\/templates\.git/);
});

test('evidence read in a repository with no origin URL is refused unless --repository names the URL', () => {
  const { dir } = repo();
  for (const [origin, setUp] of [
    ['no origin', () => {}],
    ['a local path as origin', (other) => git(other, 'remote', 'add', 'origin', '../templates')],
  ]) {
    const other = repo();
    setUp(other.dir);
    const refused = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir, '--write');
    assert.strictEqual(refused.code, 1, `${origin}\n${refused.out}`);
    assert.match(refused.out, /has no origin URL that identifies it\. Pass the URL people clone it from with --repository <url>\./, origin);
    assert.ok(!fs.existsSync(path.join(dir, E, 'ev.templates.pdf.json')), `${origin}: no record is written`);
    const named = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', '--repo', other.dir, '--repository', 'https://example.com/templates.git');
    assert.strictEqual(named.code, 0, `${origin}\n${named.out}`);
    assert.strictEqual(JSON.parse(named.stdout).repository, 'https://example.com/templates.git', origin);
  }
  const other = repo();
  for (const [row, args, text] of [
    ['a bare --repository', ['--repo', other.dir, '--repository'], /--repository takes the URL people clone the repository from\./],
    ['--repository without --repo', ['--repository', 'https://example.com/templates.git'], /--repository names the URL of the repository --repo reads, so it needs --repo\./],
  ]) {
    const refused = fmap(dir, 'new', 'evidence', 'ev.templates.pdf', ...args, '--write');
    assert.strictEqual(refused.code, 1, `${row}\n${refused.out}`);
    assert.match(refused.out, text, row);
    assert.ok(!fs.existsSync(path.join(dir, E, 'ev.templates.pdf.json')), `${row}: no record is written`);
  }
});

test('a commit that touches nothing the map could care about synchronizes at once', () => {
  const { dir, commit } = committedRepo();
  edit(dir, '.feature-map/domains/domain.procurement.json', (d) => void (d.summary = 'Buying from suppliers.'));
  const head = commit('map: reword');
  assert.match(fmap(dir, 'sync').out, /The map is synchronized/);
  assert.strictEqual(read(dir, '.feature-map/manifest.json').sync.last_synchronized_commit, head);
});

test('sync queues an exploration task to judge each workflow it touches that may hide several tasks, and to add stages to one past its budget', () => {
  const { dir, commit } = repo();
  edit(dir, '.feature-map/outcomes/outcome.order.pending-approval.json', (o) => void (o.result = 'success'));
  write(dir, '.feature-map/workflows/flow.order.resubmit.json', { ...read(dir, '.feature-map/workflows/flow.order.submit.json'), id: 'flow.order.resubmit', name: 'Submit a purchase order again', rules: [], knowledge: { coverage: 'partial', assessment: 'inferred' } });
  edit(dir, '.feature-map/workflows/flow.order.submit.json', (w) => {
    const checks = ['check-prices', 'check-dates', 'check-address', 'check-budget', 'check-contract', 'check-stock'];
    w.steps.push(...checks.map((id) => ({ id, type: 'action', description: `The order passes ${id.replace('-', ' ')}` })));
    const chain = ['total', ...checks, 'check-total'];
    w.transitions = [...w.transitions.filter((t) => t.from !== 'total'), ...chain.slice(1).map((to, i) => ({ from: chain[i], to }))];
  });
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('APPROVAL_THRESHOLD = 10000', 'APPROVAL_THRESHOLD = 5000'));
  commit('lower the approval threshold');
  const run = fmap(dir, 'sync');
  assert.strictEqual(run.code, 0, run.out);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  const judges = rev.tasks.map((id) => read(dir, `.feature-map/exploration/tasks/${id}.json`)).filter((t) => t.work === 'fill');
  assert.deepStrictEqual(judges.map((t) => [t.target, t.origin, t.mandatory, t.gaps]), [['flow.order.submit', 'sync', true, ['hidden_tasks', 'stages']]]);
  assert.match(judges[0].objective, /hidden_tasks: decision "check-total" leads to routes, from "pending" and "submitted", that never meet again/);
  assert.match(judges[0].objective, /stages: its diagram draws 10 boxes, past the budget of 9 boxes and 12 links, and has no stages[\s\S]*run fmap diagram flow\.order\.submit --kind <kind> --layout <layout> --main-route <step>,<step>,\.\.\. --stage/);
});

test('sync complete refuses while a diagram choice was made for an older shape of its workflow, until fmap diagram renews it, and a later rewording keeps it current', () => {
  const { dir, commit } = repo();
  const chosen = fmap(dir, 'diagram', 'flow.order.submit', '--kind', 'flowchart', '--layout', 'spine_and_exits', '--main-route', 'check-supplier,check-lines,total,check-total,submitted');
  assert.strictEqual(chosen.code, 0, chosen.out);
  commit('map');
  fs.writeFileSync(path.join(dir, 'src/new.js'), 'x\n');
  commit('a new file');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  assert.strictEqual(fmap(dir, 'ignore', 'src/new.js').code, 0);
  assert.strictEqual(fmap(dir, 'set', 'flow.order.submit', 'actors+', 'approver').code, 0);
  const refused = fmap(dir, 'sync', 'complete');
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, /- flow\.order\.submit changed shape since its diagram was chosen\. Check the choice by references\/diagrams\.md, then run "fmap diagram flow\.order\.submit" to renew it\./);
  const renewed = fmap(dir, 'diagram', 'flow.order.submit');
  assert.strictEqual(renewed.code, 0, renewed.out);
  assert.strictEqual(fmap(dir, 'set', 'flow.order.submit', 'steps.total.description', 'The order total is worked out').code, 0);
  const done = fmap(dir, 'sync', 'complete');
  assert.strictEqual(done.code, 0, done.out);
});

test('sync complete refuses after a change to the handovers on the main route, until fmap main-route renews it, and changes away from the route keep it current', () => {
  const r = repo();
  const like = (rel, changes) => ({ ...read(r.dir, rel), ...changes });
  const record = (folder, data) => write(r.dir, `.feature-map/${folder}/${data.id}.json`, data);
  const area = (id, name) => record('domains', like('.feature-map/domains/domain.procurement.json', { id, name, summary: `Work in ${name}.` }));
  const task = (id, name, domain, capability) => {
    record('features', like(F + 'feat.supplier.suspend.json', { id, name, summary: `Staff ${name.toLowerCase()}.`, classification: { domain, capability }, rules: [], knowledge: { coverage: 'partial', assessment: 'inferred' } }));
    claims(r.dir, id);
  };
  const handover = (from, to) => record('relationships', like('.feature-map/relationships/rel.supplier-approved.triggers.order-submit.json', { id: `rel.${from}.triggers.${to}`.replace(/(outcome|feat)\./g, ''), from, to }));
  area('domain.finance', 'Finance');
  area('domain.reporting', 'Reporting');
  record('capabilities', like('.feature-map/capabilities/cap.supplier-lifecycle.json', { id: 'cap.payments', name: 'Pay Suppliers', domain: 'domain.finance' }));
  record('capabilities', like('.feature-map/capabilities/cap.supplier-lifecycle.json', { id: 'cap.reports', name: 'Report Spend', domain: 'domain.reporting' }));
  task('feat.invoice.pay', 'Pay Invoice', 'domain.finance', 'cap.payments');
  task('feat.report.spend', 'Report Spend', 'domain.reporting', 'cap.reports');
  record('outcomes', like('.feature-map/outcomes/outcome.supplier.approved.json', { id: 'outcome.invoice.paid', name: 'Invoice paid', summary: 'The supplier is paid.' }));
  record('relationships', like('.feature-map/relationships/rel.supplier-approve.produces.supplier-approved.json', { id: 'rel.invoice-pay.produces.invoice-paid', from: 'feat.invoice.pay', to: 'outcome.invoice.paid' }));
  const chosen = fmap(r.dir, 'main-route', 'domain.supplier-management', 'domain.procurement');
  assert.strictEqual(chosen.code, 0, chosen.out);
  r.commit('map');

  openSync(r, [['.feature-map/relationships/rel.supplier-approved.triggers.order-submit.json', (h) => void (h.carries = 'The supplier, now approved')]]);
  task('feat.report.audit', 'Audit Spend', 'domain.reporting', 'cap.reports');
  handover('outcome.supplier.approved', 'feat.supplier.suspend');
  handover('outcome.invoice.paid', 'feat.report.spend');
  const kept = fmap(r.dir, 'sync', 'complete');
  assert.strictEqual(kept.code, 0, kept.out);
  r.commit('map: changes away from the route');

  openSync(r);
  handover('outcome.invoice.paid', 'feat.order.submit');
  const refused = fmap(r.dir, 'sync', 'complete');
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, /- The handovers on the main route changed since it was chosen\. Check it by references\/diagrams\.md, then run "fmap main-route" to renew it, or "fmap main-route <area or task>\.\.\." to choose again\./);
  assert.strictEqual(fmap(r.dir, 'main-route').code, 0);
  const done = fmap(r.dir, 'sync', 'complete');
  assert.strictEqual(done.code, 0, done.out);
});

test('a reinvestigate task says when the flag came through claims with no rests_on', () => {
  const { dir, base, commit } = repo();
  write(dir, E + 'ev.loose.json', {
    schema_version: SCHEMA_VERSION,
    id: 'ev.loose',
    kind: 'evidence',
    type: 'source_trace',
    commit: base,
    sources: [{ path: 'src/orders/order-service.js', symbol: 'submitOrder', lines: '6-14' }],
    claims: [
      { record: 'feat.order.submit', claim: 'An order is submitted through the order service.' },
      { record: 'rule.order.approval-threshold', claim: 'An order above the threshold waits for approval.' },
    ],
    method: 'Read submitOrder',
    observed_at: '2026-10-25T15:50:00Z',
  });
  edit(dir, E + 'ev.order-service.submit.json', (e) => void (e.claims[0].rests_on = ['submitOrder']));
  commit('map');
  const service = path.join(dir, 'src/orders/order-service.js');
  fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace("throw new Error('EMPTY_ORDER')", "throw new Error('NO_LINES')"));
  commit('rename the error');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const objectives = explorationTasks(dir).map((t) => t.objective);
  assert.ok(objectives.some((o) => /Flagged without rests_on: ev\.loose\. If their claims still hold, run fmap reaffirm ev\.loose\./.test(o)), objectives.join('\n'));
});

test('a file that more evidence cites still shares the exploration task of another file its evidence cites', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/shared/holds.js'), 'module.exports = { held: [] };\n');
  const withHolds = commit('holds');
  edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => {
    e.commit = withHolds;
    e.sources.push({ path: 'src/shared/holds.js' });
  });
  write(dir, `${E}ev.holds.list.json`, {
    schema_version: SCHEMA_VERSION, id: 'ev.holds.list', kind: 'evidence', type: 'source_trace', commit: withHolds,
    sources: [{ path: 'src/shared/holds.js' }],
    claims: [{ record: 'feat.supplier.suspend', claim: 'A suspended supplier is put on the hold list.' }],
    method: 'Read the source', observed_at: '2026-10-14T10:00:00Z',
  });
  commit('map');
  const rules = path.join(dir, 'src/shared/rules.js');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace("=== 'active'", "=== 'active' && !supplier.onHold"));
  fs.writeFileSync(path.join(dir, 'src/shared/holds.js'), 'module.exports = { held: ["s1"] };\n');
  commit('a supplier on hold is not active');
  assert.strictEqual(fmap(dir, 'sync').code, 0);
  const tasks = explorationTasks(dir).filter((t) => t.work === 'reinvestigate');
  assert.strictEqual(tasks.length, 1, tasks.map((t) => t.target).join(' | '));
  assert.strictEqual(tasks[0].target, 'src/shared/holds.js, src/shared/rules.js', 'the task names every file it covers');
  assert.match(tasks[0].objective, /src\/shared\/holds\.js[\s\S]*src\/shared\/rules\.js/);
  assert.match(tasks[0].objective, /rule\.supplier\.active[\s\S]*feat\.supplier\.suspend|feat\.supplier\.suspend[\s\S]*rule\.supplier\.active/);
});

test('a changed file no evidence cites is listed with the lines that name it, and the records whose claims hold a value they share', () => {
  const { dir, commit } = repo();
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config/errors.conf'), 'status 409 -> src/shared/refused.js\nstatus 500 -> src/shared/failed.js\n');
  fs.writeFileSync(path.join(dir, 'src/shared/refused.js'), 'module.exports = () => "";\n');
  edit(dir, E + 'ev.order-service.submit.json', (e) => void (e.claims[0].claim = 'A refused submission returns 409 and shows nothing.'));
  const before = commit('error page');
  edit(dir, '.feature-map/manifest.json', (m) => void (m.sync.last_synchronized_commit = before));
  commit('map');
  fs.writeFileSync(path.join(dir, 'src/shared/refused.js'), 'module.exports = (code) => (code === "409" ? "Not allowed." : "");\n');
  commit('the refusal page says why');
  const r = fmap(dir, 'sync');
  assert.strictEqual(r.code, 0, r.out);
  const revFile = '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0];
  const rev = read(dir, revFile);
  const task = rev.tasks.map((id) => read(dir, `.feature-map/exploration/tasks/${id}.json`)).find((t) => t.target.startsWith('unmapped-changes@'));
  assert.match(task.objective, /config\/errors\.conf:1 status 409 -> src\/shared\/refused\.js/);
  assert.doesNotMatch(task.objective, /errors\.conf:2/, 'a line that names another file is not listed');
  assert.match(task.objective, /hold 409, which claims state for feat\.order\.submit/);
});

test('a cited folder is flagged by the files under it, and only by lines that hold its search term', () => {
  const { dir, commit } = repo();
  const search = (id, source) => write(dir, `${E}${id}.json`, {
    schema_version: SCHEMA_VERSION, id, kind: 'evidence', type: 'source_trace', commit: git(dir, 'rev-parse', 'HEAD'),
    sources: [source],
    claims: [{ record: 'feat.order.submit', claim: 'Submitting an order never holds it for review.', absence: true }],
    method: 'Searched src/orders for hold.', observed_at: '2026-10-14T10:00:00Z',
  });
  search('ev.orders.search-hold', { path: 'src/orders', symbol: 'hold' });
  search('ev.orders.search-all', { path: 'src/orders' });
  commit('map');
  const checked = fmap(dir, 'validate').out;
  assert.match(checked, /ev\.orders\.search-all\.json: sources\[0\]: src\/orders is a folder\. Give the term you searched for as "symbol", so that sync flags this evidence only when a changed line holds it\./);
  assert.doesNotMatch(checked, /ev\.orders\.search-hold\.json: sources\[0\]/);
  fs.writeFileSync(path.join(dir, 'src/orders/notes.js'), '// order notes\n');
  fs.appendFileSync(path.join(dir, 'src/orders/order-service.js'), '// a comment\n');
  commit('two files change, with no line about a hold');
  const out = fmap(dir, 'stale').out;
  assert.doesNotMatch(out, /ev\.orders\.search-hold/, 'no changed line holds the search term');
  const run = fmap(dir, 'sync');
  assert.match(run.out, /ev\.orders\.search-all: 2 file\(s\) under the folder src\/orders changed \(src\/orders\/notes\.js, src\/orders\/order-service\.js\)/);
  assert.doesNotMatch(run.out, /ev\.orders\.search-hold/);
  const rev = read(dir, '.feature-map/history/' + fs.readdirSync(path.join(dir, '.feature-map/history'))[0]);
  assert.strictEqual(fmap(dir, 'sync', 'classify', 'feat.order.submit', 'implementation_only', '--cause', 'src/orders/notes.js').code, 0);
  assert.ok(!read(dir, `.feature-map/history/${rev.id}.json`).changes.find((c) => c.record === 'feat.order.submit').unflagged, 'a cause under the flagged folder counts as the file that flagged it');
});

test('a cited folder whose changed lines hold the search term is flagged', () => {
  const { dir, commit } = repo();
  write(dir, `${E}ev.orders.search-hold.json`, {
    schema_version: SCHEMA_VERSION, id: 'ev.orders.search-hold', kind: 'evidence', type: 'source_trace', commit: git(dir, 'rev-parse', 'HEAD'),
    sources: [{ path: 'src/orders', symbol: 'hold' }],
    claims: [{ record: 'feat.order.submit', claim: 'Submitting an order never holds it for review.', absence: true }],
    method: 'Searched src/orders for hold.', observed_at: '2026-10-14T10:00:00Z',
  });
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/orders/order-service.js'), 'const HOLD_LIMIT = 5;\n');
  commit('a hold appears');
  assert.match(fmap(dir, 'sync').out, /ev\.orders\.search-hold: 1 file\(s\) under the folder src\/orders changed \(src\/orders\/order-service\.js\), in lines that hold "hold"/);
});

test('a claim that rests on a folder search is a claim of absence', () => {
  const dir = copy();
  write(dir, `${E}ev.orders.search-hold.json`, {
    schema_version: SCHEMA_VERSION, id: 'ev.orders.search-hold', kind: 'evidence', type: 'source_trace', commit: PLACEHOLDER,
    sources: [{ path: 'src/orders', symbol: 'hold' }],
    claims: [{ record: 'feat.order.submit', claim: 'Submitting an order never holds it for review.' }],
    method: 'Searched src/orders for hold.', observed_at: '2026-10-14T10:00:00Z',
  });
  assert.match(fmap(dir, 'validate').out, /WARNING .*ev\.orders\.search-hold\.json: claims\[0\]\.absence: the claim rests on a search of the folder src\/orders/);
  edit(dir, `${E}ev.orders.search-hold.json`, (e) => void (e.claims[0].absence = true));
  assert.doesNotMatch(fmap(dir, 'validate').out, /search-hold/);
});
