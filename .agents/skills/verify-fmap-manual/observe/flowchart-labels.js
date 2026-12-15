'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const TASK = h.opt('--task', 'feat.supplier.approve');
const allowDirty = args.includes('--allow-dirty');

const look = () => {
  const rect = (e) => e.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return [...document.querySelectorAll('figure.diagram')].map((figure, i) => {
    const wasHidden = figure.hidden;
    figure.hidden = false;
    const boxes = [...figure.querySelectorAll('g[data-step]')].map((g) => ({ id: g.dataset.step, r: rect(g.querySelector('rect, polygon')) }));
    const labels = [...figure.querySelectorAll('g[data-link]')].filter((g) => g.querySelector('text')).map((g) => ({ link: g.dataset.link, text: g.textContent.trim(), r: rect(g.querySelector('rect')) }));
    const onBoxes = labels.flatMap((l) => boxes.filter((b) => hit(l.r, b.r)).map((b) => `label "${l.text}" of ${l.link} on box ${b.id}`));
    figure.hidden = wasHidden;
    return { figure: i + 1, route: figure.dataset.route || 'full', labels: labels.map((l) => `${l.link}: "${l.text}"`), onBoxes };
  });
};

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('flowchart-labels');
  const page = await h.page();
  await page.goto(h.manualUrl(`tasks/${TASK}.html`));
  await page.shot(path.join(dir, 'task.png'));
  const seen = await page.evaluate(look);
  await page.close();
  const problems = seen.flatMap((d) => d.onBoxes.map((p) => `drawing ${d.figure} (${d.route}): ${p}`));
  if (!seen.some((d) => d.labels.length)) problems.push(`${TASK} shows no drawing with a condition label`);
  const summary = [
    `# Flowchart labels: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, task ${TASK}`,
    ...seen.map((d) => `- drawing ${d.figure} (${d.route}): ${d.labels.length} labels, ${d.onBoxes.length} on a box`),
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  fs.writeFileSync(path.join(dir, 'seen.json'), JSON.stringify(seen, null, 2));
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
