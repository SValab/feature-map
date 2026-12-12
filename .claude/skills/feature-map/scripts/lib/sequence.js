'use strict';
const { arr, stepsById } = require('./store');
const { stageOf } = require('./split');
const { STYLE, overBudget, esc, linkedTo, stepHook, linkHook, wrap, svgOpen, arrowedPath, legend, textBlock } = require('./svg');
const { drawInLaneStages, lanesOf, actorOf } = require('./lanes');

const C = STYLE.color;
const COL = 210;
const X0 = 24;
const HEAD = { top: 14, chars: 24, inset: 20 };
const SELF = { chars: 26, reach: 22, gap: 30 };
const WAY = { indent: 18, marker: 26, pad: 10 };
const MARK = 7;

const sentence = (text) => {
  const t = String(text).trim();
  return /[.?!]$/.test(t) ? t : `${t}.`;
};
const charsThatFit = (width, charWidth = STYLE.charWidth) => Math.floor(width / charWidth);
const withoutStop = (condition) => String(condition).trim().replace(/\.$/, '');
const guard = (t) => (t.condition ? `If ${withoutStop(t.condition)}` : 'Otherwise');

function rowsOf(flow, route, stages) {
  const steps = stepsById(flow);
  const links = arr(flow.transitions).filter((t) => steps.has(t.from) && steps.has(t.to));
  const out = (id) => links.filter((t) => t.from === id);
  const stageAt = stageOf(stages);
  const told = new Set();
  const rows = [];
  let current;
  const enter = (id) => {
    const i = stageAt.get(id);
    if (i === undefined || i === current) return;
    current = i;
    rows.push({ kind: 'heading', text: `Stage ${i + 1}: ${stages[i].name}` });
  };

  const otherWay = (t, at, depth) => {
    const passed = [];
    let ends = '';
    for (let id = t.to; id;) {
      const s = steps.get(id);
      const onRoute = route.indexOf(id);
      if (s.type === 'stub') ends = sentence(s.description);
      else if (s.type === 'outcome') ends = `${sentence(s.description)} The task ends here.`;
      else if (onRoute >= 0) ends = `${onRoute <= at ? 'It goes back to an earlier step' : 'It rejoins the usual route'}: ${sentence(s.description)}`;
      else if (told.has(id)) ends = `It goes on as above: ${sentence(s.description)}`;
      if (ends) break;
      told.add(id);
      passed.push(s);
      const next = out(id);
      id = next.length === 1 ? next[0].to : null;
    }
    if (passed.length) enter(passed[0].id);
    const first = steps.get(t.to);
    rows.push({ kind: 'way', link: t, step: route.includes(t.to) || first.type === 'stub' ? null : first, depth, text: `${guard(t)} → ${[...passed.map((s) => sentence(s.description)), ends].filter(Boolean).join(' ')}` });
    if (!ends && passed.length) out(passed[passed.length - 1].id).forEach((n) => otherWay(n, at, depth + 1));
  };

  route.forEach((id, at) => {
    const step = steps.get(id);
    const before = steps.get(route[at - 1]);
    const prev = before && before.type !== 'stub' ? before : undefined;
    const link = before && links.find((t) => t.from === before.id && t.to === id);
    enter(id);
    if (step.type === 'stub') rows.push({ kind: 'stub', step });
    else rows.push({ kind: prev && actorOf(prev) !== actorOf(step) ? 'message' : 'self', step, prev, link });
    out(id).filter((t) => t.to !== route[at + 1]).forEach((t) => otherWay(t, at, 0));
  });
  return rows;
}

function rowLabel(r, x, y, chars, anchor) {
  const carries = r.link && r.link.carries ? [textBlock(x, y, wrap(r.link.carries, chars, Infinity), { size: STYLE.labelSize, weight: 600, anchor })] : [];
  const top = carries.length ? y + carries[0].box.h : y;
  const condition = r.link && r.link.condition ? `[${withoutStop(r.link.condition)}] ` : '';
  const blocks = [...carries, textBlock(x, top, wrap(`${condition}${r.step.description}`, chars, Infinity), { size: STYLE.labelSize, fill: carries.length ? C.soft : C.ink, anchor })];
  return { svg: blocks.map((b) => b.svg).join(''), boxes: blocks.map((b) => b.box), h: blocks.reduce((h, b) => h + b.box.h, 0) };
}

function marker(step, x, y, drawing) {
  if (step.type === 'decision') return `<polygon points="${x},${y - MARK} ${x + MARK},${y} ${x},${y + MARK} ${x - MARK},${y}" fill="${C.paper2}" stroke="${C.ink}" stroke-width="1.2"/>`;
  if (step.type !== 'outcome') return '';
  const result = drawing.outcomeResult(step.outcome);
  const look = { success: `fill="${C.accent}"`, failure: `fill="${C.paper}" stroke="${C.soft}" stroke-dasharray="3,2"` }[result] || `fill="${C.ink}"`;
  return `<circle cx="${x}" cy="${y}" r="${MARK - 1}" ${look}/>`;
}
const marked = (step) => step.type === 'decision' || step.type === 'outcome';
const linked = (link, svg) => (link ? `<g${linkHook(link)}>${svg}</g>` : svg);

