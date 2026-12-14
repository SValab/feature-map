'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { FMAP, tmp, read, edit, fmap, passes, refuses, validates, copy, F, E, claimedReaffirm, SUSPENDED, OFFERED } = require('../testing/harness');

const literally = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function running(dir, ...args) {
  const child = spawn(process.execPath, [FMAP, ...args], { cwd: dir });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
}

// Windows refuses with EBUSY to delete a file another process opened without delete sharing. Other systems delete
// an open file.
async function heldOpen(file, ms, fn) {
  if (process.platform !== 'win32') return fn();
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$h = [System.IO.File]::Open('${file}', 'Open', 'Read', 'ReadWrite'); 'held'; [Console]::In.ReadLine(); $h.Close()`]);
  const closed = new Promise((resolve) => holder.on('close', resolve));
  await new Promise((resolve) => holder.stdout.once('data', resolve));
  setTimeout(() => holder.stdin.end(), ms);
  const result = await fn();
  await closed;
  return result;
}

test('an exploration task is queued once, and one with an unknown origin or a fill task with no gaps is refused', () => {
  const dir = copy();
  const add = ['task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order'];
  assert.match(passes(dir, ...add).out, /Queued task\./);
  const again = fmap(dir, ...add);
  assert.strictEqual(again.code, 2, 'a duplicate exits 2 so a chained command stops');
  assert.match(again.out, /Nothing added/);
  const queued = fs.readdirSync(path.join(dir, '.feature-map/exploration/tasks'));
  assert.strictEqual(queued.length, 2, 'the duplicate is not queued');
  refuses(/origin: "task\.abc" is not one of/, dir, 'task', 'add', '--target', 'x', '--work', 'trace', '--objective', 'y', '--origin', 'task.abc');
  const empty = fmap(dir, 'task', 'add', '--target', 'outcome.order.rejected', '--work', 'fill', '--objective', 'Correct the message');
  assert.deepStrictEqual([empty.code, empty.out.trim()], [1, 'Nothing added. outcome.order.rejected has no gaps, and a fill task works only on the gaps it lists. To correct a record the evidence contradicts, run fmap task add --target outcome.order.rejected --work reinvestigate --objective "<what is wrong>".']);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.feature-map/exploration/tasks')), queued, 'a refused task is not queued');
});

test('an interrupted exploration task resumes where it stopped, and moves one state at a time until its remaining work is cleared', () => {
  const dir = copy();
  passes(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--scope', 'domain.procurement', '--budget', '1');
  passes(dir, 'task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order', '--scope', 'domain.procurement', '--importance', '5');
  const first = passes(dir, 'task', 'next');
  assert.match(first.out, /^Claimed task\.[\s\S]*"target": "feat\.order\.approve"/);
  const id = first.out.match(/task\.[a-z0-9-]+/)[0];
  refuses(/cannot move from "scoped" to "reconciled"/, dir, 'task', 'set', id, '--state', 'reconciled');
  passes(dir, 'task', 'set', id, '--state', 'tracing', '--done', 'Read the order service', '--remaining', 'Find the approval screen');
  passes(dir, 'checkpoint', '--note', 'stopping mid-task');

  const resumed = fmap(dir, 'task', 'next');
  assert.match(resumed.out, new RegExp(`Resuming ${literally(id)} in state "tracing"`));
  assert.match(resumed.out, /Read the order service/, 'a later session reads the progress from disk');
  assert.strictEqual(read(dir, '.feature-map/exploration/checkpoints/checkpoint.0002.json').active_task, id);

  refuses(/Moving a task to blocked needs --stop-reason\./, dir, 'task', 'set', id, '--state', 'blocked');
  passes(dir, 'task', 'set', id, '--state', 'blocked', '--stop-reason', 'No access to the admin site');
  for (const s of ['tracing', 'verifying', 'reconciled']) passes(dir, 'task', 'set', id, '--state', s);
  refuses(/still lists remaining work\. Queue each item/, dir, 'task', 'set', id, '--state', 'complete');
  passes(dir, 'task', 'set', id, '--state', 'complete', '--no-remaining');
  validates(dir);
});

test('task next claims nothing before a run starts, or once the run has spent its budget', () => {
  const dir = copy();
  refuses(/No run has started\. Run "fmap explore start" first\./, dir, 'task', 'next');
  passes(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '1');
  const id = passes(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  passes(dir, 'task', 'done', id, '--done', 'Read the job');
  passes(dir, 'task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order');
  const stopped = fmap(dir, 'task', 'next');
  assert.deepStrictEqual([stopped.code, stopped.out.trim()], [3, 'Budget exhausted: run 1 has claimed 1 of 1 tasks. Stop the run; "task done" already wrote the checkpoint.']);
});

test('task close completes a queued exploration task, and needs a note of what was established', () => {
  const dir = copy();
  refuses(/Closing a task needs --done "<what was established>"\./, dir, 'task', 'close', 'task.f0f23454');
  passes(dir, 'task', 'close', 'task.f0f23454', '--done', 'Answered while investigating a question');
  const { state, completed_steps: done } = read(dir, '.feature-map/exploration/tasks/task.f0f23454.json');
  assert.deepStrictEqual([state, done], ['complete', ['Answered while investigating a question']]);
  validates(dir);
});

test('investigate.md\'s reader report entry queues the reader\'s words as a human reinvestigate task at importance 4, and adds a second reader\'s words to it as a dated note', () => {
  const protocol = fs.readFileSync(path.join(__dirname, '..', '..', 'protocols', 'investigate.md'), 'utf8');
  const entry = protocol.split(/^## /m).find((s) => s.startsWith('Reader report'));
  assert.ok(entry, 'investigate.md has a "## Reader report" section');
  const [, add] = entry.match(/`fmap (task add --origin human --work reinvestigate [^`]+)`/) || [];
  assert.ok(add, 'the reader report entry names the task add command');
  const [, note] = entry.match(/`fmap (task set <task id> --note [^`]+)`/) || [];
  assert.ok(note, 'the reader report entry names the command that adds a note to the open task');
  const args = (command, words, id) => command.replace('<id>', 'rule.order.approval-threshold').replace('<task id>', id).replace('<reader\'s words>', words).match(/"[^"]*"|\S+/g).map((a) => a.replace(/^"|"$/g, ''));
  const words = 'The limit for large orders is 10 000, not 5 000.';
  const later = 'Orders over 10 000 still go to the manager.';
  const dir = copy();
  const r = fmap(dir, ...args(add, words));
  assert.strictEqual(r.code, 0, r.out);
  const id = r.out.match(/task\.[a-z0-9-]+/)[0];
  const second = fmap(dir, ...args(add, later));
  assert.deepStrictEqual([second.code, second.out.match(/task\.[a-z0-9-]+/)[0]], [2, id], 'the second report finds the open task');
  const before = new Date().toISOString();
  const noted = fmap(dir, ...args(note, later, id));
  const after = new Date().toISOString();
  assert.strictEqual(noted.code, 0, noted.out);
  const { target, work, origin, objective, priority, notes } = read(dir, `.feature-map/exploration/tasks/${id}.json`);
  assert.deepStrictEqual({ target, work, origin, objective, importance: priority.importance, notes: notes.map((n) => n.text) }, { target: 'rule.order.approval-threshold', work: 'reinvestigate', origin: 'human', objective: words, importance: 4, notes: [later] });
  assert.ok(before <= notes[0].added_at && notes[0].added_at <= after, `the note is dated when it was added: ${notes[0].added_at}`);
  assert.match(fmap(dir, 'task', 'list').out, new RegExp(`${literally(id)} .*: ${literally(words)}\\n  note ${notes[0].added_at.slice(0, 10)}: ${literally(later)}\\n`));
  assert.strictEqual(fmap(dir, 'validate').code, 0);
});

const section = (file, title) => fs.readFileSync(path.join(__dirname, '..', '..', 'protocols', file), 'utf8').split(/^#{2,3} /m).find((s) => s.startsWith(title));

test('Explore and Synchronize each run a handover step that names the three tests and the confidence ratings, and sync removes an unsupported handover as a correction', () => {
  const named = ['`leads_to`', '`queues_for`', '`requires`', '`sure`', '`likely`', '`doubtful`'];
  const steps = { 'explore.md': section('explore.md', 'Find handovers'), 'synchronize.md': section('synchronize.md', 'Recheck handovers') };
  assert.deepStrictEqual(Object.entries(steps).map(([file, s]) => [file, s ? named.filter((w) => !s.includes(w)) : 'no handover step']), [['explore.md', []], ['synchronize.md', []]]);
  assert.match(steps['synchronize.md'], /both directions/);
  assert.match(steps['synchronize.md'], /`map_corrected`/);
});

test('Find handovers counts a handover the same person takes up, and asks for a different person only at a setup feature every user must complete', () => {
  const step = section('explore.md', 'Find handovers');
  assert.match(step, /same person/);
  const conditions = step.split('\n').filter((l) => /counts only when/.test(l));
  assert.strictEqual(conditions.length, 1);
  assert.match(conditions[0], /^One case adds a condition to the tests: a link to a setup feature that every user must complete\b/);
  assert.match(conditions[0], /different person/);
  assert.doesNotMatch(conditions[0], /between people/);
});

test('Find handovers rules out an undo that passes nothing on and a return to the page the task started from, and leaves the rest to the tests', () => {
  const bullets = section('explore.md', 'Find handovers').split('\n').filter((l) => l.startsWith('- '));
  const cases = [
    ['- B undoes A', [/B undoes A, and B's result passes nothing on to any task/, /keeps it for a later task.*is not an undo: the tests decide/]],
    ['- A redirect or link returns the person to the page they started the task from', [/The return alone is not a handover/, /only when B then works on A's result, and another test, `queues_for` or `requires`, shows it/, /List only that test in its `tests`: the return does not meet `leads_to`/]],
  ];
  for (const [start, patterns] of cases) {
    const bullet = bullets.find((l) => l.startsWith(start));
    assert.ok(bullet, `no bullet starts "${start}"`);
    for (const p of patterns) assert.match(bullet, p);
  }
});

test('task list --state lists only the exploration tasks in that state, in_progress every claimed one, and refuses an unknown state', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '2');
  fmap(dir, 'task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  const listed = (state) => [...passes(dir, 'task', 'list', '--state', state).out.matchAll(/^(task\.\S+)  (\S+)/gm)].map(([, task, at]) => [task, at]);
  assert.deepStrictEqual(listed('in_progress'), [[id, 'scoped']]);
  passes(dir, 'task', 'set', id, '--state', 'tracing');
  assert.deepStrictEqual(listed('in_progress'), [[id, 'tracing']]);
  assert.deepStrictEqual(listed('queued').map(([, at]) => at), ['queued']);
  refuses(/"claimed" is not a task state\. Use one of: in_progress, queued, scoped, tracing, verifying, reconciled, complete, blocked, needs_review\./, dir, 'task', 'list', '--state', 'claimed');
});

test('task next claims the most important exploration task, unless an older one has waited long enough, and never one that waits for a person', () => {
  for (const [run, claimed] of [[1, 'feat.order.approve'], [20, 'feat.order.expire-stale']]) {
    const dir = copy();
    edit(dir, '.feature-map/exploration/tasks/task.f0f23454.json', (t) => void Object.assign(t, { priority: { importance: 1, uncertainty: 1, cost: 5 }, created_run: 0 }));
    passes(dir, 'explore', 'start', '--runtime', 'none: test fixture');
    edit(dir, '.feature-map/exploration/checkpoints/checkpoint.0001.json', (c) => void (c.run = run));
    passes(dir, 'task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order', '--importance', '5');
    passes(dir, 'task', 'add', '--target', 'rule.order.approval-threshold', '--work', 'review', '--objective', 'Confirm the threshold with procurement', '--importance', '5', '--cost', '1');
    const next = passes(dir, 'task', 'next').stdout;
    assert.strictEqual(JSON.parse(next.slice(next.indexOf('{'))).target, claimed, `in run ${run}`);
    assert.match(passes(dir, 'task', 'list', '--state', 'needs_review').out, /review rule\.order\.approval-threshold/);
  }
});

test('an fmap command that writes waits while another fmap command holds the lock, or while that lock\'s delete is pending', () => {
  const dir = copy();
  const preload = (file) => ({ NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, '../testing', file))}` });
  fs.writeFileSync(path.join(dir, '.feature-map/.lock'), String(process.pid));
  passes(dir, 'explore', 'start', '--runtime', 'none: test fixture', preload('lock-released-on-wait.js'));
  passes(dir, 'checkpoint', preload('lock-delete-pending.js'));
});

