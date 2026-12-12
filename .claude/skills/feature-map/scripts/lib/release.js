'use strict';
const path = require('path');
const store = require('./store');
const { SCHEMA_VERSION, KINDS, READER_KINDS, arr, of, dataOf, workflowsOf, put, now } = store;
const { stableHash } = require('./hash');
const { Stop } = require('./frontier');

const DRAFT = 'draft.next';
const SHOWN = [...READER_KINDS.filter((k) => k !== 'module'), 'relationship'];
const BEHAVIOUR = ['feature_added', 'feature_removed', 'behaviour_changed', 'rule_changed', 'workflow_changed'];
const RELEASE_BRANCHES = 'release/*';

const LABELS = ['name', 'from', 'to'];
const KEPT_WHEN_SET = [...LABELS, 'next_step', 'carries'];
const NOT_IN_OLD_RELEASES = ['carries'];

const readerText = (d) => ({
  ...Object.fromEntries(KEPT_WHEN_SET.filter((k) => typeof d[k] === 'string').map((k) => [k, d[k]])),
  summary: typeof d.summary === 'string' ? d.summary : null,
  statements: typeof d.statement === 'string' ? [d.statement] : [],
  messages: typeof d.message === 'string' ? [d.message] : [],
});
const wording = (t) => t && Object.fromEntries(Object.entries(t).filter(([k]) => !LABELS.includes(k)));
const fingerprint = (t) => stableHash(wording(t));

function texts(map) {
  const out = {};
  for (const { kind, data: d } of map.records) {
    if (SHOWN.includes(kind) && d && typeof d.id === 'string' && !(d.lifecycle && d.lifecycle.status === 'removed')) out[d.id] = readerText(d);
  }
  return out;
}

const kindOf = (id) => (Object.entries(KINDS).find(([, k]) => id.startsWith(k.prefix)) || [null])[0];
const blankDraft = (starting, baseline) => ({ schema_version: SCHEMA_VERSION, id: DRAFT, kind: 'draft', starting_release: starting, entries: [], corrections: [], baseline });

function captureBaseline(map) {
  if (map.byId.has(DRAFT)) return false;
  put(map, 'draft', blankDraft(null, { captured_at: now(), commit: map.manifest.sync.last_synchronized_commit, reader_text: texts(map) }));
  return true;
}

function draftOf(map) {
  const rec = map.byId.get(DRAFT);
  if (!rec || !rec.data) throw new Stop(`The map has no ${DRAFT}, the draft of what changed since the last release. Run "fmap migrate" to capture the text it starts from.`);
  return rec.data;
}

const UNSURE = 'The Versions page lists every release, as the manual cannot tell which are on this release line';

function lineReleases(map) {
  const all = of(map, 'release');
  const chain = map.git('rev-list', '--first-parent', 'HEAD');
  const depth = new Map((chain || '').split('\n').map((c, i) => [c, i]));
  const cutOff = () => all.some((r) => !depth.has(r.source_commit)) && map.git('rev-parse', '--is-shallow-repository') === 'true';
  const doubt = !all.length ? null
    : chain === null ? `${UNSURE}: the code repository at ${map.source} could not be read.`
    : cutOff() ? `${UNSURE}: the code repository at ${map.source} holds only part of its history. Run "git fetch --unshallow" there to fetch all of it.`
    : null;
  const newerMadeFirst = (a, b) => (a.created_at < b.created_at ? 1 : -1);
  if (doubt) return { releases: all.sort((a, b) => Date.parse(b.source_commit_date) - Date.parse(a.source_commit_date) || newerMadeFirst(a, b)), doubt };
  const releases = all.filter((r) => depth.has(r.source_commit)).sort((a, b) => depth.get(a.source_commit) - depth.get(b.source_commit) || newerMadeFirst(a, b));
  return { releases, doubt };
}

function firstParentReleaseLine(map, baseline) {
  const line = lineReleases(map).releases;
  const releaseLine = new Set(line.map((r) => r.id));
  const [start] = line;
  if (!start) return { starting: null, text: baseline.reader_text, commit: baseline.commit, releaseLine };
  return { starting: start.id, text: start.reader_text, commit: start.source_commit, releaseLine };
}

function releasedCommits(map, commit = firstParentReleaseLine(map, draftOf(map).baseline).commit) {
  return new Set(commit ? (map.git('rev-list', commit) || '').split('\n') : []);
}