const ROWS = {
  heading: (r, y, drawing) => {
    const t = textBlock(drawing.left + 8, y + 8, wrap(r.text, charsThatFit(drawing.right - drawing.left - 16), Infinity), { weight: 700, fill: C.accent });
    drawing.svg.push(`<g data-stage="${esc(r.text)}"><line x1="${drawing.left}" y1="${y}" x2="${drawing.right}" y2="${y}" stroke="${C.accent}" stroke-width="1.2" stroke-dasharray="6,4"/>${t.svg}</g>`);
    drawing.texts.push(t.box);
    return t.box.h + 22;
  },
  stub: (r, y, drawing) => {
    const [x, w] = [drawing.left + 10, drawing.right - drawing.left - 20];
    const t = textBlock(x + 12, y + 6, wrap(r.step.description, charsThatFit(w - 24), Infinity), { fill: C.soft });
    const h = t.box.h + 12;
    drawing.svg.push(linkedTo(r.step.link, `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${C.paper}" stroke="${C.soft}" stroke-dasharray="3,3"/>${t.svg}`));
    drawing.boxes.push({ id: r.step.id, x, y, w, h, kind: 'stub' });
    drawing.texts.push(t.box);
    return h + 14;
  },
  message: (r, y, drawing) => {
    const [xf, xa] = [drawing.x(actorOf(r.prev)), drawing.x(actorOf(r.step))];
    const label = rowLabel(r, (xf + xa) / 2, y, Math.max(18, charsThatFit(Math.abs(xa - xf) - 24, STYLE.labelCharWidth)), 'middle');
    const ay = y + label.h + 8;
    const dir = Math.sign(xa - xf);
    const pts = [{ x: xf + dir * 4, y: ay }, { x: xa - dir * (marked(r.step) ? MARK + 3 : 4), y: ay }];
    const notice = !!r.prev.async;
    drawing.svg.push(`<g${stepHook(r.step)}>`, linked(r.link, arrowedPath(pts, 0, notice, drawing.slug, !notice)), label.svg, marker(r.step, xa, ay, drawing), '</g>');
    drawing.texts.push(...label.boxes);
    drawing.links.push({ from: r.prev.id, to: r.step.id, pts });
    return label.h + 26;
  },
  self: (r, y, drawing) => {
    const x = drawing.x(actorOf(r.step));
    const label = rowLabel(r, x + SELF.gap, y, SELF.chars, 'start');
    const end = y + 4 + Math.max(14, label.h);
    drawing.svg.push(`<g${stepHook(r.step)}>`);
    if (r.prev) {
      const pts = [{ x: x + 4, y: y + 4 }, { x: x + SELF.reach, y: y + 4 }, { x: x + SELF.reach, y: end }, { x: x + (marked(r.step) ? MARK + 3 : 4), y: end }];
      drawing.svg.push(linked(r.link, arrowedPath(pts, 4, !!r.prev.async, drawing.slug)));
      drawing.links.push({ from: r.prev.id, to: r.step.id, pts });
    } else drawing.svg.push(`<circle cx="${x}" cy="${y + 4}" r="4" fill="${C.ink}"/>`);
    drawing.svg.push(label.svg, marker(r.step, x, r.prev ? end : y + 4, drawing), '</g>');
    drawing.texts.push(...label.boxes);
    return Math.max(end - y, label.h) + 18;
  },
  way: (r, y, drawing) => {
    const x = drawing.left + 10 + r.depth * WAY.indent;
    const w = drawing.right - 10 - x;
    const t = textBlock(x + WAY.marker + WAY.pad, y + 6, wrap(r.text, Math.max(20, charsThatFit(w - WAY.marker - 2 * WAY.pad)), Infinity));
    const h = t.box.h + 12;
    const { from, to } = r.link;
    const way = `<g data-way="${esc(`${from} ${to}`)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${C.wash}" stroke="${C.rule}"/>`
      + `<rect x="${x}" y="${y}" width="${WAY.marker}" height="${h}" rx="4" fill="${C.paper2}"/><text x="${x + WAY.marker / 2}" y="${y + h / 2 + 4}" text-anchor="middle" font-size="${STYLE.labelSize}" font-weight="700" fill="${C.soft}">↳</text>${t.svg}</g>`;
    drawing.svg.push(linked(r.link, r.step ? `<g${stepHook(r.step)}>${way}</g>` : way));
    drawing.boxes.push({ id: `way:${from}>${to}`, x, y, w, h, kind: 'way' });
    drawing.texts.push(t.box);
    return h + 8;
  },
};

