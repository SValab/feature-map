'use strict';
// The frontier: persistent exploration tasks, runs with a budget, and checkpoints.
const crypto = require('crypto');
const store = require('./store');
const schema = require('./schema');
const { gaps, covers } = require('./gaps');
const { recordsOf } = require('./paths');
const { tracedFeature, wordsOf, pathsLeft, entriesNaming, refuseNamed, refuseUntraced } = require('./completion');
const { SCHEMA_VERSION, Stop, arr, of, put, now } = store;

const ORDER = ['queued', 'scoped', 'tracing', 'verifying', 'reconciled', 'complete'];
const PAUSED = ['blocked', 'needs_review'];
const IN_PROGRESS = ['scoped', 'tracing', 'verifying', 'reconciled'];

const tasks = (map) => of(map, 'exploration-task');
const checkpoints = (map) => of(map, 'checkpoint').sort((a, b) => a.seq - b.seq);
const latest = (map) => checkpoints(map).at(-1) || null;
const inScope = (task, scope) => !scope || (task.scope || '').startsWith(scope) || task.target.startsWith(scope);

// Importance counts double. Each run a task waits through adds one, so nothing waits forever.
const score = (task, run) => 2 * task.priority.importance + task.priority.uncertainty - task.priority.cost + (run - (task.created_run || 0));

// The order "task next" claims in. Mandatory tasks hold a synchronization open, so they go first.
const rank = (run) => (a, b) =>
  !!b.mandatory - !!a.mandatory || score(b, run) - score(a, run) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

// Adds a task, or returns the open task that already covers the same work.
function addTask(map, t) {
  if (t.work === 'fill' && !arr(t.gaps).length) throw new Stop(`Nothing added. ${t.target} has no gaps, and a fill task works only on the gaps it lists. To correct a record the evidence contradicts, run fmap task add --target ${t.target} --work reinvestigate --objective "<what is wrong>".`);
  // Two review questions about one record are different work, so a review task's key includes its question.
  const dedup = t.dedup_key || `${t.target.toLowerCase()}|${t.work}${t.work === 'review' ? `|${t.objective.toLowerCase()}` : ''}`;
  const open = tasks(map).find((x) => x.dedup_key === dedup && x.state !== 'complete');
  if (open) return { task: open, duplicate: true };
  const base = 'task.' + crypto.createHash('sha1').update(dedup).digest('hex').slice(0, 8);
  let id = base;
  for (let n = 2; map.byId.has(id); n++) id = `${base}-${n}`;
  const cp = latest(map);
  // Review work waits for a person, so it never enters the queue that "task next" claims from.
  const review = t.work === 'review';
  const task = {
    schema_version: SCHEMA_VERSION,
    id,
    kind: 'exploration-task',
    target: t.target,
    work: t.work,
    origin: t.origin,
    objective: t.objective,
    ...(t.gaps ? { gaps: t.gaps } : {}),
    ...(t.records ? { records: t.records } : {}),
    // A task added during a scoped run joins that run's scope unless it names its own.
    scope: 'scope' in t && t.scope !== undefined ? t.scope : cp ? cp.scope : null,
    priority: { importance: t.importance, uncertainty: t.uncertainty, cost: t.cost },
    state: review ? 'needs_review' : 'queued',
    stop_reason: review ? 'Waiting for a person to decide.' : null,
    source_revision: map.head(),
    dedup_key: dedup,
    completed_steps: [],
    remaining: [],
    evidence: [],
    blocked_by: t.blocked_by || [],
    mandatory: !!t.mandatory,
    run: null,
    created_run: cp ? cp.run : 0,
    created_at: now(),
    updated_at: now(),
  };
  const problems = schema.validate('exploration-task.schema.json', task);
  if (problems.length) throw new Stop(`The task was not added:\n- ${problems.join('\n- ')}`);
  put(map, 'exploration-task', task);
  return { task, duplicate: false };
}

const untraced = (map, closing) => gaps(map).filter((g) => g.gap === 'trace' && !tasks(map).some((t) => t.id !== closing && covers(t, g))).map((g) => g.record);