function changesSince(map, commit) {
  const released = releasedCommits(map, commit);
  const open = map.manifest.sync.open_revision;
  const changes = new Map();
  for (const rev of of(map, 'revision')) {
    if (released.has(rev.target_commit)) continue;
    for (const c of arr(rev.changes)) changes.set(c.record, [...(changes.get(c.record) || []), { ...c, open: rev.id === open }]);
  }
  return changes;
}

const listed = (cs = []) => cs.some((c) => BEHAVIOUR.includes(c.classification) || c.classification === 'map_corrected' || c.corrected);

function rememberUnseenText(map) {
  const d = draftOf(map);
  const { text, commit } = firstParentReleaseLine(map, d.baseline);
  const changes = changesSince(map, commit);
  const seen = { ...(d.seen || {}) };
  const fresh = Object.entries(texts(map)).filter(([id]) => !(id in text) && !(id in seen) && !listed(changes.get(id)));
  if (!fresh.length) return;
  for (const [id, t] of fresh) seen[id] = t;
  put(map, 'draft', { ...d, seen });
}

const asStored = (stored, t) => (stored && t ? Object.fromEntries(Object.entries(t).filter(([k]) => k in stored || !NOT_IN_OLD_RELEASES.includes(k))) : t);
const sameText = (stored, t) => fingerprint(stored) === fingerprint(asStored(stored, t));

const noteFromOpenRevisionElseKept = (changes, prior = {}, after) => {
  const fresh = changes.filter((c) => c.open && c.note).pop();
  if (fresh) return { note: fresh.note, note_fingerprint: fingerprint(after) };
  return prior.note ? { note: prior.note, note_fingerprint: prior.note_fingerprint } : {};
};

function holders(map, id) {
  const flow = (w) => dataOf(map, w) || {};
  const holds = (f) => f.id === id || arr(f.rules).includes(id) || arr(f.workflows).some((w) => w === id || arr(flow(w).rules).includes(id) || arr(flow(w).steps).some((s) => s && s.outcome === id));
  return of(map, 'feature').filter(holds);
}

function placeOf(map, id) {
  const rec = map.byId.get(id) || {};
  if (rec.kind === 'domain') return { area: id, task: null };
  if (rec.kind === 'capability') return { area: rec.data.domain || null, task: null };
  const [feature] = rec.kind === 'feature' ? [rec.data] : holders(map, id);
  if (!feature) return { area: null, task: null };
  const c = feature.classification || {};
  return { area: c.domain || (c.capability && placeOf(map, c.capability).area) || null, task: feature.id };
}

const roles = (map, id) => [...new Set(holders(map, id).flatMap((f) => arr(f.actors)))].sort();

function splitIdsSince(map, text) {
  const links = of(map, 'relationship').filter((r) => r.type === 'supersedes' && kindOf(r.from) === 'feature' && !(r.id in text));
  const features = links.flatMap((r) => [r.from, r.to]);
  return new Set([...links.map((r) => r.id), ...features, ...features.flatMap((id) => workflowsOf(map, id))]);
}

function recomputeDraft(map) {
  const d = draftOf(map);
  const { starting, text, commit, releaseLine } = firstParentReleaseLine(map, d.baseline);
  const before = { ...(d.seen || {}), ...text };
  const after = texts(map);
  const changes = changesSince(map, commit);
  const prior = new Map([...arr(d.entries), ...arr(d.corrections)].map((e) => [e.record, e]));
  const others = of(map, 'release').filter((r) => !releaseLine.has(r.id));
  const split = splitIdsSince(map, text);
  const entries = [];
  const corrections = [];
  for (const [id, cs] of [...changes].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const kind = kindOf(id);
    if (!SHOWN.includes(kind) || !listed(cs)) continue;
    const behaviour = !split.has(id) && cs.some((c) => BEHAVIOUR.includes(c.classification) && !c.corrected);
    const [b, a] = [before[id] || null, after[id] || null];
    if (sameText(b, a)) continue;
    const noted = noteFromOpenRevisionElseKept(cs, prior.get(id), a);
    if (!behaviour) {
      corrections.push({ record: id, kind, ...(noted.note ? { note: noted.note } : {}), before: b, after: a });
      continue;
    }
    const also = others.filter((r) => arr(r.entries).some((e) => e.record === id && sameText(e.after, a))).map((r) => r.id);
    entries.push({ record: id, kind, ...noted, before: b, after: a, roles: roles(map, id), ...(also.length ? { also_in: also } : {}) });
  }
  return { ...d, starting_release: starting, entries, corrections };
}

