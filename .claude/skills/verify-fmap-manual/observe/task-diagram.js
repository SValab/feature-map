'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.procurement');
const TASK = h.opt('--task', 'feat.order.submit');
const allowDirty = args.includes('--allow-dirty');

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('task-diagram');
  const page = await h.page();
  await h.openTask(page, AREA, TASK);
  const seen = await page.evaluate(() => [...document.querySelectorAll('figure.diagram svg')].map((svg) => {
    const box = svg.getBoundingClientRect();
    return { viewBox: svg.getAttribute('viewBox'), width: box.width, height: box.height, shapes: svg.querySelectorAll('rect, polygon').length };
  }));
  await page.shot(path.join(dir, 'task.png'));
  await page.close();
  const problems = [];
  if (!seen.length) problems.push(`${TASK} shows no diagram`);
  for (const [i, d] of seen.entries()) {
    if (!d.viewBox || d.viewBox.split(' ').map(Number).some((n) => !Number.isFinite(n))) problems.push(`diagram ${i + 1} has viewBox "${d.viewBox}"`);
    if (!(d.height > 0)) problems.push(`diagram ${i + 1} renders ${d.height}px tall`);
  }
  const summary = [
    `# Task diagram: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, task ${TASK}`,
    ...seen.map((d, i) => `- diagram ${i + 1}: viewBox "${d.viewBox}", ${d.width}x${d.height}px, ${d.shapes} shapes`),
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
