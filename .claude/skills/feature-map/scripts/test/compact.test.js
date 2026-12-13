'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tmp, read, write, edit, fmap, validates, git, copy, repo, actionRepo, E, R, PROVES, THRESHOLD, FIVE_THOUSAND, THRESHOLD_FIX, syncAndCommit, released } = require('../testing/harness');
const { KINDS } = require('../lib/store');

const SOURCE = 'ev.order-service.submit';
const ACTIVE = 'rule.supplier.active';
const T = '.feature-map/exploration/tasks/';
const C = '.feature-map/exploration/checkpoints/';
const H = '.feature-map/history/';
const DRAFT = '.feature-map/drafts/draft.next.json';
const ARTIFACTS = '.feature-map/artifacts/';
const NOTHING = 'The working log holds nothing the map can do without. Nothing changed.';

const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
const stems = (dir, rel) => fs.readdirSync(path.join(dir, rel)).map((f) => f.replace(/\.json$/, '')).sort();
const revisions = (dir) => stems(dir, H);
const checkpoints = (dir) => stems(dir, C);
const after = (checkpoint) => `checkpoint.${String(Number(checkpoint.slice(-4)) + 1).padStart(4, '0')}`;
const lines = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
};
const n = (x) => x.toLocaleString('en-US');
const files = (root, mask = (text) => text) => fs.readdirSync(root, { recursive: true }).sort()
  .filter((f) => fs.statSync(path.join(root, f)).isFile()).map((f) => [f, mask(fs.readFileSync(path.join(root, f), 'utf8'))]);