test('an fmap command takes over a lock left by a process that has gone, and waits out a scanner that holds a file open', async () => {
  const dir = copy();
  passes(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  const lock = path.join(dir, '.feature-map/.lock');
  fs.writeFileSync(lock, '999999');
  const rule = '.feature-map/rules/rule.supplier.active.json';
  for (const [held, args] of [
    [lock, ['checkpoint']],
    [path.join(dir, rule), ['set', 'rule.supplier.active', 'statement', 'A supplier must be active.']],
  ]) {
    const r = await heldOpen(held, 2000, () => running(dir, ...args));
    assert.strictEqual(r.code, 0, `fmap ${args[0]} waits while a scanner holds ${path.basename(held)} open: ${r.out}`);
  }
  assert.ok(!fs.existsSync(lock), 'a lock left by a process that has gone is taken over and released');
  assert.strictEqual(read(dir, rule).statement, 'A supplier must be active.', 'the held record is saved');
});

test('a new run waits until the claimed exploration task is finished or released', () => {
  const dir = copy();
  passes(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  const id = passes(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  refuses(/is scoped\. Finish it/, dir, 'explore', 'start', '--runtime', 'none: test fixture');
  passes(dir, 'task', 'set', id, '--state', 'queued');
  assert.match(passes(dir, 'explore', 'start', '--runtime', 'none: test fixture').out, /Ended run 1: 0 tasks claimed\.\nStarted run 2/);
});

test('fmap set refuses each field of an exploration task that another command changes, and names that command', () => {
  const dir = copy();
  const file = '.feature-map/exploration/tasks/task.f0f23454.json';
  const before = read(dir, file);
  const queue = 'fmap task add --target <record id> --work <work> --objective "<what to do>", which queues another task';
  const rows = [
    ['state', 'complete', 'fmap task set task.f0f23454 --state <state>'],
    ['work', 'discover', queue],
    ['target', 'feat.order.submit', queue],
    ['claimed_at', 'now', 'fmap task next, which claims a task'],
    ['verdicts+', '{}', 'fmap task verdict task.f0f23454 <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>"'],
    ['verdicts.0.record', 'x', 'fmap task verdict task.f0f23454 <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>"'],
    ['no_second_reader', 'x', 'fmap task done task.f0f23454 --no-second-reader "<why>"'],
    ['no_paths', 'x', 'fmap task done task.f0f23454 --no-paths "<why>"'],
  ];
  assert.deepStrictEqual(rows.map(([field, value]) => [field, fmap(dir, 'set', 'task.f0f23454', 'objective', 'New words', field, value).out]), rows.map(([field, , command]) => [field, `fmap set does not change the ${field.match(/^\w+/)[0]} of a task. Use ${command}.\n`]));
  assert.deepStrictEqual(read(dir, file), before);
  assert.strictEqual(fmap(dir, 'set', 'task.f0f23454', 'objective', 'New words').code, 0);
});

test('task done validates, completes, and checkpoints in one call', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '2');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.rules = ['rule.nope']));
  const refused = fmap(dir, 'task', 'done', id, '--done', 'Traced it');
  assert.strictEqual(refused.code, 1);
  assert.match(refused.out, /validation error/);
  edit(dir, F + 'feat.order.submit.json', (f) => void delete f.rules);
  const ok = fmap(dir, 'task', 'done', id, '--done', 'Traced it');
  assert.strictEqual(ok.code, 0, ok.out);
  assert.match(ok.out, /is complete\. Wrote checkpoint\.0002/);
  refuses(/is complete\. "task done" finishes a task claimed with "fmap task next"/, dir, 'task', 'done', id);
});