function queueTraces(map, origin) {
  const ids = untraced(map);
  for (const id of ids) {
    const { name, classification = {} } = store.dataOf(map, id);
    addTask(map, { target: id, work: 'trace', origin, objective: `Trace ${name}: its steps, rules, refusals, and endings`, scope: classification.domain, importance: 3, uncertainty: 3, cost: 3 });
  }
  return ids.length;
}

function writeCheckpoint(map, fields) {
  const all = tasks(map);
  const seq = (latest(map) ? latest(map).seq : 0) + 1;
  const counts = {};
  for (const t of all) counts[t.state] = (counts[t.state] || 0) + 1;
  const active = all.find((t) => IN_PROGRESS.includes(t.state) && t.run === fields.run);
  const cp = {
    schema_version: SCHEMA_VERSION,
    id: `checkpoint.${String(seq).padStart(4, '0')}`,
    kind: 'checkpoint',
    seq,
    run: fields.run,
    created_at: now(),
    commit: map.head(),
    scope: fields.scope || null,
    budget: fields.budget || null,
    used: all.filter((t) => t.run === fields.run).length,
    active_task: active ? active.id : null,
    counts,
    limitations: fields.limitations || [],
    note: fields.note || null,
  };
  put(map, 'checkpoint', cp);
  return cp;
}

// Starts a run: a scope and a budget of tasks that "task next" may claim.
// A task still in progress belongs to the run that claimed it, so a new run waits until it is finished or released.
function startRun(map, { scope, budget, note }) {
  const prev = latest(map);
  const active = tasks(map).filter((t) => IN_PROGRESS.includes(t.state));
  if (active.length) {
    throw new Stop(`${active.map((t) => `${t.id} is ${t.state}`).join('; ')}. Finish it with "fmap task done", or release it with "fmap task set <id> --state queued", before you start a run.`);
  }
  const cp = writeCheckpoint(map, { run: (prev ? prev.run : 0) + 1, scope, budget, note });
  return { cp, ended: prev ? { run: prev.run, used: tasks(map).filter((t) => t.run === prev.run).length, budget: prev.budget } : null };
}

// Persists the state of the current run. The caller validates the map first.
function checkpoint(map, { note, limitations }) {
  const prev = latest(map);
  if (!prev) throw new Stop('No run has started. Run "fmap explore start" first.');
  return writeCheckpoint(map, { run: prev.run, scope: prev.scope, budget: prev.budget, note, limitations });
}

// Completes each queued discover task whose file or folder the manifest's "ignore" now covers, such as the other
// batches of a working-notes folder after one discover task found it holds no product. Returns those tasks.
function closeIgnored(map) {
  const ignored = store.ignored(map.manifest);
  const closed = tasks(map).filter((t) => (t.state === 'queued' || IN_PROGRESS.includes(t.state)) && t.work === 'discover' && t.scope && ignored(t.target === t.scope ? t.scope : `${t.scope}/`) && !entriesNaming(map, t.id).length);
  for (const t of closed) {
    put(map, 'exploration-task', { ...t, state: 'complete', completed_steps: [...arr(t.completed_steps), `The manifest's ignore list covers ${t.scope}, so it holds no product.`], updated_at: now() });
  }
  return closed;
}

// Returns the task to work on: the interrupted one if there is one, else the best queued one, which it claims.
function nextTask(map) {
  const run = latest(map);
  if (!run) throw new Stop('No run has started. Run "fmap explore start" first.');
  const all = tasks(map);
  const mine = all.filter((t) => inScope(t, run.scope));
  const resumed = mine.filter((t) => IN_PROGRESS.includes(t.state)).sort((a, b) => a.updated_at.localeCompare(b.updated_at))[0];
  if (resumed) return { task: resumed, resumed: true };
  // While a revision is open, its tasks are the work. Once they are done, the next step is to classify.
  const open = map.manifest.sync && map.manifest.sync.open_revision;
  const rev = open && map.byId.get(open);
  if (rev && arr(rev.data.tasks).every((id) => (all.find((t) => t.id === id) || {}).state === 'complete')) {
    throw new Stop(`Every task of revision ${open} is complete. Classify the records with "fmap sync classify", then run "fmap sync complete".`, 4);
  }
  const used = all.filter((t) => t.run === run.run).length;
  if (run.budget && used >= run.budget) throw new Stop(`Budget exhausted: run ${run.run} has claimed ${used} of ${run.budget} tasks. Stop the run; "task done" already wrote the checkpoint.`, 3);
  const done = new Set(all.filter((t) => t.state === 'complete').map((t) => t.id));
  const ready = mine.filter((t) => t.state === 'queued' && t.work !== 'review' && arr(t.blocked_by).every((b) => done.has(b)));
  if (!ready.length) throw new Stop(`The frontier holds no ready task${run.scope ? ` in scope "${run.scope}"` : ''}.`, 4);
  ready.sort(rank(run.run));
  const task = { ...ready[0], state: 'scoped', run: run.run, claimed_at: now(), updated_at: now() };
  put(map, 'exploration-task', task);
  return { task, resumed: false };
}