const once = (build) => {
  let built = null;
  return () => (built = built || build());
};
const copied = (dir) => {
  const to = tmp();
  fs.cpSync(dir, to, { recursive: true });
  return to;
};
const liveFor = (dir, record) => [...fmap(dir, 'show', record).out.matchAll(/^ {2}(ev\.\S+) \[/gm)].map((m) => m[1]).sort();

const history = once(() => {
  const r = actionRepo();
  const run = (...args) => {
    const x = fmap(r.dir, ...args);
    assert.strictEqual(x.code, 0, x.out);
    return x.out;
  };
  const add = (target, objective, ...more) => run('task', 'add', '--target', target, '--work', 'reinvestigate', '--objective', objective, '--importance', '5', ...more).match(/task\.[a-z0-9-]+/)[0];
  const claim = (id) => assert.match(run('task', 'next'), new RegExp(`^Claimed ${id.replace('.', '\\.')}\\.`));
  const traced = (target, objective, ...evidence) => {
    const id = add(target, objective);
    claim(id);
    run('task', 'done', id, '--done', 'Traced', ...evidence.flatMap((e) => ['--evidence', e]));
    return id;
  };
  const evidence = (id, fields = {}) => write(r.dir, `${E}${id}.json`, { ...read(r.dir, `${E}${SOURCE}.json`), id, ...fields });
  const finished = (id, fields) => write(r.dir, `${T}${id}.json`, { ...read(r.dir, `${T}task.f0f23454.json`), id, dedup_key: id, state: 'complete', run: 1, ...fields });
  evidence('ev.compact.old');
  evidence('ev.compact.new', { supersedes: 'ev.compact.old' });
  evidence('ev.compact.accepted');
  evidence('ev.compact.between', { supersedes: 'ev.compact.accepted' });
  evidence('ev.compact.spare');
  evidence('ev.compact.latest', { supersedes: ['ev.compact.between', 'ev.compact.spare'] });
  evidence('ev.compact.contradicted');
  evidence('ev.compact.contradicted.new', { supersedes: 'ev.compact.contradicted' });
  evidence('ev.compact.contradicting', { contradicts: ['ev.compact.contradicted'] });
  evidence('ev.compact.edited');
  evidence('ev.compact.edited.new', { supersedes: 'ev.compact.edited' });
  evidence('ev.compact.late');
  evidence('ev.compact.listed', { artifacts: [`${ARTIFACTS}ev.compact.spare/run.txt`] });
  for (const file of ['ev.compact.old/shot.txt', 'ev.compact.spare/run.txt']) {
    fs.mkdirSync(path.dirname(path.join(r.dir, ARTIFACTS, file)), { recursive: true });
    fs.writeFileSync(path.join(r.dir, ARTIFACTS, file), 'captured\n');
  }
  const check = '0'.repeat(64);
  edit(r.dir, '.feature-map/actions/act.order.submit.json', (a) => void (a.accepted = { check, evidence: 'ev.compact.accepted', proves: { sentence: PROVES, check } }));

  syncAndCommit(r, [[`${R}${THRESHOLD}.json`, (d) => void (d.statement = FIVE_THOUSAND)]], [THRESHOLD_FIX]);
  const [held] = revisions(r.dir);
  released(r, '1.0');
  syncAndCommit(r, [[`${R}${ACTIVE}.json`, (d) => void (d.statement = 'Any approved supplier may submit orders.')]], [[ACTIVE, 'behaviour_changed', '--note', 'Approved suppliers may submit orders.']]);
  const unreleased = revisions(r.dir).find((id) => id !== held);
  const revisionTask = (id) => read(r.dir, `${H}${id}.json`).tasks[0];

  run('explore', 'start', '--runtime', 'none: test fixture');
  run('task', 'close', 'task.f0f23454', '--done', 'Answered while reading the expiry job');
  const tasks = {
    ofHeld: revisionTask(held),
    ofUnreleased: revisionTask(unreleased),
    frozen: traced('feat.order.submit', 'Trace submit', SOURCE, 'ev.compact.old'),
    spent: traced('flow.order.submit', 'Trace the flow', 'ev.compact.spare'),
    waited: traced('feat.supplier.approve', 'Trace approval'),
  };
  finished('task.judged', { work: 'fill', target: 'flow.order.submit', gaps: ['hidden_tasks'] });
  finished('task.migration', { origin: 'migration', work: 'verify', target: THRESHOLD });

  const first = run('explore', 'start', '--runtime', 'none: test fixture').match(/\((checkpoint\.\d+)\)/)[1];
  tasks.current = traced('feat.supplier.register', 'Trace registration');
  tasks.active = add('feat.supplier.suspend', 'Trace suspension');
  claim(tasks.active);
  const latest = run('checkpoint', '--note', 'Stopping mid-task').match(/^Wrote (checkpoint\.\d+)/)[1];
  run('task', 'set', tasks.active, '--state', 'queued');
  run('task', 'close', tasks.active, '--done', 'Answered while reading the suspension rules');
  tasks.blocked = add('feat.order.expire-stale', 'Trace expiry', '--blocked-by', tasks.waited);
  r.commit('map: a working log');
  return { dir: r.dir, tasks, checkpoints: { first, latest }, revisions: { held, unreleased } };
});

const before = once(() => {
  const dir = copied(history().dir);
  const evidence = (id, fields = {}) => write(dir, `${E}${id}.json`, { ...read(dir, `${E}${SOURCE}.json`), id, ...fields });
  edit(dir, `${E}ev.compact.edited.json`, (d) => void (d.method = 'Read the source again'));
  evidence('ev.compact.fresh');
  evidence('ev.compact.fresh.new', { supersedes: 'ev.compact.fresh' });
  evidence('ev.compact.late.new', { supersedes: 'ev.compact.late' });
  fs.writeFileSync(path.join(dir, ARTIFACTS, 'ev.compact.old/later.txt'), 'captured later\n');
  return dir;
});

const compacted = once(() => {
  const dir = copied(before());
  return { dir, out: fmap(dir, 'compact') };
});

test('compact removes superseded evidence, drops it from the supersedes of the evidence kept, and leaves the map valid', () => {
  const { dir, out } = compacted();
  assert.strictEqual(out.code, 0, out.out);
  assert.deepStrictEqual(['ev.compact.old', 'ev.compact.spare'].filter((id) => exists(dir, `${E}${id}.json`)), []);
  assert.deepStrictEqual(['ev.compact.new', 'ev.compact.latest'].map((id) => read(dir, `${E}${id}.json`).supersedes), [undefined, ['ev.compact.between']]);
  validates(dir);
});

test('compact keeps superseded evidence that an acceptance names or kept evidence contradicts, and the evidence that replaces it, so no old evidence turns live', () => {
  const { dir } = compacted();
  assert.deepStrictEqual(['ev.compact.accepted', 'ev.compact.between', 'ev.compact.contradicted'].filter((id) => !exists(dir, `${E}${id}.json`)), []);
  assert.deepStrictEqual(liveFor(dir, 'feat.order.submit'), liveFor(before(), 'feat.order.submit'));
});

test('compact removes only records that Git holds unchanged, and drops a removed record from a successor not yet committed', () => {
  const { dir } = compacted();
  const rows = [
    ['superseded evidence edited since the commit', 'ev.compact.edited', true],
    ['superseded evidence not yet committed', 'ev.compact.fresh', true],
    ['committed superseded evidence whose successor is not yet committed', 'ev.compact.late', false],
  ];
  assert.deepStrictEqual(rows.map(([name, id]) => [name, exists(dir, `${E}${id}.json`)]), rows.map(([name, , kept]) => [name, kept]));
  assert.strictEqual(read(dir, `${E}ev.compact.late.new.json`).supersedes, undefined);
});

test('compact removes the committed files of removed evidence, unless kept evidence lists them', () => {
  const { dir } = compacted();
  const rows = [
    ['a committed file', 'ev.compact.old/shot.txt', false],
    ['a file not yet committed', 'ev.compact.old/later.txt', true],
    ['a file that kept evidence lists', 'ev.compact.spare/run.txt', true],
  ];
  assert.deepStrictEqual(rows.map(([name, file]) => [name, exists(dir, `${ARTIFACTS}${file}`)]), rows.map(([name, , kept]) => [name, kept]));
});

test('compact removes complete tasks of earlier runs, and keeps the tasks the map still reads', () => {
  const { dir } = compacted();
  const { tasks } = history();
  const rows = [
    ['a task complete in an earlier run', tasks.spent, false],
    ['a task closed outside a run', 'task.f0f23454', false],
    ['a complete task of a revision a release holds', tasks.ofHeld, false],
    ['a complete task an unreleased revision lists', tasks.ofUnreleased, true],
    ['a task complete in the current run', tasks.current, true],
    ['a queued task', tasks.blocked, true],
    ['a complete task that lists live evidence', tasks.frozen, true],
    ['a complete task a queued task waits on', tasks.waited, true],
    ['a complete task a kept checkpoint names as active', tasks.active, true],
    ['a complete task that judges a workflow stays whole', 'task.judged', true],
    ["a migration check of a rule's exceptions", 'task.migration', true],
  ];
  assert.deepStrictEqual(rows.map(([name, id]) => [name, exists(dir, `${T}${id}.json`)]), rows.map(([name, , kept]) => [name, kept]));
});

test('fmap set still refuses to change evidence a kept complete task lists, and the task no longer lists removed evidence', () => {
  const { dir } = compacted();
  const { frozen } = history().tasks;
  const set = fmap(dir, 'set', SOURCE, 'commit', 'abc1234');
  assert.strictEqual(set.code, 1, set.out);
  assert.match(set.out, new RegExp(`^${SOURCE.replace(/\./g, '\\.')} came from ${frozen.replace('.', '\\.')}, which is complete`));
  assert.deepStrictEqual(read(dir, `${T}${frozen}.json`).evidence, [SOURCE]);
});

test('compact keeps the latest checkpoint and the first of the current run, and checkpoints after the records it rewrote', () => {
  const { dir } = compacted();
  const { first, latest } = history().checkpoints;
  assert.deepStrictEqual(checkpoints(dir), [first, latest, after(latest)]);
  assert.strictEqual(read(dir, `${C}${after(latest)}.json`).note, 'Compacted the working log');
});

test('compact run again on its committed result removes what the first run still needed, and then nothing', () => {
  const dir = copied(history().dir);
  const { first, latest } = history().checkpoints;
  const again = () => {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'map: compacted');
    return fmap(dir, 'compact');
  };
  assert.strictEqual(fmap(dir, 'compact').code, 0);
  assert.match(again().out, /^Removed 2 records \(\d+ lines\)/);
  assert.deepStrictEqual([again().out.trim(), checkpoints(dir)], [NOTHING, [first, after(latest)]]);
});

