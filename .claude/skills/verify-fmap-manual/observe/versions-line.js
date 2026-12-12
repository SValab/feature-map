'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const NOTE = 'Orders over 5 000 now wait for approval.';

function prepareTwoReleaseLines() {
  const { git, twoReleaseLines } = require('../../feature-map/scripts/testing/harness');
  const s = h.state();
  if (!s || s.chrome) throw new Error('prepare needs a kept data dir and no Chrome: run launch, then stop --keep-data');
  const r = { dir: s.repo, commit: (message) => (git(s.repo, 'add', '-A'), git(s.repo, 'commit', '-q', '-m', message), git(s.repo, 'rev-parse', 'HEAD')) };
  twoReleaseLines(r);
  return 'prepared: 1.0 on the default branch, 1.0.1 merged in from release/1.0; now run launch --keep-data';
}

async function walk() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('versions-line');
  const page = await h.page();
  await page.goto(h.manualUrl('index.html'));
  await page.click('a[href="versions/index.html"]');
  const listed = await page.evaluate(() => [...document.querySelectorAll('dl.versions dt a')].map((a) => a.textContent));
  await page.shot(path.join(dir, '1-versions.png'));
  await page.click('a[href="changes-since.html"]');
  const alsoIn = await page.evaluate(() => [...document.querySelectorAll('p.meta a')].map((a) => a.textContent));
  await page.shot(path.join(dir, '2-changes-since.png'));
  await page.click('p.meta a[href="release.1.0.1.html"]');
  const other = await page.evaluate(() => document.querySelector('h1')?.textContent);
  await page.shot(path.join(dir, '3-other-line.png'));
  await page.close();

  const problems = [];
  if (JSON.stringify(listed) !== JSON.stringify(['1.0'])) problems.push(`the Versions page lists ${JSON.stringify(listed)}, not only ["1.0"]`);
  if (!alsoIn.includes('1.0.1')) problems.push(`the draft's entry links ${JSON.stringify(alsoIn)}, not "Also in 1.0.1"`);
  if (other !== '1.0.1') problems.push(`"Also in 1.0.1" opened a page titled "${other}"`);
  const summary = [
    `# Versions of this line: ${problems.length ? 'FAILED' : 'passed'}`,
    ...(allowDirty ? ['Look only: run with --allow-dirty, so this is not evidence.'] : []),
    `fmap commit ${commit}`,
    `- Versions page lists: ${listed.join(', ') || 'nothing'} (1-versions.png)`,
    `- Changes since links: ${alsoIn.join(', ') || 'nothing'} (2-changes-since.png)`,
    `- "Also in" opened: ${other} (3-other-line.png)`,
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

(args.includes('--prepare') ? Promise.resolve().then(() => console.log(prepareTwoReleaseLines())) : walk()).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
