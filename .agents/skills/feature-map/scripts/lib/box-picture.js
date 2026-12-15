'use strict';
const { STYLE, esc, linkedTo, wrap, LINK_LABEL, svgOpen, arrowedPath, labelBoxSvg, withRoomForLabels, ROOM_AFTER_MISSED_ROUNDS } = require('./svg');

const C = STYLE.color;
const NOTE_LINE = STYLE.labelLineHeight + 3;

function box({ id, kind, name, note = null, heavy = false }) {
  const lines = wrap(name, 22, 3);
  const tw = Math.max(...lines.map((l) => l.length * STYLE.charWidth), note ? note.length * STYLE.labelCharWidth : 0);
  const th = lines.length * STYLE.lineHeight + (note ? NOTE_LINE : 0);
  return { id, kind, lines, note, tw, th, w: Math.round(tw + 28), h: th + 18, shape: 'rect', inset: 0.1, heavy };
}

function render(scene, { slug, title, href }) {
  let maxX = 0;
  let maxY = 0;
  const grow = (x, y) => { maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  scene.nodes.forEach((n) => grow(n.x + n.w, n.y + n.h));
  scene.edges.forEach((e) => {
    e.pts.forEach((p) => grow(p.x, p.y));
    if (e.labelBox) grow(e.labelBox.x + e.labelBox.w, e.labelBox.y + e.labelBox.h);
  });
  const parts = [svgOpen(Math.ceil(maxX + 32), Math.ceil(maxY + 24), slug, title)];
  for (const e of scene.edges) parts.push(arrowedPath(e.pts, 8, e.dashed, slug));
  for (const n of scene.nodes) {
    const cx = n.x + n.w / 2;
    const top = n.y + n.h / 2 - n.th / 2 + STYLE.lineHeight - 3.5;
    const below = top + (n.lines.length - 1) * STYLE.lineHeight + NOTE_LINE;
    const shape = `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${n.heavy ? C.paper : C.paper2}" stroke="${C.ink}" stroke-width="${n.heavy ? 1.6 : 1}"/>`
      + `<text text-anchor="middle" font-size="${STYLE.size}" font-weight="600" fill="${C.ink}">${n.lines.map((l, i) => `<tspan x="${cx}" y="${top + i * STYLE.lineHeight}">${esc(l)}</tspan>`).join('')}</text>`
      + (n.note ? `<text x="${cx}" y="${below}" text-anchor="middle" font-size="${STYLE.labelSize}" fill="${C.soft}">${esc(n.note)}</text>` : '');
    parts.push(linkedTo(href(n.id), shape));
  }
  for (const { labelBox: b } of scene.edges.filter((e) => e.labelBox)) {
    parts.push(labelBoxSvg(b));
  }
  parts.push('</svg>');
  return {
    svg: parts.join(''),
    geometry: {
      boxes: scene.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, kind: n.kind })),
      texts: [
        ...scene.nodes.map((n) => ({ x: n.x + n.w / 2 - n.tw / 2, y: n.y + n.h / 2 - n.th / 2, w: n.tw, h: n.th })),
        ...scene.edges.filter((e) => e.labelBox).map(({ labelBox: b }) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      ],
      links: scene.edges.map((e) => ({ from: e.from, to: e.to, pts: e.pts, ...(e.labelBox ? { label: { x: e.labelBox.x, y: e.labelBox.y, w: e.labelBox.w, h: e.labelBox.h } } : {}) })),
    },
  };
}

const MARGIN = 16;
const LABEL_ROOM = LINK_LABEL.chars * STYLE.labelCharWidth + 20;

function shift(scene, dx, keep = () => false) {
  for (const n of scene.nodes) n.x += dx;
  for (const e of scene.edges) {
    e.pts = e.pts.map((p) => (keep(e, p) ? p : { x: p.x + dx, y: p.y }));
    if (e.labelBox) e.labelBox.x += dx;
  }
}

const onBackLane = (e, p) => e.dashed && p.x === Math.min(...e.pts.map((q) => q.x));
const roomForLabelsBetweenBackLanesAndBoxes = (scene) => shift(scene, LABEL_ROOM, onBackLane);

function drawBoxes({ boxes, links }, { layered, placeLabels, slug, title, href = () => null }) {
  const nodes = boxes.map(box);
  const sources = boxes.map((b) => b.id).filter((id) => !links.some((l) => l.to === id));
  const scene = withRoomForLabels((crowded) => {
    const laidOut = layered(nodes, links, sources.length ? sources : [boxes[0].id], null, crowded);
    roomForLabelsBetweenBackLanesAndBoxes(laidOut);
    return laidOut;
  }, placeLabels, ROOM_AFTER_MISSED_ROUNDS.beside);
  shift(scene, MARGIN - Math.min(...scene.nodes.map((n) => n.x), ...scene.edges.flatMap((e) => [...e.pts.map((p) => p.x), ...(e.labelBox ? [e.labelBox.x] : [])])));
  return render(scene, { slug, title, href });
}

module.exports = { drawBoxes };
