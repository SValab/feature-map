'use strict';
// Git-aware reconciliation. A diff tells the agent where to look. It never rewrites a business claim.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { SCHEMA_VERSION, ENTITY_KINDS, arr, of, put, now } = store;
const { edges, liveEvidence } = require('./graph');
const { addTask, Stop, tasks } = require('./frontier');
const release = require('./release');
const { choiceOutOfDate } = require('./diagram');
const { gaps, SPLIT_GAPS } = require('./gaps');
const { queueFill } = require('./migrate');
const mainRoute = require('./main-route');
const { work } = require('./handovers');
const { cited, pathAt } = require('./paths');

const CLASSIFICATIONS = ['feature_added', 'feature_removed', 'behaviour_changed', 'rule_changed', 'workflow_changed', 'implementation_only', 'map_corrected', 'evidence_stale', 'impact_uncertain'];
// Classifications that admit the old evidence has not been replaced.
const LEAVES_STALE = ['evidence_stale', 'impact_uncertain', 'feature_removed'];

// Changed paths between two commits, relative to the map root: { status, path, newPath?, similarity? }.
function diff(root, a, b) {
  const out = store.git(root, 'diff', '--name-status', '-M', '--relative', a, b);
  if (out === null) return null;
  return out.split('\n').filter(Boolean).map((line) => {
    const p = line.split('\t');
    if (p[0][0] === 'R') return { status: 'R', similarity: Number(p[0].slice(1)), path: p[1], newPath: p[2] };
    if (p[0][0] === 'C') return { status: 'A', path: p[2] };
    return { status: p[0][0], path: p[1] };
  });
}

// The changed line ranges of one file between two commits: start and count in the older commit, newStart and
// newCount in the newer. Pass the old and the new path of a moved file.
function hunks(root, a, b, ...files) {
  const out = store.git(root, 'diff', '-U0', '-M', '--relative', a, b, '--', ...files);
  if (out === null) return null;
  const n = (v) => (v === undefined ? 1 : Number(v));
  return [...out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({ start: Number(m[1]), count: n(m[2]), newStart: Number(m[3]), newCount: n(m[4]) }));
}

// ponytail: a fixed margin. A change that adds lines this close to a cited range, such as a check added just
// above it, counts as touching it. An edit that adds no lines must overlap the range, so a changed import
// above it does not. Widen it if near misses still get through.
const NEAR = 2;
// ponytail: a fixed size. A check added next to a range is a few lines; a longer addition there, such as a new
// procedure, does not change what the range does, and the outside-cited-lines task reads it instead.
const GUARD = 10;
// ponytail: a fixed distance. A change further than this from every cited range, such as a comment at the top of
// a long file, names no record in the outside-cited-lines task. Widen it if a helper added further off is missed.
const FAR = 20;

// Whether any hunk changes a line inside "s-e", or adds up to GUARD lines within NEAR lines of it. A hunk of
// count 0 inserts lines after its start line.
function touching(list, lines) {
  const [s, e = s] = lines.split('-').map(Number);
  return list.filter((h) => {
    const short = h.newCount - h.count <= GUARD;
    // Lines inserted between two cited lines are inside the range, however many there are.
    if (h.count === 0) return (h.start >= s && h.start < e) || (short && h.start >= s - 1 - NEAR && h.start <= e + NEAR);
    const near = h.newCount > h.count && short ? NEAR : 0;
    return h.start <= e + near && h.start + h.count - 1 >= s - near;
  });
}

// What one hunk did to the cited ranges, such as ["4", "6-14"], in the numbering of the older commit, which is
// the numbering the evidence cites. A hunk that adds lines next to the ranges says where it sits.
function hunkText(h, ranges) {
  const spans = ranges.map((r) => r.split('-').map(Number)).map(([s, e = s]) => [s, e]);
  const span = (a, n) => (n === 1 ? `line ${a}` : `lines ${a}-${a + n - 1}`);
  const plural = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const last = h.start + Math.max(h.count, 1) - 1;
  const inside = spans.some(([s, e]) => h.start <= e && last >= s);
  const where = inside ? ''
    : spans.every(([s]) => last < s) ? ', just above the cited lines'
      : spans.every(([, e]) => h.start > e) ? ', just below the cited lines' : ', between the cited ranges';
  if (h.count === 0) return `${plural(h.newCount, 'line')} added after line ${h.start}${where}`;
  if (h.newCount === 0) return `${span(h.start, h.count)} removed`;
  if (h.newCount > h.count) return `${span(h.start, h.count)} edited and ${plural(h.newCount - h.count, 'line')} added${where}`;
  if (h.newCount < h.count) return `${span(h.start, h.count)} replaced by ${plural(h.newCount, 'line')}`;
  return `${span(h.start, h.count)} edited`;
}

// Where old line n stands in the newer commit. A line inside a changed hunk maps to the edge of the hunk's
// new lines: its first line for the start of a range, its last for the end.
function remap(list, n, edge) {
  let shift = 0;
  for (const h of [...list].sort((x, y) => x.start - y.start)) {
    if (h.count === 0) {
      if (h.start < n) shift += h.newCount;
      continue;
    }
    if (h.start + h.count - 1 < n) shift += h.newCount - h.count;
    else if (h.start <= n) return edge === 'start' ? h.newStart + (h.newCount ? 0 : 1) : h.newStart + h.newCount - 1;
  }
  return n + shift;
}

// One row of stale() gains the records and the absence of another source of the same file.
const merge = (row, mine) => ({ records: [...new Set([...row.records, ...mine.records])], absence: row.absence || mine.absence });

