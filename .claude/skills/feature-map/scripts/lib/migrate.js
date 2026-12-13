'use strict';
const fs = require('fs');
const path = require('path');
const store = require('./store');
const release = require('./release');
const { SCHEMA_VERSION, arr, of, live } = store;
const frontier = require('./frontier');
const { gaps, covers } = require('./gaps');
const { plural } = require('./prose');

const BUILT = ['manual/', '*-manual-*.zip', 'manual-*/'];

function ignoreBuilt(dir) {
  const file = path.join(dir, '.gitignore');
  const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const missing = BUILT.filter((b) => !had.split(/\r?\n/).includes(b));
  if (!missing.length) return false;
  store.writeText(file, `${had}${had && !had.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  return true;
}

function manifestVersion(root) {
  try {
    return store.readJson(path.join(root, '.feature-map', 'manifest.json')).schema_version;
  } catch {
    return null;
  }
}

const againstSkill = (v) => String(v).localeCompare(SCHEMA_VERSION, 'en', { numeric: true });

function refusal(v, command) {
  if (command === 'init' || v === null || v === SCHEMA_VERSION) return null;
  if (againstSkill(v) > 0) return `This map is newer than this skill. Update the skill. The map is at schema ${v}, and this skill reads schema ${SCHEMA_VERSION}. To update it, copy the feature-map skill folder from the repository whose skill wrote this map over this copy, as the skill's references/install.md says.`;
  if (command === 'migrate') return null;
  return `This map is at schema ${v}. Run "fmap migrate" to bring it to ${SCHEMA_VERSION}, then commit the map.`;
}

const rewrite = (map, test, change) => {
  const recs = map.records.filter((r) => r.data && typeof r.data === 'object' && test(r.data));
  for (const r of recs) {
    change(r.data);
    store.writeJson(r.file, r.data);
  }
  return recs.length;
};

const STEPS = [
  (map) => {
    const n = rewrite(map, (d) => 'review' in d, (d) => delete d.review);
    return n ? `Dropped review from ${n} record(s).` : null;
  },
  (map) => {
    const n = rewrite(map, (d) => d.schema_version == null || againstSkill(d.schema_version) < 0, (d) => (d.schema_version = SCHEMA_VERSION));
    return n ? `Set schema_version to ${SCHEMA_VERSION} on ${n} record(s).` : null;
  },
  (map) => (ignoreBuilt(map.dir) ? 'Wrote .feature-map/.gitignore, which keeps the built manual and its zips out of Git.' : null),
  (map) => {
    if (!store.git(map.dir, 'ls-files', '--', 'views')) return null;
    store.git(map.dir, 'rm', '-r', '-q', '--cached', '--', 'views');
    fs.rmSync(path.join(map.dir, 'views'), { recursive: true, force: true });
    return 'Removed .feature-map/views/, which fmap no longer builds. "fmap coverage" prints the coverage report.';
  },
  (map) => {
    const n = frontier.queueTraces(map, 'migration');
    return n ? `Queued a trace task for ${plural(n, 'feature')} that ${n === 1 ? 'is' : 'are'} discovered and nothing more, so ${n === 1 ? 'its manual page is' : 'their manual pages are'} empty.` : null;
  },
  queueFillTasks,
  queueExceptionChecks,
  (map) => (release.captureBaseline(map) ? `Captured the reader-facing text of every record in .feature-map/drafts/${release.DRAFT}.json. The first release's draft compares against it.` : null),
];

const fillObjective = (record, list) => `Fill in these gaps of ${record}, following Explore's evidence rules. ${list.map((g) => `${g.gap}: ${g.text}`).join(' ')}`;

function widenFillTask(map, task, found) {
  const listed = [...new Set([...arr(task.gaps), ...found.map((g) => g.gap)])];
  const still = gaps(map).filter((g) => g.record === task.target && listed.includes(g.gap));
  store.put(map, 'exploration-task', { ...task, gaps: listed, objective: fillObjective(task.target, still), updated_at: store.now() });
}

function queueFill(map, record, list, fields = {}) {
  const { task, duplicate } = frontier.addTask(map, { target: record, work: 'fill', origin: 'migration', objective: fillObjective(record, list), gaps: list.map((g) => g.gap), scope: release.placeOf(map, record).area, importance: 4, uncertainty: 2, cost: 2, ...fields });
  if (duplicate) widenFillTask(map, task, list);
  return task;
}

function queueFillTasks(map) {
  const tasks = frontier.tasks(map);
  const uncovered = new Map();
  for (const g of gaps(map)) if (!tasks.some((t) => covers(t, g))) uncovered.set(g.record, [...(uncovered.get(g.record) || []), g]);
  for (const [record, list] of uncovered) queueFill(map, record, list);
  return uncovered.size ? `Listed the gaps of ${uncovered.size} record(s), such as a failure's missing message, in fill tasks. Run fmap task list to see them.` : null;
}

function queueExceptionChecks(map) {
  const asked = new Set(frontier.tasks(map).filter((t) => t.origin === 'migration' && t.work === 'verify').map((t) => t.target));
  const rules = of(map, 'rule').filter((r) => live(r) && arr(r.exceptions).length && !asked.has(r.id));
  for (const r of rules) {
    const objective = `Check each exception of ${r.id} against the code and what the business intends. An exception the business intends stays. A defect may not sit in exceptions: move it to the rule's discrepancy, with its impact and security mark.`;
    frontier.addTask(map, { target: r.id, work: 'verify', origin: 'migration', objective, scope: release.placeOf(map, r.id).area, importance: 4, uncertainty: 3, cost: 1 });
  }
  return rules.length ? `Queued a check of the exceptions of ${rules.length} rule(s), since fmap cannot tell a defect from an exception the business intends.` : null;
}

function migrate(map) {
  const done = STEPS.map((step) => step(map)).filter(Boolean);
  if (map.manifest.schema_version === SCHEMA_VERSION) return done;
  map.manifest.schema_version = SCHEMA_VERSION;
  store.saveManifest(map);
  return [...done, `Set the manifest's schema_version to ${SCHEMA_VERSION}.`];
}

module.exports = { ignoreBuilt, manifestVersion, refusal, migrate, queueFill };
