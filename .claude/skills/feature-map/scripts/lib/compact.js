'use strict';
const fs = require('fs');
const path = require('path');
const store = require('./store');
const frontier = require('./frontier');
const { JUDGED_GAPS } = require('./gaps');
const { arr } = store;

const UNCOMMITTED = 'not yet committed';
const ARTIFACTS = '.feature-map/artifacts';
const ids = (v) => [].concat(v || []);

const NAMING_FIELDS = {
  evidence: { supersedes: (d) => ids(d.supersedes), contradicts: (d) => arr(d.contradicts) },
  action: { accepted: (d) => ids(d.accepted && d.accepted.evidence) },
  revision: { tasks: (d) => arr(d.tasks) },
  'exploration-task': { blocked_by: (d) => arr(d.blocked_by) },
  checkpoint: { active_task: (d) => ids(d.active_task) },
};

const removalRevivesReplaced = (d, kept) => ids(d.supersedes).some(kept);

const ROWS = [
  {
    kind: 'evidence',
    label: 'evidence',
    removable: (d, cx) => cx.named('supersedes', d.id).length > 0,
    why: () => 'superseded by newer evidence',
    vetoes: [
      ["an action's acceptance names it", (d, kept, cx) => cx.named('accepted', d.id).length > 0],
      ['kept evidence contradicts it', (d, kept, cx) => cx.named('contradicts', d.id).some(kept)],
      ['it replaces evidence the map keeps', removalRevivesReplaced],
    ],
  },
  {
    kind: 'exploration-task',
    label: 'exploration tasks',
    removable: (d, cx) => d.state === 'complete' && (d.run == null || d.run < cx.run),
    why: () => 'complete in an earlier run or outside a run',
    vetoes: [
      ['it lists evidence the map keeps', (d, kept) => arr(d.evidence).some(kept)],
      ['a kept revision lists it', (d, kept, cx) => cx.named('tasks', d.id).some(kept)],
      ['a kept task waits on it', (d, kept, cx) => cx.named('blocked_by', d.id).some(kept)],
      ['a kept checkpoint names it as active', (d, kept, cx) => cx.named('active_task', d.id).some(kept)],
      ['it holds the judgement that a workflow stays whole', (d) => arr(d.gaps).some((g) => JUDGED_GAPS.includes(g))],
      ["it is fmap migrate's check of a rule's exceptions", (d) => d.origin === 'migration' && d.work === 'verify'],
    ],
  },
  {
    kind: 'checkpoint',
    label: 'checkpoints',
    removable: (d, cx) => !cx.checkpoints.includes(d.id),
    why: () => "neither the latest nor the current run's first",
    vetoes: [],
  },
  {
    kind: 'revision',
    label: 'revisions',
    removable: (d, cx) => d.status === 'complete' && cx.released.has(d.target_commit),
    why: (cx) => (cx.release ? `held by release ${cx.release}` : "from before the draft's baseline"),
    vetoes: [],
  },
];

function namers(map) {
  const by = new Map();
  for (const { kind, data } of map.records) {
    if (!data) continue;
    for (const [field, named] of Object.entries(NAMING_FIELDS[kind] || {})) {
      for (const id of named(data)) by.set(`${field} ${id}`, [...(by.get(`${field} ${id}`) || []), data.id]);
    }
  }
  return (field, id) => by.get(`${field} ${id}`) || [];
}

const lineCount = (text) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
const linesOf = (rec) => lineCount(fs.readFileSync(rec.file, 'utf8'));
const total = (map) => map.records.reduce((n, r) => n + linesOf(r), 0);

