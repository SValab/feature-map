'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.procurement');
const TASK = h.opt('--task', 'feat.order.submit');
const WIDTH = Number(h.opt('--width', 1280));
const MANUAL = h.opt('--manual', null);
const allowDirty = args.includes('--allow-dirty');
const SIDE_LIST_SHOWN_FROM = 52 * 16;
const EDGES = 2 * 1.5 * 16;

const manual = MANUAL ? path.resolve(MANUAL) : h.state().manual;

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir(`wide-flowchart-${TASK}-${WIDTH}px`);
  const page = await h.page({ viewport: { width: WIDTH, height: 900 } });
  await h.openTask(page, AREA, TASK, pathToFileURL(path.join(manual, 'index.html')).href);
  const seen = await page.evaluate(() => {
    const column = document.querySelector('main.column').getBoundingClientRect().width;
    const pageWidth = document.documentElement.clientWidth;
    return {
      window: innerWidth,
      column,
      pageScrollsSideways: document.documentElement.scrollWidth > pageWidth,
      figures: [...document.querySelectorAll('figure.diagram')].filter((f) => !f.hidden).map((f) => {
        const svg = f.querySelector('svg');
        const title = svg.querySelector('title').textContent;
        const box = f.getBoundingClientRect();
        const startEl = svg.querySelector('[data-anchor="start"]');
        const start = startEl && startEl.getBoundingClientRect();
        return {
          title,
          kind: svg.querySelector('line[data-axis]') ? 'timeline' : startEl ? 'flowchart' : 'other',
          drawing: Number(svg.getAttribute('width')),
          frame: { left: Math.round(box.left), right: Math.round(box.right), width: Math.round(box.width), inner: f.clientWidth },
          scrolls: f.scrollWidth > f.clientWidth,
          scrolledTo: f.scrollLeft,
          start: startEl ? startEl.closest('[data-step]').dataset.step : null,
          startInView: start ? start.left >= Math.max(box.left, 0) && start.right <= Math.min(box.right, pageWidth) : null,
        };
      }),
    };
  });
  await page.shot(path.join(dir, 'task.png'));
  await page.close();

  const problems = [];
  if (seen.pageScrollsSideways) problems.push('the page scrolls sideways');
  const room = seen.window - EDGES;
  for (const f of seen.figures) {
    const name = `"${f.title}" (${f.kind}, ${f.drawing} wide)`;
    const widerThanColumn = f.drawing + 2 > seen.column;
    if ((f.kind === 'timeline' || !widerThanColumn) && f.frame.width > seen.column + 0.5) problems.push(`${name} has a frame ${f.frame.width} wide, wider than the ${seen.column} column`);
    if (f.kind === 'flowchart' && widerThanColumn && WIDTH >= SIDE_LIST_SHOWN_FROM && f.scrolls && f.frame.width < room - 0.5) problems.push(`${name} scrolls in a frame ${f.frame.width} wide while the window has ${room} of room`);
    if (f.frame.left < 0 || f.frame.right > seen.window) problems.push(`${name} has a frame from ${f.frame.left} to ${f.frame.right}, outside the ${seen.window} window`);
    if (f.kind === 'flowchart' && !f.startInView) problems.push(`${name} opens with its start "${f.start}" out of view`);
  }
  const summary = [
    `# Wide flowchart: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, manual ${manual}, task ${TASK}, window ${seen.window} px, column ${seen.column} px`,
    ...seen.figures.map((f) => `- "${f.title}" (${f.kind}): drawing ${f.drawing}, frame ${f.frame.left} to ${f.frame.right} (${f.frame.width}), ${f.scrolls ? `scrolls, opened at ${Math.round(f.scrolledTo)}` : 'does not scroll'}${f.start ? `, start "${f.start}" ${f.startInView ? 'in view' : 'OUT OF VIEW'}` : ''}`),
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
