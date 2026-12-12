'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { APP, read, write, edit, fmap, git, repo, F, R, THRESHOLD, FIVE_THOUSAND, openSync, classify, syncAndCommit, twoReleaseLines, writeComponent } = require('../testing/harness');
const { SCHEMA_VERSION } = require('../lib/store');

const DRAFT = '.feature-map/drafts/draft.next.json';
const ACTIVE = 'rule.supplier.active';

const restate = (statement) => [R + THRESHOLD + '.json', (d) => void (d.statement = statement)];
const nameless = (statement) => ({ summary: null, statements: [statement], messages: [] });
const text = (statement, name = 'Large orders need approval') => ({ name, ...nameless(statement) });

test('a release lands only on the synced commit, and freezes the draft with the reader text of every record', () => {
  const r = repo();
  writeComponent(r.dir, 'orders', 'store');
  r.commit('map');
  const original = read(r.dir, R + THRESHOLD + '.json').statement;
  syncAndCommit(r, [restate(FIVE_THOUSAND)], [[THRESHOLD, 'rule_changed', '--note', 'Orders over 5 000 now wait for approval.']]);
  const source = read(r.dir, '.feature-map/manifest.json').sync.last_synchronized_commit;
  fs.writeFileSync(path.join(r.dir, 'src/later.js'), 'module.exports = 2;\n');
  const later = r.commit('a change the map has not seen');

  const refused = fmap(r.dir, 'release', '1.0');
  assert.strictEqual(refused.code, 1, refused.out);
  assert.match(refused.out, new RegExp(`sync to ${later.slice(0, 7)} first`));
  assert.ok(!fs.existsSync(path.join(r.dir, '.feature-map/releases')), 'nothing was released');

  git(r.dir, 'reset', '-q', '--hard', 'HEAD~1');
  const mapCommit = git(r.dir, 'rev-parse', 'HEAD');
  const made = fmap(r.dir, 'release', '1.0');
  assert.strictEqual(made.code, 0, made.out);
  const { entries, corrections, reader_text: readerText, created_at: createdAt, ...pinned } = read(r.dir, '.feature-map/releases/release.1.0.json');
  assert.deepStrictEqual(pinned, {
    schema_version: SCHEMA_VERSION,
    id: 'release.1.0',
    kind: 'release',
    label: '1.0',
    source_commit: source,
    map_commit: mapCommit,
    source_commit_date: git(r.dir, 'show', '-s', '--format=%cI', source),
    starting_release: null,
  });
  assert.match(createdAt, /^\d{4}-\d{2}-\d{2}T/);
  const [{ note_fingerprint: fingerprint, ...entry }] = entries;
  assert.match(fingerprint, /^[0-9a-f]{40}$/);
  assert.deepStrictEqual([entry, ...entries.slice(1)], [{
    record: THRESHOLD, kind: 'rule', note: 'Orders over 5 000 now wait for approval.', before: nameless(original), after: text(FIVE_THOUSAND), roles: ['supplier'],
  }]);
  assert.deepStrictEqual(corrections, []);
  const shown = ['capabilities', 'domains', 'features', 'outcomes', 'relationships', 'rules', 'workflows']
    .flatMap((d) => fs.readdirSync(path.join(APP, '.feature-map', d)).map((f) => f.replace(/\.json$/, '')));
  assert.deepStrictEqual(Object.keys(readerText).sort(), shown.sort());
  assert.deepStrictEqual([readerText[THRESHOLD], readerText['feat.order.submit'].summary], [text(FIVE_THOUSAND), 'A supplier submits an order. Large orders wait for approval.']);
  const draft = read(r.dir, DRAFT);
  assert.deepStrictEqual([draft.starting_release, draft.entries, draft.corrections, 'baseline' in draft], ['release.1.0', [], [], true]);
});

