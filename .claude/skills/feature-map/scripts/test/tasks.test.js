'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const frontier = require('../lib/frontier');
const { FMAP, read, edit, fmap, copy, F, E, claimedReaffirm, SUSPENDED } = require('../testing/harness');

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

test('an interrupted task resumes, duplicates and a fill task with no gaps are refused, and the budget stops the run', () => {
  const dir = copy();
  assert.strictEqual(fmap(dir, 'task', 'next').code, 1, 'no run has started');
  assert.strictEqual(fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--scope', 'domain.procurement', '--budget', '1').code, 0);
  const add = ['task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order', '--scope', 'domain.procurement', '--importance', '5'];
  assert.match(fmap(dir, ...add).out, /Queued task\./);
  const again = fmap(dir, ...add);
  assert.strictEqual(again.code, 2, 'a duplicate exits 2 so a chained command stops');
  assert.match(again.out, /Nothing added/);
  const bad = fmap(dir, 'task', 'add', '--target', 'x', '--work', 'trace', '--objective', 'y', '--origin', 'task.abc');
  assert.strictEqual(bad.code, 1);
  assert.match(bad.out, /origin: "task\.abc" is not one of/);
  const queued = fs.readdirSync(path.join(dir, '.feature-map/exploration/tasks'));
  const empty = fmap(dir, 'task', 'add', '--target', 'outcome.order.rejected', '--work', 'fill', '--objective', 'Correct the message');
  assert.deepStrictEqual([empty.code, empty.out.trim()], [1, 'Nothing added. outcome.order.rejected has no gaps, and a fill task works only on the gaps it lists. To correct a record the evidence contradicts, run fmap task add --target outcome.order.rejected --work reinvestigate --objective "<what is wrong>".']);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.feature-map/exploration/tasks')), queued, 'a fill task with no gaps is not queued');
  fmap(dir, 'task', 'add', '--target', 'rule.order.approval-threshold', '--work', 'review', '--objective', 'Confirm the threshold with procurement', '--importance', '5', '--cost', '1');
  assert.match(fmap(dir, 'task', 'list', '--state', 'needs_review').out, /review rule\.order\.approval-threshold/, 'review work waits for a person and is never claimed');

  const first = fmap(dir, 'task', 'next');
  assert.match(first.out, /Claimed task\./);
  const id = first.out.match(/task\.[a-z0-9-]+/)[0];
  assert.match(first.out, /feat\.order\.approve/, 'the more important task is claimed first');
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'reconciled').code, 1, 'states cannot be skipped');
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'tracing', '--done', 'Read the order service', '--remaining', 'Find the approval screen').code, 0);
  assert.strictEqual(fmap(dir, 'checkpoint', '--note', 'stopping mid-task').code, 0);

  // A later session knows nothing but what is on disk.
  const resumed = fmap(dir, 'task', 'next');
  assert.match(resumed.out, new RegExp(`Resuming ${literally(id)} in state "tracing"`));
  assert.match(resumed.out, /Read the order service/);
  const cp = read(dir, '.feature-map/exploration/checkpoints/checkpoint.0002.json');
  assert.strictEqual(cp.active_task, id);

  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'blocked').code, 1, 'a pause needs a reason');
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'blocked', '--stop-reason', 'No access to the admin site').code, 0);
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'tracing').code, 0);
  for (const s of ['verifying', 'reconciled']) assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', s).code, 0);
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'complete').code, 1, 'remaining work must be queued first');
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'complete', '--no-remaining').code, 0);

  const stopped = fmap(dir, 'task', 'next');
  const waiting = fmap(dir, 'task', 'list', '--state', 'queued').out.match(/task\.[a-z0-9-]+/)[0];
  assert.strictEqual(fmap(dir, 'task', 'close', waiting).code, 1, 'closing needs a note of what was established');
  assert.strictEqual(fmap(dir, 'task', 'close', waiting, '--done', 'Answered while investigating a question').code, 0);
  assert.strictEqual(stopped.code, 3);
  assert.match(stopped.out, /Budget exhausted/);
  assert.strictEqual(fmap(dir, 'validate').code, 0);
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