// Live evidence with a cited part that changed between the evidence commit and the target.
// A source with "lines" is stale only when a change falls inside those lines; one without is stale on any change to the path.
function stale(map, target) {
  const out = [];
  const diffs = new Map();
  const hunkCache = new Map();
  for (const e of liveEvidence(map)) {
    if (!arr(e.sources).length || !e.commit) continue;
    if (!diffs.has(e.commit)) diffs.set(e.commit, diff(map.source, e.commit, target));
    const d = diffs.get(e.commit);
    const records = [...new Set(arr(e.claims).map((c) => c.record))];
    const historyElsewhere = d === null && e.repository;
    if (historyElsewhere) continue;
    if (d === null) {
      out.push({ evidence: e.id, path: [...new Set(e.sources.map((s) => s.path))].join(', '), status: 'unknown_commit', records });
      continue;
    }
    for (const src of e.sources) {
      // The claims that rest on this source. A claim without rests_on rests on every source.
      const resting = arr(e.claims).filter((c) => store.restsOn(c, src));
      if (!resting.length) continue;
      const mine = { records: [...new Set(resting.map((c) => c.record))], absence: resting.some((c) => c.absence) };
      // A source path may name a folder, for evidence such as "searched all of src and found none". Its symbol,
      // when it has one, is the term searched for, and only a changed line that holds the term can falsify it.
      const dir = `${src.path.replace(/\/$/, '')}/`;
      const under = d.filter((c) => c.path.startsWith(dir) || (c.newPath && c.newPath.startsWith(dir)));
      if (under.length && !d.some((c) => c.path === src.path)) {
        if (src.symbol) {
          const key = `${e.commit}|${dir}`;
          if (!hunkCache.has(key)) hunkCache.set(key, (map.git('diff', '-U0', '--relative', e.commit, target, '--', dir) || '').split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).join('\n').toLowerCase());
          if (!hunkCache.get(key).includes(src.symbol.toLowerCase())) continue;
        }
        const files = under.map((c) => c.newPath || c.path);
        const row = out.find((o) => o.evidence === e.id && o.path === src.path);
        if (row) Object.assign(row, { terms: [...new Set([...row.terms, ...(src.symbol ? [src.symbol] : [])])], ...merge(row, mine) });
        else out.push({ evidence: e.id, ...mine, lines: null, hits: [], status: 'M', path: src.path, files, terms: src.symbol ? [src.symbol] : [] });
        continue;
      }
      const change = d.find((c) => c.path === src.path);
      if (!change) continue;
      let hits = [];
      if (change.status === 'M' && src.lines) {
        const key = `${e.commit}|${src.path}`;
        if (!hunkCache.has(key)) hunkCache.set(key, hunks(map.source, e.commit, target, src.path));
        const list = hunkCache.get(key);
        if (list) hits = touching(list, src.lines);
        if (list && !hits.length) continue;
      }
      // One row per evidence record and file, naming every range in that file that changed, and what changed in it.
      const row = out.find((o) => o.evidence === e.id && o.path === change.path);
      if (row) {
        row.lines = row.lines && src.lines ? `${row.lines}, ${src.lines}` : null;
        row.hits = [...row.hits, ...hits.filter((h) => !row.hits.includes(h))];
        Object.assign(row, merge(row, mine));
      } else out.push({ evidence: e.id, ...mine, lines: src.lines, hits, ...change });
    }
  }
  // Each hunk is described once, against all the ranges its row cites.
  return out.map(({ hits = [], ...row }) => ({
    ...row,
    changed: row.lines ? hits.map((h) => hunkText(h, row.lines.split(', '))) : [],
  }));
}

function describe(s) {
  const where = s.lines ? `lines ${s.lines} of ${s.path}` : s.path;
  if (s.status === 'unknown_commit') return `${s.evidence}: its commit is not in this repository, so ${s.path} cannot be compared`;
  if (s.status === 'R') return `${s.evidence}: ${s.path} moved to ${s.newPath} (${s.similarity}% the same)`;
  if (s.status === 'D') return `${s.evidence}: ${s.path} was deleted`;
  if (s.files) {
    const list = `${s.files.slice(0, 5).join(', ')}${s.files.length > 5 ? `, and ${s.files.length - 5} more` : ''}`;
    return `${s.evidence}: ${s.files.length} file(s) under the folder ${s.path} changed (${list})${s.terms.length ? `, in lines that hold ${s.terms.map((t) => `"${t}"`).join(' or ')}` : ''}`;
  }
  return `${s.evidence}: ${where} changed${arr(s.changed).length ? ` (${s.changed.join(', ')})` : ''}`;
}

function openRevision(map) {
  const id = map.manifest.sync.open_revision;
  const rec = id ? map.byId.get(id) : null;
  if (!rec) throw new Stop('No revision is open. Run "fmap sync" first.');
  return rec.data;
}

// Files Git treats as binary, such as a compiled DLL. They hold no business logic to read.
function binaries(root, a, b) {
  const out = store.git(root, 'diff', '--numstat', '--relative', a, b) || '';
  return new Set(out.split('\n').filter((l) => l.startsWith('-\t-\t')).map((l) => l.slice(4)));
}

function queueSplitJudgements(map, records) {
  const touched = new Set(records.flatMap((id) => [id, ...store.workflowsOf(map, id)]));
  const splits = new Map();
  for (const g of gaps(map)) if (SPLIT_GAPS.includes(g.gap) && touched.has(g.record)) splits.set(g.record, [...(splits.get(g.record) || []), g]);
  return [...splits].map(([flow, list]) => queueFill(map, flow, list, { origin: 'sync', mandatory: true, importance: 4, uncertainty: 3, cost: 1 }).id);
}

