'use strict';
const fs = require('fs');
const path = require('path');
const h = require('../harness');

const AREA = h.opt('--area', 'domain.procurement');
const allowDirty = process.argv.includes('--allow-dirty');
const ITALICS = 'In a message, the words in italics change from case to case';

async function main() {
  const commit = await h.doctor({ allowDirty });
  const dir = h.evidenceDir('message-parts');
  const page = await h.page();
  const problems = [];
  const lines = [];

  await page.goto(h.manualUrl(`areas/${AREA}.html`));
  await page.click(`main a[href="../messages/${AREA}.html"]`);
  lines.push(`area page link opened ${(await page.url()).split('/').slice(-2).join('/')}`);
  const seen = await page.evaluate((italics) => ({
    messages: [...document.querySelectorAll('main .entry p')].filter((p) => p.textContent.startsWith('What you see:')).map((p) => ({
      text: p.textContent.replace(/\s+/g, ' ').trim(),
      parts: [...p.querySelectorAll('var')].map((v) => [v.textContent, getComputedStyle(v).fontStyle]),
    })),
    italicsLines: [...document.querySelectorAll('main p')].filter((p) => p.textContent.startsWith(italics)).length,
  }), ITALICS);
  await page.shot(path.join(dir, '1-messages.png'));
  await page.close();

  for (const m of seen.messages) {
    lines.push(`${m.text}${m.parts.length ? ` [parts: ${m.parts.map(([words, style]) => `${words} (${style})`).join(', ')}]` : ''}`);
    if (/[{}]/.test(m.text)) problems.push(`a message shows a brace: ${m.text}`);
    for (const [words, style] of m.parts) if (style !== 'italic') problems.push(`the part "${words}" shows ${style}, not italic`);
  }
  const withParts = seen.messages.some((m) => m.parts.length);
  lines.push(`lines that explain the italics: ${seen.italicsLines}`);
  if (withParts && seen.italicsLines !== 1) problems.push(`the page has messages with parts and explains the italics ${seen.italicsLines} times, not once`);
  if (!withParts && seen.italicsLines) problems.push('the page has no message with a part, yet explains the italics');

  const summary = [`# Message parts: ${problems.length ? 'FAILED' : 'passed'}`, `fmap commit ${commit}, area ${AREA}`, ...lines.map((l) => `- ${l}`), ...problems.map((p) => `- PROBLEM: ${p}`)].join('\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), summary + '\n');
  console.log(`${summary}\nevidence: ${dir}`);
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
