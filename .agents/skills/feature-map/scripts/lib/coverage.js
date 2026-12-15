'use strict';
const path = require('path');
const store = require('./store');
const { arr, of, openDiscrepancy } = store;
const { liveEvidence } = require('./graph');
const frontier = require('./frontier');
const sync = require('./sync');
const { trust, TRUST } = require('./action');
const { surveyFeatures, recordsOf, leftOut } = require('./paths');
const { tooThin, mostlyLeft } = require('./described');
const { andList, plural } = require('./prose');

const CLASSIFYING = ['domain', 'capability', 'module'];
const SEVERITY = ['critical', 'high', 'medium', 'low'];

function context(map) {
  const evidence = new Map();
  for (const e of liveEvidence(map)) {
    for (const c of arr(e.claims)) {
      if (!evidence.has(c.record)) evidence.set(c.record, []);
      evidence.get(c.record).push({ e, c });
    }
  }
  const get = (id) => (map.byId.get(id) || {}).data;
  const name = (id) => (get(id) ? get(id).name || get(id).summary || id : id);
  const label = (id) => (get(id) && get(id).name ? `${get(id).name} (\`${id}\`)` : `\`${id}\``);
  return { map, evidence, get, name, label };
}

const list = (items, empty = '_None recorded._') => (items.length ? items.map((i) => `- ${i}`).join('\n') : empty);
const section = (title, body) => `## ${title}\n\n${body}\n`;
const page = (title, parts) => `# ${title}\n\n${parts.filter(Boolean).join('\n')}`;
const limitationsAndAssumptions = (cx, d) => [...new Set([...arr(d.knowledge && d.knowledge.limitations), ...arr(cx.evidence.get(d.id)).map(({ c }) => c.assumption).filter(Boolean)])];

// Everything a stakeholder should act on, in one list: rules and observations with a severity, open discrepancies,
// rules enforced only on screen, and tasks that wait for a person.
function concerns(cx, tasks) {
  const rows = [];
  const add = (d, label, what) => rows.push({ rank: SEVERITY.includes(d.severity) ? SEVERITY.indexOf(d.severity) : SEVERITY.length, text: [`**${d.severity || 'not rated'}** ${label}`, ...what, d.impact ? `Impact: ${d.impact}` : ''].filter(Boolean).join(' — ') });
  for (const r of of(cx.map, 'rule')) {
    const what = [
      r.enforcement === 'display' ? 'enforced only on screen: a request sent directly is not refused' : '',
      openDiscrepancy(r) ? `discrepancy ${r.discrepancy.status}: ${r.discrepancy.description || ''}` : '',
    ].filter(Boolean);
    if (r.severity || what.length) add(r, cx.label(r.id), what);
  }
  for (const f of of(cx.map, 'feature')) for (const o of arr(f.observations)) if (o.severity) add(o, cx.label(f.id), [o.statement]);
  for (const t of tasks.filter((x) => x.state === 'needs_review')) add({}, cx.label(t.target), [`task \`${t.id}\` needs review: ${t.objective}${t.stop_reason ? ` _(stopped: ${t.stop_reason})_` : ''}`]);
  return rows.sort((a, b) => a.rank - b.rank).map((r) => r.text);
}

function unaccounted(cx) {
  const surveys = surveyFeatures(cx.map);
  const lines = surveys.map(({ feature, paths }) => [feature, paths.filter((p) => !p.entry).length, paths.length]).filter(([, n]) => n);
  const endings = [...new Set(surveys.flatMap((s) => s.partly.map((f) => path.extname(f.path) || path.basename(f.path))))].sort();
  return [
    ...lines.map(([id, n, m]) => `${cx.label(id)}: ${n} of ${m} paths in the cited code are not accounted for.`),
    ...surveys.flatMap(({ feature, paths }) => {
      const thin = tooThin(cx.map, recordsOf(cx.map, feature), paths);
      const deferred = mostlyLeft(paths);
      return [
        ...(thin ? [`${cx.label(feature)}: its records hold ${plural(thin.sentences, 'sentence')} for ${plural(thin.paths, 'path')}, too few to say what each path does.`] : []),
        ...(deferred ? [`${cx.label(feature)}: other tasks hold ${deferred.paths} of its ${plural(deferred.total, 'path')}, so most of it is not traced.`] : []),
      ];
    }),
    ...surveys.flatMap((s) => s.outside.map((o) => `${cx.label(s.feature)}: ${leftOut(o)}`)),
    ...(endings.length ? [`Files ending in ${andList(endings)}: fmap finds only some of their decisions, so paths can be missing from this list.`] : []),
    ...new Set(surveys.flatMap((s) => s.skipped.map((x) => `Not checked: ${x.reason}`))),
  ];
}