test('task done, close, and set split a comma list of evidence ids, and refuse an id that names no evidence record before the task changes', () => {
  for (const sub of ['done', 'close', 'set']) {
    const dir = copy();
    fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
    const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
    const file = `.feature-map/exploration/tasks/${id}.json`;
    const before = fs.readFileSync(path.join(dir, file), 'utf8');
    const unknown = fmap(dir, 'task', sub, id, '--done', 'Traced it', '--evidence', 'ev.order-service.submit,ev.nope');
    assert.deepStrictEqual([unknown.code, unknown.out.trim()], [1, 'No evidence record has the id "ev.nope". Nothing changed. Find the id with "fmap find <words>", then run the command again.'], sub);
    assert.strictEqual(fs.readFileSync(path.join(dir, file), 'utf8'), before, `${sub}: the refused task is unchanged`);
    const ok = fmap(dir, 'task', sub, id, '--done', 'Traced it', '--evidence', 'ev.order-service.submit, ev.order-tests.submit', '--evidence', 'ev.policy.order-rules');
    assert.strictEqual(ok.code, 0, `${sub}: ${ok.out}`);
    assert.deepStrictEqual(read(dir, file).evidence, ['ev.order-service.submit', 'ev.order-tests.submit', 'ev.policy.order-rules'], sub);
  }
});