// Moves a task one state forward, pauses it, or resumes it, and records progress.
function setTask(map, id, o) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'exploration-task') throw new Stop(`No task has the id "${id}".`);
  const task = { ...rec.data };
  const to = o.state;
  if (to && to !== task.state) {
    if (task.state === 'complete') throw new Stop(`${id} is complete. Queue a new task for further work.`);
    if (to === 'complete' && tracedFeature(map, task)) throw new Stop(`${id} traces ${task.target}, and completing it checks what the trace left out. Finish it with "fmap task done ${id}".`);
    if (to === 'complete') refuseNamed(map, id);
    if (PAUSED.includes(to)) {
      if (!o.stop_reason) throw new Stop(`Moving a task to ${to} needs --stop-reason.`);
      if (!PAUSED.includes(task.state)) task.resume_state = task.state;
    } else if (PAUSED.includes(task.state)) {
      const back = task.resume_state || 'queued';
      if (to !== back && to !== 'queued') throw new Stop(`${id} was paused in "${back}". Resume it to "${back}", or release it to "queued".`);
      delete task.resume_state;
    } else if (to === 'queued' && IN_PROGRESS.includes(task.state)) {
      // Releasing a claimed task returns it to the queue with its progress notes.
    } else if (ORDER.indexOf(to)!== ORDER.indexOf(task.state) + 1 || task.state === 'queued') {
      const hint = task.state === 'queued' ? 'Claim it with "fmap task next".' : `The next state is "${ORDER[ORDER.indexOf(task.state) + 1]}".`;
      throw new Stop(`${id} cannot move from "${task.state}" to "${to}". ${hint}`);
    }
    task.state = to;
    task.stop_reason = PAUSED.includes(to) ? o.stop_reason : null;
    if (to === 'queued') {
      task.run = null;
      delete task.claimed_at;
      delete task.verdicts;
    }
  }
  task.completed_steps = [...arr(task.completed_steps), ...arr(o.done)];
  if (o.remaining) task.remaining = o.remaining;
  task.evidence = [...new Set([...arr(task.evidence), ...arr(o.evidence)])];
  if (o.note) task.notes = [...arr(task.notes), { added_at: now(), text: o.note }];
  if (task.state === 'complete' && task.remaining.length) {
    throw new Stop(`${id} still lists remaining work. Queue each item with "fmap task add", then pass --no-remaining.`);
  }
  task.updated_at = now();
  put(map, 'exploration-task', task);
  return task;
}

function refuseGapsLeft(map, task) {
  const left = gaps(map).filter((g) => g.level === 'error' && covers(task, g));
  if (left.length) throw new Stop(`${task.id} covers gaps that remain. Fill each, then complete the task again:\n- ${left.map((g) => `${g.record}: ${g.gap}: ${g.text}`).join('\n- ')}`);
}

