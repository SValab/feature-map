'use strict';
// Claude Code hooks for the feature-map skill, registered in SKILL.md's frontmatter.
//
//   node guard.js pre    PreToolUse on Write and Edit
//   node guard.js stop   Stop
//
// Reads the hook input as JSON on stdin. Agent hosts other than Claude Code ignore these hooks, so SKILL.md also states each rule in prose.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('../lib/store');

const FMAP = path.join(__dirname, '..', 'fmap.js');
const OWNED = ['drafts', 'exploration', 'history', 'manual', 'releases'];

function decide(decision, reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } }));
  process.exit(0);
}

// Returns the repository root and the path segments under .feature-map/, or null for a file outside a map.
function inMap(file) {
  const parts = path.resolve(file).split(path.sep);
  const at = parts.lastIndexOf('.feature-map');
  if (at < 0) return null;
  return { root: parts.slice(0, at).join(path.sep) || path.sep, rel: parts.slice(at + 1) };
}

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};
function pre(input) {
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  if ((tool !== 'Write' && tool !== 'Edit') || !ti.file_path) return;
  const where = inMap(path.resolve(input.cwd || '.', ti.file_path));
  if (!where) return;

  if (OWNED.includes(where.rel[0])) {
    decide('deny', `fmap writes .feature-map/${where.rel[0]}/ itself. Use the fmap command for it: fmap task, fmap checkpoint, fmap sync, fmap release, or fmap manual.`);
  }

  const file = path.resolve(input.cwd || '.', ti.file_path);
  const old = readJson(file);
  if (where.rel[0] === 'evidence' && old && old.commit && !old.repository) {
    // An edit carries no --source, so the hook reads the source the manifest names, as fmap does without --source.
    const head = store.head(store.sourceOf(where.root, readJson(path.join(where.root, '.feature-map', 'manifest.json'))));
    if (!head) return;
    if (!head.startsWith(old.commit) && !old.commit.startsWith(head)) {
      decide('ask', `${old.id || 'This evidence'} was observed at ${old.commit.slice(0, 7)}, and HEAD is ${head.slice(0, 7)}. Old evidence is history: write a successor with fmap reaffirm. Allow only to add a claim drawn from the same sources at the same commit.`);
    }
  }
}

function stop(input) {
  if (input.stop_hook_active) return;
  let dir = path.resolve(input.cwd || '.');
  while (!fs.existsSync(path.join(dir, '.feature-map', 'manifest.json'))) {
    const up = path.dirname(dir);
    if (up === dir) return;
    dir = up;
  }
  const r = spawnSync(process.execPath, [FMAP, 'validate'], { cwd: dir, encoding: 'utf8' });
  if (r.status === 0) return;
  const out = (r.stdout + r.stderr).trim().split('\n').slice(0, 20).join('\n');
  process.stderr.write(`The feature map in ${dir} does not validate. Fix each error, and run fmap validate again before you stop:\n${out}\n`);
  process.exit(2);
}

let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let input;
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  if (process.argv[2] === 'pre') pre(input);
  else if (process.argv[2] === 'stop') stop(input);
  process.exit(0);
});