function baselineAfterRevision() {
  const r = repo();
  r.commit('map');
  syncAndCommit(r, [], []);
  const [rev] = revisions(r.dir);
  edit(r.dir, DRAFT, (d) => void (d.baseline.commit = read(r.dir, `${H}${rev}.json`).target_commit));
  r.commit('map: a later baseline');
  return { dir: r.dir, out: fmap(r.dir, 'compact') };
}

test("compact removes the revisions a release holds or the draft's baseline covers, and the next release lists the same changes", () => {
  const rows = [
    ['a revision a release holds', compacted(), [history().revisions.unreleased], '  revisions: 1, held by release 1.0'],
    ["a revision before the draft's baseline", baselineAfterRevision(), [], "  revisions: 1, from before the draft's baseline"],
  ];
  assert.deepStrictEqual(rows.map(([name, { dir, out }]) => [name, revisions(dir), out.out.split('\n').filter((l) => l.startsWith('  revisions:'))]), rows.map(([name, , kept, line]) => [name, kept, [line]]));

  const nextRelease = (dir) => {
    const at = copied(dir);
    const made = fmap(at, 'release', '2.0');
    assert.strictEqual(made.code, 0, made.out);
    const { starting_release: starting, entries, corrections } = read(at, '.feature-map/releases/release.2.0.json');
    return { starting, entries, corrections };
  };
  const next = nextRelease(before());
  assert.deepStrictEqual(next.entries.map((e) => e.record), [ACTIVE]);
  assert.deepStrictEqual(nextRelease(compacted().dir), next);
});

