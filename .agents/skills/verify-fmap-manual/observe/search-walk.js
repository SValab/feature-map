'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const QUERY = h.opt('--query', 'bid');
const MESSAGE = h.opt('--message', 'bid declined');
const WIDTH = Number(h.opt('--width', 0));
const AREA = h.opt('--area', 'domain.procurement');
const allowDirty = args.includes('--allow-dirty');

const typeInto = (selector, text) => {
  const input = document.querySelector(selector);
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const settle = () => new Promise((r) => setTimeout(r, 400));
const HIT_WAIT_MS = 3000;
const hitsWithin = async (page) => {
  for (const end = Date.now() + HIT_WAIT_MS; ;) {
    const n = await page.evaluate(() => document.querySelectorAll('form[role=search] .hits a').length);
    if (n || Date.now() > end) return n;
    await new Promise((r) => setTimeout(r, 100));
  }
};

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir(`search-walk${WIDTH ? `-${WIDTH}px` : ''}`);
  const page = await h.page(WIDTH ? { viewport: { width: WIDTH, height: 900 } } : undefined);
  const problems = [];
  const lines = [];

  await page.goto(h.manualUrl('index.html'));
  await page.evaluate(typeInto, 'main form[role=search] input', QUERY);
  await page.evaluate(() => document.querySelector('main form[role=search] input').closest('form').requestSubmit());
  await settle();
  const home = await page.evaluate(() => ({ url: location.href, groups: [...document.querySelectorAll('#results h2')].map((e) => e.textContent.trim()) }));
  lines.push(`home box, submit ${QUERY}: ${home.url.split('/').pop()}; groups ${home.groups.join(' | ')}`);
  if (!/search\.html\?q=/.test(home.url)) problems.push(`submitting the home box opened ${home.url}`);
  if (!home.groups.length) problems.push(`search for ${QUERY} found no group`);
  await page.shot(path.join(dir, '1-search-page.png'));

  await page.goto(h.manualUrl(`areas/${AREA}.html`));
  await page.evaluate(typeInto, 'header input[name=q]', QUERY);
  if (!(await hitsWithin(page))) throw new Error(`quick find shows no hit for "${QUERY}" within ${HIT_WAIT_MS / 1000} s, so the walk cannot go on. Pass --query with a word the built map holds, and --message with words of one of its messages.`);
  const quick = await page.evaluate(() => ({ hits: [...document.querySelectorAll('form[role=search] .hits a')].map((a) => a.textContent.trim().replace(/\s+/g, ' ')), shown: !document.querySelector('form[role=search] .hits').hidden }));
  lines.push(`quick find ${QUERY}: ${quick.hits.length} hits, shown ${quick.shown}: ${quick.hits.join(' | ')}`);
  if (!quick.shown) problems.push(`quick find on an area page shows no hits for ${QUERY}`);
  await page.shot(path.join(dir, '2-quick-find.png'));
  await page.click('form[role=search] .hits a');
  const reached = await page.url();
  lines.push(`quick find first hit opened ${reached.split('/').slice(-2).join('/')}`);
  if (!new URL(reached).pathname.endsWith('.html') || reached.includes('search.html')) problems.push(`the first quick find hit opened ${reached}`);
  await page.shot(path.join(dir, '3-hit.png'));

  await page.goto(h.manualUrl('index.html'));
  await page.evaluate(typeInto, 'header input[name=q]', MESSAGE);
  await settle();
  const pasted = await page.evaluate(() => [...document.querySelectorAll('form[role=search] .hits a')].map((a) => a.getAttribute('href')));
  lines.push(`pasted message "${MESSAGE}": ${pasted.join(', ') || 'no hit'}`);
  if (!pasted.some((l) => l.includes('messages/'))) problems.push(`pasted message "${MESSAGE}" finds no message page`);

  const slash = await page.evaluate(() => {
    document.activeElement.blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    return document.activeElement && document.activeElement.name;
  });
  lines.push(`slash key focuses: ${slash}`);
  if (slash !== 'q') problems.push('the / key does not focus the search box');

  await page.goto(h.manualUrl('a-to-z.html'));
  const az = await page.evaluate(() => [...document.querySelectorAll('main a[href^="tasks/"]')].length);
  lines.push(`A to Z links ${az} tasks`);
  if (!az) problems.push('A to Z lists no task');
  await page.shot(path.join(dir, '4-a-to-z.png'));
  await page.close();

  const summary = [`# Search walk: ${problems.length ? 'FAILED' : 'passed'}`, `fmap commit ${commit}${WIDTH ? `, window ${WIDTH} px wide` : ''}`, ...lines.map((l) => `- ${l}`), ...problems.map((p) => `- PROBLEM: ${p}`)].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
