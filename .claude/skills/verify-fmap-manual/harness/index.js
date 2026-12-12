'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const FEATURE_MAP = path.join(ROOT, '.claude', 'skills', 'feature-map');
const FMAP = path.join(FEATURE_MAP, 'scripts', 'fmap.js');
const FIXTURE = path.join(FEATURE_MAP, 'fixture', 'app');
const { connect, fitTo, within } = require(path.join(FEATURE_MAP, 'scripts', 'testing', 'chrome'));
const { fixtureRepo } = require(path.join(FEATURE_MAP, 'scripts', 'testing', 'harness'));
const WORK = path.join(ROOT, '.scratch', 'verify-fmap-manual');
const STATE = path.join(WORK, 'state.json');
const CHROMES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=verify', '-c', 'user.email=verify@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const state = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null);
const save = (s) => (fs.mkdirSync(WORK, { recursive: true }), fs.writeFileSync(STATE, JSON.stringify(s, null, 2)));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const profileOf = (s) => path.join(s.dataDir, 'profile');

// Windows reuses PIDs, so a saved PID proves nothing; every process in our Chrome's tree names the profile dir on its command line.
// shortcut: other platforms trust the saved PID alone; read `ps -o args= -p <pid>` there if a reused PID ever bites.
function holders(s) {
  if (process.platform !== 'win32') return s.chrome && alive(s.chrome.pid) ? [s.chrome.pid] : [];
  const script = 'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:VERIFY_PROFILE) } | ForEach-Object ProcessId';
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, VERIFY_PROFILE: profileOf(s) } });
  return out.split(/\s+/).filter(Boolean).map(Number);
}
const running = (s) => !!s.chrome && holders(s).includes(s.chrome.pid);

function fmapHash() {
  const lib = path.join(FEATURE_MAP, 'scripts', 'lib');
  const files = [FMAP, ...fs.readdirSync(lib, { recursive: true }).map((f) => path.join(lib, f)).filter((f) => fs.statSync(f).isFile()).sort()];
  const hash = crypto.createHash('sha1');
  for (const f of files) hash.update(f.slice(FEATURE_MAP.length)).update(fs.readFileSync(f));
  return hash.digest('hex');
}

function chromePath() {
  const found = CHROMES.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error(`no Chrome or Edge found; set CHROME_PATH to the browser's executable (looked in: ${CHROMES.filter(Boolean).join(', ')})`);
  return found;
}

// Chrome writes this file while it still holds it open, so a read can fail with EBUSY until it is done.
function devToolsPort(profile) {
  try {
    return Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || null;
  } catch {
    return null;
  }
}

async function startChrome(s) {
  const profile = profileOf(s);
  fs.mkdirSync(profile, { recursive: true });
  fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true });
  const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1280,900', 'about:blank'];
  const child = spawn(chromePath(), args, { detached: true, stdio: 'ignore' });
  child.unref();
  s.chrome = { pid: child.pid, port: null };
  save(s);
  for (let i = 0; i < 150; i++) {
    const port = devToolsPort(profile);
    if (port && (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false))) {
      s.chrome.port = port;
      return save(s);
    }
    await wait(100);
  }
  throw new Error(`Chrome (pid ${child.pid}) wrote no DevTools port within 15 s; run stop`);
}

function build(s, manualArgs) {
  const out = execFileSync(process.execPath, [FMAP, 'manual', ...manualArgs], { cwd: s.repo, encoding: 'utf8', stdio: 'pipe' });
  const wrote = out.match(/^Wrote \d+ file\(s\) to (.+)\. Open /m);
  if (!wrote || !fs.existsSync(path.join(wrote[1], 'index.html'))) throw new Error(`fmap manual wrote no index.html: ${out}`);
  s.manual = wrote[1];
}

async function launch({ map = path.join(FIXTURE, '.feature-map'), keepData = false, manualArgs = [] } = {}) {
  const old = state();
  if (old && running(old)) throw new Error(`already launched (Chrome pid ${old.chrome.pid}); run stop first`);
  let s;
  if (keepData) {
    if (!old || !fs.existsSync(old.repo)) throw new Error('no kept data dir; run stop --keep-data after a launch first');
    s = { ...old, chrome: null };
  } else {
    if (old) fs.rmSync(old.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    // A short 8.3 path in --user-data-dir makes Chrome on Windows relaunch itself under a new PID, which stop could not kill.
    const dataDir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'verify-fmap-manual-'));
    s = { dataDir, repo: path.join(dataDir, 'repo'), manual: null, chrome: null };
    fixtureRepo(s.repo, path.resolve(map));
  }
  s.fixtureCommit = git(s.repo, 'rev-parse', 'HEAD');
  s.fmapHash = fmapHash();
  s.builtOn = new Date().toISOString().slice(0, 10);
  build(s, manualArgs);
  save(s);
  await startChrome(s);
  return s;
}

