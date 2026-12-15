'use strict';
const { plural } = require('./prose');
const { overview, TINTS } = require('./overview');
const { zoomPicture } = require('./zoom-picture');

const DETAIL = ['One sentence', 'The areas', 'The tasks', 'What each does', 'How they connect'];
const AREAS = 2;

function inWords({ AT, esc, link, heading, notYet }, view) {
  const at = AT.home;
  const nameOf = (id) => view.tasks.find((t) => t.id === id).name;
  const line = (title, html) => (html ? `<strong>${title}:</strong> ${html}. ` : '');
  const listed = (names) => names.map(esc).join('; ');
  const task = (t) => {
    const next = view.links.filter((l) => l.from === t.id).map((l) => link(at, AT.task(l.to), nameOf(l.to))).join('; ');
    return `<div class="in-tasks">${heading(3, t.id, [t.id], link(at, AT.task(t.id), t.name))}<p class="in-summaries">${t.summary ? esc(t.summary) : notYet()}</p>`
      + `<p class="in-links meta">${line('Who', listed(t.who))}${line('Ends well as', listed(t.good))}${line('Can also end', t.bad ? `in ${plural(t.bad, 'refusal or failure', 'refusals or failures')}` : '')}${line('Leads to', next)}</p></div>`;
  };
  const area = (a) => `<section class="in-areas" style="--tint:var(--${a.tint})">${heading(2, a.id, [a.id], link(at, AT.area(a.id), a.name))}<p>${a.summary ? esc(a.summary) : notYet()} <span class="count">${plural(a.tasks.length, 'task')}</span></p>`
    + `<p class="in-links meta">${line('Works with', listed(view.systems.filter((s) => s.areas.includes(a.id)).map((s) => s.name)))}</p>${a.tasks.map(task).join('')}</section>`;
  const stops = DETAIL.map((name, i) => `<button type="button" data-detail="${i + 1}" aria-pressed="${i + 1 === AREAS}">${name}</button>`).join('');
  return `<section class="words" data-detail="${AREAS}"><div class="dial" hidden><div class="stops" role="group" aria-label="How much detail">${stops}</div><p class="meta" role="status"></p></div>${view.areas.map(area).join('\n') || `<p>${notYet()}</p>`}</section>`;
}

function arrowKey(links) {
  const meanings = [
    [links.some((l) => l.passes), '', 'Work passes on'],
    [links.some((l) => l.main), ' main', 'The usual way'],
    [links.some((l) => !l.passes), ' opens', 'Makes possible'],
  ].filter(([drawn]) => drawn);
  return meanings.length ? `<p class="key">${meanings.map(([, kind, words]) => `<span><svg viewBox="0 0 26 8" aria-hidden="true"><path class="link${kind}" d="M0 4H26"/></svg>${words}</span>`).join('')}</p>` : '';
}

function roleFilter({ people }, esc) {
  if (people.length < 2) return '';
  const label = 'Show what matters to';
  const choices = [{ id: '', name: 'Everyone' }, ...people];
  const buttons = choices.map((p) => `<button type="button" data-show="${p.id}" aria-pressed="${!p.id}">${esc(p.name)}</button>`).join('');
  const picker = people.length > 8 ? `<details><summary>Everyone</summary><div>${buttons}</div></details>` : buttons;
  return `<div class="lens" role="group" aria-label="${label}"><strong>${label}</strong>${picker}</div>`;
}

function homePage(kit, ctx, contents, { hero, notes }) {
  const { AT, esc, href } = kit;
  const view = overview(contents, ctx.setup);
  const drawn = view.areas.length > 0;
  const { html } = drawn ? zoomPicture(view, { areaHref: (id) => href(AT.home, AT.area(id)), taskHref: (id) => href(AT.home, AT.task(id)) }) : { html: '' };
  const who = roleFilter(view, esc);
  const choices = [
    '<div class="choices" hidden><div class="views" role="group" aria-label="Show the product as"><button type="button" data-view="picture" aria-pressed="false">Picture</button><button type="button" data-view="words" aria-pressed="true">Words</button></div>',
    '<button type="button" class="movement" role="switch" aria-checked="true" aria-describedby="about-movement"><i></i>Zoom movement</button><p class="movement-note" id="about-movement">Turn this off if the movement makes you dizzy. The picture then changes without moving.</p></div>',
  ].join('');
  const picture = drawn ? [
    `<section class="stage" aria-label="Picture of the product" tabindex="-1">${html}${arrowKey(view.links)}`,
    '<div class="zoomer"><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button><button type="button" data-zoom="all" aria-label="Show the whole product">&#8962;</button></div></section>',
  ].join('') : '';
  const rail = `<div class="rail">${hero}${drawn ? `${choices}<p class="how">Click any box to go in, and Esc to step back out. <span class="moving">Scroll to zoom, drag to move.</span></p><ol class="levels"></ol>${who}` : ''}</div>`;
  return { title: '', path: AT.home, front: true, body: `${rail}\n${picture}\n${inWords(kit, view)}\n<section class="notes">${notes}</section>` };
}

function zoomStrip({ AT, esc, href }, contents, at, areaId, task = null) {
  const here = contents.areas.findIndex((a) => a.d.id === areaId);
  if (here < 0) return '';
  const bar = (a, i) => `<a class="bar" style="--tint:var(--${TINTS[i % TINTS.length]})" href="${href(at, `${AT.home}#${a.d.id}`)}" title="${esc(a.d.name)}"${i === here ? ' aria-current="true"' : ` aria-label="${esc(a.d.name)}"`}>${i === here ? esc(a.d.name) : ''}</a>`;
  return `<nav class="zoom-strip" aria-label="Where this page sits in the product"><a class="out" href="${href(at, `${AT.home}#${task ? task.f.id : areaId}`)}">&minus; Zoom out</a>${contents.areas.map(bar).join('')}</nav>`;
}

module.exports = { homePage, zoomStrip };
