'use strict';
// Runs an action's navigate and check scripts, and records each run in its own run folder as evidence that
// claims the action.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const store = require('./store');
const { liveEvidence } = require('./graph');
const sync = require('./sync');
const { Stop, addTask } = require('./frontier');

const { arr } = store;
// ponytail: a fixed limit. Raise it, or make it an option, when a real action needs longer.
const TIMEOUT_MS = 10 * 60 * 1000;
// The runner prints its result after this mark, so the action's own console output can come before it.
const MARK = '@@fmap-action-result@@ ';
// The runner prints this mark and a script's phase as that script starts, so fmap can name the script that
// was running when the child stops with no result.
const PHASE_MARK = '@@fmap-action-phase@@ ';
const DAY_MS = 24 * 60 * 60 * 1000;
// The evidence type a run gives, by the type of the entry point it drives.
const TYPES = { ui: 'browser_observation', api: 'api_response' };

// Runs in a child process with the repository as its working directory, so a crash in the action cannot
// take fmap down with it. With "alone", it runs the check without navigate. With "version", it runs only the
// first script and returns what it returns. A failure names the script that failed, and whether it crashed on a
// value that was not there, as code does when it reads a field of undefined.
const RUNNER = `
const [nav, chk, json, mark, mode, phaseMark] = process.argv.slice(1);
const input = JSON.parse(json);
const done = (r) => process.stdout.write('\\n' + mark + JSON.stringify(r) + '\\n');
let phase;
const start = (p) => process.stdout.write('\\n' + phaseMark + (phase = p) + '\\n');
(async () => {
  let state;
  if (mode !== 'alone') {
    start('navigate');
    state = await require(nav)(input);
  }
  if (mode === 'version') return state;
  start('check');
  return require(chk)(input, state);
})().then(
  (outputs) => done({ ok: true, outputs: outputs === undefined ? null : outputs }),
  (e) => done({ ok: false, phase, crash: e instanceof TypeError || e instanceof ReferenceError, error: String((e && e.message) || e) }),
);`;

// The file name of the run record in a run folder.
const RUN_FILE = 'run.json';
// The file that marks a run folder of fmap action accept whose run must fail, so fmap import can refuse it.
const ACCEPT_PROBE = 'accept-probe';
// The kind of each run of fmap action accept: the check without navigate, the bad input, the good input.
const STEP = { alone: 'alone', bad: 'bad', good: 'good' };
// The file name of the summary in a run folder.
const SUMMARY_FILE = 'summary.md';
const runPrefix = (id) => `ev.${id.slice('act.'.length)}.run.`;
// The trust states, the ones most in need of work first.
const TRUST = ['broken', 'unaccepted', 'suspect', 'untested', 'trusted'];
// Live evidence that claims the action.
const claimsOf = (map, id) => liveEvidence(map).filter((e) => arr(e.claims).some((c) => c.record === id));

// An input declaration such as "number = 1": its type, and its default when it has one.
function declared(decl) {
  const at = decl.indexOf(' = ');
  return at < 0 ? { type: decl } : { type: decl.slice(0, at), fallback: decl.slice(at + 3) };
}

// The value of raw as the type, or an error message saying why it is not one.
function coerce(type, raw) {
  if (type === 'number') return raw.trim() === '' || !Number.isFinite(Number(raw)) ? { error: 'is not a number' } : { value: Number(raw) };
  if (type === 'boolean') return ['true', 'false'].includes(raw) ? { value: raw === 'true' } : { error: 'is not true or false' };
  if (type === 'role') return /^\S+$/.test(raw) ? { value: raw } : { error: 'is not a role name with no spaces, such as admin' };
  return { value: raw };
}