async function doctor({ allowDirty = false } = {}) {
  const s = state();
  if (!s?.chrome) throw new Error('not launched; run launch');
  if (!running(s)) throw new Error(`Chrome pid ${s.chrome.pid} is not running; run stop, then launch`);
  const port = devToolsPort(profileOf(s));
  if (port !== s.chrome.port) throw new Error(`port ${s.chrome.port} is not the one our Chrome profile holds (${port})`);
  const version = await fetch(`http://127.0.0.1:${s.chrome.port}/json/version`).then((r) => r.json(), () => null);
  if (!version) throw new Error(`Chrome does not answer on port ${s.chrome.port}`);
  if (!fs.existsSync(path.join(s.manual, 'index.html'))) throw new Error(`no built manual at ${s.manual}`);
  if (fmapHash() !== s.fmapHash) throw new Error('fmap code changed since the manual was built; run stop --keep-data, then launch --keep-data');
  const dirty = git(ROOT, 'status', '--porcelain', '--', path.relative(ROOT, FEATURE_MAP));
  if (dirty && !allowDirty) throw new Error(`the feature-map skill has uncommitted changes, so no commit names this build:\n${dirty}`);
  return git(ROOT, 'rev-parse', 'HEAD');
}

async function stop({ keepData = false } = {}) {
  const s = state();
  if (!s) return 'nothing to stop';
  let failure = '';
  if (running(s)) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(s.chrome.pid), '/T', '/F'], { stdio: 'pipe', encoding: 'utf8' });
      else process.kill(-s.chrome.pid, 'SIGTERM');
    } catch (e) {
      failure = (e.stderr || e.message).trim();
    }
  }
  let left;
  for (const end = Date.now() + 30000; (left = holders(s)).length && Date.now() < end; ) await wait(200);
  if (left.length) throw new Error(`Chrome processes ${left.join(', ')} still hold ${profileOf(s)} after the kill${failure && `: ${failure}`}`);
  if (keepData) {
    save({ ...s, chrome: null });
    return `stopped Chrome; kept ${s.dataDir}${failure && ` (the kill reported: ${failure})`}`;
  }
  fs.rmSync(s.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.rmSync(STATE, { force: true });
  return `stopped Chrome; deleted ${s.dataDir}${failure && ` (the kill reported: ${failure})`}`;
}

function evidenceDir(name) {
  const dir = path.join(WORK, 'observe', `${name}-${new Date().toISOString().replace(/[-:.]/g, '').toLowerCase()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const manualUrl = (rel = 'index.html') => pathToFileURL(path.join(state().manual, rel)).href;

async function page({ viewport } = {}) {
  const { port } = state().chrome;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find((t) => t.type === 'page') || (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json());
  const devTools = await connect(target.webSocketDebuggerUrl);
  const { send } = devTools;
  const event = (name, ms = 10000) => {
    const p = within(name, devTools.event(undefined, name), ms);
    p.catch(() => {});
    return p;
  };
  const evaluate = async (fn, ...args) => {
    const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const press = async (selector, arrival) => {
    const at = await evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getClientRects()[0] || el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, selector);
    if (!at) throw new Error(`no element matches ${selector} on ${await evaluate(() => location.href)}`);
    const arrived = event(arrival);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await arrived;
  };
  await send('Page.enable');
  if (viewport) await fitTo(send, viewport);
  return {
    evaluate,
    url: () => evaluate(() => location.href),
    async goto(url) {
      const loaded = event('Page.loadEventFired');
      const r = await send('Page.navigate', { url });
      if (r.errorText) throw new Error(`${url} opens no page: ${r.errorText}`);
      await loaded;
    },
    click: (selector) => press(selector, 'Page.loadEventFired'),
    follow: (selector) => press(selector, 'Page.navigatedWithinDocument'),
    viewport: (size) => fitTo(send, size),
    async shot(file, { wholePage = true } = {}) {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: wholePage });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close: devTools.close,
  };
}

const frontPlace = (id) => `.zone[data-id="${id}"]>.cover,.task[data-id="${id}"]>.face>.cover`;

async function openTask(on, area, task, home = manualUrl()) {
  await on.goto(home);
  if (await on.evaluate(() => document.querySelector('main').dataset.view) === 'picture') {
    await on.follow(frontPlace(area));
    await on.follow(frontPlace(task));
    return on.click(`[data-id="${task}"] .full`);
  }
  await on.click(`.words [id="${area}"] a`);
  return on.click(`a.card[href="../tasks/${task}.html"]`);
}

function context() {
  const runDir = process.env.FMAP_RUN_DIR;
  let opened;
  const ctx = {
    runDir,
    page: () => (opened ||= page()),
    record(field, entry) {
      const file = path.join(runDir, 'record.json');
      const rec = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
      (rec[field] ||= []).push(entry);
      fs.writeFileSync(file, JSON.stringify(rec, null, 2));
    },
    fact: (key, value) => ctx.record('facts', { key, value }),
    close: async () => opened && (await opened).close(),
  };
  return ctx;
}

const wrap = (kind, fn) => async (...args) => {
  const ctx = context();
  try {
    if (kind === 'check' && args[1] === undefined) throw new Error('no state from navigate');
    return await fn(...args, ctx);
  } finally {
    await ctx.close();
  }
};

function forbid(ctx, slot, { target, refused, landed }) {
  ctx.record('forbids', { slot, target, refused, landed });
  if (!refused) throw new Error(`${slot}: ${target} was not refused${landed ? `; landed on ${landed}` : ''}`);
}

const version = () => doctor();

const opt = (name, fallback) => {
  const args = process.argv.slice(2);
  return args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
};

module.exports = {
  frontPlace,
  openTask,
  launch,
  doctor,
  stop,
  state,
  page,
  manualUrl,
  evidenceDir,
  version,
  forbid,
  opt,
  navigate: (fn) => wrap('navigate', fn),
  check: (fn) => wrap('check', fn),
  WORK,
};