test('task list --state in_progress lists claimed tasks, and an unknown state is refused', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture', '--budget', '2');
  fmap(dir, 'task', 'add', '--target', 'feat.order.approve', '--work', 'discover', '--objective', 'Find who approves a waiting order');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  assert.match(fmap(dir, 'task', 'list', '--state', 'in_progress').out, new RegExp(`${id}  scoped`));
  fmap(dir, 'task', 'set', id, '--state', 'tracing');
  assert.match(fmap(dir, 'task', 'list', '--state', 'in_progress').out, new RegExp(`${id}  tracing`));
  const bad = fmap(dir, 'task', 'list', '--state', 'claimed');
  assert.strictEqual(bad.code, 1);
  assert.match(bad.out, /"claimed" is not a task state\. Use one of: in_progress, queued, scoped, tracing, verifying, reconciled, complete, blocked, needs_review\./);
});

test('a task that waits long enough outranks a newer, more important one', () => {
  const old = { priority: { importance: 1, uncertainty: 1, cost: 5 }, created_run: 0 };
  const fresh = { priority: { importance: 5, uncertainty: 5, cost: 1 }, created_run: 20 };
  assert.ok(frontier.score(fresh, 20) > frontier.score({ ...old, created_run: 20 }, 20));
  assert.ok(frontier.score(old, 20) > frontier.score(fresh, 20));
});

test('fmap commands take turns on one map, wait out a scanner that holds a file open, and a new run waits for a claimed task', async () => {
  const dir = copy();
  const lock = path.join(dir, '.feature-map/.lock');
  fs.writeFileSync(lock, String(process.pid));
  const started = Date.now();
  const waiting = running(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  setTimeout(() => fs.rmSync(lock), 600);
  const waited = await waiting;
  assert.strictEqual(waited.code, 0, `fmap explore start failed after ${Date.now() - started} ms: ${waited.out}`);
  assert.ok(Date.now() - started >= 500, 'the command waited for the lock');
  const pending = fmap(dir, 'checkpoint', { NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, '../testing/lock-delete-pending.js'))}` });
  assert.strictEqual(pending.code, 0, `fmap checkpoint waits while the last lock's delete is pending: ${pending.out}`);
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

  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  const refused = fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  assert.strictEqual(refused.code, 1);
  assert.match(refused.out, /is scoped\. Finish it/);
  assert.strictEqual(fmap(dir, 'task', 'set', id, '--state', 'queued').code, 0);
  assert.match(fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture').out, /Ended run 1: 0 tasks claimed\.\nStarted run 2/);
});

test('fmap set refuses each field of a task that another command changes, and names that command', () => {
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
  assert.strictEqual(fmap(dir, 'task', 'done', id).code, 1, 'a complete task cannot be finished again');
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

test('fmap set keeps the sources and claims of evidence whose task is complete', () => {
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

test('a run that can run the product proves each failure and each serious concern on it, and leaves a calculation to the code', () => {
  const CALCULATION = 'rules/rule.order.approval-threshold.json';
  const REFUSED = 'outcomes/outcome.order.rejected.json';
  const SERVER = 'Local server on port 3000';
  const calculates = (dir, more) => edit(dir, `.feature-map/${CALCULATION}`, (r) => void Object.assign(r, { enforcement: 'not_applicable' }, more));
  const reworded = (dir, file) => edit(dir, `.feature-map/${file}`, (o) => void (o.summary = 'The order stays as it was.'));
  const rows = [
    ['a calculation', SERVER, (dir) => calculates(dir), null],
    ['a calculation with a serious concern', SERVER, (dir) => calculates(dir, SUSPENDED), 'rule.order.approval-threshold'],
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
    const dir = copy();
    fmap(dir, 'explore', 'start', '--runtime', runtime);
    fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'reinvestigate', '--objective', 'Read the feature again', '--importance', '5', '--cost', '1');
    const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
    change(dir);
    const done = fmap(dir, 'task', 'done', id, '--no-remaining');
    const refused = (done.out.match(/^(?:ERROR:? )?(.*) (?:was|were) not observed on the running product/m) || [])[1];
    assert.deepStrictEqual([done.code, refused || null], [unseen ? 1 : 0, unseen], `${name}: ${done.out}`);
  }
});
