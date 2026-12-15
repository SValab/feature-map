'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('../harness');

const allowDirty = process.argv.includes('--allow-dirty');
const AREA = h.opt('--area', 'domain.procurement');
const TASK = h.opt('--task', 'feat.order.submit');
const WIDTH = Number(h.opt('--width', 1440));
const HEIGHT = Number(h.opt('--height', 900));
const MANUAL = h.opt('--manual', null);

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const placeNow = () => decodeURIComponent(location.hash.slice(1)) || 'product';
const world = () => document.querySelector('.world').style.transform;

const look = () => {
  const stage = document.querySelector('.stage').getBoundingClientRect();
  const visible = (el) => {
    for (let x = el; x && !x.matches('.stage'); x = x.parentElement) {
      const c = getComputedStyle(x);
      if (c.visibility === 'hidden' || c.display === 'none' || Number(c.opacity) < 0.3) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.right > stage.left && r.left < stage.right && r.bottom > stage.top && r.top < stage.bottom;
  };
  const name = (el) => `${el.className} "${el.textContent.trim().slice(0, 40)}"`;
  const shown = [...document.querySelectorAll('.stage :is(b,span,em,small,p,li,strong,.hop,.full)')].filter((el) => visible(el) && el.textContent.trim());
  const size = (el) => parseFloat(getComputedStyle(el).fontSize) * (el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1);
  const cut = [...document.querySelectorAll('.stage :is(.cover,.trio section,.trio,.person,.system,.detail .body)')].filter((el) => visible(el) && el.scrollHeight > el.clientHeight + 2).map(name);
  return { smallest: Math.round(Math.min(...shown.filter((el) => el.offsetWidth).map(size)) * 10) / 10, cut };
};

async function main() {
  const commit = MANUAL ? 'not checked, since --manual names a folder built elsewhere' : await h.doctor({ allowDirty });
  const url = (rel) => (MANUAL ? pathToFileURL(path.join(path.resolve(MANUAL), rel)).href : h.manualUrl(rel));
  const dir = h.evidenceDir('front-picture');
  const page = await h.page({ viewport: { width: WIDTH, height: HEIGHT } });
  const problems = [];
  const lines = [];
  const check = (ok, problem) => ok || problems.push(problem);
  const open = async (rel) => {
    await page.goto('about:blank');
    await page.goto(url(rel));
  };
  const at = async (id, what) => {
    const now = await page.evaluate(placeNow);
    check(now === id, `${what} went to ${now}, not ${id}`);
  };
  const see = async (n, what) => {
    await wait(300);
    const seen = await page.evaluate(look);
    await page.shot(path.join(dir, `${n}.png`), { wholePage: false });
    for (const c of seen.cut) problems.push(`${what}: words are cut off in ${c}`);
    lines.push(`- ${what}: smallest words ${seen.smallest} px`);
  };
  const key = (k) => page.evaluate((name) => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })), k);
  const wheel = (deltaY, selector) => page.evaluate((dy, sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    const e = new WheelEvent('wheel', { deltaY: dy, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true });
    document.querySelector('.stage').dispatchEvent(e);
    return e.defaultPrevented;
  }, deltaY, selector);

  try {
    await open('index.html');
    await page.evaluate(() => localStorage.clear());
    await open('index.html');
    check(await page.evaluate(() => document.querySelector('main').dataset.view) === 'picture', 'a wide window does not open on the picture');
    await see('1-product', 'the whole product');

    await page.follow(`.zone[data-id="${AREA}"]>.cover`);
    await at(AREA, 'a click on the area');
    await see('2-area', 'the area');
    await page.follow(`.task[data-id="${TASK}"] .cover`);
    await at(TASK, 'a click on the task');
    await see('3-task', 'the task');
    const hop = await page.evaluate((id) => document.querySelector(`.task[data-id="${id}"] .hop`)?.dataset.go, TASK);
    if (hop) {
      await page.follow(`.task[data-id="${TASK}"] .hop`);
      await at(hop, 'a click on a linked task');
      await see('4-linked-task', 'the linked task');
      await page.evaluate(() => void history.back());
      await wait(1700);
      await at(TASK, 'Back');
    }
    await key('Escape');
    await wait(1700);
    await at(AREA, 'Esc on the task');
    await key('Escape');
    await wait(1700);
    await at('product', 'Esc on the area');

    await page.evaluate(() => scrollTo(0, 0));
    const before = await page.evaluate(world);
    check(await wheel(-400, `.zone[data-id="${AREA}"]`), 'scrolling up over the picture does not zoom');
    check(await page.evaluate(world) !== before, 'scrolling up leaves the picture as it was');
    for (let i = 0; i < 6; i++) await wheel(800, '.stage');
    check(await page.evaluate(world) === before, 'scrolling back out does not end on the whole product');
    check(!(await wheel(400, '.stage')), 'at the whole product, scrolling down does not move on to the rest of the page');

    const person = await page.evaluate(() => document.querySelector('.person')?.id);
    if (person) {
      await page.evaluate((id) => document.getElementById(id).click(), person);
      await see('5-one-person', 'what matters to one person');
      check(await page.evaluate(() => document.querySelectorAll('.thread.shown').length) > 0, 'picking a person draws no thread');
      await page.evaluate((id) => document.getElementById(id).click(), person);
    }

    const jump = () => page.evaluate((id) => {
      document.querySelector(`.zone[data-id="${id}"]>.cover`).click();
      return location.hash.slice(1);
    }, AREA);
    check(await jump() !== AREA, 'with movement on, the area is there at once, so nothing moved');
    await wait(1700);
    await page.evaluate(() => document.querySelector('.movement').click());
    await open('index.html');
    check(await page.evaluate(() => document.querySelector('.movement').getAttribute('aria-checked')) === 'false', 'the next visit forgets that movement is off');
    check(await jump() === AREA, 'with movement off, the area is not there at once');
    const still = await page.evaluate(world);
    await wait(500);
    check(await page.evaluate(world) === still, 'with movement off, the picture moved after the click');
    await see('6-movement-off', 'the area with movement off');
    check(!(await wheel(-400, '.stage')), 'with movement off, scrolling still zooms');
    await page.evaluate(() => document.querySelector('.movement').click());

    await page.evaluate(() => document.querySelector('.views [data-view=words]').click());
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.stage')).display) === 'none', 'the words do not replace the picture');
    const counts = [];
    for (let n = 1; n <= 5; n++) {
      await page.evaluate((d) => document.querySelector(`.stops [data-detail="${d}"]`).click(), n);
      counts.push(await page.evaluate(() => Number.parseInt(document.querySelector('.dial p').textContent, 10)));
    }
    check(counts.every((c, i) => !i || c > counts[i - 1]), `each stop of the dial should add words, and they count ${counts.join(', ')}`);
    lines.push(`- words at each stop: ${counts.join(', ')}`);
    await page.evaluate(() => scrollTo(0, 0));
    await page.shot(path.join(dir, '7-words.png'));
    await page.evaluate(() => document.querySelector('.views [data-view=picture]').click());

    await page.viewport({ width: 390, height: 844 });
    await open('index.html');
    const narrow = await page.evaluate(() => ({
      view: document.querySelector('main').dataset.view,
      choice: getComputedStyle(document.querySelector('.views')).display,
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    check(JSON.stringify(narrow) === '{"view":"words","choice":"none","sideways":false}', `at 390 px wide the page should show the words alone, and shows ${JSON.stringify(narrow)}`);
    await page.shot(path.join(dir, '8-phone.png'));
    await page.viewport({ width: WIDTH, height: HEIGHT });

    await open(`tasks/${TASK}.html`);
    await page.shot(path.join(dir, '9-full-page.png'));
    await page.click('.zoom-strip .out');
    await at(TASK, '"Zoom out" on the full page');
    await page.evaluate(() => localStorage.clear());
  } finally {
    page.close();
  }

  const summary = [
    `# Front picture at ${WIDTH}x${HEIGHT}: ${problems.length ? 'FAILED' : 'passed'}`,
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