test('without a label, release suggests the branch name when it matches the release-branch pattern, else a tag at the synced commit', () => {
  const r = repo();
  r.commit('map');
  const source = read(r.dir, '.feature-map/manifest.json').sync.last_synchronized_commit;
  const cases = [
    ['a branch on the default pattern', () => git(r.dir, 'checkout', '-q', '-b', 'release/2.1'), 'release/2.1'],
    ['a tag, off the pattern', () => {
      git(r.dir, 'checkout', '-q', '-b', 'topic');
      git(r.dir, 'tag', 'v2.1.0', source);
    }, 'v2.1.0'],
    ['a branch on the manifest\'s pattern', () => {
      edit(r.dir, '.feature-map/manifest.json', (m) => void (m.release_branches = 'Supply_V*'));
      r.commit('map: release branches');
      git(r.dir, 'checkout', '-q', '-b', 'Supply_V3-1-0R0');
    }, 'Supply_V3-1-0R0'],
  ];
  for (const [name, setup, suggested] of cases) {
    setup();
    const s = fmap(r.dir, 'release');
    assert.deepStrictEqual([s.code, s.out.trim()], [1, `Name the release. Suggested: fmap release ${suggested}`], name);
  }
  assert.ok(!fs.existsSync(path.join(r.dir, '.feature-map/releases')), 'a suggestion releases nothing');
});

test('the draft lists behaviour changes only, keeps corrections apart, and drops a change undone since the release', () => {
  const r = repo();
  r.commit('map');
  const active = read(r.dir, R + ACTIVE + '.json').statement;
  const procurement = read(r.dir, '.feature-map/domains/domain.procurement.json').summary;
  const handover = (id, from, to, carries, summary) => {
    write(r.dir, `.feature-map/relationships/${id}.json`, { ...read(r.dir, '.feature-map/relationships/rel.supplier-approved.triggers.order-submit.json'), id, from, to, carries, summary });
    return { from, to, carries, summary, statements: [], messages: [] };
  };
  const ADDED = 'rel.order-submitted.triggers.order-expire-stale';
  const FOUND = 'rel.supplier-approved.triggers.supplier-suspend';
  let found;
  syncAndCommit(r, [
    restate(FIVE_THOUSAND),
    [F + 'feat.order.submit.json', (d) => void (d.summary = 'A supplier sends an order.')],
    ['.feature-map/domains/domain.procurement.json', (d) => void (d.summary = 'Buying goods from suppliers.')],
    [R + ACTIVE + '.json', (d) => void (d.statement = 'Any supplier may submit orders.')],
    () => handover(ADDED, 'outcome.order.submitted', 'feat.order.expire-stale', 'The submitted order', 'A submitted order is expired when nobody touches it for a month.'),
    () => void (found = handover(FOUND, 'outcome.supplier.approved', 'feat.supplier.suspend', 'The approved supplier', 'Staff can suspend a supplier once it is approved.')),
  ], [
    [THRESHOLD, 'rule_changed', '--note', 'Orders over 5 000 now wait for approval.'],
    ['feat.order.submit', 'implementation_only'],
    ['domain.procurement', 'map_corrected', '--note', 'The area covers buying goods.'],
    [ACTIVE, 'behaviour_changed', '--note', 'Any supplier may submit orders.'],
    [ADDED, 'feature_added', '--note', 'A submitted order now expires after a month untouched.'],
    [FOUND, 'map_corrected', '--note', 'Staff suspend only approved suppliers.'],
  ]);
  syncAndCommit(r, [[R + ACTIVE + '.json', (d) => void (d.statement = active)]], [[ACTIVE, 'behaviour_changed', '--note', 'Only active suppliers submit orders again.']]);

  const draft = read(r.dir, DRAFT);
  assert.deepStrictEqual(draft.entries.map((e) => e.record), [ADDED, THRESHOLD]);
  assert.deepStrictEqual(draft.corrections, [{
    record: 'domain.procurement', kind: 'domain', note: 'The area covers buying goods.',
    before: { summary: procurement, statements: [], messages: [] }, after: { name: 'Procurement', summary: 'Buying goods from suppliers.', statements: [], messages: [] },
  }, {
    record: FOUND, kind: 'relationship', note: 'Staff suspend only approved suppliers.', before: null, after: found,
  }]);
});

