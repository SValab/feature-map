'use strict';
const { arr } = require('./store');
const { drawParts } = require('./diagram');
const { TYPE_NAME } = require('./parts-picture');

const TITLE = { technical: 'How the product is built' };

function pictures({ esc, heading, notYet }, parts) {
  const { diagrams } = drawParts(parts, { href: (id) => `#${id}` });
  const figure = (d) => `<figure class="diagram">${d.svg}</figure>`;
  const idsIn = (d) => d.geometry.boxes.map((b) => b.id);
  const onePerPart = diagrams.some((d) => d.part);
  const nameOf = (id) => parts.find((p) => p.id === id).name;
  return [
    heading(2, 'how-the-parts-work-together', parts.map((p) => p.id), 'How the parts work together'),
    diagrams.length ? `<p>${onePerPart ? 'The product has more parts than one picture can show, so each app, service, and job that works with another has its own. ' : ''}Each arrow names what one part uses another for. Click a box to read about that part.</p>` : `<p>${notYet()}</p>`,
    ...diagrams.map((d) => (d.part ? `${heading(3, `${d.part}.picture`, idsIn(d), esc(nameOf(d.part)))}${figure(d)}` : figure(d))),
  ].join('');
}

function technicalPage(kit, ctx, contents) {
  const { AT, esc, link, heading, notYet, doubt } = kit;
  const at = AT.technical;
  const parts = contents.components;
  const NONE = 'None recorded.';
  const toPart = (p) => `<a href="#${esc(p.id)}">${esc(p.name)}</a>`;
  const listed = (title, links) => (links.length ? `<p><strong>${title}:</strong></p><ul>${links.map(([p, how]) => `<li>${toPart(p)}: ${esc(how)}</li>`).join('')}</ul>` : `<p><strong>${title}:</strong> ${NONE}</p>`);
  const links = parts.flatMap((from) => arr(from.uses).map((u) => ({ from, to: parts.find((p) => p.id === u.to), how: u.how }))).filter((l) => l.to);
  const metIn = (p) => contents.modules.filter(({ m }) => arr(p.modules).includes(m.id)).map(({ m }) => link(at, `${AT.about}#${m.id}`, m.name)).join(', ');
  const entry = (p) => [
    `<section class="entry">${heading(3, p.id, [p.id], esc(p.name))}<p>${p.summary ? esc(p.summary) : notYet()}</p>`,
    `<p><strong>Where people meet it:</strong> ${metIn(p) || NONE}</p>`,
    listed('Uses', links.filter((l) => l.from === p).map((l) => [l.to, l.how])),
    listed('Used by', links.filter((l) => l.to === p).map((l) => [l.from, l.how])),
    `${doubt(ctx, p)}</section>`,
  ].join('');
  const groups = Object.entries(TYPE_NAME).map(([type, name]) => ({ type, name, mine: parts.filter((p) => p.type === type) })).filter((g) => g.mine.length);
  return { title: TITLE.technical, path: at, body: [
    `<p class="crumbs">${link(at, AT.home, 'Start')}</p><h1>${TITLE.technical}</h1>`,
    `<p class="lead">For developers: the parts ${esc(ctx.product.name)} is built from, and what each one uses the others for.</p>`,
    ...(parts.length ? [pictures(kit, parts), ...groups.map(({ type, name, mine }) => `${heading(2, `type-${type}`, mine.map((p) => p.id), `${name}s`)}${mine.map(entry).join('\n')}`)] : [`<p>${notYet()}</p>`]),
  ].join('\n') };
}

module.exports = { TITLE, technicalPage };