test('a fill, trace, or re-investigation task cannot complete while a gap it covers remains', () => {
  for (const work of ['fill', 'trace', 'reinvestigate']) {
    const dir = copy();
    edit(dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => void delete o.message);
    fmap(dir, 'task', 'add', '--target', 'outcome.order.rejected', '--work', work, '--objective', 'Find the message', '--importance', '5');
    fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
    const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
    for (const args of [['done', id, '--done', 'Looked'], ['close', id, '--done', 'Looked']]) {
      const r = fmap(dir, 'task', ...args);
      assert.deepStrictEqual([r.code, r.out.trim()], [1, `${id} covers gaps that remain. Fill each, then complete the task again:\n- outcome.order.rejected: message: a failure needs the exact words the person sees, with each variable part in braces in domain words, or shown false when nothing on screen tells them, and not both. Run fmap set outcome.order.rejected message "<words>", or fmap set outcome.order.rejected shown false --json.`], `${work}: task ${args[0]}`);
    }
    assert.strictEqual(fmap(dir, 'set', 'outcome.order.rejected', 'message', 'Order {order reference} cannot be submitted.').code, 0);
    const done = fmap(dir, 'task', 'done', id, '--done', 'Read the message on screen');
    assert.strictEqual(done.code, 0, `${work}: ${done.out}`);
  }
});