function plan(map, git) {
  const last = frontier.latest(map);
  const firstOfRun = last && frontier.checkpoints(map).find((c) => c.run === last.run);
  const cx = { ...git, named: namers(map), run: last ? last.run : 0, checkpoints: last ? [last.id, firstOfRun.id] : [] };
  const remove = new Map();
  const keep = [];
  for (const row of ROWS) {
    for (const rec of map.records.filter((r) => r.kind === row.kind && r.data && row.removable(r.data, cx))) {
      if (git.unchanged.has(rec.rel)) remove.set(rec.data.id, { rec, row, reason: row.why(cx) });
      else keep.push({ rec, row, reason: UNCOMMITTED });
    }
  }
  const kept = (id) => map.byId.has(id) && !remove.has(id);
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, { rec, row }] of remove) {
      const veto = row.vetoes.find(([, holds]) => holds(rec.data, kept, cx));
      if (!veto) continue;
      remove.delete(id);
      keep.push({ rec, row, reason: veto[0] });
      changed = true;
    }
  }
  const gone = (id) => remove.has(id);
  const rewrite = [];
  for (const rec of map.records.filter((r) => r.data && !gone(r.data.id))) {
    if (rec.kind === 'evidence' && ids(rec.data.supersedes).some(gone)) {
      const { supersedes, ...rest } = rec.data;
      const left = ids(supersedes).filter((id) => !gone(id));
      rewrite.push({ rec, data: left.length ? { ...rest, supersedes: left } : rest });
    }
    if (rec.kind === 'exploration-task' && arr(rec.data.evidence).some(gone)) rewrite.push({ rec, data: { ...rec.data, evidence: rec.data.evidence.filter((id) => !gone(id)) } });
  }
  const removed = [...remove.values()];
  const listed = map.records.filter((r) => r.kind === 'evidence' && r.data && !gone(r.data.id)).flatMap((r) => arr(r.data.artifacts));
  const artifacts = removed.filter(({ rec }) => rec.kind === 'evidence').flatMap(({ rec }) => {
    const folder = `${ARTIFACTS}/${rec.data.id}/`;
    return listed.some((a) => a.startsWith(folder)) ? [] : [...git.unchanged].filter((f) => f.startsWith(folder));
  });
  const lines = removed.reduce((n, { rec }) => n + linesOf(rec), 0);
  const growth = rewrite.reduce((n, { rec, data }) => n + lineCount(JSON.stringify(data, null, 2) + '\n') - linesOf(rec), 0);
  return { remove: removed, keep, rewrite, artifacts, lines: { removed: lines, after: total(map) - lines + growth } };
}

function apply(map, p) {
  for (const { rec } of p.remove) fs.rmSync(rec.file);
  for (const rel of p.artifacts) {
    fs.rmSync(path.join(map.root, rel));
    for (let dir = path.posix.dirname(rel); dir !== ARTIFACTS && !fs.readdirSync(path.join(map.root, dir)).length; dir = path.posix.dirname(dir)) fs.rmdirSync(path.join(map.root, dir));
  }
  const gone = new Set(p.remove.map(({ rec }) => rec));
  map.records = map.records.filter((r) => !gone.has(r));
  for (const { rec } of p.remove) map.byId.delete(rec.data.id);
  for (const { rec, data } of p.rewrite) store.put(map, rec.kind, data);
  const nextTaskWouldOwnRewrites = p.rewrite.length && frontier.latest(map);
  if (nextTaskWouldOwnRewrites) frontier.checkpoint(map, { note: 'Compacted the working log' });
}

const n = (x) => x.toLocaleString('en-US');
const records = (x) => `${n(x)} record${x === 1 ? '' : 's'}`;

const tally = (list) => ROWS.flatMap((row) => {
  const mine = list.filter((x) => x.row === row);
  const rank = (reason) => [...row.vetoes.map(([r]) => r), UNCOMMITTED].indexOf(reason);
  return [...new Set(mine.map((x) => x.reason))].sort((a, b) => rank(a) - rank(b))
    .map((reason) => `  ${row.label}: ${n(mine.filter((x) => x.reason === reason).length)}, ${reason}`);
});

function describe(map, p, { dryRun }) {
  return [
    `${dryRun ? 'Would remove' : 'Removed'} ${records(p.remove.length)} (${n(p.lines.removed)} lines) of the working log. Git keeps each one.`,
    ...tally(p.remove),
    ...(p.keep.length ? [`Kept ${records(p.keep.length)} the map still needs:`, ...tally(p.keep)] : []),
    dryRun ? `The map would be about ${n(p.lines.after)} lines of JSON.` : `The map is now ${n(total(map))} lines of JSON.`,
    dryRun ? 'Run fmap compact without --dry-run to remove them.' : 'Commit the map. To read a removed record: git log --diff-filter=D --name-only -- .feature-map',
  ].join('\n');
}

module.exports = { plan, apply, describe };