// Each declared input once, as its declared type. An input left out takes its default. A later pair for
// the same key replaces an earlier one.
function parseInputs(action, pairs) {
  const decls = Object.fromEntries(Object.entries(action.inputs || {}).map(([k, d]) => [k, declared(d)]));
  const input = {};
  for (const p of pairs) {
    const at = p.indexOf('=');
    if (at < 1) throw new Stop(`--input takes key=value, and "${p}" is not.`);
    const [key, raw] = [p.slice(0, at), p.slice(at + 1)];
    if (!(key in decls)) throw new Stop(`${action.id} takes no input "${key}". It takes: ${Object.keys(decls).join(', ') || 'none'}.`);
    const c = coerce(decls[key].type, raw);
    if (c.error) throw new Stop(`${key} takes a ${decls[key].type}, and "${raw}" ${c.error}.`);
    input[key] = c.value;
  }
  for (const [key, d] of Object.entries(decls)) {
    if (key in input) continue;
    if (d.fallback === undefined) throw new Stop(`${action.id} needs --input ${key}=<${d.type}>.`);
    input[key] = coerce(d.type, d.fallback).value;
  }
  return input;
}

// The action, its two script paths, and its version script path when it has one.
function prepare(map, id) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'action') throw new Stop(`No action has the id "${id}". Try "fmap find".`);
  const action = rec.data;
  if (!action.navigate || !action.check) throw new Stop(`${id} needs navigate and check scripts before it can run.`);
  const dir = path.resolve(map.dir, 'actions');
  const [nav, chk, ver] = [action.navigate, action.check, action.version].map((s) => s && path.resolve(dir, s));
  for (const s of [nav, chk, ver].filter(Boolean)) {
    if (!s.startsWith(dir + path.sep)) throw new Stop(`${id}: ${path.relative(map.root, s)} is outside .feature-map/actions/. Keep the scripts there.`);
    if (!fs.existsSync(s)) throw new Stop(`${path.relative(map.root, s)} does not exist.`);
  }
  return { action, scripts: [nav, chk], ver };
}

// The commit the environment runs: --commit, else what the version script reads from it, else the checkout.
function commitAt(map, { action, ver }, { commit, runDir } = {}) {
  const { id } = action;
  let target;
  if (commit) {
    target = map.revParse(commit);
    if (!target) throw new Stop(`Cannot resolve the commit ${commit}.`);
  } else if (ver) {
    const v = execute(map, [ver, ver], {}, { mode: 'version', runDir });
    if (!v.ok) throw new Stop(`${id}: the version script ${action.version} failed: ${v.error}. Pass --commit to name the commit by hand.`);
    target = map.revParse(String(v.outputs).trim());
    if (!target) throw new Stop(`${id}: the version script returned "${v.outputs}", which is no commit in this repository. Fetch the history that holds it, or pass --commit.`);
  } else {
    target = map.head();
    if (!target) throw new Stop('Cannot read the checked-out commit. Is this a Git repository?');
  }
  return target;
}

// Whether a folder is one fmap made for a run: its name starts with the action id, and it holds a run record
// for that action, as runEvidence writes it.
function isRunFolder(name, rec) {
  const id = rec && rec.test && rec.test.name;
  return rec.kind === 'evidence' && typeof id === 'string' && id.startsWith('act.')
    && typeof rec.id === 'string' && rec.id.startsWith(runPrefix(id)) && name.startsWith(`${id}-`);
}