test('fmap set keeps the sources and claims of evidence whose exploration task is complete', () => {
  const dir = copy();
  edit(dir, '.feature-map/exploration/tasks/task.f0f23454.json', (t) => Object.assign(t, { state: 'complete', evidence: ['ev.order-service.submit'] }));
  const ID = 'ev.order-service.submit';
  const before = read(dir, E + `${ID}.json`);
  const extra = JSON.stringify({ path: 'src/shared/rules.js' });
  for (const args of [['sources+', extra, '--json'], ['sources', extra, '--json', '--add'], ['claims-', 'Submitting an order'], ['commit', '2222222222222222222222222222222222222222']]) {
    const r = fmap(dir, 'set', ID, ...args);
    assert.strictEqual(r.code, 1, `${args[0]} was allowed`);
    assert.match(r.out, /task\.f0f23454, which is complete[\s\S]*supersedes/);
  }
  assert.deepStrictEqual(read(dir, E + `${ID}.json`), before);
  const claim = JSON.stringify({ record: 'feat.order.submit', claim: 'An empty order is refused.' });
  assert.strictEqual(fmap(dir, 'set', ID, 'claims+', claim, '--json').code, 0, 'a new claim from the same sources may be added');
  const line = JSON.stringify({ path: 'src/orders/order-service.js', line: 7, technical: 'a' });
  assert.strictEqual(fmap(dir, 'set', ID, 'paths+', line, '--json').code, 0, 'a line may be accounted for');
  assert.strictEqual(fmap(dir, 'set', ID, 'claims.0.claim', 'Submitting an order sets it to submitted, or to waiting for approval.').code, 0, 'a claim may be reworded');
});

test('task done refuses while evidence the task wrote has a warning, unless --force', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '1');
  fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'discover', '--objective', 'Look at the admin routes', '--importance', '5');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  edit(dir, E + 'ev.admin-routes.exposure.json', (e) => void (e.claims[0] = { ...e.claims[0], absence: true, claim: 'The admin router does not read the supplier status.' }));
  const r = fmap(dir, 'task', 'done', id, '--done', 'Read the admin routes');
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /WARNING \.feature-map\/evidence\/ev\.admin-routes\.exposure\.json: claims\[0\]\.claim/);
  assert.match(r.out, /1 warning\(s\) on evidence this task wrote\. Fix them now/);
  const forced = fmap(dir, 'task', 'done', id, '--done', 'Read the admin routes', '--force');
  assert.strictEqual(forced.code, 0, forced.out);
});