const NOTE = (id) => `Run: fmap release note ${id} "<what changed, in the reader's words>"`;
const problems = (d) => d.entries.flatMap((e) => {
  if (!e.note) return [`${DRAFT}: ${e.record} has no note for readers. ${NOTE(e.record)}`];
  if (e.note_fingerprint !== fingerprint(e.after)) return [`${DRAFT}: the note on ${e.record} was written for an earlier version of it. ${NOTE(e.record)}`];
  return [];
});

function refreshDraft(map) {
  const d = recomputeDraft(map);
  put(map, 'draft', d);
  return problems(d);
}

function note(map, record, words) {
  const d = recomputeDraft(map);
  const e = [...d.entries, ...d.corrections].find((x) => x.record === record);
  if (!e) throw new Stop(`${record} is not in ${DRAFT}. Its changes are on ${[...d.entries, ...d.corrections].map((x) => x.record).join(', ') || 'no record'}. To list it, classify its change in an open revision: fmap sync classify ${record} <classification> --note "<what changed, in the reader's words>"`);
  Object.assign(e, { note: words, note_fingerprint: fingerprint(e.after) });
  put(map, 'draft', d);
}

const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

function suggest(map, commit) {
  const branch = map.git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch && glob(map.manifest.release_branches || RELEASE_BRANCHES).test(branch)) return branch;
  return (map.git('tag', '--points-at', commit) || '').split('\n').filter(Boolean)[0] || null;
}

function freeze(map, label) {
  const s = map.manifest.sync;
  if (s.open_revision) throw new Stop(`Revision ${s.open_revision} is open. Finish it with "fmap sync finish" first.`);
  const head = map.head();
  if (!head) throw new Stop('The source is not a Git repository, so a release has no commit to name.');
  const synced = s.last_synchronized_commit;
  const mapDir = path.relative(map.source, map.dir).replace(/\\/g, '/');
  const changed = synced ? map.git('diff', '--name-only', '--relative', synced, head) : null;
  if (changed === null || changed.split('\n').some((f) => f && !f.startsWith(`${mapDir}/`))) {
    throw new Stop(`The map is synchronized to ${synced ? synced.slice(0, 7) : 'no commit'}, and the source is at ${head.slice(0, 7)}. A release names a synchronized commit: sync to ${head.slice(0, 7)} first, with "fmap sync".`);
  }
  if (!label) {
    const suggested = suggest(map, synced);
    throw new Stop(suggested
      ? `Name the release. Suggested: fmap release ${suggested}`
      : `Name the release: fmap release <label>. No branch matches ${map.manifest.release_branches || RELEASE_BRANCHES}, and no tag points at ${synced.slice(0, 7)}.`);
  }
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, (sep) => (sep === '.' ? '.' : '-')).replace(/^[.-]|[.-]$/g, '');
  const id = `release.${slug}`;
  if (!slug) throw new Stop(`"${label}" holds no letter or digit. Run fmap release <label> with a label that holds one.`);
  if (map.byId.has(id)) throw new Stop(`${id} already exists. Run fmap release <label> with another label.`);
  const d = recomputeDraft(map);
  const left = problems(d);
  if (left.length) throw new Stop(`${label} cannot be released:\n- ${left.join('\n- ')}`);
  const release = {
    schema_version: SCHEMA_VERSION,
    id,
    kind: 'release',
    label,
    source_commit: synced,
    map_commit: store.head(map.root),
    source_commit_date: map.git('show', '-s', '--format=%cI', synced),
    starting_release: d.starting_release,
    created_at: now(),
    entries: d.entries,
    corrections: d.corrections,
    reader_text: texts(map),
  };
  put(map, 'release', release);
  put(map, 'draft', blankDraft(id, d.baseline));
  return release;
}

module.exports = { DRAFT, readerText, draftOf, holders, placeOf, lineReleases, releasedCommits, captureBaseline, rememberUnseenText, refreshDraft, note, freeze };