// Completes a claimed task in one step, from whichever state it reached. The caller validates the map first
// and writes a checkpoint after.
function finishTask(map, id, o) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'exploration-task') throw new Stop(`No task has the id "${id}".`);
  if (!IN_PROGRESS.includes(rec.data.state)) {
    throw new Stop(`${id} is ${rec.data.state}. "task done" finishes a task claimed with "fmap task next"; use "fmap task close" for one finished outside a run.`);
  }
  const remaining = o.remaining || arr(rec.data.remaining);
  if (remaining.length) throw new Stop(`${id} still lists remaining work. Queue each item with "fmap task add", then pass --no-remaining.`);
  refuseGapsLeft(map, rec.data);
  refuseNamed(map, id);
  const empty = untraced(map);
  if (empty.length) throw new Stop(`These features have an empty manual page, and no open task traces them: ${empty.slice(0, 10).join(', ')}${empty.length > 10 ? `, and ${empty.length - 10} more` : ''}. Run fmap task add --untraced, then complete the task again.`);
  const warnings = [...refuseUntraced(map, rec.data, o), ...pathsLeft(map, rec.data)];
  const task = {
    ...rec.data,
    state: 'complete',
    completed_steps: [...arr(rec.data.completed_steps), ...arr(o.done)],
    remaining: [],
    evidence: [...new Set([...arr(rec.data.evidence), ...arr(o.evidence)])],
    ...(o.unseconded ? { no_second_reader: o.unseconded } : {}),
    ...(o.noPaths ? { no_paths: o.noPaths } : {}),
    updated_at: now(),
  };
  put(map, 'exploration-task', task);
  return { task, warnings };
}

const VERDICTS = ['holds', 'corrected', 'doubtful'];
const SETTLES = ['review', 'verify', 'reinvestigate'];

function giveVerdict(map, id, record, verdict, note) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'exploration-task') throw new Stop(`No task has the id "${id}".`);
  if (!map.byId.has(record)) throw new Stop(`No record has the id "${record}".`);
  const feature = tracedFeature(map, rec.data);
  if (!feature) throw new Stop(`${id} does not trace a feature, and only such a task takes verdicts.`);
  if (!recordsOf(map, feature.id).includes(record)) throw new Stop(`${record} is not ${feature.id}, or one of its workflows, rules, or outcomes, so a verdict on it says nothing about this trace.`);
  if (!VERDICTS.includes(verdict)) throw new Stop('A verdict is holds, corrected, or doubtful.');
  if (typeof note !== 'string' || !note.trim()) throw new Stop('--note says the case tried, and the code that settles it.');
  const { target } = rec.data;
  const settling = [record, target, ...store.workflowsOf(map, target)];
  if (verdict === 'doubtful' && !tasks(map).some((t) => t.state !== 'complete' && SETTLES.includes(t.work) && settling.includes(t.target))) {
    throw new Stop(`A doubtful verdict needs an open task that will settle it. Run fmap task add --target ${record} --work <review, verify, or reinvestigate> --objective "<the doubt>", then give the verdict again.`);
  }
  put(map, 'exploration-task', { ...rec.data, verdicts: [...arr(rec.data.verdicts).filter((v) => v.record !== record), { record, verdict, note, words: wordsOf(map, record), read_at: now() }], updated_at: now() });
}

// Completes an open task whose work was done outside a run, such as while answering a question.
function closeTask(map, id, o) {
  const rec = map.byId.get(id);
  if (!rec || rec.kind !== 'exploration-task') throw new Stop(`No task has the id "${id}".`);
  if (rec.data.state === 'complete') throw new Stop(`${id} is already complete.`);
  if (!arr(o.done).length) throw new Stop('Closing a task needs --done "<what was established>".');
  const { target } = rec.data;
  if (tracedFeature(map, rec.data) && untraced(map, id).includes(target)) throw new Stop(`${id} traces ${target}, whose manual page is still empty. Trace it: claim the task with "fmap task next", and finish it with "fmap task done ${id}". When the product no longer does this, run fmap set ${target} lifecycle.status removed, then close the task again.`);
  refuseGapsLeft(map, rec.data);
  refuseNamed(map, id);
  refuseUntraced(map, rec.data, { ...o, closing: true });
  const task = {
    ...rec.data,
    state: 'complete',
    stop_reason: null,
    completed_steps: [...arr(rec.data.completed_steps), ...o.done],
    remaining: [],
    evidence: [...new Set([...arr(rec.data.evidence), ...arr(o.evidence)])],
    ...(o.noPaths ? { no_paths: o.noPaths } : {}),
    updated_at: now(),
  };
  delete task.resume_state;
  put(map, 'exploration-task', task);
  return task;
}

module.exports = { queueTraces, closeIgnored, finishTask, giveVerdict, rank, closeTask, ORDER, PAUSED, IN_PROGRESS, Stop, tasks, checkpoints, latest, score, addTask, startRun, checkpoint, nextTask, setTask };
