'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const args = process.argv.slice(2);
const TASK = h.opt('--task', 'feat.order.submit');
const allowDirty = args.includes('--allow-dirty');

async function main() {
  const commit = await h.doctor({ allowDirty });
  const s = h.state();
  const dir = h.evidenceDir('report-panel');
  const page = await h.page();
  const problems = [];
  const lines = [];

  const rels = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') && rels.push(path.relative(s.manual, path.join(d, e.name)).split(path.sep).join('/'))));
  walk(s.manual);
  for (const rel of rels) {
    const html = fs.readFileSync(path.join(s.manual, rel), 'utf8');
    if (!html.includes('Report a problem')) problems.push(`${rel} has no Report a problem panel`);
    if (html.includes('mailto:')) problems.push(`${rel} holds a mailto: link`);
  }
  lines.push(`${rels.length} pages checked for the panel and for mailto`);

  await page.goto(h.manualUrl(`tasks/${TASK}.html`));
  await page.evaluate(() => { document.querySelector('.report details').open = true; });
  await page.evaluate(() => {
    const words = document.querySelector('.report .words');
    words.value = 'The step about the approval threshold is wrong.';
    words.dispatchEvent(new Event('input', { bubbles: true }));
    const part = document.querySelector('.report .part');
    part.selectedIndex = Math.min(2, part.options.length - 1);
    part.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.shot(path.join(dir, '1-panel-open.png'));
  const filled = await page.evaluate(() => ({ parts: [...document.querySelector('.report .part').options].map((o) => o.textContent), text: document.querySelector('.report .text').value }));
  lines.push(`parts: ${filled.parts.join(' | ')}`);
  lines.push(`report text:\n${filled.text.split('\n').map((l) => `    ${l}`).join('\n')}`);
  const need = ['The step about the approval threshold is wrong.', 'For the team', TASK, 'Unreleased', s.fixtureCommit.slice(0, 7), s.builtOn, 'reader'];
  for (const n of need) if (!filled.text.includes(n)) problems.push(`the report lacks "${n}"`);
  if (!/feat\.|outcome\.|rule\.|flow\./.test(filled.text)) problems.push('the report names no record id');

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) }, configurable: true });
    document.querySelector('.report button').click();
  });
  await new Promise((r) => setTimeout(r, 400));
  const blocked = await page.evaluate(() => {
    const t = document.querySelector('.report .text');
    return { selected: t.selectionStart === 0 && t.selectionEnd === t.value.length && t.value.length > 0, status: document.querySelector('.report [role=status]').textContent };
  });
  lines.push(`copy blocked: text selected ${blocked.selected}; status "${blocked.status}"`);
  if (!blocked.selected) problems.push('a blocked copy leaves the report text unselected');
  await page.shot(path.join(dir, '2-blocked-copy.png'));
  await page.close();

  const summary = [`# Report panel: ${problems.length ? 'FAILED' : 'passed'}`, `fmap commit ${commit}, task ${TASK}`, ...lines.map((l) => `- ${l}`), ...problems.map((p) => `- PROBLEM: ${p}`)].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
