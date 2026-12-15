'use strict';
const { arr } = require('./store');
const { STYLE, stepHook, wrap, svgOpen, legend, textBlock } = require('./svg');
const { readingOrder } = require('./reading-order');

const C = STYLE.color;
const LAYERS = [
  { id: 'person', name: 'The person does' },
  { id: 'seen', name: 'They see' },
  { id: 'behind', name: 'Behind the scenes', hidden: true },
  { id: 'support', name: 'Other systems', hidden: true, onlyWhenUsed: true },
];
const GRID_LEFT = 150;
const COL = 208;
const COLUMN_GAP = 16;
const PAD = 8;
const GAP = 6;
const ROW = 56;
const TOP = 16;
const VISIBILITY_BAND = 20;
const RULE_BAND = 8;
const CHARS = Math.floor((COL - 2 * PAD) / STYLE.charWidth);
const ACTOR_CHARS = Math.floor((COL - 2 * PAD) / STYLE.labelCharWidth);
const LABEL_CHARS = Math.floor((GRID_LEFT - 28) / STYLE.labelCharWidth);

const LOOK = {
  decision: { fill: C.paper2 },
  external: { stroke: C.link },
  success: { stroke: C.accent, fill: C.tint },
  failure: { stroke: C.soft, dash: '5,4', text: C.soft },
};
const lookOf = (step, outcomeResult) => LOOK[step.type === 'outcome' ? outcomeResult(step.outcome) : step.type] || {};
const rect = (x, y, w, h, s) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${s.fill || C.paper}" stroke="${s.stroke || C.ink}" stroke-width="1"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;

function drawBlueprint(w, route, stages, outcomeResult, slug) {
  const columns = stages.length ? stages : [{ id: w.id, name: w.name }];
  const cells = new Map();
  const cell = (col, layer) => `${col}|${layer}`;
  for (const { step, stage } of readingOrder(w, route, stages)) {
    const key = cell(stage ?? 0, step.layer);
    if (!cells.has(key)) cells.set(key, []);
    const who = step.actor ? wrap(step.actor, ACTOR_CHARS, Infinity) : [];
    const lines = wrap(`${step.type === 'decision' ? '? ' : ''}${step.description}`, CHARS, Infinity);
    cells.get(key).push({ step, who, lines, h: 2 * PAD + who.length * STYLE.labelLineHeight + lines.length * STYLE.lineHeight });
  }
  const rows = LAYERS.filter((l) => !l.onlyWhenUsed || arr(w.steps).some((s) => s.layer === l.id));

  const parts = [];
  const boxes = [];
  const texts = [];
  const write = (...args) => {
    const { svg, box } = textBlock(...args);
    parts.push(svg);
    texts.push(box);
    return box.h;
  };
  const x = (i) => GRID_LEFT + i * (COL + COLUMN_GAP);
  const right = x(columns.length) - COLUMN_GAP;

  const heads = columns.map((c) => wrap(c.name, CHARS, Infinity));
  const headH = Math.max(...heads.map((l) => l.length)) * STYLE.lineHeight + 2 * PAD;
  columns.forEach((c, i) => {
    boxes.push({ id: c.id, kind: 'column', x: x(i), y: TOP, w: COL, h: headH });
    parts.push(rect(x(i), TOP, COL, headH, { fill: C.paper2, stroke: C.rule }));
    write(x(i) + COL / 2, TOP + PAD, heads[i], { weight: 600, anchor: 'middle' });
  });

  let y = TOP + headH + 12;
  const stackHeight = (list) => list.reduce((h, n) => h + n.h, 0) + GAP * Math.max(0, list.length - 1);
  rows.forEach((layer, r) => {
    const rowH = Math.max(ROW, ...columns.map((_, i) => stackHeight(cells.get(cell(i, layer.id)) || []))) + 2 * PAD;
    if (layer.hidden) parts.push(`<rect x="${GRID_LEFT - 8}" y="${y}" width="${right - GRID_LEFT + 16}" height="${rowH}" fill="${C.wash}"/>`);
    write(GRID_LEFT - 16, y + PAD, wrap(layer.name, LABEL_CHARS, Infinity), { size: STYLE.labelSize, fill: C.soft, anchor: 'end' });
    columns.forEach((_, i) => {
      let top = y + PAD;
      for (const n of cells.get(cell(i, layer.id)) || []) {
        const look = lookOf(n.step, outcomeResult);
        boxes.push({ id: n.step.id, kind: n.step.type, x: x(i), y: top, w: COL, h: n.h });
        parts.push(`<g${stepHook(n.step)}>${rect(x(i), top, COL, n.h, look)}`);
        const actorHeight = n.who.length ? write(x(i) + PAD, top + PAD, n.who, { size: STYLE.labelSize, fill: C.soft }) : 0;
        write(x(i) + PAD, top + PAD + actorHeight, n.lines, { fill: look.text || C.ink });
        parts.push('</g>');
        top += n.h + GAP;
      }
    });
    y += rowH;
    const next = rows[r + 1];
    if (!next) return;
    if (layer.id === 'seen' && next.hidden) {
      const at = y + VISIBILITY_BAND / 2;
      parts.push(`<line data-visibility="" x1="${GRID_LEFT - 8}" y1="${at}" x2="${right + 8}" y2="${at}" stroke="${C.ink}" stroke-width="2"/>`);
      write(GRID_LEFT - 16, at - STYLE.labelLineHeight / 2, ['Line of visibility'], { size: STYLE.labelSize, fill: C.ink, weight: 600, anchor: 'end' });
      y += VISIBILITY_BAND;
    } else {
      parts.push(`<line x1="${GRID_LEFT - 8}" y1="${y + RULE_BAND / 2}" x2="${right + 8}" y2="${y + RULE_BAND / 2}" stroke="${C.rule}"/>`);
      y += RULE_BAND;
    }
  });

  const swatch = (s) => (sx, sy) => rect(sx, sy - 8, 18, 12, s);
  const key = legend([
    { text: 'Line of visibility: the person sees nothing below it', swatch: (sx, sy) => `<line x1="${sx}" y1="${sy - 2}" x2="${sx + 18}" y2="${sy - 2}" stroke="${C.ink}" stroke-width="2"/>` },
    { text: 'Hidden work', swatch: swatch({ fill: C.wash, stroke: C.rule }) },
    { text: '? A check, shown without its branches', swatch: swatch(LOOK.decision) },
    { text: 'Ends well', swatch: swatch(LOOK.success) },
    { text: 'Refused or fails', swatch: swatch(LOOK.failure) },
  ], y + 30);
  const W = Math.ceil(Math.max(right + 24, key.right));
  const H = Math.ceil(y + 54);
  return {
    svg: [svgOpen(W, H, slug, w.name), ...parts, key.svg, '</svg>'].join(''),
    geometry: { boxes, texts: [...texts, ...key.texts], links: [] },
  };
}

module.exports = { drawBlueprint };
