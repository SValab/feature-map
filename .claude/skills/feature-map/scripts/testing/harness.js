'use strict';
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { SCHEMA_VERSION } = require('../lib/store');
const { spawnSync, execFileSync } = require('child_process');
const { ACCEPT_PROBE, RUN_FILE } = require('../lib/action');

const FMAP = path.join(__dirname, '..', 'fmap.js');
const APP = path.join(__dirname, '..', '..', 'fixture', 'app');
const OLD_MAP = path.join(__dirname, '..', '..', 'fixture', 'map-0.1');
const PLACEHOLDER = '1'.repeat(40);
// A git hook runs with GIT_INDEX_FILE and other GIT_ variables set for this repo. The fixture repos must not inherit them.
for (const k of Object.keys(process.env)) if (k.startsWith('GIT_')) delete process.env[k];

// Every temp folder a test makes is deleted when the tests end.
const made = [];
const tmp = () => made[made.push(fs.mkdtempSync(path.join(os.tmpdir(), 'fmap-'))) - 1];
process.on('exit', () => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 })));
const read = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const write = (dir, rel, data) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), JSON.stringify(data, null, 2));
};
const edit = (dir, rel, fn) => {
  const d = read(dir, rel);
  write(dir, rel, fn(d) || d);
};

// A last argument that is an object holds environment variables for the run.
function fmap(cwd, ...args) {
  const env = typeof args[args.length - 1] === 'object' ? args.pop() : {};
  const r = spawnSync(process.execPath, [FMAP, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout };
}

function validates(dir) {
  const v = fmap(dir, 'validate');
  assert.strictEqual(v.code, 0, v.out);
}

function git(cwd, ...args) {
  const config = ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false'];
  return execFileSync('git', [...config, ...args], { cwd, encoding: 'utf8' }).trim();
}

// The fixture with its example map, outside Git.
function copy() {
  const dir = tmp();
  fs.cpSync(APP, dir, { recursive: true });
  return dir;
}

function fixtureRepo(dir, map = path.join(APP, '.feature-map')) {
  fs.cpSync(APP, dir, { recursive: true, filter: (src) => !src.includes('.feature-map') });
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');
  const mapDir = path.join(dir, '.feature-map');
  fs.cpSync(map, mapDir, { recursive: true });
  for (const f of fs.readdirSync(mapDir, { recursive: true }).filter((f) => f.endsWith('.json'))) {
    const file = path.join(mapDir, f);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(PLACEHOLDER, base));
  }
  return base;
}

