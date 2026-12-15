'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.supplier-management');
const TASK = h.opt('--task', 'feat.supplier.suspend');
const WIDTH = Number(h.opt('--width', 0));
const allowDirty = args.includes('--allow-dirty');

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir(`timeline-band${WIDTH ? `-${WIDTH}px` : ''}`);
  const page = await h.page(WIDTH ? { viewport: { width: WIDTH, height: 900 } } : {});
  await h.openTask(page, AREA, TASK);
  const seen = await page.evaluate(() => [...document.querySelectorAll('figure.diagram svg')].filter((svg) => svg.querySelector('line[data-axis]')).map((svg) => {
    const rect = (el) => el.getBoundingClientRect();
    const crosses = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const pickedDay = [...svg.querySelectorAll('g[data-entry]')]
      .map((g) => [g.querySelector('text:not([data-day])').textContent, [...g.querySelectorAll('text[data-day] tspan')].map((line) => line.textContent).join(' ')])
      .filter(([, day]) => day.startsWith('On the day the setting'))
      .map(([n, day]) => [n, (day.match(/, then (every (?:day|\d+ days))/) || [])[1]].filter(Boolean).join(' '));
    const figure = svg.closest('figure');
    const inView = (r) => r.left >= Math.max(0, rect(figure).left) && r.right <= Math.min(window.innerWidth, rect(figure).right);
    return {
      title: svg.querySelector('title').textContent,
      widths: { window: window.innerWidth, drawing: rect(svg).width, figure: figure.clientWidth, scroll: figure.scrollWidth, scrolledTo: figure.scrollLeft },
      axes: [...svg.querySelectorAll('line[data-axis]')].map((axis) => {
        const anchor = axis.getAttribute('data-axis');
        const tick = svg.querySelector(`line[data-anchor="${anchor}"]`);
        const band = svg.querySelector(`g[data-band="${anchor}"]`);
        const label = band && band.querySelector('text');
        const marks = band ? [...band.querySelectorAll('circle')].map((circle) => {
          const number = circle.nextElementSibling;
          const after = number && number.nextElementSibling;
          return { circle, number, note: after && after.tagName === 'text' ? after : null };
        }) : [];
        const notes = marks.filter((m) => m.note).map((m) => m.note);
        return {
          anchor,
          anchorMarked: Boolean(tick),
          anchorInView: Boolean(tick) && inView(rect(tick)),
          axisHeight: rect(axis).height,
          label: label ? label.textContent : null,
          numbers: marks.map((m) => [m.number && m.number.tagName === 'text' ? m.number.textContent : '(hollow)', m.note && m.note.textContent].filter(Boolean).join(' ')),
          below: marks.every((m) => rect(m.circle).top > rect(axis).bottom),
          clearOfLabel: marks.every((m) => !crosses(rect(m.circle), rect(label))),
          notesClear: notes.every((n) => !crosses(rect(n), rect(label)) && marks.every((m) => !crosses(rect(n), rect(m.circle)))),
        };
      }),
      pickedDay,
    };
  }));
  await page.shot(path.join(dir, 'task.png'));
  await page.close();
  const problems = [];
  if (!seen.length) problems.push(`${TASK} shows no timeline`);
  for (const t of seen) {
    if (!WIDTH && t.widths.scroll > t.widths.figure) problems.push(`${t.title}: the drawing is ${t.widths.drawing} px wide and scrolls sideways in a ${t.widths.figure} px figure`);
    if (!WIDTH && t.widths.scrolledTo) problems.push(`${t.title}: the figure opens scrolled ${t.widths.scrolledTo} px sideways`);
    for (const a of t.axes) {
      if (!a.anchorMarked) problems.push(`${t.title}: the axis for the ${a.anchor} has no anchor mark`);
      else if (!a.anchorInView) problems.push(`${t.title}: the anchor tick for the ${a.anchor} is out of view on load`);
      if (a.label !== null && a.label !== 'Day set by a setting') problems.push(`${t.title}: the band for the ${a.anchor} is labelled "${a.label}"`);
      if (!a.below) problems.push(`${t.title}: a band mark for the ${a.anchor} sits on or above the axis`);
      if (!a.clearOfLabel) problems.push(`${t.title}: a band mark for the ${a.anchor} covers the band label`);
      if (!a.notesClear) problems.push(`${t.title}: a repeat note in the band for the ${a.anchor} covers a mark or the band label`);
    }
    const numbers = t.axes.flatMap((a) => a.numbers);
    if (numbers.join(',') !== t.pickedDay.join(',')) problems.push(`${t.title}: the band shows marks ${numbers.join(',')}, the list has days set by a setting on entries ${t.pickedDay.join(',')}`);
  }
  const summary = [
    `# Timeline band: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, task ${TASK}, window ${WIDTH ? `${WIDTH} px wide` : 'at its default size'}`,
    ...seen.map((t) => `- ${t.title}: drawing ${t.widths.drawing} px in a ${t.widths.figure} px figure in a ${t.widths.window} px window, scrolled ${t.widths.scrolledTo} px; ${t.axes.map((a) => `axis for the ${a.anchor} (anchor marked: ${a.anchorMarked}, in view on load: ${a.anchorInView}), band "${a.label}" with marks ${a.numbers.join(', ')}`).join('; ')}; list entries on a day a setting picks: ${t.pickedDay.join(', ')}`),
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
