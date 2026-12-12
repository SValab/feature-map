'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.supplier-management');
const TASK = h.opt('--task', 'feat.supplier.suspend');
const allowDirty = args.includes('--allow-dirty');
const PANEL = 'Settings that change this task';

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir(`settings-panels-${TASK}`);
  const page = await h.page();
  await h.openTask(page, AREA, TASK);
  const headings = await page.evaluate(() => [...document.querySelectorAll('main h1, main h2, main h3, main h4')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const owner = el.id.replace(/\.settings$/, '');
      let at = el.previousElementSibling;
      let afterSteps = false;
      for (; at && at.id !== owner; at = at.previousElementSibling) afterSteps = afterSteps || at.matches('ol.steps');
      return { level: Number(el.tagName[1]), id: el.id, text: el.textContent.replace(/\s+/g, ' ').trim(), afterSteps: Boolean(at) && afterSteps };
    }));
  await page.shot(path.join(dir, 'task.png'));
  await page.close();

  const problems = [];
  const workflows = headings.filter((x) => x.text.startsWith('How it goes'));
  const panels = headings.filter((x) => x.text === PANEL);
  if (!panels.length) problems.push(`${TASK} shows no "${PANEL}" panel`);
  headings.forEach((x, i) => {
    if (i && x.level > headings[i - 1].level + 1) problems.push(`"${x.text}" (h${x.level}) follows "${headings[i - 1].text}" (h${headings[i - 1].level}), skipping a level`);
  });
  for (const panel of panels) {
    const at = headings.indexOf(panel);
    const owner = panel.id.replace(/\.settings$/, '');
    const section = headings.slice(0, at).reverse().find((x) => x.level <= 2);
    if (!section || section.id !== owner) problems.push(`the panel of ${owner} follows "${section ? section.text : 'nothing'}", not its own workflow's "How it goes"`);
    if (panel.level !== (workflows.length > 1 ? 3 : 2)) problems.push(`the panel of ${owner} is an h${panel.level} on a task with ${workflows.length} workflow${workflows.length === 1 ? '' : 's'}`);
    if (!panel.afterSteps) problems.push(`the panel of ${owner} comes before its workflow's steps`);
  }

  const summary = [
    `# Settings panels: ${problems.length ? 'FAILED' : 'passed'}${allowDirty ? ' (dirty build: not evidence)' : ''}`,
    `fmap commit ${commit}, task ${TASK}, ${workflows.length} workflow${workflows.length === 1 ? '' : 's'}`,
    '## Headings in page order',
    ...headings.map((x) => `- ${'  '.repeat(x.level - 1)}h${x.level} ${x.text}`),
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(`settings panel check failed: ${e.message}`);
  process.exit(1);
});
