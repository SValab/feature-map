'use strict';
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const h = require('../harness');

const args = process.argv.slice(2);
const TASK = h.opt('--task', 'feat.order.submit');
const allowDirty = args.includes('--allow-dirty');

async function main() {
  const file = h.opt('--setup');
  if (!file) throw new Error('Launch with launch --map <map> -- --setup <settings file>, then name the same file here with --setup <settings file>.');
  const setup = JSON.parse(fs.readFileSync(file, 'utf8'));
  const stamp = `Built for ${setup.setup}, settings read on ${setup.settings_read_on}`;
  const texts = setup.settings.filter((s) => s.kind === 'value' && s.value != null);
  const lists = setup.settings.filter((s) => s.kind === 'list' && s.value != null);
  const rowsOf = (v) => (Array.isArray(v) ? v : Object.values(v).flat());
  const values = [...texts.map((s) => s.value), ...lists.flatMap((s) => [...(Array.isArray(s.value) ? [] : Object.keys(s.value)), ...rowsOf(s.value)])];

  const commit = await h.doctor({ allowDirty });
  const s = h.state();
  const dir = h.evidenceDir('setup-build');
  const page = await h.page();
  const problems = [];
  const rel = (url) => path.relative(s.manual, fileURLToPath(url)).split(path.sep).join('/');

  const queue = [h.manualUrl('index.html')];
  const seen = new Map();
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    await page.goto(url);
    const found = await page.evaluate(() => ({
      footer: (document.querySelector('footer .stamp') || { textContent: '' }).textContent.replace(/\s+/g, ' ').trim(),
      printed: [...document.querySelectorAll('.printed')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()),
      links: [...document.querySelectorAll('a[href]')].map((a) => new URL(a.getAttribute('href'), location.href).href.split('#')[0]).filter((u) => u.startsWith('file:') && u.endsWith('.html')),
    }));
    seen.set(url, found);
    if (!found.footer.includes(stamp)) problems.push(`${rel(url)}: the footer stamp "${found.footer}" does not hold "${stamp}"`);
    queue.push(...found.links);
  }

  await page.goto(h.manualUrl('index.html'));
  await page.shot(path.join(dir, '1-home.png'));
  const off = await page.evaluate(() => {
    const heading = document.getElementById('not-part-of-this-setup');
    return heading ? [...heading.nextElementSibling.nextElementSibling.querySelectorAll('li')].map((li) => li.textContent.trim()) : null;
  });
  if (!off) problems.push('the home page has no "Not part of this setup" section');

  const printed = [...seen.values()].flatMap((p) => p.printed);
  for (const v of values) if (!printed.some((t) => t.includes(v))) problems.push(`"${v}" from the settings file is printed on no page`);

  await page.goto(h.manualUrl(`tasks/${TASK}.html`));
  await page.shot(path.join(dir, '2-task.png'));
  const report = await page.evaluate(() => {
    document.querySelector('.report summary').click();
    return document.querySelector('.report .text').value;
  });
  await page.shot(path.join(dir, '3-report.png'));
  for (const line of [`Setup: ${setup.setup}`, `Settings read on: ${setup.settings_read_on}`]) if (!report.split('\n').includes(line)) problems.push(`the report lacks the line "${line}"`);
  for (const v of values.filter((x) => report.includes(x))) problems.push(`the report holds "${v}" from the settings file`);
  await page.close();

  const summary = [
    `# Setup build: ${problems.length ? 'FAILED' : 'passed'}${allowDirty ? ' (dirty build: not evidence)' : ''}`,
    `fmap commit ${commit}, fixture commit ${s.fixtureCommit}, built ${s.builtOn}`,
    `Pages opened: ${seen.size}, each with the stamp "${stamp}".`,
    `Not part of this setup: ${off ? off.join(', ') || 'none' : 'missing'}`,
    `Printed values checked: ${values.length}`,
    '## Report text', '```', report, '```',
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(`setup build check failed: ${e.message}`);
  process.exit(1);
});
