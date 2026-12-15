'use strict';
// Reads and writes the records under .feature-map/. One JSON file per record, named <id>.json.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SCHEMA_VERSION = '0.2';

const KINDS = {
  domain: { dir: 'domains', prefix: 'domain.' },
  capability: { dir: 'capabilities', prefix: 'cap.' },
  module: { dir: 'modules', prefix: 'module.' },
  component: { dir: 'components', prefix: 'component.' },
  feature: { dir: 'features', prefix: 'feat.' },
  workflow: { dir: 'workflows', prefix: 'flow.' },
  rule: { dir: 'rules', prefix: 'rule.' },
  outcome: { dir: 'outcomes', prefix: 'outcome.' },
  relationship: { dir: 'relationships', prefix: 'rel.' },
  action: { dir: 'actions', prefix: 'act.' },
  evidence: { dir: 'evidence', prefix: 'ev.' },
  'exploration-task': { dir: 'exploration/tasks', prefix: 'task.' },
  checkpoint: { dir: 'exploration/checkpoints', prefix: 'checkpoint.' },
  revision: { dir: 'history', prefix: 'rev.' },
  release: { dir: 'releases', prefix: 'release.' },
  draft: { dir: 'drafts', prefix: 'draft.' },
};

const ENTITY_KINDS = ['domain', 'capability', 'module', 'component', 'feature', 'workflow', 'rule', 'outcome'];
const READER_KINDS = ENTITY_KINDS.filter((k) => k !== 'component');
// The kinds evidence can claim and sync can flag.
const CLAIMABLE = [...ENTITY_KINDS, 'relationship', 'action'];

const arr = (v) => (Array.isArray(v) ? v : []);
const stepsById = (flow) => new Map(arr(flow.steps).map((s) => [s.id, s]));
const live = (d) => (d.lifecycle || {}).status !== 'removed';
const openDiscrepancy = (d) => !!d.discrepancy && ['suspected', 'confirmed'].includes(d.discrepancy.status);

function findRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.feature-map', 'manifest.json'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

class Stop extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Write to a temp file and rename, so an interrupted run leaves the old record whole.
function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  for (let waited = 0; ; waited += 200) {
    try {
      return fs.renameSync(tmp, file);
    } catch (e) {
      // On Windows the rename fails while another program, such as a virus scanner, holds the file open without
      // delete sharing.
      if (!['EPERM', 'EBUSY'].includes(e.code)) throw e;
      if (waited >= 10000) {
        fs.rmSync(tmp, { force: true });
        throw new Stop(`Could not save ${file}: another program has held it open for 10 seconds. Close that program, then run the command again.`);
      }
    }
    sleep(200);
  }
}

const writeJson = (file, data) => writeText(file, JSON.stringify(data, null, 2) + '\n');

// Holds .feature-map/.lock while one fmap command writes, so two agents in one working tree cannot both
// claim a task or both write a checkpoint. Returns the function that releases the lock.
function lock(root, Stop) {
  const file = path.join(root, '.feature-map', '.lock');
  // On Windows a virus scanner can hold the file open without delete sharing, and deleting it fails with EBUSY
  // until it lets go.
  const remove = () => fs.rmSync(file, { force: true, maxRetries: 20, retryDelay: 50 });
  for (let tries = 0; ; tries++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return remove;
    } catch (e) {
      // Windows refuses to create a file while another process's delete of it is still pending.
      if (['EPERM', 'EBUSY'].includes(e.code)) {
        if (tries >= 50) throw new Stop(`Could not create ${file}: Windows refused for 10 seconds. Check that you can write to the .feature-map folder, then run the command again.`);
        sleep(200);
        continue;
      }
      if (e.code !== 'EEXIST') throw e;
    }
    let pid = null;
    try {
      pid = Number(fs.readFileSync(file, 'utf8')) || null;
    } catch {
      continue;
    }
    // An empty lock file is one another process is still writing.
    let alive = !pid;
    if (pid) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = e.code === 'EPERM';
      }
    }
    if (!alive) {
      remove();
      continue;
    }
    if (tries >= 50) throw new Stop(`Another fmap command (process ${pid}) is writing this map. Wait for it, or delete .feature-map/.lock if that process has gone.`);
    sleep(200);
  }
}

// The repository a map reads: the source option, a path from the current directory; else the manifest's source,
// a path from the map root; else the map root itself.
function sourceOf(root, manifest, { source } = {}) {
  if (source) return path.resolve(source);
  if (manifest && typeof manifest.source === 'string') return path.resolve(root, manifest.source);
  return root;
}