test('compact prints what it removed by kind and reason, what it kept and why, and the lines of JSON left', () => {
  const { dir, out } = compacted();
  const deleted = git(dir, 'diff', '--numstat', 'HEAD', '--', '.feature-map').split('\n').map((l) => l.split('\t'))
    .filter(([, , f]) => f.endsWith('.json') && !exists(dir, f)).reduce((sum, [, d]) => sum + Number(d), 0);
  const left = Object.values(KINDS).map((k) => path.join(dir, '.feature-map', k.dir)).filter((d) => fs.existsSync(d))
    .flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f))).reduce((sum, f) => sum + lines(f), 0);
  const checkpointsGone = checkpoints(before()).filter((id) => !exists(dir, `${C}${id}.json`)).length;
  assert.strictEqual(out.out, [
    `Removed ${3 + 3 + checkpointsGone + 1} records (${n(deleted)} lines) of the working log. Git keeps each one.`,
    '  evidence: 3, superseded by newer evidence',
    '  exploration tasks: 3, complete in an earlier run or outside a run',
    `  checkpoints: ${checkpointsGone}, neither the latest nor the current run's first`,
    '  revisions: 1, held by release 1.0',
    'Kept 11 records the map still needs:',
    "  evidence: 1, an action's acceptance names it",
    '  evidence: 1, kept evidence contradicts it',
    '  evidence: 1, it replaces evidence the map keeps',
    '  evidence: 2, not yet committed',
    '  exploration tasks: 1, it lists evidence the map keeps',
    '  exploration tasks: 1, a kept revision lists it',
    '  exploration tasks: 1, a kept task waits on it',
    '  exploration tasks: 1, a kept checkpoint names it as active',
    '  exploration tasks: 1, it holds the judgement that a workflow stays whole',
    "  exploration tasks: 1, it is fmap migrate's check of a rule's exceptions",
    `The map is now ${n(left)} lines of JSON.`,
    'Commit the map. To read a removed record: git log --diff-filter=D --name-only -- .feature-map',
    '',
  ].join('\n'));
});

