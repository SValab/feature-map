'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.procurement');
const TASK = h.opt('--task', 'feat.order.expire-stale');
const allowDirty = args.includes('--allow-dirty');

const settled = () => new Promise((done) => {
  let last = -1;
  const tick = () => (scrollY === last ? done() : ((last = scrollY), setTimeout(tick, 100)));
  tick();
});

const landing = (id) => {
  const target = document.getElementById(id);
  if (!target) return { hash: location.hash, missing: true };
  const figure = target.matches('figure') ? target : target.nextElementSibling;
  const masthead = document.querySelector('.masthead');
  const below = masthead ? masthead.getBoundingClientRect().bottom : 0;
  const top = figure.getBoundingClientRect().top;
  return { hash: location.hash, top: Math.round(top), below: Math.round(below), inView: top >= below - 1 && top < innerHeight / 2, caption: figure.querySelector('figcaption').textContent };
};

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('stage-links');
  const page = await h.page({ viewport: { width: 1280, height: 900 } });
  await h.openTask(page, AREA, TASK);
  const flows = await page.evaluate(() => [...document.querySelectorAll('figure.diagram[id$=".stages"]')].map((f) => {
    const stages = [...new Set([...f.querySelectorAll('svg a')].map((a) => a.getAttribute('href').slice(1)))];
    const drawings = [f, ...stages.map((id) => document.getElementById(id)).filter(Boolean).map((a) => a.nextElementSibling)];
    return { overview: f.id, stages, kinds: drawings.map((g) => g.querySelector('.kind-tag').textContent) };
  }));
  const problems = [];
  const lines = [];
  if (!flows.length) problems.push(`${TASK} shows no workflow in stages`);
  let shot = 0;
  const go = async (selector, id, what) => {
    await page.follow(selector);
    await page.evaluate(settled);
    const seen = await page.evaluate(landing, id);
    await page.shot(path.join(dir, `${++shot}-${id.replace(/[^a-z0-9]+/gi, '-')}.png`));
    lines.push(`- ${what}: landed on #${id}, figure top ${seen.top}px under a masthead ending at ${seen.below}px, caption "${seen.caption}"`);
    if (seen.missing) throw new Error(`${what}: no element has id ${id}`);
    if (seen.hash !== `#${id}`) problems.push(`${what}: address ends in ${seen.hash}, not #${id}`);
    else if (!seen.inView) problems.push(`${what}: the figure is not in view below the masthead (top ${seen.top}px)`);
  };
  const walk = async (flow) => {
    lines.push(`- ${flow.overview}: kind tags ${flow.kinds.join(', ')}; ${flow.stages.length} stage links`);
    if (new Set(flow.kinds).size !== 1) problems.push(`${flow.overview}: its drawings name different kinds: ${flow.kinds.join(', ')}`);
    if (flow.stages.length < 2) problems.push(`${flow.overview}: the overview links ${flow.stages.length} stages`);
    const last = flow.stages[flow.stages.length - 1];
    await go(`figure[id="${flow.overview}"] svg a[href="#${last}"]`, last, `${flow.overview}: the last stage in the overview`);
    const stub = await page.evaluate((id) => {
      const a = document.getElementById(id).nextElementSibling.querySelector('svg a');
      return a && { href: a.getAttribute('href').slice(1), text: [...a.querySelectorAll('tspan')].map((t) => t.textContent).join(' ') };
    }, last);
    if (!stub) problems.push(`${last}: its drawing links no other stage`);
    else await go(`[id="${last}"] + figure svg a[href="#${stub.href}"]`, stub.href, `${last}: the box "${stub.text}"`);
    await go(`[id="${stub ? stub.href : last}"] + figure figcaption a`, flow.overview, 'the caption link "All stages"');
  };
  try {
    for (const flow of flows) await walk(flow).catch((e) => problems.push(e.message));
  } finally {
    await page.close();
  }
  const summary = [
    `# Stage links: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, task ${TASK}`,
    ...lines,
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
