'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PLACES = {
  win32: [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
}[process.platform] || [];

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  '/': { key: '/', code: 'Slash', windowsVirtualKeyCode: 191, text: '/' },
};

function findChrome(places) {
  const named = process.env.FMAP_CHROME;
  if (named && !fs.existsSync(named)) throw new Error(`FMAP_CHROME names ${named}, which does not exist. Set FMAP_CHROME to the path of Chrome or Chromium.`);
  const found = named || places.find((p) => fs.existsSync(p));
  if (!found) throw new Error('No Chrome found. Install Google Chrome, or set FMAP_CHROME to the path of Chrome or Chromium.');
  return found;
}

async function until(what, test, ms = 10000) {
  const end = Date.now() + ms;
  let failed = '';
  for (;;) {
    const got = await Promise.resolve().then(test).then((value) => ((failed = ''), value), (e) => ((failed = `, which last failed with ${e.message}`), null));
    if (got) return got;
    if (Date.now() > end) throw new Error(`Waited ${ms} ms for ${what}${failed}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const ANSWER_MS = 30000;

function within(what, promise, ms = ANSWER_MS) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`Waited ${ms} ms for ${what}`)), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => Object.assign(ws, { onopen: resolve, onerror: () => reject(new Error(`Could not reach Chrome's DevTools at ${url}`)) }));
  let last = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const waiting = pending.get(m.id);
    if (!waiting) return listeners.forEach((f) => f(m));
    pending.delete(m.id);
    if (m.error) waiting.reject(new Error(`${waiting.method}: ${m.error.message}`));
    else waiting.resolve(m.result);
  };
  const send = (method, params = {}, sessionId) => within(`Chrome to answer ${method}`, new Promise((resolve, reject) => {
    pending.set(++last, { method, resolve, reject });
    ws.send(JSON.stringify({ id: last, method, params, sessionId }));
  }));
  const event = (sessionId, method) => new Promise((resolve) => {
    const on = (m) => m.sessionId === sessionId && m.method === method && (listeners.delete(on), resolve(m.params));
    listeners.add(on);
  });
  return { send, event, close: () => ws.close() };
}

const fitTo = (send, viewport, sessionId) => send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false }, sessionId);

async function chrome({ places = PLACES } = {}) {
  if (typeof WebSocket === 'undefined') throw new Error(`The browser tests need Node.js 22.4 or later for its built-in WebSocket. This is Node.js ${process.version}.`);
  const exe = findChrome(places);
  // Chrome on Windows given a short 8.3 path as its profile can relaunch itself under a new process that kill() misses.
  const profile = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'fmap-chrome-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  const kill = () => proc.kill();
  process.on('exit', kill);
  const portFile = path.join(profile, 'DevToolsActivePort');
  const [port, endpoint] = await until(`Chrome at ${exe} to open its DevTools port`, () => {
    const lines = fs.existsSync(portFile) ? fs.readFileSync(portFile, 'utf8').split('\n').filter(Boolean) : [];
    return lines.length === 2 && lines;
  });
  const devTools = await connect(`ws://127.0.0.1:${port}${endpoint}`);
  const { send, event } = devTools;

  function tab(sessionId) {
    const call = (method, params) => send(method, params, sessionId);
    const press = async (name) => {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', ...KEYS[name] });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[name], text: undefined });
    };
    const evaluate = async (expression) => {
      const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${expression}: ${(r.exceptionDetails.exception || {}).description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    return {
      async go(url) {
        const loaded = event(sessionId, 'Page.loadEventFired');
        await call('Page.navigate', { url });
        await within(`Page.loadEventFired on ${url}`, loaded);
      },
      eval: evaluate,
      waitFor: (expression, ms) => until(expression, () => evaluate(expression), ms),
      type: (text) => call('Input.insertText', { text }),
      press,
    };
  }

  return {
    async open(url, viewport, { calm = false } = {}) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const t = tab(sessionId);
      await send('Page.enable', {}, sessionId);
      if (viewport) await fitTo(send, viewport, sessionId);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] }, sessionId);
      await t.go(url);
      return t;
    },
    grant: (permissions) => send('Browser.grantPermissions', { permissions }),
    permit: (name, setting) => send('Browser.setPermission', { permission: { name }, setting }),
    async close() {
      devTools.close();
      process.off('exit', kill);
      await new Promise((resolve) => (proc.exitCode !== null ? resolve() : (proc.once('exit', resolve), proc.kill())));
      // Chrome's helper processes outlive the killed browser and hold files in the profile until they notice it has
      // gone.
      // shortcut: a profile still held after the retries stays in the temp folder, fine while that is rare under load;
      // kill Chrome's process tree first if leftovers pile up.
      try {
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch (e) {
        if (e.code !== 'EBUSY' && e.code !== 'EPERM') throw e;
      }
    },
  };
}

module.exports = { chrome, connect, fitTo, within };