// Compares the map with the target commit, queues re-investigation, and opens a revision.
function run(map, baselineArg, targetArg) {
  const { source, manifest } = map;
  if (manifest.sync.open_revision) throw new Stop(`Revision ${manifest.sync.open_revision} is still open. Finish it with "fmap sync complete" first.`);
  const target = store.revParse(source, targetArg || 'HEAD');
  if (!target) throw new Stop(`Cannot resolve the target revision "${targetArg || 'HEAD'}". Is this a Git repository?`);
  const baseName = baselineArg || manifest.sync.last_synchronized_commit;
  if (!baseName) throw new Stop('The map has no baseline commit. Pass one: "fmap sync <baseline> [target]".');
  const baseline = store.revParse(source, baseName);
  if (!baseline) throw new Stop(`Cannot resolve the baseline revision "${baseName}".`);

  if (baseline === target) return null;
  release.rememberUnseenText(map);

  const changes = new Map();
  const byPath = new Map();
  // Records flagged by evidence of what the code does, as opposed to only by a claim that a check is absent.
  const strong = new Set();
  for (const s of stale(map, target)) {
    if (!byPath.has(s.path)) byPath.set(s.path, { what: new Set(), records: new Set(), evidence: new Set(), loose: new Set() });
    byPath.get(s.path).evidence.add(s.evidence);
    // Evidence whose claims on several records name no rests_on flags all of them on any change to a cited line.
    const ev = map.byId.get(s.evidence);
    if (s.records.length > 1 && ev && arr(ev.data.claims).every((c) => !arr(c.rests_on).length)) byPath.get(s.path).loose.add(s.evidence);
    byPath.get(s.path).what.add(describe(s).replace(/^\S+: /, ''));
    for (const record of s.records) {
      byPath.get(s.path).records.add(record);
      if (!changes.has(record)) changes.set(record, { record, classification: 'unclassified', reasons: [], pure: true });
      const c = changes.get(record);
      if (!c.reasons.includes(describe(s))) c.reasons.push(describe(s));
      if (!(s.status === 'R' && s.similarity === 100)) c.pure = false;
      if (!s.absence) strong.add(record);
    }
  }
  // Each entry names the files that flagged it, so a reader can tell when a link is weak, such as a shared
  // rule flagged only by a change to a generic include file, and classify can tell when the cause lay elsewhere.
  const flaggedBy = new Map();
  for (const [p, g] of byPath) for (const r of g.records) flaggedBy.set(r, [...(flaggedBy.get(r) || []), p]);
  const direct = [...changes.values()].map(({ pure, ...c }) => ({
    ...c,
    paths: flaggedBy.get(c.record),
    ...(pure ? { hint: 'The file only moved. implementation_only is likely; confirm it and record fresh evidence.' } : {}),
  }));

  // A changed rule or workflow may reach the features and workflows that use it. A flagged workflow's own
  // outcomes are not listed: re-assessing the workflow checks them.
  const all = edges(map);
  const indirect = [];
  const note = (record, via) => {
    if (changes.has(record) || indirect.some((i) => i.record === record)) return false;
    indirect.push({ record, via, paths: flaggedBy.get(via) });
    return true;
  };
  const reach = (record, via) => {
    for (const e of all) {
      if (e.to === record && ['governed_by', 'realized_by'].includes(e.type) && note(e.from, via)) reach(e.from, via);
    }
  };
  // A record flagged only by a claim that a check is absent is itself checked. The records that use it changed only
  // if re-investigation finds the check now exists, and then step 4 classifies them, so they are not listed.
  for (const c of direct.filter((d) => strong.has(d.record))) reach(c.record, c.record);

  // Changed files that no evidence refers to may hold functionality the map has never seen.
  // The skill may be installed inside the repository it maps. Its own files are not the product.
  const rel = path.relative(source, path.join(__dirname, '..', '..')).split(path.sep).join('/');
  const skill = rel && !rel.startsWith('..') ? `${rel}/` : null;
  const known = new Set(liveEvidence(map).flatMap((e) => arr(e.sources).map((s) => s.path)));
  const binary = binaries(source, baseline, target);
  const ignored = store.ignored(manifest);
  const added = [];
  const modified = [];
  // A binary holds no logic to read, but it may be built from changed source, and the build is checked.
  const built = [];
  for (const c of diff(source, baseline, target) || []) {
    const current = c.newPath || c.path;
    if (current.startsWith('.feature-map/') || (skill && current.startsWith(skill)) || c.status === 'D') continue;
    if (ignored(current)) continue;
    if (known.has(c.path) || known.has(current)) continue;
    if (binary.has(current)) built.push(current);
    else (c.status === 'M' ? modified : added).push(current);
  }

  // A change in a cited file that touches no cited range may still change a claim, such as a check added above
  // the range, and no flag reports it. Each such change is listed with the records cited nearest it.
  // ponytail: ranges are compared in the numbering of the baseline, which is the numbering of most evidence.
  // Evidence read at an older commit, with lines moved since, may be named wrongly here.
  const ranges = new Map();
  for (const e of liveEvidence(map)) {
    if (e.repository) continue;
    for (const s of arr(e.sources)) {
      if (!ranges.has(s.path)) ranges.set(s.path, []);
      const resting = arr(e.claims).filter((c) => store.restsOn(c, s));
      ranges.get(s.path).push({ lines: s.lines, records: resting.map((c) => c.record) });
    }
  }
  const outside = [];
  for (const c of diff(source, baseline, target) || []) {
    const cited = ranges.get(c.path);
    // Evidence that cites the whole file is flagged by any change, and its task reads all of it.
    if (c.status !== 'M' || !cited || cited.some((r) => !r.lines)) continue;
    const spans = cited.map((r) => ({ ...r, s: Number(r.lines.split('-')[0]), e: Number(r.lines.split('-').at(-1)) }));
    const missed = (hunks(source, baseline, target, c.path) || []).filter((h) => !cited.some((r) => touching([h], r.lines).length));
    if (!missed.length) continue;
    outside.push(missed.map((h) => {
      // A hunk of count 0 inserts lines after its start line.
      const [from, to] = h.count ? [h.start, h.start + h.count - 1] : [h.start + 0.5, h.start + 0.5];
      const above = Math.max(...spans.filter((r) => r.e < from).map((r) => r.e));
      const below = Math.min(...spans.filter((r) => r.s > to).map((r) => r.s));
      const gap = Math.ceil(Math.min(from - above, below - to));
      const records = [...new Set(spans.filter((r) => (r.e === above && from - above <= FAR) || (r.s === below && below - to <= FAR)).flatMap((r) => r.records))];
      // Where it changed, in the numbering of the target, so the task starts from the change.
      const where = h.newCount ? (h.newCount === 1 ? `line ${h.newStart}` : `lines ${h.newStart}-${h.newStart + h.newCount - 1}`) : `after line ${h.newStart} (removed)`;
      const near = records.length ? `next to the lines cited for ${records.join(', ')}` : `${gap} lines from the nearest cited line, so no record is named`;
      return { path: c.path, start: h.start, count: h.count, records, text: `${c.path}, ${where} at ${target.slice(0, 7)}, ${near}` };
    }));
  }

  // A changed line can name a procedure or value that other evidence cites elsewhere, such as a removed call to a
  // check. The records that rest on it are named in the task, for the agent to check; they are not flagged.
  const cited = [];
  for (const e of liveEvidence(map)) {
    if (e.repository) continue;
    for (const s of arr(e.sources).filter((x) => x.symbol)) {
      const resting = arr(e.claims).filter((c) => store.restsOn(c, s));
      cited.push({ symbol: s.symbol, has: store.symbolIn(s.symbol), records: resting.map((c) => c.record) });
    }
  }
  // The added and removed lines of the paths, from the hunks that keep(start, count) accepts. A pure addition
  // longer than GUARD is a new procedure, which the agent reads by finding where it is called.
  const changedLines = (paths, keep = () => true) => {
    let on = false;
    return (store.git(source, 'diff', '-U0', '--relative', baseline, target, '--', ...paths) || '').split('\n').filter((l) => {
      const m = l.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
      if (m) {
        const [count, newCount] = [m[2] === undefined ? 1 : Number(m[2]), m[3] === undefined ? 1 : Number(m[3])];
        on = keep(Number(m[1]), count) && !(count === 0 && newCount > GUARD);
      }
      return on && /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l);
    });
  };
  const named = (lines, skip) => {
    const hits = new Map();
    for (const c of cited) {
      const records = c.records.filter((r) => !skip.includes(r));
      // A symbol on as many removed lines as added lines is still used as before, such as a call given a new argument.
      const holds = lines.filter(c.has);
      const removed = holds.filter((l) => l.startsWith('-')).length;
      if (records.length && removed !== holds.length - removed) hits.set(c.symbol, [...new Set([...(hits.get(c.symbol) || []), ...records])]);
    }
    return [...hits].map(([sym, records]) => ` Changed lines name ${sym}, which other evidence cites for ${records.join(', ')}. Check whether the change alters those records too.`).join('');
  };

  // A file may be reached only through configuration, such as an error page a web server maps, and how a caller
  // loads a changed file, such as into a hidden frame, can change what a person sees.
  // An import can name a module by its path without the extension, after an alias that stands for a folder, or
  // with dots for the slashes.
  const REACH = "Search the repository for each file's name, configuration files included, to find what reaches it. Search also for each way an import can name the file: by the end of its path without the extension, after an alias that stands for a folder, or with dots in place of the slashes, relative to the file that imports it.";
  // A rule can be stated in other records too, such as in the exceptions of a neighbouring rule.
  const FIND = 'For each rule you find changed, run fmap find with the words of what it decides, and check each record that states that behaviour, such as in its exceptions.';
  const taskIds = [];
  const queue = (t) => taskIds.push(addTask(map, { origin: 'sync', mandatory: true, ...t }).task.id);
  // One task per changed file: the records it supports are re-assessed together. Files that one evidence record
  // cites share one task, because a successor for that evidence re-reads all of them, and so do the files linked
  // to those through other evidence.
  const groups = [];
  for (const [p, g] of byPath) {
    const linked = groups.filter((x) => x.paths.some((q) => [...byPath.get(q).evidence].some((e) => g.evidence.has(e))));
    const merged = { paths: [...linked.flatMap((x) => x.paths), p] };
    for (const x of linked) groups.splice(groups.indexOf(x), 1);
    groups.push(merged);
  }
  for (const { paths } of groups) {
    // "<file> changed", from evidence that cites the whole file, adds nothing next to the ranges of that file.
    const what = [...new Set(paths.flatMap((p) => {
      const w = [...byPath.get(p).what];
      return w.length > 1 ? w.filter((x) => x !== `${p} changed`) : w;
    }))];
    const records = [...new Set(paths.flatMap((p) => [...byPath.get(p).records]))];
    const loose = [...new Set(paths.flatMap((p) => [...byPath.get(p).loose]))];
    const cheap = loose.length ? ` Flagged without rests_on: ${loose.join(', ')}. If their claims still hold, run fmap reaffirm ${loose.join(' ')}.` : '';
    queue({
      target: paths.join(', '),
      work: 'reinvestigate',
      records,
      objective: `${what.join('; ')}.${what.some((w) => /\blines? \d/.test(w)) ? ' Those line numbers are as the file stood at the commit of the evidence that cites it, not at the target.' : ''} Re-assess at ${target.slice(0, 7)}: ${records.join(', ')}.${cheap}${named(changedLines(paths), records)} ${REACH} ${FIND}`,
      scope: paths[0],
      importance: 4,
      uncertainty: 4,
      cost: 2,
    });
  }
  taskIds.push(...queueSplitJudgements(map, [...direct, ...indirect].map((c) => c.record)));
  // New files in one folder share a task, in batches small enough for one task to read.
  const BATCH = 8;
  const folders = new Map();
  for (const p of added) {
    const dir = path.posix.dirname(p);
    if (!folders.has(dir)) folders.set(dir, []);
    folders.get(dir).push(p);
  }
  for (const [dir, list] of folders) {
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      if (batch.length === 1) {
        queue({ target: batch[0], work: 'discover', objective: `New file ${batch[0]}: find any functional entry point or business rule it introduces. ${REACH}`, scope: batch[0], importance: 3, uncertainty: 5, cost: 2 });
        continue;
      }
      queue({
        target: `${dir}/${list.length > BATCH ? `#${i / BATCH + 1}` : ''}`,
        work: 'discover',
        objective: `New files in ${dir}/: ${batch.join(', ')}. Find any functional entry point or business rule they introduce. ${REACH}`,
        scope: dir,
        importance: 3,
        uncertainty: 5,
        cost: 3,
      });
    }
  }
  // A file no evidence cites can still be reached through a line that names it, such as a configuration line that
  // sends one status code to an error page. Sync lists those lines. A value that both the change and those lines hold,
  // such as that status code, names the records whose claims state it, for the agent to check.
  // ponytail: a file is found by its name alone, and only the first REFERRERS lines are listed.
  const REFERRERS = 10;
  const claims = liveEvidence(map).flatMap((e) => arr(e.claims));
  const reachedBy = (p) => {
    const lines = (store.git(source, 'grep', '-n', '-F', path.posix.basename(p), target, '--') || '').split('\n')
      .map((l) => l.slice(target.length + 1).replace(/^([^:]+:\d+):/, '$1 ').replace(/\s+/g, ' ').trim())
      .filter((l) => l && !l.startsWith(`${p}:`) && !ignored(l.split(':')[0]));
    if (!lines.length) return '';
    const values = [...new Set(changedLines([p]).flatMap((l) => [...l.matchAll(/"([^"]{2,40})"|'([^']{2,40})'|\b(\d{3,})\b/g)].map((m) => m[1] || m[2] || m[3])))];
    const shared = values.filter((v) => lines.some((l) => l.includes(v)));
    const holds = shared.map((v) => {
      const re = new RegExp(`(^|\\W)${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\W|$)`);
      const records = [...new Set(claims.filter((c) => re.test(c.claim || '')).map((c) => c.record))];
      return records.length ? ` The change and those lines hold ${v}, which claims state for ${records.join(', ')}. Check whether the change alters those records.` : '';
    }).join('');
    const listed = lines.slice(0, REFERRERS).map((l) => l.slice(0, 160)).join('; ');
    return ` Lines that name ${p}: ${listed}${lines.length > REFERRERS ? `; and ${lines.length - REFERRERS} more` : ''}.${holds}`;
  };
  // Sorted, so each batch keeps a folder's files together.
  modified.sort();
  for (let i = 0; i < modified.length; i += BATCH) {
    const batch = modified.slice(i, i + BATCH);
    queue({
      target: `unmapped-changes@${target.slice(0, 7)}${modified.length > BATCH ? `#${i / BATCH + 1}` : ''}`,
      work: 'discover',
      objective: `Files changed that no evidence refers to: ${batch.join(', ')}. Check each for new or changed functionality.${batch.map(reachedBy).join('')} ${REACH}`,
      scope: null,
      importance: 3,
      uncertainty: 4,
      cost: 3,
    });
  }

  if (outside.length) {
    const entries = outside.flat();
    const lines = [...new Set(entries.map((o) => o.path))].flatMap((p) => changedLines([p], (s, n) => entries.some((o) => o.path === p && o.start === s && o.count === n)));
    queue({
      target: `outside-cited-lines@${target.slice(0, 7)}`,
      work: 'reinvestigate',
      objective: `These changes touch no line that evidence cites: ${outside.flat().map((o) => o.text).join('; ')}. Read each change, and check whether it alters any claim of those records. When a change adds or alters a procedure, find where it is called: the records whose evidence cites those calls may have changed, even when no record cites this file for that procedure.${named(lines, entries.flatMap((o) => o.records))} ${FIND}`,
      scope: null,
      importance: 4,
      uncertainty: 3,
      cost: 2,
    });
  }

  const id = `rev.${baseline.slice(0, 7)}-${target.slice(0, 7)}`;
  if (map.byId.has(id)) throw new Stop(`Revision ${id} already exists. The map has been assessed for this range.`);
  const nothing = !direct.length && !added.length && !modified.length && !outside.length;
  const rev = {
    schema_version: SCHEMA_VERSION,
    id,
    kind: 'revision',
    created_at: now(),
    baseline_commit: baseline,
    target_commit: target,
    status: nothing ? 'complete' : 'open',
    changes: direct,
    indirect,
    unmapped: { added, modified, binaries: built },
    outside_cited_lines: outside.map((o) => o[0].path),
    tasks: taskIds,
  };
  if (nothing) rev.completed_at = rev.created_at;
  put(map, 'revision', rev);
  manifest.sync = nothing ? { last_synchronized_commit: target, open_revision: null } : { ...manifest.sync, open_revision: id };
  store.saveManifest(map);
  return rev;
}

// Evidence types whose observation is a reading of files. Reading them again at a later commit repeats the
// observation; a test or a run must be repeated for real.
const REREADABLE = ['source_trace', 'existing_test', 'documentation'];

// Quotes a value for a printed command, so a symbol such as "newSignUp && !message" stays one argument. Single
// quotes keep $, !, and backticks literal in bash and in PowerShell.
const quote = (v) => (/^[\w./@:+-]+$/.test(v) ? v : v.includes("'") ? JSON.stringify(v) : `'${v}'`);

// Writes a successor for each evidence record whose claims still hold at the target commit: the same claims,
// with paths and line ranges carried to the target. The agent calls it only after re-reading the change.
// drop leaves out the claims on the named records, and removed does that and marks those records removed, for
// functionality the change took away. draft writes successors whose method says TODO, for claims that hold only
// in part: the agent corrects each claim and the method with "fmap set".
function reaffirm(map, ids, targetArg, { drop = [], removed = [], draft = false, addSources = [], dropSources = [] } = {}) {
  for (const r of removed) {
    const rec = map.byId.get(r);
    if (!rec || !ENTITY_KINDS.includes(rec.kind)) throw new Stop(`--removed takes the id of a domain, capability, module, component, feature, workflow, rule, or outcome, and "${r}" is not one.`);
  }
  drop = [...drop, ...removed];
  const target = map.revParse(targetArg || (map.manifest.sync.open_revision ? openRevision(map).target_commit : 'HEAD'));
  if (!target) throw new Stop(`Cannot resolve the target revision "${targetArg || 'HEAD'}".`);
  if ((addSources.length || dropSources.length) && ids.length > 1) throw new Stop('--add-source and --drop-source change one evidence record. Reaffirm the others in a separate command.');
  // "path", "path:symbol", or "path:symbol:lines". A symbol can hold a colon, as in a JSX condition "a ? b : c".
  const parseSource = (v) => {
    const parts = v.split(':');
    const lines = parts.length > 2 && /^\d/.test(parts.at(-1)) ? parts.pop() : undefined;
    const [p, ...rest] = parts;
    const symbol = rest.join(':');
    if (!p || (lines && !/^\d+(-\d+)?$/.test(lines))) throw new Stop(`"${v}" is not a source. Give "path", "path:symbol", or "path:symbol:lines", with lines such as 12-30.`);
    return { path: p, ...(symbol ? { symbol } : {}), ...(lines ? { lines } : {}) };
  };
  const live = new Set(liveEvidence(map).map((e) => e.id));
  const plans = ids.map((id) => {
    const rec = map.byId.get(id);
    if (!rec || rec.kind !== 'evidence') throw new Stop(`No evidence record has the id "${id}".`);
    const old = rec.data;
    if (!live.has(id)) throw new Stop(`${id} is already superseded. Reaffirm the record that superseded it.`);
    if (!REREADABLE.includes(old.type)) throw new Stop(`${id} is ${old.type} evidence. Repeat the test or the run, and write a new record with "supersedes".`);
    if (!old.commit) throw new Stop(`${id} names no commit, so its sources cannot be carried forward.`);
    // A successor written earlier in the run is already an observation at the target, so it is corrected in place.
    if (target.startsWith(old.commit)) throw new Stop(`${id} is already at ${target.slice(0, 7)}. To correct it, run fmap set ${id} claims.<n>.claim "<what the code now does>" method "<what you re-read and found>".`);
    const changed = diff(map.source, old.commit, target);
    if (changed === null) throw new Stop(`${id}: commit ${old.commit.slice(0, 7)} is not in this repository.`);
    const dropping = dropSources.map(parseSource);
    const dropped = (s, at) => dropping.some((d) => (d.path === s.path || d.path === at) && (!d.symbol || d.symbol === s.symbol));
    for (const d of dropping) {
      if (!arr(old.sources).some((s) => dropped(s, (changed.find((c) => c.path === s.path) || {}).newPath))) throw new Stop(`${id} cites no source ${d.path}${d.symbol ? ` with symbol ${d.symbol}` : ''}. Check --drop-source.`);
    }
    const edits = new Map();
    const changesIn = (file) => {
      const c = changed.find((x) => x.path === file);
      if (!edits.has(file)) edits.set(file, (c && hunks(map.source, old.commit, target, ...(c.status === 'R' ? [c.path, c.newPath] : [c.path]))) || []);
      return edits.get(file);
    };
    const notes = [];
    // Notes on a carried source, finished once the successor's id and the source's position are known.
    const later = [];
    // Each kept source, carried to the target commit.
    const carried = arr(old.sources).flatMap((s) => {
      const c = changed.find((x) => x.path === s.path);
      if (dropped(s, c && c.newPath)) return [];
      if (c && c.status === 'D') throw new Stop(`${id}: ${s.path} was deleted. Write a new evidence record for where the behaviour lives now, or drop the source with --drop-source.`);
      if (!c || !s.lines) return [c && c.status === 'R' ? { ...s, path: c.newPath } : s];
      const list = changesIn(s.path);
      const [a, b = a] = s.lines.split('-').map(Number);
      const [from, to] = [remap(list, a, 'start'), remap(list, b, 'end')];
      if (to < from) throw new Stop(`${id}: lines ${s.lines} of ${s.path} were deleted. Write a new evidence record for where the behaviour lives now, or drop the source with --drop-source.`);
      const lines = from === to ? String(from) : `${from}-${to}`;
      const src = { ...s, path: c.newPath || c.path, lines };
      // Lines added inside a range stay in it, and may be a new procedure the claim does not rest on.
      const grew = to - from - (b - a);
      if (grew > 0) {
        // The lines at the target that a hunk wrote, and the rest, so the agent can cite the part the claim rests on.
        const fresh = new Set(list.flatMap((h) => Array.from({ length: h.newCount }, (_, i) => h.newStart + i)));
        const all = Array.from({ length: to - from + 1 }, (_, i) => from + i);
        const spans = (ns) => {
          const out = [];
          for (const n of ns) {
            if (out.length && out.at(-1)[1] === n - 1) out.at(-1)[1] = n;
            else out.push([n, n]);
          }
          return out.map(([x, y]) => (x === y ? `${x}` : `${x}-${y}`)).join(' and ');
        };
        const rest = spans(all.filter((n) => !fresh.has(n)));
        later.push([src, (set) => `lines ${s.lines} of ${s.path} grew to ${lines}, because ${grew} line(s) were added inside them. New or rewritten: ${spans(all.filter((n) => fresh.has(n)))}.${rest ? ` The rest of the range: ${rest}.` : ''} If the new lines are not what the claim rests on, cite only the lines it does: ${set}.lines "<lines>".`]);
      }
      return [src];
    });
    const added = addSources.map(parseSource);
    const sources = [...carried, ...added];
    if (!sources.length) throw new Stop(`${id}: no source is left. Write a new evidence record instead.`);
    const newId = `${id.replace(/\.at-[0-9a-f]{7}$/, '')}.at-${target.slice(0, 7)}`;
    const set = (src) => `fmap set ${newId} sources.${sources.indexOf(src)}`;
    for (const [src, text] of later) notes.push(text(set(src)));
    // A range given by hand can miss the start or the end of what it means to cite, so its ends are shown.
    // A single line has no separate ends to check, and a range that starts on its symbol, such as a procedure's
    // declaration or the condition the claim is about, already starts where it means to.
    for (const src of added.filter((x) => x.lines)) {
      const [from, to = from] = src.lines.split('-').map(Number);
      if (from === to) continue;
      const text = map.git('show', `${target}:${src.path}`);
      if (text === null) continue;
      if (src.symbol && store.symbolIn(src.symbol)(text.split(/\r?\n/)[from - 1] || '')) continue;
      const line = (n) => JSON.stringify((text.split(/\r?\n/)[n - 1] || '').trim().slice(0, 70));
      notes.push(`lines ${src.lines} of ${src.path} start with ${line(from)} and end with ${line(to)}. When the claim rests on a whole procedure, the range runs from its first line to its last. To correct it, run ${set(src)}.lines "<lines>".`);
    }
    if (map.byId.has(newId)) throw new Stop(`${newId} already exists.`);
    const movedTo = (s) => (changed.find((c) => c.path === s.path) || {}).newPath || s.path;
    const moved = new Map(arr(old.sources).map((s) => (s.symbol ? [`${s.path}:${s.symbol}`, `${movedTo(s)}:${s.symbol}`] : [s.path, movedTo(s)])));
    const claims = arr(old.claims).filter((c) => !drop.includes(c.record)).map((c) => {
      if (!arr(c.rests_on).length) return c;
      const rests = c.rests_on.map((n) => moved.get(n) || n).filter((n) => carried.some((s) => store.names(s, n)));
      if (!rests.length) throw new Stop(`${id}: the claim on ${c.record} rests only on sources that --drop-source takes out. Drop the claim with --drop ${c.record}, or reaffirm with --draft, then name the source it rests on now in claims.<number>.rests_on.`);
      return { ...c, rests_on: rests };
    });
    if (!claims.length) throw new Stop(`${id}: no claim is left once the claims on ${drop.join(', ')} are dropped. Write a new evidence record instead.`);
    if (claims.some((c) => arr(c.rests_on).length)) {
      for (const src of added.filter((x) => x.symbol)) notes.push(`claims with rests_on do not rest on ${src.symbol}. To add it to one, run fmap set ${newId} claims.<number>.rests_on+ ${quote(src.symbol)}.`);
    }
    const first = old.method.replace(/^(Re-read at [0-9a-f]{7}, and the claims still hold|TODO: [^.]*)\. First observation: /, '');
    const short = target.slice(0, 7);
    // A draft is for claims that no longer hold as they stand, so its method must be written by hand.
    const method = draft
      ? `TODO: say what you re-read at ${short} and what changed. First observation: ${first}`
      : `Re-read at ${short}, and the claims still hold. First observation: ${first}`;
    // A symbol that left its carried range, such as a call the change removed, no longer marks what the claim rests on.
    for (const s of sources.filter((x) => x.symbol && x.lines)) {
      const text = map.git('show', `${target}:${s.path}`);
      if (text === null) continue;
      const [from, to = from] = s.lines.split('-').map(Number);
      const inside = text.split(/\r?\n/).slice(from - 1, to).some(store.symbolIn(s.symbol));
      if (!inside) notes.push(`"${s.symbol}" is no longer in lines ${s.lines} of ${s.path}. Cite where it is now: ${set(s)}.lines "<lines>". Or take the source out: fmap set ${newId} sources- ${quote(`${s.path}:${s.symbol}`)}.`);
    }
    const record = { ...old, id: newId, commit: target, sources, claims, method, observed_at: now(), supersedes: id };
    const read = cited(map, [old, record]);
    const said = (e, p) => (pathAt(read.text(e, p.path) || '', p.path, p.line) || {}).text;
    record.paths = arr(old.paths).filter((p) => !drop.includes(p.record)).flatMap((p) => {
      const next = { ...p, path: movedTo(p), line: remap(changesIn(p.path), p.line, 'start') };
      const touched = changesIn(p.path).some((h) => p.line >= h.start && p.line < h.start + h.count);
      if (sources.some((s) => s.path === next.path) && !touched && said(old, p) === said(record, next)) return [next];
      notes.push(`line ${p.line} of ${p.path} changed, or no source cites it now, so its entry in paths, ${p.record || p.task || 'technical'}, is left out. Read the line again, and run fmap paths ${newId} to see each line with no entry.`);
      return [];
    });
    if (!record.paths.length) delete record.paths;
    return { record, dropped: arr(old.claims).filter((c) => drop.includes(c.record)), notes: [...new Set(notes)] };
  });
  const unused = drop.filter((r) => !ids.some((id) => arr(map.byId.get(id).data.claims).some((c) => c.record === r)));
  if (unused.length) throw new Stop(`No claim of ${ids.join(', ')} is on ${unused.join(', ')}. Check the record ids after --drop.`);
  for (const p of plans) put(map, 'evidence', p.record);
  for (const r of removed) {
    const rec = map.byId.get(r);
    put(map, rec.kind, { ...rec.data, lifecycle: { ...(rec.data.lifecycle || {}), status: 'removed' } });
  }
  return plans;
}

// Records the agent's judgement of how a change affects one record.
function classify(map, record, classification, note, cause, corrected) {
  const rev = openRevision(map);
  if (!CLASSIFICATIONS.includes(classification)) throw new Stop(`"${classification}" is not a classification. Use one of: ${CLASSIFICATIONS.join(', ')}.`);
  const rec = map.byId.get(record);
  if (!rec || !store.CLAIMABLE.includes(rec.kind)) throw new Stop(`No knowledge record or action has the id "${record}". A removed feature keeps its record, with lifecycle.status "removed".`);
  let entry = rev.changes.find((c) => c.record === record);
  if (!entry) {
    const via = arr(rev.indirect).find((i) => i.record === record);
    entry = via
      ? { record, classification, reasons: [`Listed as possibly affected through ${via.via}, and found changed during re-investigation.`], paths: via.paths }
      : { record, classification, reasons: ['No evidence change flagged this record. It was found during re-investigation.'], unflagged: true };
    rev.changes.push(entry);
  }
  entry.classification = classification;
  if (note) entry.note = note;
  // A record can be wrong at the baseline and also changed by the range. map_corrected alone says only the first.
  if (corrected) entry.corrected = true;
  // One changed file, or a list when several changes together made the difference.
  const causes = [].concat(cause || []);
  if (causes.length) {
    const known = arr(entry.paths);
    // A flag from a cited folder covers each file under it.
    const flaggedFile = (f) => known.some((k) => f === k || f.startsWith(`${k.replace(/\/$/, '')}/`));
    const changed = diff(map.source, rev.baseline_commit, rev.target_commit) || [];
    for (const f of causes) {
      if (!flaggedFile(f) && !changed.some((c) => c.path === f || c.newPath === f)) throw new Stop(`${f} did not change between ${rev.baseline_commit.slice(0, 7)} and ${rev.target_commit.slice(0, 7)}. Give the changed file that caused the change, as a path from the repository root.`);
    }
    entry.cause = causes.length === 1 ? causes[0] : causes;
    // A record flagged by one file and changed only by others was found by re-investigation, not by the flag.
    if (causes.some(flaggedFile)) delete entry.unflagged;
    else if (known.length) entry.unflagged = true;
  }
  put(map, 'revision', rev);
  // A record that was re-assessed carries the commit it was assessed at. The value is replaced in the text,
  // so the rest of a record the agent wrote keeps its layout.
  if (!LEAVES_STALE.includes(classification) && rec.data.provenance) {
    const text = fs.readFileSync(rec.file, 'utf8');
    const field = /("last_assessed_commit"\s*:\s*)("[^"]*"|null)/;
    rec.data = { ...rec.data, provenance: { ...rec.data.provenance, last_assessed_commit: rev.target_commit } };
    if (field.test(text)) store.writeText(rec.file, text.replace(field, `$1"${rev.target_commit}"`));
    else put(map, rec.kind, rec.data);
  }
  return rev;
}

// Closes the open revision. Refuses while anything it found is unresolved.
function complete(map) {
  const rev = openRevision(map);
  const problems = [];
  for (const c of rev.changes) if (c.classification === 'unclassified') problems.push(`${c.record} is unclassified. Run "fmap sync classify ${c.record} <classification>".`);
  const byId = new Map(tasks(map).map((t) => [t.id, t]));
  for (const id of arr(rev.tasks)) {
    const t = byId.get(id);
    if (t && t.state !== 'complete') problems.push(`${id} (${t.target}) is ${t.state}. Complete it first.`);
  }
  const verdict = new Map(rev.changes.map((c) => [c.record, c.classification]));
  for (const s of stale(map, rev.target_commit)) {
    const unresolved = s.records.filter((r) => !LEAVES_STALE.includes(verdict.get(r)));
    if (unresolved.length) problems.push(`${s.evidence} still describes ${s.lines ? `lines ${s.lines} of ` : ''}${s.path} as it was before the change. Add evidence at the target commit that supersedes it, or classify ${unresolved.join(', ')} as evidence_stale.`);
  }
  problems.push(...release.refreshDraft(map));
  for (const w of of(map, 'workflow')) {
    if ((w.lifecycle || {}).status !== 'removed' && choiceOutOfDate(w)) {
      problems.push(`${w.id} changed shape since its diagram was chosen. Check the choice by references/diagrams.md, then run "fmap diagram ${w.id}" to renew it.`);
    }
  }
  const route = map.manifest.main_route;
  if (route && route.fingerprint !== mainRoute.fingerprint({ work: work(map), route: route.order })) {
    problems.push('The handovers on the main route changed since it was chosen. Check it by references/diagrams.md, then run "fmap main-route" to renew it, or "fmap main-route <area or task>..." to choose again.');
  }
  if (problems.length) throw new Stop(`Revision ${rev.id} cannot be completed:\n- ${problems.join('\n- ')}`);
  rev.status = 'complete';
  rev.completed_at = now();
  put(map, 'revision', rev);
  map.manifest.sync = { last_synchronized_commit: rev.target_commit, open_revision: null };
  store.saveManifest(map);
  return rev;
}

// The sources of evidence e as they stand at the target commit: a moved file under its new path, cited lines
// moved with the lines above them. Cited lines the change deleted, and deleted files, are left out.
function carry(map, e, target) {
  if (!e.commit || e.commit === target) return arr(e.sources);
  const changed = diff(map.source, e.commit, target) || [];
  return arr(e.sources).flatMap((s) => {
    const c = changed.find((x) => x.path === s.path);
    if (!c) return [s];
    if (c.status === 'D') return [];
    const moved = { ...s, path: c.newPath || c.path };
    if (!s.lines) return [moved];
    const list = hunks(map.source, e.commit, target, ...(c.status === 'R' ? [c.path, c.newPath] : [c.path])) || [];
    const [a, b = a] = s.lines.split('-').map(Number);
    const [from, to] = [remap(list, a, 'start'), remap(list, b, 'end')];
    if (to < from) return [];
    return [{ ...moved, lines: from === to ? String(from) : `${from}-${to}` }];
  });
}

module.exports = { CLASSIFICATIONS, diff, stale, run, classify, complete, reaffirm, remap, carry, revisions: (map) => of(map, 'revision') };