test('a reworded claim that draws a warning still stops task done', () => {
  const { dir, id, successor } = claimedReaffirm();
  fmap(dir, 'set', successor, 'claims.0.claim', 'The rule does not read the HOLDS setting.', 'method', 'Re-read the rules file.');
  const r = fmap(dir, 'task', 'done', id, '--done', 'Re-read the rules');
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /1 warning\(s\) on evidence this task wrote/);
});

test('explore start needs a way to run the product, or a reason there is none', () => {
  const dir = copy();
  const r = fmap(dir, 'explore', 'start');
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /--runtime/);
  assert.strictEqual(fmap(dir, 'explore', 'start', '--runtime', 'Local server on port 3000').code, 0);
  assert.match(JSON.stringify(read(dir, '.feature-map/exploration/checkpoints/checkpoint.0001.json')), /Runtime: Local server on port 3000/);
});

test('task done refuses a high or critical concern that was not observed running, until a verify task is blocked with a reason', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  fmap(dir, 'task', 'add', '--target', 'rule.supplier.active', '--work', 'trace', '--objective', 'Trace the active check');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void Object.assign(r, SUSPENDED));
  const refused = fmap(dir, 'task', 'done', id, '--no-remaining');
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, /rule\.supplier\.active was not observed on the running product\. Each carries a high or critical concern/);
  const v = fmap(dir, 'task', 'add', '--target', 'rule.supplier.active', '--work', 'verify', '--objective', 'Submit as a suspended supplier');
  const vid = v.out.match(/task\.[a-z0-9-]+/)[0];
  assert.strictEqual(fmap(dir, 'task', 'done', id, '--no-remaining').code, 1, 'a queued verify task is not enough');
  assert.strictEqual(fmap(dir, 'task', 'set', vid, '--state', 'blocked', '--stop-reason', 'No running instance').code, 0);
  const done = fmap(dir, 'task', 'done', id, '--no-remaining');
  assert.strictEqual(done.code, 0, done.out);
});

test('task done refuses a rule that refuses something and was read only from the code when the run named a way to run the product, until the target of the task, which uses the rule, has a blocked verify task', () => {
  const trace = (runtime, target) => {
    const dir = copy();
    fmap(dir, 'explore', 'start', '--runtime', runtime);
    fmap(dir, 'task', 'add', '--target', target, '--work', 'reinvestigate', '--objective', 'Read the feature again', '--importance', '5', '--cost', '1');
    const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
    edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void (r.name = 'Supplier must be active to order'));
    return { dir, id, done: fmap(dir, 'task', 'done', id, '--no-remaining') };
  };
  assert.strictEqual(trace('none: test fixture', 'feat.order.submit').done.code, 0, 'with no runtime, a rule with no serious concern may rest on the code');
  const rows = [
    ['feat.order.submit', 'feat.supplier.suspend', 1, 'another feature that uses the rule'],
    ['feat.order.submit', 'feat.order.submit', 0, 'the traced feature, which uses the rule through its workflow'],
    ['feat.supplier.suspend', 'feat.supplier.suspend', 0, 'the traced feature, which uses the rule directly'],
  ];
  for (const [traced, verified, code, why] of rows) {
    const { dir, id, done: refused } = trace('Local server on port 3000', traced);
    assert.strictEqual(refused.code, 1, refused.out);
    assert.match(refused.out, new RegExp(`rule\\.supplier\\.active was not observed on the running product\\. This run can run the product with Local server on port 3000, so each rule that limits or refuses something, and each failure, needs evidence from it\\. Prove it with the runtime you named at "explore start"\\. If the product cannot run now, or its data cannot reach them, run "fmap task add --work verify --target ${traced.replace(/\./g, '\\.')} --objective '<the rules and outcomes to observe>'", then "fmap task set <new task id> --state blocked --stop-reason '<why the product cannot show them now>'"\\.`));
    const vid = fmap(dir, 'task', 'add', '--target', verified, '--work', 'verify', '--objective', 'Order as an inactive supplier').out.match(/task\.[a-z0-9-]+/)[0];
    fmap(dir, 'task', 'set', vid, '--state', 'blocked', '--stop-reason', 'The server cannot reach the directory');
    const done = fmap(dir, 'task', 'done', id, '--no-remaining');
    assert.strictEqual(done.code, code, `a blocked verify task on ${why}: ${done.out}`);
  }
});

