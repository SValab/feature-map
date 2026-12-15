'use strict';

const strictlyOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const segments = (link) => link.pts.slice(1).map((q, k) => {
  const p = link.pts[k];
  return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) };
});
const inside = (at, from, size) => at > from && at < from + size;
const along = (start, length, from, size) => start < from + size && start + length > from;
const runsThrough = (seg, r) => (seg.w === 0
  ? inside(seg.x, r.x, r.w) && along(seg.y, seg.h, r.y, r.h)
  : inside(seg.y, r.y, r.h) && along(seg.x, seg.w, r.x, r.w));
const name = (link) => `${link.from}->${link.to}`;

function overlaps({ boxes, texts, links }) {
  const found = [];
  const pairs = (list, what, label) => list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
    if (strictlyOverlap(a, b)) found.push({ a: label(a), b: label(b), what });
  }));
  pairs(boxes, 'box on box', (b) => b.id);
  pairs(texts, 'text on text', (t) => `text at ${t.x},${t.y}`);
  for (const link of links) {
    if (link.label) {
      for (const other of links.filter((o) => o !== link)) {
        if (segments(other).some((s) => runsThrough(s, link.label))) found.push({ a: `label of ${name(link)}`, b: name(other), what: 'label on another link' });
      }
      for (const box of boxes) if (strictlyOverlap(link.label, box)) found.push({ a: `label of ${name(link)}`, b: box.id, what: 'label on a box' });
    }
    for (const box of boxes.filter((b) => b.id !== link.from && b.id !== link.to)) {
      if (segments(link).some((s) => runsThrough(s, box))) found.push({ a: name(link), b: box.id, what: 'link through a box' });
    }
  }
  return found;
}

const NEAR = 0.6;
const NO_BOX = ['start', 'day axis'];
const touches = (p, r) => p.x >= r.x - NEAR && p.x <= r.x + r.w + NEAR && p.y >= r.y - NEAR && p.y <= r.y + r.h + NEAR;

function detached({ boxes, links }, runsDown) {
  const joins = ({ from, to, pts }) => {
    const [first, second, beforeLast, last] = [pts[0], pts[1], pts[pts.length - 2], pts[pts.length - 1]];
    const leaves = (b) => touches(first, b) && (!runsDown || (first.y >= b.y + b.h / 2 && second.y > first.y));
    const arrives = (b) => touches(last, b) && (!runsDown || (last.y <= b.y + b.h / 2 && beforeLast.y < last.y));
    return (NO_BOX.includes(from) || boxes.some((b) => b.id === from && leaves(b))) && boxes.some((b) => b.id === to && arrives(b));
  };
  return links.filter((l) => !joins(l)).map((l) => ({ a: name(l), what: 'link off its boxes' }));
}

const numbersIn = (text) => text.match(/-?[\d.]+/g).map(Number);
const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < NEAR);

function undrawn({ svg, geometry: { boxes, links } }) {
  const each = (pattern, shape) => [...svg.matchAll(pattern)].map((m) => shape(m.slice(1).flatMap(numbersIn)));
  const shapes = [
    ...each(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"/g, (n) => n),
    ...each(/<circle cx="([^"]*)" cy="([^"]*)" r="([^"]*)"/g, ([x, y, r]) => [x - r, y - r, 2 * r, 2 * r]),
    ...each(/<polygon points="([^"]*)"/g, ([x, top, right, , , bottom, left]) => [left, top, right - left, bottom - top]),
  ];
  const lines = [
    ...each(/<path d="(M[^"]*)"[^>]* marker-end=/g, (n) => [...n.slice(0, 2), ...n.slice(-2)]),
    ...each(/<line x1="([^"]*)" y1="([^"]*)" x2="([^"]*)" y2="([^"]*)"/g, (n) => n),
  ];
  const ends = ({ pts }) => [pts[0], pts[pts.length - 1]].flatMap((p) => [p.x, p.y]);
  return [
    ...boxes.filter((b) => !shapes.some((s) => near([b.x, b.y, b.w, b.h], s))).map((b) => ({ a: b.id, what: 'box not in the SVG' })),
    ...links.filter((l) => !lines.some((s) => near(ends(l), s))).map((l) => ({ a: name(l), what: 'link not in the SVG' })),
  ];
}

const LINK_ENDS = { boxes: (g) => detached(g, false), down: (g) => detached(g, true), lifelines: () => [] };
const faults = (drawing, linkEnds = 'boxes') => [...overlaps(drawing.geometry), ...LINK_ENDS[linkEnds](drawing.geometry), ...undrawn(drawing)];

module.exports = { overlaps, faults };
