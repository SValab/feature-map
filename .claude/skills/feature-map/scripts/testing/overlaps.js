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

module.exports = { overlaps };