const builtOnce = new Map();
function copyOfOnce(key, build) {
  if (!builtOnce.has(key)) builtOnce.set(key, build());
  const { dir: from, base } = builtOnce.get(key);
  const dir = tmp();
  fs.cpSync(from, dir, { recursive: true });
  return { dir, base, commit: (message) => (git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', message), git(dir, 'rev-parse', 'HEAD')) };
}

// The fixture as a Git repository: one commit for the application, one for a map that cites it.
const repo = (map = path.join(APP, '.feature-map')) => copyOfOnce(map, () => {
  const dir = tmp();
  return { dir, base: fixtureRepo(dir, map) };
});

// Applies one change to a fresh copy of the map and expects validation to name the problem.
function rejects(pattern, change) {
  const dir = copy();
  change(dir);
  const r = fmap(dir, 'validate');
  assert.strictEqual(r.code, 1, `validation passed, expected ${pattern}\n${r.out}`);
  assert.match(r.out, pattern);
}

const claims = (dir, ...features) => edit(dir, `${E}ev.supplier-service.lifecycle.json`, (e) => void e.claims.push(...features.map((record) => ({ record, claim: 'A person can do this.' }))));

// Claims the next task and finishes it.
function finishNextTask(dir) {
  const r = fmap(dir, 'task', 'next');
  assert.strictEqual(r.code, 0, r.out);
  const id = r.out.match(/task\.[a-z0-9-]+/)[0];
  const done = fmap(dir, 'task', 'done', id, '--done', 'Re-read the change');
  assert.strictEqual(done.code, 0, done.out);
  return id;
}

const F = '.feature-map/features/';
const E = '.feature-map/evidence/';
const C = '.feature-map/components/';

function writeComponent(dir, slug, type, fields = {}) {
  const id = `component.${slug}`;
  write(dir, `${C}${id}.json`, { schema_version: SCHEMA_VERSION, id, kind: 'component', type, name: slug, ...fields });
}

// The fixture as a Git repository with act.order.submit, its two scripts, and the source the action drives.
const actionRepo = () => copyOfOnce('action', () => {
  const r = repo();
  const A = '.feature-map/actions/';
  write(r.dir, A + 'act.order.submit.json', {
    schema_version: SCHEMA_VERSION,
    id: 'act.order.submit',
    kind: 'action',
    name: 'Submit a purchase order',
    feature: 'feat.order.submit',
    entry: 'entry.order.submit.api',
    outcome: 'outcome.order.pending-approval',
    inputs: { reference: 'string', quantity: 'number', unitPrice: 'number' },
    navigate: 'act.order.submit/navigate.js',
    check: 'act.order.submit/check.js',
  });
  fs.mkdirSync(path.join(r.dir, A, 'act.order.submit'));
  fs.writeFileSync(path.join(r.dir, A, 'act.order.submit/navigate.js'), [
    "const { submitOrder } = require(require('path').join(process.cwd(), 'src/orders/order-service'));",
    "module.exports = async (input) => submitOrder({ status: 'active' }, { reference: input.reference, lines: [{ quantity: input.quantity, unitPrice: input.unitPrice }] });",
  ].join('\n'));
  fs.writeFileSync(path.join(r.dir, A, 'act.order.submit/check.js'), [
    'module.exports = (input, order) => {',
    "  if (!order) throw new Error('no order to check');",
    "  if (order.status !== 'pending_approval') throw new Error(`order ${input.reference} is ${order.status}`);",
    '  return { status: order.status, total: order.total };',
    '};',
  ].join('\n'));
  write(r.dir, E + 'ev.act-order-submit.source.json', {
    schema_version: SCHEMA_VERSION,
    id: 'ev.act-order-submit.source',
    kind: 'evidence',
    type: 'source_trace',
    commit: r.base,
    sources: [{ path: 'src/orders/order-service.js', symbol: 'submitOrder', lines: '6-14' }],
    claims: [{ record: 'act.order.submit', claim: 'The action submits an order through the order service.' }],
    method: 'Read the source the action drives',
    observed_at: '2026-10-25T15:50:00Z',
  });
  r.commit('map');
  return r;
});

const runs = (dir) => fs.readdirSync(path.join(dir, E)).filter((f) => f.startsWith('ev.order.submit.run.')).map((f) => read(dir, E + f));

// The run folders of the fixture's map under a work folder, oldest first.
const P = 'product.supplier-platform';
const folders = (work) => (fs.existsSync(path.join(work, P)) ? fs.readdirSync(path.join(work, P)).sort().map((f) => path.join(work, P, f)) : []);
// The run record in each run folder, oldest first.
const ran = (work) => folders(work).map((f) => read(f, RUN_FILE));
// What Git sees changed under .feature-map/, ignored files included. Empty when the map is as committed.
const mapChanges = (dir) => git(dir, 'status', '--porcelain', '--ignored', '--untracked-files=all', '--', '.feature-map');

const RUN = ['action', 'run', 'act.order.submit', '--env', 'x', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001'];

const PROVES = 'An order above the approval threshold waits for approval.';
const ACCEPT = ['action', 'accept', 'act.order.submit', '--env', 'Node, fixture source', '--input', 'reference=PO-1', '--input', 'quantity=1', '--input', 'unitPrice=10001', '--proves', PROVES];
// The newest run folder under work with no ACCEPT_PROBE marker: an acceptance's good input run.
const goodFolder = (work) => folders(work).filter((f) => !fs.existsSync(path.join(f, ACCEPT_PROBE))).pop();
// Imports a run folder into the map, and expects the import to pass.
function imports(dir, folder) {
  const r = fmap(dir, 'import', folder);
  assert.strictEqual(r.code, 0, r.out);
}
// Accepts the fixture's action, and imports its good input run.
function acceptAndImport(dir) {
  const work = tmp();
  const r = fmap(dir, ...ACCEPT, '--bad-input', 'unitPrice=10000', '--work', work);
  assert.strictEqual(r.code, 0, r.out);
  imports(dir, goodFolder(work));
}

// The action fixture with its map moved out of the repository into a folder of its own, as when one repository
// holds the maps of other repositories.
function mapApart() {
  const r = actionRepo();
  const top = tmp();
  fs.cpSync(path.join(r.dir, '.feature-map'), path.join(top, '.feature-map'), { recursive: true });
  fs.rmSync(path.join(r.dir, '.feature-map'), { recursive: true });
  const head = r.commit('the map moves out');
  return { ...r, map: top, head };
}

// The fixture action with a forbid block on a page, whose navigate records the typed URL route as landing on landed.
function forbiddingRepo(landed, { forbid, forbids } = {}) {
  const r = actionRepo();
  edit(r.dir, '.feature-map/actions/act.order.submit.json', (a) => Object.assign(a, {
    forbid: forbid || {
      target: '/admin/suppliers', kind: 'page', lands_on: '/sign-in',
      typed_url: { node: '/admin/suppliers', query: 'grep -rn /admin/suppliers src' },
    },
  }));
  const nav = path.join(r.dir, '.feature-map/actions/act.order.submit/navigate.js');
  forbids = forbids || [{ slot: 'typed_url', target: '/admin/suppliers', refused: true, ...(landed ? { landed: { url: landed, status: 200 } } : {}) }];
  fs.appendFileSync(nav, `\nconst go = module.exports;\nmodule.exports = async (input) => { require('fs').writeFileSync(require('path').join(process.env.FMAP_RUN_DIR, 'record.json'), JSON.stringify({ forbids: ${JSON.stringify(forbids)} })); return go(input); };\n`);
  r.commit('a forbidding action');
  return r;
}

// A copy in Git whose supplier-active evidence holds a claim of absence, and whose rules file changed since.
function claimedReaffirm(claim) {
  const { dir, commit } = repo();
  edit(dir, E + 'ev.shared-rules.supplier-active.json', (e) => {
    e.claims[0].absence = true;
    if (claim) e.claims[0].claim = claim;
    e.sources = [{ path: 'src/shared/rules.js' }];
  });
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/shared/rules.js'), '\n');
  commit('touch the rules');
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '1');
  fmap(dir, 'task', 'add', '--target', 'rule.supplier.active', '--work', 'reinvestigate', '--objective', 'Re-read the rules', '--importance', '5');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  fmap(dir, 'reaffirm', 'ev.shared-rules.supplier-active', '--draft');
  const successor = fs.readdirSync(path.join(dir, E)).find((f) => f.startsWith('ev.shared-rules.supplier-active.at-')).replace('.json', '');
  return { dir, id, successor };
}

const SUSPENDED = {
  severity: 'critical',
  impact: 'A suspended supplier can still submit orders, so the business pays a supplier it has stopped trusting.',
  recommendation: 'Refuse the order on the server when the supplier is not active.',
};

const OFFERED = {
  statement: 'The screen offers Submit to a supplier who is not approved, and the server then refuses the order.',
  severity: 'low',
  impact: 'An unapproved supplier fills in an order and only then learns they cannot send it.',
  recommendation: 'Hide Submit until the supplier is approved.',
  security: false,
};

// A Component repo beside the feature-map repo, each holding its own copy of this skill.
function installed() {
  const top = tmp();
  const skill = path.join(__dirname, '..', '..');
  const keep = (src) => !/(^|[\\/])(fixture|node_modules)([\\/]|$)/.test(path.relative(skill, src));
  const repoSkill = path.join(top, 'feature-map', '.claude', 'skills', 'feature-map');
  const copySkill = path.join(top, 'app', '.claude', 'skills', 'feature-map');
  fs.cpSync(skill, repoSkill, { recursive: true, filter: keep });
  fs.cpSync(skill, copySkill, { recursive: true, filter: keep });
  fs.cpSync(APP, path.join(top, 'app'), { recursive: true });
  const run = (skillDir) => {
    const r = spawnSync(process.execPath, [path.join(skillDir, 'scripts', 'fmap.js'), 'validate'], { cwd: path.join(top, 'app'), encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { repoSkill, copySkill, run };
}

function manualLinkProblems(root) {
  const problems = [];
  const check = (at, target) => {
    const [file, id] = target.split('#');
    const to = file ? path.resolve(path.dirname(path.join(root, at)), file) : path.join(root, at);
    if (/^[a-z][a-z0-9+.-]*:|^[\\/]/i.test(target) || !to.startsWith(path.resolve(root) + path.sep)) problems.push(`${at}: ${target} leaves the folder`);
    else if (!fs.existsSync(to)) problems.push(`${at}: ${target} names a missing file`);
    else if (id && !fs.readFileSync(to, 'utf8').includes(` id="${id}"`)) problems.push(`${at}: ${target} names a missing id`);
  };
  for (const f of fs.readdirSync(root, { recursive: true }).filter((x) => x.endsWith('.html'))) {
    const at = f.split(path.sep).join('/');
    for (const [, target] of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/\s(?:href|src|action)="([^"]*)"/g)) check(at, target);
  }
  const index = fs.readFileSync(path.join(root, 'search-index.js'), 'utf8');
  for (const [, , , link] of JSON.parse(index.slice(index.indexOf('=') + 1).replace(/;\s*$/, ''))) check('search-index.js', link);
  return problems;
}

const R = '.feature-map/rules/';
const THRESHOLD = 'rule.order.approval-threshold';
const FIVE_THOUSAND = 'An order of more than 5 000 needs approval.';

let changes = 0;
function openSync(r, edits = []) {
  fs.writeFileSync(path.join(r.dir, `src/change-${++changes}.js`), 'module.exports = 1;\n');
  r.commit(`change ${changes}`);
  const s = fmap(r.dir, 'sync');
  assert.strictEqual(s.code, 0, s.out);
  fmap(r.dir, 'explore', 'start', '--runtime', 'none: test fixture');
  for (let next = fmap(r.dir, 'task', 'next'); next.code === 0; next = fmap(r.dir, 'task', 'next')) {
    const done = fmap(r.dir, 'task', 'done', next.out.match(/task\.[a-z0-9-]+/)[0], '--done', 'Read the new file');
    assert.strictEqual(done.code, 0, done.out);
  }
  for (const e of edits) (typeof e === 'function' ? e(r.dir) : edit(r.dir, ...e));
}

const classify = (r, ...args) => {
  const c = fmap(r.dir, 'sync', 'classify', ...args);
  assert.strictEqual(c.code, 0, c.out);
};

function syncAndCommit(r, edits, judgements) {
  openSync(r, edits);
  for (const j of judgements) classify(r, ...j);
  const c = fmap(r.dir, 'sync', 'complete');
  assert.strictEqual(c.code, 0, c.out);
  return r.commit('map: synced');
}

function released(r, label) {
  const made = fmap(r.dir, 'release', label);
  assert.strictEqual(made.code, 0, made.out);
  return r.commit(`map: release ${label}`);
}

const THRESHOLD_FIX = [THRESHOLD, 'rule_changed', '--note', 'Orders over 5 000 now wait for approval.'];

function twoReleaseLines(r, edits = [], judgements = []) {
  r.commit('map');
  const main = git(r.dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  released(r, '1.0');
  git(r.dir, 'checkout', '-q', '-b', 'release/1.0');
  syncAndCommit(r, [[R + THRESHOLD + '.json', (d) => void (d.statement = FIVE_THOUSAND)]], [THRESHOLD_FIX]);
  released(r, '1.0.1');
  git(r.dir, 'checkout', '-q', main);
  fs.writeFileSync(path.join(r.dir, 'src/main-only.js'), 'module.exports = 3;\n');
  r.commit('a change on the default branch');
  git(r.dir, 'merge', '-q', '--no-edit', 'release/1.0');
  return syncAndCommit(r, edits, [...judgements, THRESHOLD_FIX]);
}

function workMap({ work, route }) {
  const dir = tmp();
  const record = (folder, kind, data) => write(dir, `.feature-map/${folder}/${data.id}.json`, { schema_version: SCHEMA_VERSION, kind, ...data });
  const fm = read(APP, '.feature-map/manifest.json');
  write(dir, '.feature-map/manifest.json', { ...fm, main_route: { order: route, level: 'area', fingerprint: 'not checked by fmap manual' } });
  record('drafts', 'draft', { id: 'draft.next', starting_release: null, entries: [], corrections: [], baseline: { captured_at: '2026-12-08T00:00:00Z', commit: PLACEHOLDER, reader_text: {} } });
  for (const a of work.areas) record('domains', 'domain', { id: a.id, name: a.name, summary: `The work of ${a.name}.` });
  for (const c of work.capabilities) record('capabilities', 'capability', { id: c.id, name: c.name, domain: c.area });
  for (const t of work.tasks) record('features', 'feature', { id: t.id, name: t.name, summary: `Staff ${t.name}.`, classification: { domain: t.area, capability: t.capability } });
  for (const from of new Set(work.handovers.map((h) => h.from))) {
    record('outcomes', 'outcome', { id: `outcome.${from}`, name: `Done: ${from}`, summary: 'The work is done.', result: 'success' });
    record('relationships', 'relationship', { id: `rel.${from}.produces`, type: 'produces', from, to: `outcome.${from}` });
  }
  for (const h of work.handovers) record('relationships', 'relationship', { id: `rel.${h.from}.triggers.${h.to}`, type: 'triggers', from: `outcome.${h.from}`, to: h.to, carries: h.carries, tests: ['leads_to'] });
  return dir;
}

const GZIP_HEADER = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
function inflateCheckingCrc(deflated, crc, length) {
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc, 0);
  trailer.writeUInt32LE(length, 4);
  return zlib.gunzipSync(Buffer.concat([GZIP_HEADER, deflated, trailer]));
}

function unzip(file) {
  const zip = fs.readFileSync(file);
  const end = zip.length - 22;
  assert.strictEqual(zip.readUInt32LE(end), 0x06054b50, 'the zip ends with its central directory');
  const files = new Map();
  for (let i = 0, at = zip.readUInt32LE(end + 16); i < zip.readUInt16LE(end + 10); i++) {
    assert.strictEqual(zip.readUInt32LE(at), 0x02014b50, `central entry ${i}`);
    const [crc, size, length, nameLength, local] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.set(name, inflateCheckingCrc(zip.subarray(start, start + size), crc, length));
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

module.exports = {
  FMAP,
  APP,
  OLD_MAP,
  PLACEHOLDER,
  tmp,
  read,
  write,
  edit,
  fmap,
  validates,
  git,
  copy,
  repo,
  fixtureRepo,
  rejects,
  claims,
  finishNextTask,
  F,
  E,
  C,
  writeComponent,
  actionRepo,
  runs,
  P,
  folders,
  ran,
  mapChanges,
  RUN,
  PROVES,
  ACCEPT,
  goodFolder,
  imports,
  acceptAndImport,
  mapApart,
  forbiddingRepo,
  claimedReaffirm,
  SUSPENDED,
  OFFERED,
  installed,
  manualLinkProblems,
  unzip,
  R,
  THRESHOLD,
  FIVE_THOUSAND,
  openSync,
  classify,
  syncAndCommit,
  released,
  THRESHOLD_FIX,
  twoReleaseLines,
  workMap,
};
