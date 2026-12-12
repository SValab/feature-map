'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const BUILT = 'How the product is built';
const TECHNICAL = 'technical.html';

const lookAtBuilt = () => {
  const words = (text) => [...text.querySelectorAll('tspan')].map((line) => line.textContent).join(' ');
  const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const inside = (inner, outer) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
  const pictures = [...document.querySelectorAll('main figure.diagram svg')].map((svg) => {
    const boxes = [...svg.querySelectorAll('a')].map((a) => ({ name: words(a.querySelector('text')), id: a.getAttribute('href').slice(1), box: a.querySelector('rect').getBBox(), texts: [...a.querySelectorAll('text')].map((t) => t.getBBox()) }));
    const labels = [...svg.querySelectorAll('rect[rx="3"]')].map((r) => ({ text: words(r.nextElementSibling), box: r.getBBox() }));
    return {
      boxes: boxes.map(({ name, id }) => ({ name, id })),
      links: svg.querySelectorAll('path[marker-end]').length,
      labels: labels.length,
      boxesOnBoxes: boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => overlap(a.box, b.box)).map((b) => `${a.name} and ${b.name}`)),
      labelsOnBoxes: labels.flatMap((l) => boxes.filter((b) => overlap(l.box, b.box)).map((b) => `"${l.text}" on ${b.name}`)),
      wordsOutside: boxes.filter((b) => b.texts.some((t) => !inside(t, b.box))).map((b) => b.name),
    };
  });
  const listed = (entry, title) => {
    const at = [...entry.querySelectorAll('p')].find((p) => p.querySelector('strong')?.textContent === `${title}:`);
    if (!at) return null;
    return at.nextElementSibling?.tagName === 'UL' ? [...at.nextElementSibling.querySelectorAll('li')].map((li) => li.textContent) : [];
  };
  return {
    title: document.querySelector('h1')?.textContent,
    pictures,
    groups: [...document.querySelectorAll('main h2[id^="type-"]')].map((e) => e.textContent),
    parts: [...document.querySelectorAll('main section.entry')].map((e) => ({ id: e.querySelector('h3').id, name: e.querySelector('h3').textContent, met: [...e.querySelectorAll('a[href^="about.html#"]')].map((a) => a.getAttribute('href')), uses: listed(e, 'Uses'), usedBy: listed(e, 'Used by') })),
  };
};

const placeNow = () => ({ title: document.querySelector('h1')?.textContent, at: document.getElementById(decodeURIComponent(location.hash.slice(1)))?.textContent || null });

async function main() {
  const commit = await h.doctor({ allowDirty });
  const { manual } = h.state();
  const dir = h.evidenceDir('technical-page');
  const page = await h.page();
  const problems = [];
  const lines = [];
  const check = (ok, problem) => ok || problems.push(problem);

  await page.goto(h.manualUrl('index.html'));
  const developer = await page.evaluate(() => !!document.querySelector('.warning'));
  if (developer) {
    await page.click(`main a[href="${TECHNICAL}"]`);
    const built = await page.evaluate(lookAtBuilt);
    await page.shot(path.join(dir, '1-built.png'));
    check(built.title === BUILT, `the link to the technical page opened "${built.title}", not "${BUILT}"`);
    check(built.pictures.length, 'the technical page draws no picture');
    check(built.parts.length, 'the technical page lists no part');
    built.pictures.forEach((p, i) => {
      const on = `picture ${i + 1}`;
      for (const pair of p.boxesOnBoxes) problems.push(`${on}: the boxes ${pair} overlap`);
      for (const pair of p.labelsOnBoxes) problems.push(`${on}: the label ${pair} lies on a box`);
      for (const name of p.wordsOutside) problems.push(`${on}: the words of ${name} run outside its box`);
      check(p.labels === p.links, `${on} has ${p.links} links and ${p.labels} labels`);
      for (const b of p.boxes) check(built.parts.some((part) => part.id === b.id), `${on}: the box ${b.name} leads to no entry in the parts list`);
      lines.push(`- ${on}: ${p.boxes.length} boxes, ${p.links} links: ${p.boxes.map((b) => b.name).join(', ')}`);
    });
    for (const part of built.parts) check(part.uses && part.usedBy, `${part.name} lacks its "Uses" or "Used by" line`);
    const total = (key) => built.parts.reduce((sum, part) => sum + (part[key] || []).length, 0);
    check(total('uses') === total('usedBy'), `the parts list ${total('uses')} uses but ${total('usedBy')} used-by lines`);
    lines.push(`- groups: ${built.groups.join(', ')}`, ...built.parts.map((p) => `- part: ${p.name}: uses ${(p.uses || []).join('; ') || 'nothing'}`));

    const box = built.pictures[0]?.boxes[0];
    if (box) {
      await page.follow(`figure.diagram svg a[href="#${box.id}"]`);
      const jumped = await page.evaluate(placeNow);
      await page.shot(path.join(dir, '2-part.png'));
      check(jumped.at === box.name, `the box ${box.name} jumped to "${jumped.at}"`);
      lines.push(`- clicked the box ${box.name}: jumped to "${jumped.at}"`);
    }
    const met = built.parts.find((p) => p.met.length);
    if (met) {
      await page.click(`section.entry:has([id="${met.id}"]) a[href="${met.met[0]}"]`);
      const there = await page.evaluate(placeNow);
      check(/^About /.test(there.title) && there.at, `${met.name} links ${met.met[0]}, which names no module on the About page`);
      lines.push(`- clicked where people meet ${met.name}: opened "${there.at}"`);
    }
  } else {
    const files = fs.readdirSync(manual, { recursive: true }).map((f) => path.join(manual, f)).filter((f) => fs.statSync(f).isFile());
    check(!files.some((f) => path.basename(f) === TECHNICAL), `the reader copy holds ${TECHNICAL}`);
    for (const f of files.filter((f) => /\.(html|js|css)$/.test(f))) check(!fs.readFileSync(f, 'utf8').includes(TECHNICAL), `${path.relative(manual, f)} names ${TECHNICAL} in a reader copy`);
    lines.push(`- reader copy: ${files.length} files, checked for ${TECHNICAL} and for links to it`);
  }
  page.close();

  const summary = [
    `# Technical page, ${developer ? 'developer' : 'reader'} copy: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}${allowDirty ? ' with --allow-dirty, so this is not evidence' : ''}`,
    ...lines,
    ...problems.map((p) => `- PROBLEM: ${p}`),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), `${summary}\n`);
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