// map.git, map.head, and map.revParse read the map's source. Git calls on the map's own history use git(map.root).
function load(root, { source } = {}) {
  const dir = path.join(root, '.feature-map');
  const map = { root, dir, source: root, manifest: null, manifestError: null, records: [], byId: new Map() };
  try {
    map.manifest = readJson(path.join(dir, 'manifest.json'));
  } catch (e) {
    map.manifestError = e.message;
  }
  map.source = sourceOf(root, map.manifest, { source });
  map.git = (...args) => git(map.source, ...args);
  map.head = () => head(map.source);
  map.revParse = (rev) => revParse(map.source, rev);
  for (const [kind, k] of Object.entries(KINDS)) {
    const d = path.join(dir, k.dir);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).sort()) {
      if (!f.endsWith('.json')) continue;
      const rec = { kind, file: path.join(d, f), rel: `.feature-map/${k.dir}/${f}`, stem: f.slice(0, -5), data: null, error: null };
      try {
        rec.data = readJson(rec.file);
      } catch (e) {
        rec.error = e.message;
      }
      map.records.push(rec);
      const id = rec.data && typeof rec.data === 'object' ? rec.data.id : null;
      if (typeof id === 'string' && !map.byId.has(id)) map.byId.set(id, rec);
    }
  }
  return map;
}

const of = (map, kind) => map.records.filter((r) => r.kind === kind && r.data && typeof r.data === 'object').map((r) => r.data);
const dataOf = (map, id) => (map.byId.get(id) || {}).data;
const kindOf = (map, id, kind) => (map.byId.get(id) || {}).kind === kind;
const workflowsOf = (map, feature) => arr((dataOf(map, feature) || {}).workflows);

// Save a record and keep the loaded map in step with the disk.
function put(map, kind, data) {
  const k = KINDS[kind];
  const file = path.join(map.dir, k.dir, `${data.id}.json`);
  writeJson(file, data);
  const existing = map.byId.get(data.id);
  if (existing) existing.data = data;
  else {
    const rec = { kind, file, rel: `.feature-map/${k.dir}/${data.id}.json`, stem: data.id, data, error: null };
    map.records.push(rec);
    map.byId.set(data.id, rec);
  }
}

function saveManifest(map) {
  writeJson(path.join(map.dir, 'manifest.json'), map.manifest);
}

// Returns trimmed stdout, or null when git fails or is absent.
function git(root, ...args) {
  try {
    return execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  } catch {
    return null;
  }
}

// The origin URL identifies the repository. A local path, as in a clone of a clone, identifies only one machine.
function remoteUrl(root) {
  const url = git(root, 'config', '--get', 'remote.origin.url');
  return url && /^[a-z][a-z0-9+.-]*:\/\/|^[^/\\:]+@[^:]+:/i.test(url) ? url : null;
}

// Reads many "<commit>:<path>" blobs with one git process. Folders and missing paths are left out.
function readBlobs(root, specs) {
  let out;
  try {
    out = execFileSync('git', ['-C', root, 'cat-file', '--batch'], { input: specs.join('\n') + '\n', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
  const files = new Map();
  let pos = 0;
  for (const spec of specs) {
    const eol = out.indexOf(10, pos);
    if (eol < 0) break;
    const header = out.toString('utf8', pos, eol).split(' ');
    pos = eol + 1;
    // A missing object prints "<spec> missing", and a spec may hold spaces.
    if (header.at(-1) === 'missing' || header.length !== 3) continue;
    const size = Number(header[2]);
    if (header[1] === 'blob') files.set(spec, out.toString('utf8', pos, pos + size));
    pos += size + 1;
  }
  return files;
}

const revParse = (root, rev) => git(root, 'rev-parse', '--verify', `${rev}^{commit}`);
const head = (root) => revParse(root, 'HEAD');
const now = () => new Date().toISOString();
const day = (iso) => iso.slice(0, 10);

// Tests a path against the manifest's "ignore", the paths that hold no product, such as working notes: "notes/",
// "*.md", or "**/fixtures/**". A pattern that ends in "/" names a folder.
const ignored = (manifest) => {
  const res = arr(manifest && manifest.ignore).map((g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, (m) => (m === '?' ? '[^/]' : m === '*' ? '[^/]*' : '.*'))}${g.endsWith('/') ? '' : '$'}`));
  return (p) => res.some((re) => re.test(p));
};

// Tests whether a line holds a cited symbol as a whole word, in any case, so "signIn" does not match
// "createMemberSignInToken". An end of the symbol that is not a letter or digit, as in "?code=403", needs no boundary.
const symbolIn = (symbol) => {
  const esc = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${/^\w/.test(symbol) ? '(?<!\\w)' : ''}${esc}${/\w$/.test(symbol) ? '(?!\\w)' : ''}`, 'i');
  return (line) => re.test(line);
};

const names = (source, restsOnEntry) => (source.symbol ? restsOnEntry === source.symbol || restsOnEntry === `${source.path}:${source.symbol}` : restsOnEntry === source.path);
const restsOn = (c, s) => !arr(c.rests_on).length || c.rests_on.some((n) => names(s, n));

module.exports = { SCHEMA_VERSION, Stop, KINDS, ENTITY_KINDS, READER_KINDS, CLAIMABLE, arr, stepsById, live, openDiscrepancy, findRoot, readJson, writeText, writeJson, lock, sourceOf, load, of, dataOf, kindOf, workflowsOf, put, saveManifest, git, remoteUrl, readBlobs, revParse, head, now, day, ignored, symbolIn, names, restsOn };