// Deletes the run folders in parent whose run record is older than FMAP_KEEP_DAYS, 5 days by default. A folder
// that fmap did not make for a run, or whose run record gives no time, stays.
function pruneRunFolders(parent) {
  const raw = process.env.FMAP_KEEP_DAYS || '5';
  const days = Number(raw);
  if (raw.trim() === '' || !(days >= 0)) throw new Stop(`FMAP_KEEP_DAYS takes a number of days, and "${raw}" is not one.`);
  for (const name of fs.readdirSync(parent)) {
    const dir = path.join(parent, name);
    let rec;
    try {
      rec = JSON.parse(fs.readFileSync(path.join(dir, RUN_FILE), 'utf8'));
    } catch {
      continue;
    }
    if (!rec || !isRunFolder(name, rec)) continue;
    if (Date.now() - Date.parse(rec.observed_at) > days * DAY_MS) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A new run folder under <work folder>/<product id>/, named for the action and the time. The work folder is
// --work, else FMAP_WORK, else a folder in the temp directory.
function runFolder(map, id, work) {
  const parent = path.join(path.resolve(work || process.env.FMAP_WORK || path.join(os.tmpdir(), 'fmap-work')), map.manifest.product.id);
  fs.mkdirSync(parent, { recursive: true });
  pruneRunFolders(parent);
  const name = `${id}-${store.now().toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  for (let n = 1; ; n++) {
    const dir = path.join(parent, n === 1 ? name : `${name}-${n}`);
    try {
      fs.mkdirSync(dir);
      return dir;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

// The values that the rules of the action's feature, and of its workflows, fix, such as a threshold. A value
// at or past one of them often breaks the rule, so it makes a bad input.
function ruleValues(map, action) {
  const feature = (map.byId.get(action.feature) || { data: {} }).data;
  const flows = arr(feature.workflows).map((w) => (map.byId.get(w) || { data: {} }).data);
  const rules = [...new Set([...arr(feature.rules), ...flows.flatMap((w) => arr(w.rules))])];
  return rules.flatMap((r) => arr((map.byId.get(r) || { data: {} }).data.parameters)
    .filter((p) => p.value !== undefined)
    .map((p) => `${r}: ${p.name} = ${JSON.stringify(p.value)}${p.unit ? ` ${p.unit}` : ''}`));
}

// Runs the scripts. The run folder, when there is one, reaches them in FMAP_RUN_DIR, and the action's Trigger key,
// when it has one, in FMAP_TRIGGER.
function execute(map, scripts, input, { mode = 'both', runDir, trigger } = {}) {
  const env = { ...process.env, ...(runDir ? { FMAP_RUN_DIR: runDir } : {}), ...(trigger ? { FMAP_TRIGGER: trigger } : {}) };
  const r = spawnSync(process.execPath, ['-e', RUNNER, ...scripts, JSON.stringify(input), MARK, mode, PHASE_MARK], { cwd: map.source, encoding: 'utf8', timeout: TIMEOUT_MS, env });
  const lines = r.stdout.split('\n');
  const phases = lines.filter((l) => l.startsWith(PHASE_MARK)).map((l) => l.slice(PHASE_MARK.length).trim());
  const out = lines.filter((l) => !l.startsWith(PHASE_MARK)).join('\n');
  const at = out.lastIndexOf(MARK);
  const printed = (at < 0 ? out : out.slice(0, at)).trim();
  const result = at >= 0
    ? JSON.parse(out.slice(at + MARK.length).split('\n')[0])
    : {
      ok: false,
      ...(phases.length ? { phase: phases[phases.length - 1] } : {}),
      error: r.error ? r.error.message : `the scripts exited with code ${r.status} and no result. ${r.stderr.trim().split('\n').slice(-3).join(' ')}`.trim(),
    };
  return { ...result, printed };
}

// What a run of the action at target, observed at when, rests on in the map as it stands: the sources of the
// evidence that claims the action, carried to target, less each source whose symbol left its carried lines, and the live runs it supersedes. A live run observed
// after it stays live, so importing an older run never hides a newer one.
function stillMarks(map, s, target) {
  if (!s.symbol || !s.lines) return true;
  const text = map.git('show', `${target}:${s.path}`);
  if (text === null) return true;
  const [from, to = from] = s.lines.split('-').map(Number);
  return text.split(/\r?\n/).slice(from - 1, to).some(store.symbolIn(s.symbol));
}

function basis(map, id, target, when) {
  const mine = claimsOf(map, id);
  const seen = new Set();
  const sources = mine.flatMap((e) => sync.carry(map, e, target)).filter((s) => {
    const key = `${s.path}|${s.symbol || ''}|${s.lines || ''}`;
    return !seen.has(key) && seen.add(key) && stillMarks(map, s, target);
  });
  const previous = mine.filter((e) => e.id.startsWith(runPrefix(id)) && Date.parse(e.observed_at) <= Date.parse(when)).map((e) => e.id);
  return { sources, supersedes: previous.length > 1 ? previous : previous[0] };
}

// How a run record writes its inputs and a failure as text, and how import reads them back. Keep each writer
// beside its reader, so a change to the text cannot break the reinvestigate task unseen.
const conditionsOf = (input) => `Inputs: ${JSON.stringify(input)}`;
const inputsIn = (conditions) => conditions.replace(/^Inputs: /, '');
const failureOf = ({ phase, error }) => `${phase ? `${phase} failed: ` : ''}${error}`;
function failureIn(observed) {
  const m = observed.match(/^(navigate|check) failed: ([\s\S]*)$/);
  return m ? { phase: m[1], error: m[2] } : { error: observed };
}

// The evidence of one run with navigate and check. It supersedes the action's previous run.
// taken holds ids already given to runs that are not in the map.
function runEvidence(map, action, input, result, { environment, target, command, method, taken = new Set() }) {
  const id = action.id;
  const when = store.now();
  const { sources, supersedes } = basis(map, id, target, when);
  const feature = map.byId.get(action.feature);
  const entry = arr(feature && feature.data.entry_points).find((e) => e.id === action.entry) || {};
  const outcome = (map.byId.get(action.outcome) || { data: {} }).data.name || action.outcome;
  let newId = `${runPrefix(id)}${when.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  for (let n = 2; map.byId.has(newId) || taken.has(newId); n++) newId = newId.replace(/-\d+$/, '') + `-${n}`;
  const data = {
    schema_version: store.SCHEMA_VERSION,
    id: newId,
    kind: 'evidence',
    type: TYPES[entry.type] || 'runtime_execution',
    commit: target,
    sources,
    test: { name: id, command: `${command} ${id}`, result: result.ok ? 'passed' : 'failed' },
    runtime: { environment, conditions: conditionsOf(input) },
    claims: [{ record: id, claim: result.ok ? `${action.name} reached "${outcome}".` : `${action.name} did not reach "${outcome}".` }],
    method,
    observed: result.ok ? JSON.stringify(result.outputs) : failureOf(result),
    observed_at: when,
    ...(supersedes ? { supersedes } : {}),
  };
  if (action.trigger) data.trigger = action.trigger.key;
  // The check that ran, so fmap action accept --failed-run and --passed-run can tell that two runs ran this check.
  data.check_hash = checkHash(map, action);
  const roles = Object.entries(action.inputs || {}).filter(([, d]) => declared(d).type === 'role').map(([key]) => [key, input[key]]);
  if (roles.length) data.roles = Object.fromEntries(roles);
  return data;
}

// The fields the run record keeps only in its run folder: what the run started from, for a tool that compares it
// with what the run should have started from. The scripts write SCRIPT_FIELDS to RUN_RECORD_FILE, and the run
// record adds them. Import leaves all of RUN_ONLY out of the map. forbids holds each forbidden route the check tried.
const SCRIPT_FIELDS = ['facts', 'signins', 'shots', 'forbids'];
const RUN_ONLY = ['trigger', 'roles', 'check_hash', ...SCRIPT_FIELDS];
const RUN_RECORD_FILE = 'record.json';
function addRunRecord(dir, data) {
  const file = path.join(dir, RUN_RECORD_FILE);
  if (!fs.existsSync(file)) return;
  let written;
  try {
    written = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Stop(`reading the run record the scripts wrote in ${file} failed: ${e.message}`);
  }
  for (const k of SCRIPT_FIELDS) if (written[k] !== undefined) data[k] = written[k];
}

// The files in a folder and its subfolders, as sorted paths relative to it, with "/" between folders.
function filesIn(dir) {
  return fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();
}

// Lists the files the scripts wrote in the run folder, then writes the run record there as RUN_FILE.
function writeRun(dir, data) {
  addRunRecord(dir, data);
  const artifacts = filesIn(dir);
  if (artifacts.length) data.artifacts = artifacts;
  fs.writeFileSync(path.join(dir, RUN_FILE), `${JSON.stringify(data, null, 2)}\n`);
}

// The commit the environment runs, with the version script writing to dirs[at]. When it fails, it removes
// every folder in dirs, since no script will run in them.
function commitOrRemoveFolders(map, prepared, commit, dirs, at) {
  try {
    return commitAt(map, prepared, { commit, runDir: dirs[at] });
  } catch (e) {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
    throw e;
  }
}

// Writes SUMMARY_FILE into a run folder that holds its run record, so an Agent can read it first and open
// only the files it needs.
function summarize(dir, data) {
  const passed = data.test.result === 'passed';
  const written = new Set(arr(data.artifacts));
  const files = filesIn(dir).filter((f) => f !== SUMMARY_FILE).map((f) => `- ${f} (${fs.statSync(path.join(dir, f)).size} bytes${written.has(f) ? ', written by the scripts' : ''})`);
  fs.writeFileSync(path.join(dir, SUMMARY_FILE), [
    `# Run of ${data.test.name}`,
    '',
    `- Command: ${data.test.command}`,
    `- ${data.runtime.conditions}`,
    `- Result: ${data.test.result}. ${data.claims[0].claim}${passed ? '' : ` ${data.observed}`}`,
    ...(passed || failureIn(data.observed).phase ? [] : ['- Failed script: fmap cannot tell which script was running when the scripts stopped.']),
    `- Commit: ${data.commit}`,
    `- Environment: ${data.runtime.environment}`,
    `- Outputs: ${passed ? data.observed : 'none'}`,
    '',
    '## Files',
    '',
    ...files,
    '',
  ].join('\n'));
}

// Runs the action into a new run folder and writes its run record there as RUN_FILE. The map stays as it was.
function run(map, id, { pairs, environment, commit, work }) {
  const prepared = prepare(map, id);
  const { action, scripts } = prepared;
  const input = parseInputs(action, pairs);
  const dir = runFolder(map, id, work);
  const target = commitOrRemoveFolders(map, prepared, commit, [dir], 0);
  const result = execute(map, scripts, input, { runDir: dir, trigger: action.trigger && action.trigger.key });
  const method = `Ran ${action.navigate}, then ${action.check}, with fmap action run.`;
  const data = runEvidence(map, action, input, result, { environment, target, command: 'fmap action run', method });
  writeRun(dir, data);
  summarize(dir, data);
  return { record: data, result, printed: result.printed, dir };
}

// A passing run observed the outcome of its action at commit. The outcome's first_observed_commit moves back to
// commit when it is unset or later, and its last_assessed_commit moves forward to commit when it is unset or earlier.
function assessOutcome(map, id, commit) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'outcome') return;
  const before = (a, b) => map.git('merge-base', '--is-ancestor', a, b) !== null;
  const { first_observed_commit: first, last_assessed_commit: last } = rec.data.provenance || {};
  const provenance = {
    ...rec.data.provenance,
    first_observed_commit: first && before(first, commit) ? first : commit,
    last_assessed_commit: last && before(commit, last) ? last : commit,
  };
  rec.data = { ...rec.data, provenance };
  store.put(map, 'outcome', rec.data);
}

// Writes the run record in a run folder to the map's evidence, without its files. Its supersedes and sources
// are worked out again from the map as it stands, at the record's commit. A failed run queues a task to
// repair the action.
function importRun(map, dir) {
  const file = path.join(dir, RUN_FILE);
  if (!fs.existsSync(file)) throw new Stop(`${dir} holds no ${RUN_FILE}, so it is not a run folder that fmap action run or accept made.`);
  if (fs.existsSync(path.join(dir, ACCEPT_PROBE))) throw new Stop(`${dir} holds a run that fmap action accept expected to fail, to show that the check can fail. It says nothing about the action. Import the good input run of that acceptance.`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const id = data.test && data.test.name;
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'action') throw new Stop(`The run is of ${id}, and the map has no action with that id. Import it into the map that holds the action.`);
  if (map.byId.has(data.id)) throw new Stop(`The map already holds ${data.id}. A run is imported once.`);
  // The full commit, so an abbreviated or upper-case one that the repository holds is accepted.
  const commit = map.revParse(String(data.commit));
  if (!commit) throw new Stop(`The run is at ${data.commit}, which is no commit in this repository. Commit or fetch the code it ran on, then import it.`);
  data.commit = commit;
  const { sources, supersedes } = basis(map, id, commit, data.observed_at);
  for (const k of ['artifacts', 'supersedes', ...RUN_ONLY]) delete data[k];
  data.sources = sources;
  if (supersedes) data.supersedes = supersedes;
  store.put(map, 'evidence', data);
  if (data.test.result === 'passed') {
    assessOutcome(map, rec.data.outcome, commit);
    return { record: data, task: null };
  }
  // A failed run leaves a task that names the script that failed, so the next agent starts the repair there.
  const action = rec.data;
  const { phase, error } = failureIn(data.observed);
  const fix = phase === 'check'
    ? `navigate finished, and ${action.check} found the outcome missing. Either navigate now ends somewhere else, or the product no longer reaches the outcome. In the first case repair navigate. In the second, correct the outcome record, then the check, and accept the action again.`
    : `${action.navigate} failed before the check ran, so the path it drives has likely changed. Find what changed on that path, repair navigate, and leave the check as it is.`;
  const task = addTask(map, {
    target: id,
    work: 'reinvestigate',
    origin: 'exploration',
    objective: `${id} failed at ${commit.slice(0, 7)} with the inputs ${inputsIn(data.runtime.conditions)}: ${error}. ${fix} Then run fmap action run ${id} again, import the passing run with fmap import <run folder>, and close this task with the imported run as its evidence. See references/actions.md, "When the source changes".`,
    scope: null,
    importance: 4,
    uncertainty: 3,
    cost: 2,
  }).task;
  return { record: data, task };
}

// The hash of a check script. Line endings are made alike first, so a checkout with other line endings
// gives the same hash.
function checkHash(map, action) {
  const text = fs.readFileSync(path.join(map.dir, 'actions', action.check), 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text).digest('hex');
}

// Shows that the check can fail: it must fail without navigate, and on the bad input, and then pass on the
// good input. Each run goes to its own run folder, and the two that must fail get the ACCEPT_PROBE marker.
// In the map, only the acceptance on the action changes.
// The proves sentence of an acceptance: --proves, else the sentence of the last acceptance while the check is the one
// it was written for. A changed check needs a new sentence.
function provesSentence(action, hash, proves) {
  const { id } = action;
  if (proves === true) throw new Stop('--proves takes a sentence.');
  const kept = action.accepted && action.accepted.proves;
  if (!proves && kept) {
    if (kept.check !== hash) throw new Stop(`${id}'s check changed since its proves sentence was written, so the sentence no longer holds. Pass --proves "<sentence>" with what the check proves now.`);
    proves = kept.sentence;
  }
  if (!proves) throw new Stop(`${id} needs --proves "<sentence>": one business sentence saying what the check proves, such as "A supplier who has never accepted the agreement cannot open the dashboard."`);
  return proves;
}

function urlPath(url) {
  try {
    return decodeURIComponent(new URL(url).pathname).toLowerCase().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const asPath = (page) => `/${String(page).split(/[?#]/)[0].replace(/^\/+|\/+$/g, '')}`.toLowerCase();

function opensPath(url, pagePath) {
  const pathname = urlPath(url);
  const want = asPath(pagePath);
  return pathname !== null && want.length > 1 && pathname.endsWith(want);
}

function opensNode(url, nodeId) {
  const pathname = urlPath(url);
  return !!pathname && pathname.length > 1 && asPath(nodeId).endsWith(pathname);
}

const opensPage = (url, page) => (String(page).startsWith('/') ? opensPath(url, page) : opensPath(url, page) || opensNode(url, page));

const PAGE_ROUTES = ['typed_url', 'direct_post'];
const landsOn = (forbid, slot) => (forbid[slot] && forbid[slot].lands_on) || forbid.lands_on;

// A check that only asserts the user is not on the target passes on an error page or on another refusal as well.
function landingProblem(action, record) {
  const f = action.forbid;
  if (!f || f.kind !== 'page') return null;
  for (const slot of PAGE_ROUTES.filter((s) => f[s] && f[s].node && landsOn(f, s))) {
    const want = landsOn(f, slot);
    const tried = arr(record.forbids).filter((x) => x && x.slot === slot);
    if (!tried.length) return `the check recorded no ${slot} route to ${f.target}. Call forbid(ctx, '${slot}', { target, refused, landed }) for it`;
    for (const t of tried) {
      if (!t.landed || !t.landed.url) return `the check's ${slot} route names no page it landed on. Pass landed: { url, status } to forbid()`;
      if (!opensPage(t.landed.url, want)) return `the ${slot === 'typed_url' ? 'typed URL' : `${slot} route`} landed on ${t.landed.url}, not on ${want}, the page the ${slot} route's lands_on names`;
    }
  }
  return null;
}

// The fields the scripts wrote to record.json in a run folder, as the run record adds them.
function scriptFields(dir) {
  const data = {};
  addRunRecord(dir, data);
  return data;
}

function accept(map, id, { pairs, badPairs, environment, commit, work, proves }) {
  const prepared = prepare(map, id);
  const { action, scripts } = prepared;
  // The hash of the check as it runs, in case the file changes during the runs.
  const hash = checkHash(map, action);
  // The bad input is asked for first, because its message lists the values the rules fix.
  if (!badPairs.length) {
    const values = ruleValues(map, action);
    throw new Stop(`${id} needs --bad-input <key>=<value>: an input on which the outcome must not happen, such as a value that breaks a rule.${values.length ? ` The rules of ${action.feature} fix these values, and a value at or past one of them often breaks the rule: ${values.join('; ')}.` : ''}`);
  }
  proves = provesSentence(action, hash, proves);
  for (const p of badPairs) if (p.indexOf('=') < 1) throw new Stop(`--bad-input takes key=value, and "${p}" is not.`);
  const input = parseInputs(action, pairs);
  const bad = parseInputs(action, [...pairs, ...badPairs]);
  if (JSON.stringify(bad) === JSON.stringify(input)) throw new Stop('--bad-input leaves the input the same as the good input. Give a value on which the outcome must not happen.');
  const plan = [
    { kind: STEP.alone, name: 'check alone', want: false, input, mode: 'alone' },
    { kind: STEP.bad, name: 'bad input', want: false, input: bad },
    { kind: STEP.good, name: 'good input', want: true, input },
  ];
  const dirs = plan.map(() => runFolder(map, id, work));
  // The version script writes into the folder of the good input run, the one to import.
  const target = commitOrRemoveFolders(map, prepared, commit, dirs, plan.findIndex((s) => s.kind === STEP.good));
  const steps = plan.map((s, i) => ({ ...s, dir: dirs[i], ...execute(map, scripts, s.input, { mode: s.mode, runDir: dirs[i], trigger: action.trigger && action.trigger.key }) }));
  const step = (kind) => steps.find((s) => s.kind === kind);
  // A check that crashes without navigate's state, such as on reading a field of undefined, never looked
  // for the outcome, so its failure shows nothing.
  for (const s of steps) s.held = s.ok === s.want && !(s.kind === STEP.alone && s.crash);
  // A good run that passed without showing where the user ends up proves no forbidding outcome.
  const good = step(STEP.good);
  if (good.ok) good.landing = landingProblem(action, scriptFields(good.dir));
  if (good.landing) good.held = false;
  const ok = steps.every((s) => s.held);
  const said = steps.map((s) => `${s.name} ${s.ok ? 'passed' : s.crash ? 'crashed' : 'failed'}${s.held ? '' : ' (it should not)'}`).join('; ');
  const taken = new Set();
  for (const s of steps) {
    const method = `The ${s.name} run of fmap action accept: ${said}. Bad input: ${JSON.stringify(bad)}.`;
    s.record = runEvidence(map, action, s.input, s, { environment, target, command: 'fmap action accept', method, taken });
    taken.add(s.record.id);
    writeRun(s.dir, s.record);
    if (s.kind !== STEP.good) fs.writeFileSync(path.join(s.dir, ACCEPT_PROBE), `fmap action accept ran this ${s.name} run to show that the check fails. Do not import it. Import the good input run.\n`);
    summarize(s.dir, s.record);
  }
  // The scripts ran with no lock. Take it only to write the action, read again in case it changed meanwhile.
  const release = store.lock(map.root, Stop);
  try {
    const updated = store.readJson(map.byId.get(id).file);
    if (ok) {
      updated.accepted = { check: hash, evidence: step(STEP.good).record.id, proves: { sentence: proves, check: hash } };
      if (!updated.since) updated.since = target;
    } else delete updated.accepted;
    store.put(map, 'action', updated);
  } finally {
    release();
  }
  return { steps, ok };
}

// Accepts the action from two runs that already ran its current check: one whose check failed with its own error, as
// a run on the code before a fix does, and one that passed, as a run on the fixed code does. The failed run shows that
// the check can fail, in place of the bad input and the check alone. No script runs. In the map, only the acceptance
// on the action changes, and since, when the action has none, becomes the commit of the passed run.
function acceptRuns(map, id, { failed, passed, proves }) {
  const { action } = prepare(map, id);
  const hash = checkHash(map, action);
  proves = provesSentence(action, hash, proves);
  const read = (dir, which) => {
    const file = path.join(dir, RUN_FILE);
    if (!fs.existsSync(file)) throw new Stop(`The ${which} run ${dir} holds no ${RUN_FILE}, so it is not a run folder that fmap action run or accept made.`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data.test || data.test.name !== id) throw new Stop(`The ${which} run ${dir} is a run of ${data.test && data.test.name}, not of ${id}.`);
    if (!data.check_hash) throw new Stop(`The ${which} run ${dir} does not record the hash of the check it ran. Run ${id} again with fmap action run, which records the hash, and pass that run.`);
    if (data.check_hash !== hash) throw new Stop(`The ${which} run ${dir} ran another check than ${action.check} holds now. Run ${id} again with the current check.`);
    return data;
  };
  const bad = read(failed, 'failed');
  const good = read(passed, 'passed');
  if (bad.test.result !== 'failed' || failureIn(bad.observed).phase !== 'check') {
    throw new Stop(`The failed run ${failed} must fail in its check, with the check's own error, and it ${bad.test.result === 'passed' ? 'passed' : `failed with "${bad.observed}"`}. A navigate failure shows nothing about the check.`);
  }
  if (good.test.result !== 'passed') throw new Stop(`The passed run ${passed} must pass, and it failed with "${good.observed}".`);
  if (fs.existsSync(path.join(passed, ACCEPT_PROBE))) throw new Stop(`The passed run ${passed} is a probe of fmap action accept, which had to fail. Name a run that shows the outcome.`);
  const landing = landingProblem(action, good);
  if (landing) throw new Stop(`${id} is not accepted: ${landing}.`);
  const since = map.revParse(String(good.commit));
  if (!since) throw new Stop(`The passed run is at ${good.commit}, which is no commit in this repository. Pass --source with the repository that holds it.`);
  const release = store.lock(map.root, Stop);
  try {
    const updated = store.readJson(map.byId.get(id).file);
    updated.accepted = { check: hash, evidence: good.id, proves: { sentence: proves, check: hash } };
    if (!updated.since) updated.since = since;
    store.put(map, 'action', updated);
  } finally {
    release();
  }
  return { failed: bad, passed: good };
}

// untested: no run is recorded. broken: the newest run failed. unaccepted: the check was never accepted, or
// changed since. suspect: the source changed after the newest run, so stale evidence of the action is not
// older than that run. A passing run after the change is trusted again. trusted: none of these.
function trust(map, id, staleIds) {
  const action = map.byId.get(id).data;
  const mine = claimsOf(map, id);
  const last = mine.filter((e) => e.id.startsWith(runPrefix(id)) && e.test).sort((x, y) => Date.parse(y.observed_at) - Date.parse(x.observed_at))[0];
  if (!last) return 'untested';
  if (last.test.result !== 'passed') return 'broken';
  if (!action.accepted || !fs.existsSync(path.join(map.dir, 'actions', action.check)) || action.accepted.check !== checkHash(map, action)) return 'unaccepted';
  return mine.some((e) => staleIds.has(e.id) && Date.parse(e.observed_at) >= Date.parse(last.observed_at)) ? 'suspect' : 'trusted';
}

// Whether the action applies to the branch: true only when its since commit is an ancestor of the branch tip in
// the map's source. null when the action has no since commit.
function appliesTo(map, id, branch) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'action') throw new Stop(`No action has the id "${id}". Try "fmap find".`);
  if (!map.revParse(branch)) throw new Stop(`Cannot resolve the branch "${branch}" in ${map.source}.`);
  if (!rec.data.since) return null;
  return map.git('merge-base', '--is-ancestor', rec.data.since, branch) !== null;
}

module.exports = { run, accept, acceptRuns, appliesTo, importRun, trust, declared, coerce, PAGE_ROUTES, landsOn, TRUST, RUN_FILE, SUMMARY_FILE, summarize, ACCEPT_PROBE, STEP, filesIn };
