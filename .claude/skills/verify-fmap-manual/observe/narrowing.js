'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const TASK = h.opt('--task', 'feat.supplier.register');
const ANSWERS = args.flatMap((a, i) => (args[i - 1] === '--answer' ? [a.split('=')] : []));
const allowDirty = args.includes('--allow-dirty');
const SCROLL_TO = h.opt('--scroll-to', '');

const look = () => {
  const words = (e) => e.textContent.replace(/\s+/g, ' ').trim();
  const shows = (e) => getComputedStyle(e).display !== 'none';
  const full = document.querySelector('figure.diagram:not(.route)');
  return {
    questions: [...document.querySelectorAll('.questions fieldset')].map((f) => `${words(f.querySelector('legend'))} ${f.disabled ? `[greyed] ${words(f.querySelector('.ruled-out'))}` : words(f.querySelector('input:checked').parentElement)}`),
    drawing: full && full.hidden ? `route ${[...document.querySelectorAll('figure.route')].filter((f) => !f.hidden).map((f) => f.dataset.route).join(' ')}` : 'full',
    faded: full ? [...full.querySelectorAll('[data-step], [data-status], [data-change]')].filter((g) => getComputedStyle(g).opacity < 1).map((g) => g.dataset.step || g.dataset.status || g.dataset.change) : [],
    tags: full ? [...full.querySelectorAll('[data-step]')].map((g) => [g.dataset.step, [...g.querySelectorAll('[data-prefix]')].filter(shows).map(words).join(' ')]).filter(([, t]) => t).map((s) => s.join(': ')) : [],
  };
};

const scrollTo = (status) => {
  const full = document.querySelector('figure.diagram:not(.route)');
  const box = full && full.querySelector(`[data-status="${status}"] rect`);
  if (!box) return false;
  full.scrollLeft += box.getBoundingClientRect().left - full.getBoundingClientRect().left - 24;
  return true;
};

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('narrowing');
  const page = await h.page();
  await page.goto(h.manualUrl(`tasks/${TASK}.html`));
  const steps = [];
  const record = async (name) => {
    const shot = `${steps.length + 1}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`;
    if (SCROLL_TO && !(await page.evaluate(scrollTo, SCROLL_TO))) problems.push(`no status ${SCROLL_TO} to scroll to`);
    await page.shot(path.join(dir, shot));
    steps.push({ name, shot, seen: await page.evaluate(look) });
  };
  const problems = [];
  await record('not sure');
  if (!steps[0].seen.questions.length) problems.push(`${TASK} asks no questions`);
  for (const [setting, value] of ANSWERS) {
    const clicked = await page.evaluate((s, v) => {
      const input = document.querySelector(`.questions [data-setting="${s}"] input[value="${v}"]`);
      if (!input || input.matches(':disabled')) return false;
      input.click();
      return true;
    }, setting, value);
    if (!clicked) problems.push(`no open choice ${value} for ${setting}`);
    await record(`${setting} ${value || 'not sure'}`);
  }
  await page.close();
  const summary = [
    `# Narrowing: ${problems.length ? 'FAILED' : 'passed'}`,
    `fmap commit ${commit}, task ${TASK}`,
    ...steps.flatMap(({ name, shot, seen }) => [`## ${name} (${shot})`, `- drawing: ${seen.drawing}`, `- faded: ${seen.faded.join(', ') || 'none'}`, ...seen.questions.map((q) => `- question: ${q}`), ...seen.tags.map((t) => `- tags: ${t}`)]),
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
