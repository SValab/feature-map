'use strict';
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const h = require('../harness');

const args = process.argv.slice(2);
const AREA = h.opt('--area', 'domain.procurement');
const TASK = h.opt('--task', 'feat.order.submit');
const allowDirty = args.includes('--allow-dirty');
const ABOUT_SECTIONS = ['Who it is for', 'What sets it apart', 'Where people use it', 'What it works with', 'Settings you can change'];

const expect = (ok, message) => {
  if (!ok) throw new Error(message);
};

async function main() {
  const commit = await h.doctor({ allowDirty });
  const s = h.state();
  const dir = h.evidenceDir('reader-walk');
  const stamp = ['Unreleased, no release yet', `Source commit ${s.fixtureCommit.slice(0, 7)}`, `Built ${s.builtOn}`];
  const page = await h.page();
  const steps = [];
  const problems = [];
  const footer = async () => {
    const { text, warning } = await page.evaluate(() => ({ text: document.querySelector('footer .stamp')?.textContent || '', warning: !!document.querySelector('.warning') }));
    const missing = stamp.filter((part) => !text.includes(part));
    expect(!missing.length, `footer stamp "${text}" lacks ${missing.join(', ')}`);
    expect(!warning, 'the reader copy shows the developer copy warning');
  };
  const step = async (name, act, look) => {
    await act();
    const seen = await page.evaluate(look);
    await footer();
    const shot = `${steps.length + 1}-${name}.png`;
    await page.shot(path.join(dir, shot));
    steps.push({ name, url: await page.url(), shot, seen });
    return seen;
  };

  try {
    const home = await step('home', () => page.goto(h.manualUrl('index.html')), () => ({
      title: document.querySelector('h1')?.textContent,
      areas: [...document.querySelectorAll('.zone>.cover b')].map((e) => e.textContent),
    }));
    expect(home.areas.length > 0, 'the home page draws no area');

    await page.follow(h.frontPlace(AREA));
    const area = await step('area', () => page.click(`.levels a[href="areas/${AREA}.html"]`), () => ({
      title: document.querySelector('h1')?.textContent,
      tasks: [...document.querySelectorAll('main a.card[href^="../tasks/"] strong')].map((e) => e.textContent),
    }));
    expect(area.tasks.length > 0, `area ${AREA} lists no tasks`);

    const task = await step('task', () => page.click(`a.card[href="../tasks/${TASK}.html"]`), () => ({
      title: document.querySelector('h1')?.textContent,
      steps: [...document.querySelectorAll('ol.steps > li')].map((li) => {
        const own = li.cloneNode(true);
        own.querySelector('ul')?.remove();
        return own.textContent.trim();
      }),
      rulesHeading: document.getElementById('rules')?.textContent,
      rules: [...document.querySelectorAll('#rules ~ dl.qa:not(#messages ~ dl.qa) dt')].map((e) => e.textContent),
    }));
    expect(task.steps.length > 0, `task ${TASK} shows no numbered steps`);
    expect(task.rulesHeading === 'Rules this task follows' && task.rules.length > 0, `task ${TASK} has no "Rules this task follows" list`);

    const messages = await step('messages', () => page.click('#messages ~ dl.qa dt a'), () => ({
      title: document.querySelector('h1')?.textContent,
      anchor: location.hash.slice(1),
      anchorFound: !!document.getElementById(decodeURIComponent(location.hash.slice(1))),
      entries: [...document.querySelectorAll('section.entry h2')].map((e) => e.textContent),
    }));
    expect(/^Messages and problems/.test(messages.title), `the message link opened "${messages.title}", not a "Messages and problems" page`);
    expect(messages.anchorFound, `the messages page has no heading #${messages.anchor}`);

    const about = await step('about', () => page.click('nav.side a[href$="about.html"]'), () => ({
      title: document.querySelector('h1')?.textContent,
      sections: [...document.querySelectorAll('main h2')].map((e) => e.textContent),
    }));
    expect(/^About /.test(about.title), `the side list's About link opened "${about.title}", not an About page`);
    expect(JSON.stringify(about.sections) === JSON.stringify(ABOUT_SECTIONS), `the About page shows the sections ${JSON.stringify(about.sections)}, not ${JSON.stringify(ABOUT_SECTIONS)}`);
  } catch (e) {
    problems.push(`reader path: ${e.message}`);
  }

  const crawl = await crawlLinks(page, s.manual, footer);
  problems.push(...crawl.problems);
  page.close();

  const result = { passed: !problems.length, lookOnly: allowDirty, fmapCommit: commit, fixtureCommit: s.fixtureCommit, builtOn: s.builtOn, manual: s.manual, steps, pages: crawl.pages, links: crawl.links, problems };
  fs.writeFileSync(path.join(dir, 'walk.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(dir, 'summary.md'), [
    `# Reader walk: ${result.passed ? 'passed' : 'FAILED'}`,
    '',
    ...(allowDirty ? ['Look only: run with --allow-dirty, so this is not evidence.', ''] : []),
    `fmap commit ${commit}; fixture commit ${s.fixtureCommit}; built ${s.builtOn}.`,
    `Path: ${steps.map((st) => `${st.name} (${st.shot})`).join(' -> ')}`,
    `Crawl: ${crawl.pages} pages, ${crawl.links} links.`,
    '',
    ...(problems.length ? ['Problems:', ...problems.map((p) => `- ${p}`)] : ['No problems.']),
    '',
  ].join('\n'));
  console.log(`${result.passed ? 'passed' : 'FAILED'}: ${dir}`);
  for (const p of problems) console.log(`- ${p}`);
  process.exitCode = result.passed ? 0 : 1;
}

async function crawlLinks(page, manual, footer) {
  const rel = (url) => path.relative(manual, fileURLToPath(url)).split(path.sep).join('/');
  const queue = [{ url: h.manualUrl('index.html'), from: 'start' }];
  const visited = new Map();
  const anchors = [];
  const problems = [];
  let links = 0;
  while (queue.length) {
    const { url, from } = queue.shift();
    if (visited.has(url)) continue;
    try {
      await page.goto(url);
      await footer();
      const found = await page.evaluate(() => [...document.querySelectorAll('[href], [src]')].map((e) => e.getAttribute('href') ?? e.getAttribute('src')).map((raw) => ({ raw, abs: new URL(raw, location.href).href })));
      visited.set(url, await page.evaluate(() => [...document.querySelectorAll('[id]')].map((e) => e.id)));
      for (const { raw, abs } of found) {
        links++;
        if (!abs.startsWith('file:')) {
          problems.push(`${rel(url)}: ${raw} leaves the manual`);
          continue;
        }
        const [file, id] = abs.split('#');
        if (id) anchors.push({ from: url, raw, file, id: decodeURIComponent(id) });
        if (file.endsWith('.html')) queue.push({ url: file, from: url });
        else if (!fs.existsSync(new URL(file))) problems.push(`${rel(url)}: ${raw} names a missing file`);
      }
    } catch (e) {
      visited.set(url, null);
      problems.push(`${from === 'start' ? from : rel(from)} -> ${rel(url)}: ${e.message.replace(`${url} `, '')}`);
    }
  }
  for (const a of anchors) if (visited.get(a.file) && !visited.get(a.file).includes(a.id)) problems.push(`${rel(a.from)}: ${a.raw} names a missing id`);
  return { pages: visited.size, links, problems };
}

main().catch((e) => {
  console.error(`reader walk failed: ${e.message}`);
  process.exitCode = 1;
});
