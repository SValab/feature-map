'use strict';

// Browsers render the text, so its widths are estimated per character, and hold only for this font at these sizes.
const STYLE = {
  font: '"Segoe UI", system-ui, -apple-system, sans-serif',
  size: 12, charWidth: 6.6, lineHeight: 15,
  labelSize: 10.5, labelCharWidth: 6.0, labelLineHeight: 13,
  color: { paper: '#ffffff', paper2: '#f1ede4', wash: '#f7f5f0', ink: '#1d2328', soft: '#58616a', rule: '#d9d3c7', accent: '#0f5c5a', tint: '#e7efee', link: '#2e5aa8', tag: '#7a2f7a' },
};

const BUDGET = { boxes: 9, links: 12, lifelines: 5, messages: 12 };
const overBudget = (counts) => Object.entries(counts).filter(([what, n]) => n > BUDGET[what]);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const linkedTo = (href, svg) => (href ? `<a href="${esc(href)}">${svg}</a>` : svg);

const NODE_STYLE = {
  action: {},
  decision: { fill: STYLE.color.paper2 },
  external: { stroke: STYLE.color.link },
  wait: { dash: '2,3' },
  success: { stroke: STYLE.color.accent, fill: STYLE.color.tint, width: 1.6 },
  failure: { stroke: STYLE.color.soft, dash: '5,4', text: STYLE.color.soft },
  neutral: {},
  stage: { width: 1.8 },
  stub: { stroke: STYLE.color.soft, dash: '3,3', text: STYLE.color.soft, width: 1 },
};
const paint = (s, width = s.width || 1.2) => `fill="${s.fill || STYLE.color.paper}" stroke="${s.stroke || STYLE.color.ink}" stroke-width="${width}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}`;
const centredLines = (attrs, x, y, lineHeight, lines) => `<text ${attrs}>${lines.map((l, k) => `<tspan x="${x}" y="${y + k * lineHeight}">${esc(l)}</tspan>`).join('')}</text>`;
const nodeText = (n, s) => centredLines(`text-anchor="middle" font-size="${STYLE.size}" fill="${s.text || STYLE.color.ink}" font-weight="${n.type === 'outcome' ? 600 : 500}"`, n.x + n.w / 2, n.y + n.h / 2 - ((n.lines.length - 1) * STYLE.lineHeight) / 2 + 4, STYLE.lineHeight, n.lines);
const checkBadge = (n) => `<circle cx="${n.x + 9}" cy="${n.y + 9}" r="6" fill="${STYLE.color.ink}"/><text x="${n.x + 9}" y="${n.y + 12}" text-anchor="middle" font-size="9" font-weight="700" fill="${STYLE.color.paper}">?</text>`;

const labelBoxSvg = (b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="3" fill="${STYLE.color.paper}"/><text font-size="${STYLE.labelSize}" fill="${STYLE.color.ink}" text-anchor="middle">${b.lines.map((l, i) => `<tspan x="${b.x + b.w / 2}" y="${b.y + 12 + i * STYLE.labelLineHeight}">${esc(l)}</tspan>`).join('')}</text>`;

const hook = (name, id, onlyWhen) => ` data-${name}="${esc(id)}"${onlyWhen ? ` data-only-when="${esc(JSON.stringify(onlyWhen))}"` : ''}`;
const stepHook = (step) => hook('step', step.id, step.only_when);
const linkHook = (t) => hook('link', `${t.from}->${t.to}`, t.only_when);

function wrap(text, max, maxLines) {
  const lines = [];
  for (const word of String(text).replace(/\s+/g, ' ').trim().split(' ')) {
    if (lines.length && (lines[lines.length - 1] + ' ' + word).length <= max) lines[lines.length - 1] += ' ' + word;
    else lines.push(word);
  }
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, max - 1) + '…';
  }
  return lines;
}

const LINK_LABEL = { chars: 20, lines: 4 };
const linkLabelText = (label) => String(label).replace(/\.$/, '');
const linkLabelLines = (label) => wrap(linkLabelText(label), LINK_LABEL.chars, LINK_LABEL.lines);

function roundedPath(pts, radius) {
  let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i + 1 < pts.length; i++) {
    const [p0, p1, p2] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    const a = { x: p1.x + ((p0.x - p1.x) / l1) * r, y: p1.y + ((p0.y - p1.y) / l1) * r };
    const b = { x: p1.x + ((p2.x - p1.x) / l2) * r, y: p1.y + ((p2.y - p1.y) / l2) * r };
    d += ` L${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }
  const l = pts[pts.length - 1];
  return `${d} L${l.x.toFixed(1)} ${l.y.toFixed(1)}`;
}

const svgOpen = (W, H, slug, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(STYLE.font)}" role="img" aria-labelledby="${slug}-t"><title id="${slug}-t">${esc(title)}</title>`
  + `<defs>${[['ar', STYLE.color.soft], ['ak', STYLE.color.ink]].map(([id, fill]) => `<marker id="${slug}-${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1 L9 5 L0 9 z" fill="${fill}"/></marker>`).join('')}</defs>`;

const arrowedPath = (pts, radius, dashed, slug, heavy = false) => `<path d="${roundedPath(pts, radius)}" fill="none" stroke="${heavy ? STYLE.color.ink : STYLE.color.soft}" stroke-width="${heavy ? 1.7 : 1.2}"${dashed ? ' stroke-dasharray="5,4"' : ''} marker-end="url(#${slug}-${heavy ? 'ak' : 'ar'})"/>`;

const startMark = (dot, from, to, slug) => `<circle cx="${dot.x}" cy="${dot.y}" r="4" fill="${STYLE.color.ink}"/><line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="${STYLE.color.soft}" stroke-width="1.2" marker-end="url(#${slug}-ar)"/>`;