const swatchLine = (stroke, width, dash) => (x, y) => `<line x1="${x}" y1="${y - 2}" x2="${x + 18}" y2="${y - 2}" stroke="${stroke}" stroke-width="${width}"${dash ? ' stroke-dasharray="5,4"' : ''}/>`;
const LEGEND = [
  { text: 'Message, and the step it starts', swatch: swatchLine(C.ink, 1.7) },
  { text: 'Notice, with no reply awaited', swatch: swatchLine(C.soft, 1.2, true) },
  { text: 'Another way it can go at this step', swatch: (x, y) => `<rect x="${x}" y="${y - 8}" width="18" height="12" rx="3" fill="${C.wash}" stroke="${C.rule}"/>` },
  { text: 'Check', swatch: (x, y) => `<polygon points="${x + 9},${y - 9} ${x + 16},${y - 2} ${x + 9},${y + 5} ${x + 2},${y - 2}" fill="${C.paper2}" stroke="${C.ink}" stroke-width="1.2"/>` },
  { text: 'Succeeds', swatch: (x, y) => `<circle cx="${x + 9}" cy="${y - 2}" r="6" fill="${C.accent}"/>` },
];

function render(rows, lanes, { title, slug }, outcomeResult) {
  const index = new Map(lanes.map((name, k) => [name, k]));
  const drawing = { svg: [], boxes: [], texts: [], links: [], slug, outcomeResult, left: X0, right: X0 + lanes.length * COL, x: (actor) => X0 + COL / 2 + index.get(actor) * COL };
  const heads = lanes.map((name) => {
    const t = textBlock(drawing.x(name), HEAD.top + 8, wrap(name, HEAD.chars, Infinity), { weight: 600, anchor: 'middle' });
    const box = { id: `lifeline:${name}`, x: drawing.x(name) - (COL - 2 * HEAD.inset) / 2, y: HEAD.top, w: COL - 2 * HEAD.inset, h: t.box.h + 16, kind: 'lifeline' };
    drawing.boxes.push(box);
    drawing.texts.push(t.box);
    return { svg: `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="6" fill="${C.paper}" stroke="${C.ink}" stroke-width="1.2"/>${t.svg}`, bottom: box.y + box.h };
  });
  const below = Math.max(...heads.map((h) => h.bottom));
  let y = below + 24;
  for (const r of rows) y += ROWS[r.kind](r, y, drawing);
  const key = legend(LEGEND, y + 34);
  const W = Math.ceil(Math.max(drawing.right + 16, ...drawing.texts.map((t) => t.x + t.w + 16), key.right));
  const lifelines = lanes.map((name) => `<line x1="${drawing.x(name)}" y1="${below}" x2="${drawing.x(name)}" y2="${y}" stroke="${C.rule}" stroke-dasharray="3,3"/>`);
  const svg = [svgOpen(W, Math.ceil(y + 58), slug, title), ...lifelines, ...heads.map((h) => h.svg), ...drawing.svg, key.svg, '</svg>'].join('');
  return { svg, geometry: { boxes: drawing.boxes, texts: [...drawing.texts, ...key.texts], links: drawing.links } };
}

function routeThroughStage(w, flow, route) {
  const here = stepsById(flow);
  const inside = route.filter((id) => here.has(id));
  if (!inside.length) return [];
  const linked = (a, b) => arr(flow.transitions).some((t) => t.from === a && t.to === b);
  const entries = arr(flow.entry_steps);
  const from = entries.includes(inside[0]) ? [] : entries.filter((id) => linked(id, inside[0])).slice(0, 1);
  const last = inside[inside.length - 1];
  const next = arr(w.steps).find((s) => s.id === route[route.indexOf(last) + 1]);
  const handover = next && !here.has(next.id) && arr(w.transitions).find((t) => t.from === last && t.to === next.id);
  const stub = handover && arr(flow.transitions).find((t) => t.from === last && here.get(t.to).type === 'stub' && here.get(t.to).actor === actorOf(next) && t.condition === handover.condition);
  return [...from, ...inside, ...(stub ? [stub.to] : [])];
}

function sequenceSize(w, route) {
  const notEnding = (s) => s.type !== 'outcome';
  return {
    lifelines: lanesOf(w, arr(w.steps).filter(notEnding)).length,
    messages: rowsOf(w, route, []).filter((r) => r.kind === 'message' && notEnding(r.step)).length,
  };
}

function drawSequences(w, diagram, outcomeResult, slug, routeOf) {
  const stages = arr(diagram.stages);
  const route = routeOf(w, arr(diagram.main_route));
  const rows = rowsOf(w, route, stages);
  const lanes = lanesOf(w, arr(w.steps));
  if (!overBudget(sequenceSize(w, route)).length || !stages.length) return [{ role: 'whole', ...render(rows, lanes, { title: w.name, slug }, outcomeResult) }];
  return drawInLaneStages(w, stages, outcomeResult, slug, (flow, stageLanes, sheet) => render(rowsOf(flow, routeOf(flow, routeThroughStage(w, flow, route)), []), stageLanes, sheet, outcomeResult));
}

module.exports = { drawSequences, sequenceSize };