test('compact --dry-run prints what compact would remove and keep, without the checkpoint it would write, and writes nothing', () => {
  const dir = copied(before());
  const was = files(path.join(dir, '.feature-map'));
  const dry = fmap(dir, 'compact', '--dry-run');
  const { dir: done, out } = compacted();
  const checkpointLines = lines(path.join(done, `${C}${after(history().checkpoints.latest)}.json`));
  assert.strictEqual(dry.out, out.out
    .replace(/^Removed/, 'Would remove')
    .replace(/The map is now ([\d,]+)/, (_, now) => `The map would be about ${n(Number(now.replace(/,/g, '')) - checkpointLines)}`)
    .replace(/^Commit the map\..*$/m, 'Run fmap compact without --dry-run to remove them.'));
  assert.deepStrictEqual(files(path.join(dir, '.feature-map')), was);
});

test('compact refuses while a revision is open, a task is in progress, the map has errors, or no Git commit holds the map', () => {
  const committed = () => {
    const r = repo();
    r.commit('map');
    return r;
  };
  const rows = [
    ['an open revision', () => {
      const r = committed();
      fs.writeFileSync(path.join(r.dir, 'src/change.js'), 'module.exports = 1;\n');
      r.commit('a change');
      assert.strictEqual(fmap(r.dir, 'sync').code, 0);
      return r.dir;
    }, (dir) => `Revision ${read(dir, '.feature-map/manifest.json').sync.open_revision} is open. Finish the sync with "fmap sync complete", then run fmap compact again.`],
    ['a task in progress', () => {
      const { dir } = committed();
      fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
      fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'trace', '--objective', 'Trace submit', '--importance', '5');
      assert.strictEqual(fmap(dir, 'task', 'next').code, 0);
      return dir;
    }, (dir) => `${stems(dir, T).find((id) => read(dir, `${T}${id}.json`).state === 'scoped')} is scoped. Finish it with "fmap task done", or release it with "fmap task set <id> --state queued", then run fmap compact again.`],
    ['a validation error', () => {
      const { dir } = committed();
      edit(dir, `${E}${SOURCE}.json`, (d) => void (d.supersedes = 'ev.missing'));
      return dir;
    }, () => 'The map has 1 validation error(s). Run "fmap validate" and fix them first.'],
    ['no Git commit', () => copy(), (dir) => `${dir} is not in a Git repository with a commit, so nothing would keep the records compact removes. Commit the map with git, then run fmap compact again.`],
  ];
  const results = rows.map(([name, setup, refusal]) => {
    const dir = setup();
    const was = files(path.join(dir, '.feature-map'));
    const r = fmap(dir, 'compact');
    return [[name, r.code, r.out.trim(), files(path.join(dir, '.feature-map'))], [name, 1, refusal(dir), was]];
  });
  assert.deepStrictEqual(results.map(([actual]) => actual), results.map(([, expected]) => expected));
});

test('the manual compact leaves is the manual before it, apart from the build date', () => {
  const pages = (dir, ...flags) => {
    const built = fmap(copied(dir), 'manual', '--out', path.join(tmp(), 'manual'), ...flags);
    assert.strictEqual(built.code, 0, built.out);
    return files(built.out.match(/^Wrote \d+ file\(s\) to (.+)\. Open /)[1], (text) => text.replace(/Built \d{4}-\d{2}-\d{2}|data-built="\d{4}-\d{2}-\d{2}"/g, '<built>'));
  };
  for (const flags of [[], ['--developer']]) assert.deepStrictEqual(pages(compacted().dir, ...flags), pages(before(), ...flags), flags.join(' ') || 'the reader copy');
});