function coverage(map) {
  const cx = context(map);
  // An outcome with no knowledge block is a label inside a workflow, and is assessed through that workflow.
  const entities = map.records.filter((r) => store.ENTITY_KINDS.includes(r.kind) && r.data && (r.kind !== 'outcome' || r.data.knowledge));
  const tally = (pick) => {
    const t = {};
    for (const r of entities) t[pick(r.data)] = (t[pick(r.data)] || 0) + 1;
    return Object.entries(t).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`);
  };
  const tasks = frontier.tasks(map);
  const open = tasks.filter((t) => t.state !== 'complete');
  const row = (t) => `\`${t.id}\` ${t.state}${t.mandatory ? ', mandatory' : ''} — ${t.objective}${t.stop_reason ? ` _(stopped: ${t.stop_reason})_` : ''}`;
  const gaps = entities.filter((r) => !CLASSIFYING.includes(r.kind) && ['discovered', 'inferred', 'unknown', 'contradicted'].includes((r.data.knowledge || { assessment: 'unknown' }).assessment));
  const limited = entities.filter((r) => limitationsAndAssumptions(cx, r.data).length);
  const head = map.head();
  const stale = head ? sync.stale(map, head) : null;
  const foreign = liveEvidence(map).filter((e) => e.repository && e.commit && !map.revParse(e.commit));
  const cp = frontier.latest(map);
  const s = map.manifest.sync;
  // Actions most in need of work first. An entry point counts as covered when an action drives it.
  const staleIds = new Set(arr(stale).map((x) => x.evidence));
  const actions = store.of(map, 'action').filter((a) => (a.lifecycle || {}).status !== 'removed').map((a) => ({ a, state: trust(map, a.id, staleIds) })).sort((x, y) => TRUST.indexOf(x.state) - TRUST.indexOf(y.state));
  const entryOf = (a) => arr((cx.get(a.feature) || {}).entry_points).find((e) => e.id === a.entry) || {};
  const driven = new Set(actions.map(({ a }) => `${a.feature}|${a.entry}`));
  const bare = store.of(map, 'feature').filter((f) => (f.lifecycle || {}).status !== 'removed').flatMap((f) => arr(f.entry_points).filter((e) => !driven.has(`${f.id}|${e.id}`)).map((e) => `${cx.label(f.id)} — ${e.description || e.id} _(${e.type})_`));
  return page('Coverage', [
    'This report says what the map has examined and what it has yet to examine. A map is never proof that the product does nothing else.\n',
    section('Concerns', 'Most severe first. The agent that maps the product sets each severity. A concern with none is listed last as not rated.\n\n' + list(concerns(cx, tasks))),
    section('Records by exploration coverage', list(tally((d) => (d.knowledge || { coverage: 'unexplored' }).coverage))),
    section('Records by evidence status', list(tally((d) => (d.knowledge || { assessment: 'unknown' }).assessment))),
    section('Verification gaps', list(gaps.map((r) => `${cx.label(r.data.id)} (${r.kind}) — ${(r.data.knowledge || { assessment: 'unknown' }).assessment}`))),
    section('Paths not accounted for', head ? list(unaccounted(cx), '_None._') : '_Not checked: no Git repository._'),
    section('Actions', 'Saved recipes that perform a feature on the running software. Those that need work come first.\n\n' + list(actions.map(({ a, state }) => `**${state}** ${a.name} (\`${a.id}\`) — performs ${cx.label(a.feature)}${entryOf(a).id ? ` through ${entryOf(a).description || a.entry}` : ''}`), '_None._')),
    section('Entry points with no action', list(bare, '_None._')),
    section('Recorded limitations', list(limited.flatMap((r) => limitationsAndAssumptions(cx, r.data).map((l) => `${cx.label(r.data.id)}: ${l}`)))),
    section('Open investigation tasks', list(open.filter((t) => !frontier.PAUSED.includes(t.state)).map(row))),
    section('Blocked or awaiting review', list(open.filter((t) => frontier.PAUSED.includes(t.state)).map(row))),
    section('Stale evidence', stale === null ? '_Not checked: no Git repository._' : list(stale.map((x) => `\`${x.evidence}\` — \`${x.path}\` ${x.status === 'R' ? `moved to \`${x.newPath}\`` : x.status === 'D' ? 'was deleted' : x.status === 'unknown_commit' ? 'cannot be compared' : 'was modified'} since the evidence was recorded. Affects: ${x.records.map((r) => cx.name(r)).join(', ')}`), '_None._')),
    ...(foreign.length ? [section('Evidence from other repositories', 'Synchronizing this map does not check these for changes. Re-read them when their repository changes.\n\n' + list(foreign.map((e) => `\`${e.id}\` — ${e.repository} at \`${e.commit.slice(0, 7)}\`. Affects: ${[...new Set(arr(e.claims).map((c) => cx.name(c.record)))].join(', ')}`)))] : []),
    section('Synchronization', list([
      `Last synchronized commit: ${s.last_synchronized_commit ? `\`${s.last_synchronized_commit.slice(0, 7)}\`` : '_never_'}`,
      `Open revision: ${s.open_revision ? `\`${s.open_revision}\` (run "fmap sync report" to read its impact report)` : 'none'}`,
      `Latest checkpoint: ${cp ? `\`${cp.id}\`, run ${cp.run}, ${cp.used}${cp.budget ? ` of ${cp.budget}` : ''} tasks claimed${cp.scope ? `, scope ${cp.scope}` : ''}` : '_none_'}`,
    ])),
  ]);
}

module.exports = { coverage, list, section, page };
