'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const old = args.includes('--old');
const HANDOVER = 'rel.supplier-approved.triggers.order-submit';
const NOTE = 'An approved supplier now passes on its account.';
const ENTRY = 'Link from Supplier approved to Submit Purchase Order';

function prepareReworded() {
  const { fmap, git, edit, syncAndCommit } = require('../../feature-map/scripts/testing/harness');
  const s = h.state();
  if (!s || s.chrome) throw new Error('prepare needs a kept data dir and no Chrome: run launch, then stop --keep-data');
  const r = { dir: s.repo, commit: (message) => (git(s.repo, 'add', '-A'), git(s.repo, 'commit', '-q', '-m', message), git(s.repo, 'rev-parse', 'HEAD')) };
  r.commit('map');
  const made = fmap(r.dir, 'release', '1.0');
  if (made.code !== 0) throw new Error(`fmap release 1.0: ${made.out}`);
  if (old) edit(r.dir, '.feature-map/releases/release.1.0.json', (d) => void delete d.reader_text[HANDOVER].carries);
  r.commit('map: release 1.0');
  syncAndCommit(r, [[`.feature-map/relationships/${HANDOVER}.json`, (d) => void (d.carries = 'The approved supplier account')]], [[HANDOVER, 'behaviour_changed', '--note', NOTE]]);
  return `prepared: release 1.0${old ? ' stored without what handovers pass on' : ''}, then only the handover's carries reworded; now run launch --keep-data`;
}

async function walk() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir(`handover-rewording${old ? '-old' : ''}`);
  const page = await h.page();
  await page.goto(h.manualUrl('index.html'));
  await page.click('a[href="versions/index.html"]');
  await page.shot(path.join(dir, '1-versions.png'));
  await page.click('a[href="changes-since.html"]');
  const seen = await page.evaluate(() => ({
    title: document.querySelector('h1')?.textContent,
    glance: [...document.querySelectorAll('ul.glance li')].map((li) => li.textContent),
    entries: [...document.querySelectorAll('section.entry, h3, h4')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
  }));
  await page.shot(path.join(dir, '2-changes-since.png'));
  await page.close();

  const listed = seen.entries.some((e) => e.includes(ENTRY) && e.includes(NOTE));
  const problems = [];
  if (seen.title !== 'Changes since 1.0') problems.push(`the draft page is titled "${seen.title}", not "Changes since 1.0"`);
  if (listed === old) problems.push(old ? `the draft lists "${ENTRY}" against a release stored without what it passes on` : `the draft does not list "${ENTRY}" with its note`);
  const summary = [
    `# Handover rewording in the draft (${old ? 'release stored without carries' : 'release stored with carries'}): ${problems.length ? 'FAILED' : 'passed'}`,
    ...(allowDirty ? ['Look only: run with --allow-dirty, so this is not evidence.'] : []),
    `fmap commit ${commit}`,
    `- ${seen.title}: ${seen.glance.join(', ')} (2-changes-since.png)`,
    ...seen.entries.map((e) => `- shows: ${e}`),
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

(args.includes('--prepare') ? Promise.resolve().then(() => console.log(prepareReworded())) : walk()).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