test('the draft lists a handover whose words for what it passes on changed, unless the text it starts from was stored without them', () => {
  const r = repo();
  r.commit('map');
  const APPROVED = 'rel.supplier-approved.triggers.order-submit';
  const reword = (carries) => [`.feature-map/relationships/${APPROVED}.json`, (d) => void (d.carries = carries)];
  const release = (label, storedBeforeHandoversKeptIt) => {
    assert.strictEqual(fmap(r.dir, 'release', label).code, 0);
    if (storedBeforeHandoversKeptIt) edit(r.dir, `.feature-map/releases/release.${label}.json`, (d) => void delete d.reader_text[APPROVED].carries);
    r.commit(`map: release ${label}`);
  };
  for (const [name, stored, carries, listed] of [
    ['against a release stored without what handovers pass on', ['1.0', true], 'The supplier, now approved', []],
    ['against a release that stored it', ['1.1', false], 'The approved supplier account', [APPROVED]],
  ]) {
    release(...stored);
    syncAndCommit(r, [reword(carries)], [[APPROVED, 'behaviour_changed', '--note', 'An approved supplier now passes on its account.']]);
    assert.deepStrictEqual(read(r.dir, DRAFT).entries.map((e) => e.record), listed, name);
  }
});

test('a record added since the release stays in the draft as new at the next sync', () => {
  const r = repo();
  r.commit('map');
  const cancel = 'rule.order.cancel-window';
  const window = 'A supplier may cancel an order within one day of submitting it.';
  openSync(r);
  fs.writeFileSync(path.join(r.dir, R + cancel + '.json'), JSON.stringify({ ...read(r.dir, R + ACTIVE + '.json'), id: cancel, name: 'Orders can be cancelled for a day', statement: window, knowledge: { coverage: 'partial', assessment: 'discovered' } }));
  classify(r, cancel, 'feature_added', '--note', 'Suppliers can cancel an order for one day.');
  assert.strictEqual(fmap(r.dir, 'sync', 'complete').code, 0);
  r.commit('map: synced');
  syncAndCommit(r, [], []);

  assert.deepStrictEqual(read(r.dir, DRAFT).entries.map((e) => [e.record, e.before, e.after]), [[cancel, null, text(window, 'Orders can be cancelled for a day')]]);
});

test('sync finish refuses while a draft entry has no note, or a note written for an earlier version of it', () => {
  const r = repo();
  r.commit('map');
  openSync(r, [restate(FIVE_THOUSAND)]);
  classify(r, THRESHOLD, 'rule_changed');
  const missing = fmap(r.dir, 'sync', 'finish');
  assert.strictEqual(missing.code, 1, missing.out);
  assert.match(missing.out, /draft\.next: rule\.order\.approval-threshold has no note for readers\. Run: fmap release note rule\.order\.approval-threshold "<what changed, in the reader's words>"$/m);
  classify(r, THRESHOLD, 'rule_changed', '--note', 'Orders over 5 000 now wait for approval.');
  const noted = fmap(r.dir, 'sync', 'finish');
  assert.strictEqual(noted.code, 0, noted.out);
  r.commit('map: synced');

  openSync(r, [restate('An order of more than 2 000 needs approval.')]);
  classify(r, THRESHOLD, 'rule_changed');
  const stale = fmap(r.dir, 'sync', 'finish');
  assert.strictEqual(stale.code, 1, stale.out);
  assert.match(stale.out, /draft\.next: the note on rule\.order\.approval-threshold was written for an earlier version of it\. Run: fmap release note rule\.order\.approval-threshold "<what changed, in the reader's words>"$/m);
  const note = fmap(r.dir, 'release', 'note', THRESHOLD, 'Orders over 2 000 now wait for approval.');
  assert.strictEqual(note.code, 0, note.out);
  const current = fmap(r.dir, 'sync', 'finish');
  assert.strictEqual(current.code, 0, current.out);
});

test('a fix merged from another release line is marked as also in that line\'s release', () => {
  const r = repo();
  const register = 'A company applies to become a supplier, and staff approve it.';
  twoReleaseLines(r, [[F + 'feat.supplier.register.json', (d) => void (d.summary = register)]], [
    ['feat.supplier.register', 'behaviour_changed', '--note', 'Staff now approve each application.'],
  ]);

  const draft = read(r.dir, DRAFT);
  assert.deepStrictEqual([draft.starting_release, draft.entries.map((e) => [e.record, e.also_in])], ['release.1.0', [['feat.supplier.register', undefined], [THRESHOLD, ['release.1.0.1']]]]);
});