const claimedRuns = new Map();
function claimedRun(runtime) {
  if (!claimedRuns.has(runtime)) {
    const from = copy();
    passes(from, 'explore', 'start', '--runtime', runtime);
    passes(from, 'task', 'add', '--target', 'feat.order.submit', '--work', 'reinvestigate', '--objective', 'Read the feature again', '--importance', '5', '--cost', '1');
    claimedRuns.set(runtime, { from, id: passes(from, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0] });
  }
  const { from, id } = claimedRuns.get(runtime);
  const dir = tmp();
  fs.cpSync(from, dir, { recursive: true, preserveTimestamps: true });
  return { dir, id };
}

test('task done refuses a failure not seen on a product that can run, and a high or critical concern not seen at all, and leaves a calculation to the code', () => {
  const CALCULATION = 'rules/rule.order.approval-threshold.json';
  const REFUSED = 'outcomes/outcome.order.rejected.json';
  const SERVER = 'Local server on port 3000';
  const calculates = (dir, more) => edit(dir, `.feature-map/${CALCULATION}`, (r) => void Object.assign(r, { enforcement: 'not_applicable' }, more));
  const reworded = (dir, file) => edit(dir, `.feature-map/${file}`, (o) => void (o.summary = 'The order stays as it was.'));
  const rows = [
    ['a calculation', SERVER, (dir) => calculates(dir), null],
    ['a calculation with a serious concern', SERVER, (dir) => calculates(dir, SUSPENDED), 'rule.order.approval-threshold'],
    ['a high concern on a rule when the product cannot run', 'none: test fixture', (dir) => calculates(dir, { ...SUSPENDED, severity: 'high' }), 'rule.order.approval-threshold'],
    ['a medium concern on a rule when the product cannot run', 'none: test fixture', (dir) => calculates(dir, { ...SUSPENDED, severity: 'medium' }), null],
    ['a high concern on a feature', SERVER, (dir) => edit(dir, F + 'feat.order.submit.json', (f) => void (f.observations = [{ ...OFFERED, severity: 'high' }])), 'feat.order.submit'],
    ['a failure nobody ran', SERVER, (dir) => reworded(dir, REFUSED), 'outcome.order.rejected'],
    ['a failure when the product cannot run', 'none: test fixture', (dir) => reworded(dir, REFUSED), null],
    ['a success nobody ran', SERVER, (dir) => reworded(dir, 'outcomes/outcome.order.submitted.json'), null],
    ['a failure a run showed', SERVER, (dir) => {
      reworded(dir, REFUSED);
      edit(dir, `${E}ev.order-service.run-threshold.json`, (e) => void e.claims.push({ record: 'outcome.order.rejected', claim: 'An order from a suspended supplier was refused.' }));
    }, null],
    ['a failure the task removed', SERVER, (dir) => {
      const gone = { ...read(dir, `.feature-map/${REFUSED}`), id: 'outcome.order.lapsed', name: 'Order lapsed', lifecycle: { status: 'removed' } };
      fs.writeFileSync(path.join(dir, '.feature-map/outcomes/outcome.order.lapsed.json'), JSON.stringify(gone, null, 2));
    }, null],
    ['a failure with a blocked verify task on its feature', SERVER, (dir) => {
      reworded(dir, REFUSED);
      const vid = fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'verify', '--objective', 'Order as a suspended supplier').out.match(/task\.[a-z0-9-]+/)[0];
      fmap(dir, 'task', 'set', vid, '--state', 'blocked', '--stop-reason', 'No suspended supplier in the test data');
    }, null],
  ];
  for (const [name, runtime, change, unseen] of rows) {
    const { dir, id } = claimedRun(runtime);
    change(dir);
    const done = fmap(dir, 'task', 'done', id, '--no-remaining');
    const refused = (done.out.match(/^(?:ERROR:? )?(.*) (?:was|were) not observed on the running product/m) || [])[1];
    assert.deepStrictEqual([done.code, refused || null], [unseen ? 1 : 0, unseen], `${name}: ${done.out}`);
  }
});