function legend(items, y) {
  let x = 16;
  const keys = items.map(({ text, swatch }) => {
    const key = { text, swatch, at: x, label: { x: x + 24, w: text.length * 6.2 } };
    x += 24 + text.length * 6.2 + 18;
    return key;
  });
  return {
    svg: keys.map((k) => `${k.swatch(k.at, y)}<text x="${k.label.x}" y="${y + 2}" font-size="${STYLE.labelSize}" fill="${STYLE.color.soft}">${esc(k.text)}</text>`).join(''),
    texts: keys.map((k) => ({ x: k.label.x, y: y - 8, w: k.label.w, h: 13 })),
    right: Math.max(...keys.map((k) => k.label.x + k.label.w + 16)),
  };
}

function textBlock(x, y, lines, { size = STYLE.size, weight = 400, fill = STYLE.color.ink, anchor = 'start', attrs = '' } = {}) {
  const small = size !== STYLE.size;
  const lh = small ? STYLE.labelLineHeight : STYLE.lineHeight;
  const w = Math.max(...lines.map((l) => l.length)) * (small ? STYLE.labelCharWidth : STYLE.charWidth);
  const left = { start: x, middle: x - w / 2, end: x - w }[anchor];
  return {
    svg: `<text font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${attrs}>${lines.map((l, i) => `<tspan x="${x}" y="${y + size + i * lh}">${esc(l)}</tspan>`).join('')}</text>`,
    box: { x: left, y, w, h: lines.length * lh },
  };
}

const nthOf = (size, k, count) => (size * (k + 1)) / (count + 1);
const evenly = (from, size, list, set) => list.forEach((item, k) => set(item, from + nthOf(size, k, list.length)));

function stackRuns(size, runs, roomAbove) {
  const spacing = nthOf(size, 0, runs.length);
  let extra = 0;
  const stacked = runs.map((run, k) => {
    extra += Math.max(0, roomAbove(run) - spacing);
    return { run, offset: nthOf(size, k, runs.length) + extra };
  });
  return { placed: stacked, size: size + extra };
}

const crowdedFirst = (edges, crowded) => edges.map((e, i) => [e, i]).sort(([, a], [, b]) => crowded.has(b) - crowded.has(a));

const hit = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const segRect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
const LABEL_SPOTS = [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95, 0.4, 0.6, 0.22, 0.78];
const CRAMPED = 5;

function placeLabels(scene, crowded, { size, spots, gap, orderCost, onTheLine = 0, fixed = [] }) {
  const placed = [];
  const missed = [];
  crowdedFirst(scene.edges, crowded).forEach(([e, i]) => {
    const label = size(e);
    if (!label) return;
    const { lines, w, h } = label;
    const roomy = [];
    const cramped = [];
    e.pts.slice(1).forEach((b, si) => {
      const a = e.pts[si];
      const vert = Math.abs(a.x - b.x) < 0.5;
      const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      const roomyOrCramped = (vert ? len >= h + 4 : len >= w * 0.5) ? roomy : cramped;
      for (const t of spots) {
        const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (vert) for (const side of [1, -1]) roomyOrCramped.push({ x: side > 0 ? a.x + gap.beside : a.x - gap.beside - w, y: at.y - h / 2, w, h });
        else for (const side of [-1, 1]) roomyOrCramped.push({ x: at.x - w / 2, y: side < 0 ? a.y - gap.above - h : a.y + gap.above, w, h });
        if (onTheLine && len >= (vert ? h : w) + 16) roomy.push({ x: at.x - w / 2, y: at.y - h / 2, w, h, penalty: onTheLine });
      }
    });
    let best = null;
    [...roomy, ...cramped.map((r) => ({ ...r, penalty: CRAMPED }))].forEach((r, order) => {
      if (r.x < 2 || r.y < 2) return;
      const hits = [...scene.nodes, ...fixed, ...placed].filter((f) => hit(r, f, 2)).length
        + scene.edges.filter((o) => o !== e).reduce((n, o) => n + o.pts.slice(1).filter((q, k) => hit(r, segRect(o.pts[k], q), 2)).length, 0);
      const cost = order * orderCost + (r.penalty || 0) + 10 * hits;
      if (!best || cost < best.cost) best = { r, cost, hits };
    });
    const r = best ? best.r : { x: e.pts[0].x + gap.beside, y: e.pts[0].y, w, h };
    if (!best || best.hits) missed.push(i);
    placed.push(r);
    e.labelBox = { x: r.x, y: r.y, w, h, lines };
  });
  return missed;
}

const ROOM_AFTER_MISSED_ROUNDS = { above: 1, beside: 2 };
const missedRounds = (crowded, i) => crowded.get(i) || 0;

function withRoomForLabels(layout, placeLabels, mostRounds) {
  const crowded = new Map();
  for (;;) {
    const scene = layout(crowded);
    const missed = placeLabels(scene, crowded).filter((i) => missedRounds(crowded, i) < mostRounds);
    if (!missed.length) return scene;
    missed.forEach((i) => crowded.set(i, missedRounds(crowded, i) + 1));
  }
}

module.exports = { STYLE, BUDGET, overBudget, esc, linkedTo, NODE_STYLE, paint, centredLines, nodeText, checkBadge, labelBoxSvg, evenly, LABEL_SPOTS, placeLabels, hook, stepHook, linkHook, wrap, LINK_LABEL, linkLabelLines, svgOpen, arrowedPath, startMark, legend, textBlock, stackRuns, ROOM_AFTER_MISSED_ROUNDS, missedRounds, withRoomForLabels };
