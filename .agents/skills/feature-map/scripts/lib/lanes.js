'use strict';
const { arr, stepsById } = require('./store');
const { split, stageOf } = require('./split');
const { STYLE, NODE_STYLE, linkedTo, paint, centredLines, nodeText, checkBadge, evenly, LABEL_SPOTS, placeLabels, stepHook, linkHook, wrap, svgOpen, arrowedPath, startMark, legend, stackRuns, ROOM_AFTER_MISSED_ROUNDS, withRoomForLabels } = require('./svg');

const C = STYLE.color;
const LANE_KINDS = ['swimlane', 'process'];
const LABEL = { size: 12, charWidth: 6.9, lineHeight: 16, clearance: 16, chars: { swimlane: 22, process: 24 } };
const NODE_CHARS = 22;
const LANE = { least: 150, pad: 20, cellGap: 16 };
const TOP = 14;
const HEADER = { size: 11, charWidth: 6.4, lineHeight: 14 };

const actorOf = (s) => s.actor || '';

function lanesOf(w, steps) {
  const used = new Set(steps.map(actorOf));
  return [...new Set([...arr(w.actors), ...steps.map(actorOf)])].filter((a) => used.has(a));
}

function makeNode(step, outcomeResult) {
  const result = step.type === 'outcome' ? outcomeResult(step.outcome) || 'neutral' : null;
  const lines = wrap(step.description, NODE_CHARS, Infinity);
  const tw = Math.max(...lines.map((l) => l.length)) * STYLE.charWidth;
  const th = lines.length * STYLE.lineHeight;
  const oval = step.type === 'outcome';
  const h = th + (oval ? 20 : 18);
  return { id: step.id, type: step.type, actor: actorOf(step), result, lines, tw, th, oval, w: Math.round(tw + (oval ? 40 : 28)), h, inset: oval ? h / 2 : 10, link: step.link, hook: step.type === 'stub' ? '' : stepHook(step) };
}

function labelLines(t, kind) {
  const chars = LABEL.chars[kind];
  const said = t.condition ? wrap(String(t.condition).replace(/\.$/, ''), chars, Infinity) : [];
  const handed = kind === 'process' && t.carries ? wrap(`▸ ${t.carries}`, chars, Infinity) : [];
  return [...said, ...handed];
}

function ranksOf(ids, links, entries) {
  const out = new Map(ids.map((id) => [id, []]));
  links.forEach((l, i) => out.get(l.from).push(i));
  const ON_PATH = 1;
  const DONE = 2;
  const state = new Map();
  const back = new Set();
  const visit = (u) => {
    state.set(u, ON_PATH);
    for (const i of out.get(u)) {
      if (state.get(links[i].to) === ON_PATH) back.add(i);
      else if (!state.has(links[i].to)) visit(links[i].to);
    }
    state.set(u, DONE);
  };
  [...entries, ...ids].forEach((id) => { if (!state.has(id)) visit(id); });
  const preds = new Map(ids.map((id) => [id, []]));
  links.forEach((l, i) => { if (!back.has(i)) preds.get(l.to).push(l.from); });
  const rank = new Map();
  const calc = (id) => {
    if (!rank.has(id)) rank.set(id, Math.max(0, ...preds.get(id).map((p) => calc(p) + 1)));
    return rank.get(id);
  };
  ids.forEach(calc);
  return rank;
}

const clean = (pts) => pts.filter((p, i) => !(i > 0 && Math.abs(p.x - pts[i - 1].x) < 0.1 && Math.abs(p.y - pts[i - 1].y) < 0.1))
  .filter((p, i, a) => !(i > 0 && i < a.length - 1 && ((Math.abs(p.x - a[i - 1].x) < 0.1 && Math.abs(p.x - a[i + 1].x) < 0.1) || (Math.abs(p.y - a[i - 1].y) < 0.1 && Math.abs(p.y - a[i + 1].y) < 0.1))));

function headers(names, lefts, widths) {
  const lines = names.map((name, i) => wrap(name, Math.floor((widths[i] - 12) / HEADER.charWidth), Infinity));
  const texts = lines.map((l, i) => {
    const w = Math.max(...l.map((x) => x.length)) * HEADER.charWidth;
    return { x: lefts[i] + widths[i] / 2 - w / 2, y: TOP, w, h: l.length * HEADER.lineHeight };
  });
  const svg = lines.map((l, i) => centredLines(`text-anchor="middle" font-size="${HEADER.size}" font-weight="600" fill="${C.soft}"`, lefts[i] + widths[i] / 2, TOP + 11, HEADER.lineHeight, l)).join('');
  return { svg, texts, height: TOP + Math.max(...lines.map((l) => l.length)) * HEADER.lineHeight + 14 };
}

function startsAboveWhereOthersEnd(runs) {
  const order = [...runs];
  for (let tries = 0; tries < order.length ** 2; tries++) {
    const i = order.findIndex((s, k) => order.slice(k + 1).some((t) => Math.abs(s.to - t.from) < 1));
    if (i < 0) break;
    const j = order.findIndex((t, k) => k > i && Math.abs(order[i].to - t.from) < 1);
    order.splice(i, 0, order.splice(j, 1)[0]);
  }
  return order;
}

const labelWidth = (lines) => Math.max(...lines.map((l) => l.length)) * LABEL.charWidth + 12;
const labelHeight = (lines) => lines.length * LABEL.lineHeight + 8;

function grid(nodes, links, entries, lanes, crowded) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rank = ranksOf(nodes.map((n) => n.id), links, entries);
  const laneIndex = (n) => lanes.indexOf(n.actor);
  const nR = Math.max(...rank.values()) + 1;
  const nL = lanes.length;
  const cells = new Map();
  for (const n of nodes) {
    const key = `${laneIndex(n)}|${rank.get(n.id)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(n);
  }
  const span = (cell) => cell.reduce((s, n) => s + n.w, 0) + LANE.cellGap * (cell.length - 1);
  const laneW = lanes.map((_, l) => Math.max(LANE.least, ...[...cells].filter(([k]) => k.startsWith(`${l}|`)).map(([, c]) => span(c))) + LANE.pad);
  const rankH = Array.from({ length: nR }, (_, r) => Math.max(...nodes.filter((n) => rank.get(n.id) === r).map((n) => n.h)));
  const plans = links.map((l, index) => {
    const [a, b] = [byId.get(l.from), byId.get(l.to)];
    const [ra, rb, la, lb] = [rank.get(a.id), rank.get(b.id), laneIndex(a), laneIndex(b)];
    const short = rb === ra + 1;
    return { ...l, index, a, b, ra, rb, back: rb <= ra, short, corridor: short ? null : lb > la ? lb : lb + 1 };
  });

  const gapRuns = Array(nR + 1).fill(0);
  const corridorRuns = Array(nL + 1).fill(0);
  const labelRoom = Array(nR + 1).fill(0);
  for (const p of plans) {
    if (p.short) gapRuns[p.rb]++;
    else { gapRuns[p.ra + 1]++; gapRuns[p.rb]++; corridorRuns[p.corridor]++; }
    if (p.lines.length) labelRoom[p.ra + 1] = Math.max(labelRoom[p.ra + 1], p.lines.length * LABEL.lineHeight + 32);
  }
  const gapH = gapRuns.map((c, g) => Math.max(g === 0 ? 36 : 30, labelRoom[g]) + 11 * c);
  const corridorW = corridorRuns.map((c, i) => (i === 0 || i === nL ? 18 + 11 * c : 26 + 11 * c));
  const corridorX = [];
  const laneX = [];
  let x = 12;
  for (let c = 0; c <= nL; c++) {
    corridorX.push(x);
    x += corridorW[c];
    if (c < nL) { laneX.push(x); x += laneW[c]; }
  }
  const laneBands = lanes.map((name, i) => ({ name, x: corridorX[i] + corridorW[i] / 2, w: corridorX[i + 1] + corridorW[i + 1] / 2 - (corridorX[i] + corridorW[i] / 2) }));
  const head = headers(lanes, laneBands.map((l) => l.x), laneBands.map((l) => l.w));

  const cx = new Map();
  for (const [key, cell] of cells) {
    const l = Number(key.split('|')[0]);
    let left = laneX[l] + (laneW[l] - span(cell)) / 2;
    for (const n of cell) {
      cx.set(n.id, left + n.w / 2);
      left += n.w + LANE.cellGap;
    }
  }
  const outX = new Map();
  const inX = new Map();
  const spread = (port, n, list) => evenly(cx.get(n.id) - n.w / 2 + n.inset, n.w - 2 * n.inset, [...list].sort((p, q) => p.other - q.other), (it, v) => port.set(it.key, v));
  for (const n of nodes) {
    spread(outX, n, plans.filter((p) => p.a === n).map((p) => ({ key: p, other: cx.get(p.b.id) })));
    spread(inX, n, [...plans.filter((p) => p.b === n).map((p) => ({ key: p, other: cx.get(p.a.id) })), ...(entries.includes(n.id) ? [{ key: `entry:${n.id}`, other: cx.get(n.id) }] : [])]);
  }
  const inCorridor = Array.from({ length: nL + 1 }, () => []);
  plans.filter((p) => !p.short).forEach((p) => inCorridor[p.corridor].push(p));
  inCorridor.forEach((list, c) => evenly(corridorX[c], corridorW[c], list, (p, v) => { p.x = v; }));
  const inGap = Array.from({ length: nR + 1 }, () => []);
  for (const p of plans) {
    const [from, to] = [outX.get(p), inX.get(p)];
    if (p.short && Math.abs(from - to) > 0.5) inGap[p.rb].push({ p, key: 'jog', from, to });
    if (!p.short) {
      inGap[p.ra + 1].push({ p, key: 'exit', from, to: p.x });
      inGap[p.rb].push({ p, key: 'entry', from: p.x, to });
    }
  }
  const hemmedIn = (p) => {
    const reach = labelWidth(p.lines) + LABEL.clearance;
    const siblings = plans.filter((q) => q !== p && q.a === p.a).map((q) => outX.get(q) - outX.get(p));
    return siblings.some((d) => d < 0 && -d < reach) && siblings.some((d) => d > 0 && d < reach);
  };
  const roomAbove = (run) => (run.key !== 'entry' && run.p.lines.length && (hemmedIn(run.p) || crowded.has(run.p.index)) ? labelHeight(run.p.lines) + LABEL.clearance : 0);
  const stacks = inGap.map((list, g) => {
    const right = list.filter((s) => s.to > s.from).sort((a, b) => b.from - a.from);
    const left = list.filter((s) => s.to <= s.from).sort((a, b) => a.from - b.from);
    return stackRuns(gapH[g], startsAboveWhereOthersEnd([...right, ...left]), roomAbove);
  });
  const gapY = [];
  const rankY = [];
  let y = head.height;
  for (let g = 0; g <= nR; g++) {
    gapY.push(y);
    y += stacks[g].size;
    if (g < nR) { rankY.push(y); y += rankH[g]; }
  }
  stacks.forEach(({ placed }, g) => placed.forEach(({ run, offset }) => { run.p[run.key] = gapY[g] + offset; }));
  const cy = new Map(nodes.map((n) => [n.id, rankY[rank.get(n.id)] + rankH[rank.get(n.id)] / 2]));

  const bottom = (n) => cy.get(n.id) + n.h / 2;
  const top = (n) => cy.get(n.id) - n.h / 2;
  const edges = plans.map((p) => {
    const [xa, xb] = [outX.get(p), inX.get(p)];
    let pts;
    if (p.short && p.jog === undefined) pts = [[xa, bottom(p.a)], [xa, top(p.b)]];
    else if (p.short) pts = [[xa, bottom(p.a)], [xa, p.jog], [xb, p.jog], [xb, top(p.b)]];
    else pts = [[xa, bottom(p.a)], [xa, p.exit], [p.x, p.exit], [p.x, p.entry], [xb, p.entry], [xb, top(p.b)]];
    return { from: p.from, to: p.to, lines: p.lines, heavy: p.heavy, hook: p.hook, dashed: p.back, pts: clean(pts.map(([px, py]) => ({ x: px, y: py }))) };
  });
  return {
    nodes: nodes.map((n) => ({ ...n, x: cx.get(n.id) - n.w / 2, y: cy.get(n.id) - n.h / 2 })),
    edges,
    entryMarks: entries.map((id) => ({ x: inX.get(`entry:${id}`), y: top(byId.get(id)) - 24 })),
    lanes: laneBands,
    head,
    bottom: y,
  };
}

const LANE_LABELS = { size: (e) => e.lines.length && { lines: e.lines, w: labelWidth(e.lines), h: labelHeight(e.lines) }, spots: LABEL_SPOTS, gap: { beside: 7, above: 7 }, orderCost: 0.01, onTheLine: 1 };
const placeLaneLabels = (scene, crowded) => placeLabels(scene, crowded, { ...LANE_LABELS, fixed: scene.head.texts });

function nodeSvg(n) {
  const s = NODE_STYLE[n.result || n.type] || {};
  return linkedTo(n.link, `<g${n.hook}><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.oval ? n.h / 2 : 6}" ${paint(s)}/>${nodeText(n, s)}${n.type === 'decision' ? checkBadge(n) : ''}</g>`);
}

const box = (s, rx = 3) => (x, y) => `<rect x="${x}" y="${y - 8}" width="18" height="12" rx="${rx}" ${paint(s, 1.2)}/>`;
const line = (stroke, width, dash) => (x, y) => `<line x1="${x}" y1="${y - 2}" x2="${x + 18}" y2="${y - 2}" stroke="${stroke}" stroke-width="${width}"${dash ? ' stroke-dasharray="5,4"' : ''}/>`;

const legendItems = (kind) => [
  { text: 'Step', swatch: box(NODE_STYLE.action) },
  { text: 'Check', swatch: box(NODE_STYLE.decision) },
  { text: 'Another system', swatch: box(NODE_STYLE.external) },
  { text: 'Waits', swatch: box(NODE_STYLE.wait) },
  { text: 'Succeeds', swatch: box(NODE_STYLE.success, 6) },
  { text: 'Refused or fails', swatch: box(NODE_STYLE.failure, 6) },
  { text: 'Passes to another lane', swatch: line(C.ink, 1.7) },
  { text: 'Goes back', swatch: line(C.soft, 1.2, true) },
  ...(kind === 'process' ? [{ text: 'What is handed on', swatch: (x, y) => `<text x="${x + 4}" y="${y + 2}" font-size="${LABEL.size}" fill="${C.ink}">▸</text>` }] : []),
];

function render(scene, { kind, title, slug }) {
  let maxX = Math.max(...scene.lanes.map((l) => l.x + l.w));
  let maxY = scene.bottom;
  for (const e of scene.edges.filter((x) => x.labelBox)) {
    maxX = Math.max(maxX, e.labelBox.x + e.labelBox.w);
    maxY = Math.max(maxY, e.labelBox.y + e.labelBox.h);
  }
  const key = legend(legendItems(kind), maxY + 34);
  const W = Math.ceil(Math.max(maxX + 16, key.right));
  const H = Math.ceil(maxY + 58);
  const parts = [svgOpen(W, H, slug, title)];
  scene.lanes.forEach((l, i) => {
    if (i % 2 === 0) parts.push(`<rect x="${l.x}" y="0" width="${l.w}" height="${maxY + 12}" fill="${C.paper2}" fill-opacity="0.5"/>`);
    if (i > 0) parts.push(`<line x1="${l.x}" y1="0" x2="${l.x}" y2="${maxY + 12}" stroke="${C.rule}"/>`);
  });
  parts.push(scene.head.svg);
  for (const m of scene.entryMarks) parts.push(startMark(m, { x: m.x, y: m.y + 4 }, { x: m.x, y: m.y + 20 }, slug));
  for (const e of scene.edges) parts.push(`<g${e.hook}>${arrowedPath(e.pts, 8, e.dashed, slug, e.heavy)}</g>`);
  for (const n of scene.nodes) parts.push(nodeSvg(n));
  for (const e of scene.edges.filter((x) => x.labelBox)) {
    const b = e.labelBox;
    parts.push(`<g${e.hook}><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="5" fill="${C.paper}" stroke="${e.heavy ? C.ink : C.rule}"/>${centredLines(`font-size="${LABEL.size}" fill="${C.ink}" text-anchor="middle"`, b.x + b.w / 2, b.y + 16, LABEL.lineHeight, e.lines)}</g>`);
  }
  parts.push(key.svg, '</svg>');
  const geometry = {
    boxes: scene.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, kind: n.type })),
    texts: [
      ...scene.nodes.map((n) => ({ x: n.x + n.w / 2 - n.tw / 2, y: n.y + n.h / 2 - n.th / 2, w: n.tw, h: n.th })),
      ...scene.edges.filter((e) => e.labelBox).map(({ labelBox: b }) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      ...scene.head.texts,
      ...key.texts,
    ],
    links: scene.edges.map((e) => ({ from: e.from, to: e.to, pts: e.pts, ...(e.labelBox ? { label: { x: e.labelBox.x, y: e.labelBox.y, w: e.labelBox.w, h: e.labelBox.h } } : {}) })),
    lanes: scene.lanes,
  };
  return { svg: parts.join(''), geometry };
}

function drawLaneFlow(flow, lanes, sheet, outcomeResult) {
  const steps = arr(flow.steps);
  const byId = stepsById(flow);
  const links = arr(flow.transitions).filter((t) => byId.has(t.from) && byId.has(t.to))
    .map((t) => ({ from: t.from, to: t.to, lines: labelLines(t, sheet.kind), heavy: actorOf(byId.get(t.from)) !== actorOf(byId.get(t.to)), hook: linkHook(t) }));
  const entries = arr(flow.entry_steps).filter((id) => byId.has(id));
  const nodes = steps.map((s) => makeNode(s, outcomeResult));
  return render(withRoomForLabels((crowded) => grid(nodes, links, entries, lanes, crowded), placeLaneLabels, ROOM_AFTER_MISSED_ROUNDS.above), sheet);
}

const OVERVIEW = { col: 168, row: 50, pillChars: 15, bandCharWidth: 7.2 };

function runsOf(indices) {
  const runs = [];
  for (const k of [...indices].sort((a, b) => a - b)) {
    if (runs.length && runs[runs.length - 1].hi === k - 1) runs[runs.length - 1].hi = k;
    else runs.push({ lo: k, hi: k });
  }
  return runs;
}

function laneOverview(w, stages, stageLanes, outcomeResult, { title, slug }) {
  const COL = OVERVIEW.col;
  const steps = stepsById(w);
  const lanes = lanesOf(w, [...steps.values()]);
  const laneIndex = new Map(lanes.map((name, k) => [name, k]));
  const first = stageOf(stages);
  const stageAt = (id) => (steps.has(id) && steps.get(id).type !== 'outcome' ? first.get(id) : undefined);
  const n = stages.length;
  const used = stageLanes.map((names) => new Set(names.map((name) => laneIndex.get(name))));
  const withSteps = stages.map((_, i) => new Set([...steps.values()].filter((s) => stageAt(s.id) === i).map((s) => laneIndex.get(actorOf(s)))));

  const handovers = new Map();
  for (const t of arr(w.transitions)) {
    const i = stageAt(t.from);
    const to = steps.get(t.to);
    if (i === undefined || !to) continue;
    const j = to.type === 'outcome' ? (outcomeResult(to.outcome) === 'failure' ? undefined : n) : stageAt(t.to);
    if (j === undefined || j === i) continue;
    const [from, into] = [laneIndex.get(actorOf(steps.get(t.from))), laneIndex.get(actorOf(to))];
    const key = `${i}|${j === n ? to.id : j}|${from}|${into}`;
    if (!handovers.has(key)) handovers.set(key, { i, j, ending: j === n ? to : null, from, into });
  }

  const stacked = new Map();
  const pills = new Map([...new Set([...handovers.values()].map((h) => h.ending).filter(Boolean))].map((s) => {
    const lane = laneIndex.get(actorOf(s));
    const level = stacked.get(lane) || 0;
    stacked.set(lane, level + 1);
    const lines = wrap(s.description, OVERVIEW.pillChars, Infinity);
    const tw = Math.max(...lines.map((l) => l.length)) * STYLE.charWidth;
    return [s.id, { s, lane, level, lines, tw, ok: outcomeResult(s.outcome) === 'success', w: Math.min(COL - 40, tw + 24), h: lines.length * STYLE.lineHeight + 14 }];
  }));

  const clear = (lane, lo, hi) => stages.every((_, k) => k <= lo || k >= hi || !used[k].has(lane));
  let [toRight, toLeft] = [0, 0];
  const last = lanes.length - 1;
  const routes = [...handovers.values()].map((h) => {
    const back = h.j < h.i;
    const direct = back ? clear(h.from, h.j, h.i) : clear(h.from, h.i, h.j);
    const leftIsNearer = h.from + h.into < last || (back && h.from + h.into === last);
    const detour = direct ? null : leftIsNearer ? { side: 'left', k: toLeft++ } : { side: 'right', k: toRight++ };
    return { ...h, back, detour, gaps: direct ? [back ? h.j + 1 : h.j] : back ? [h.i, h.j + 1] : [h.i + 1, h.j] };
  });
  const inGap = Array.from({ length: n + 1 }, () => []);
  routes.forEach((r) => r.gaps.forEach((g, k) => inGap[g].push({ r, k })));

  const X0 = 16 + 10 * toLeft;
  const laneLeft = (k) => X0 + k * COL;
  const centre = (k) => laneLeft(k) + COL / 2;
  const right = X0 + lanes.length * COL;
  const head = headers(lanes, lanes.map((_, k) => laneLeft(k)), lanes.map(() => COL));
  const name = (i) => `Stage ${i + 1}: ${stages[i].name}`;
  const pieces = stages.map((_, i) => runsOf(used[i]).map(({ lo, hi }) => {
    const pw = (hi - lo + 1) * COL - 16;
    return { x: laneLeft(lo) + 8, w: pw, lines: wrap(name(i), Math.floor((pw - 16) / OVERVIEW.bandCharWidth), Infinity) };
  }));
  const rowH = pieces.map((list) => Math.max(OVERVIEW.row, ...list.map((p) => p.lines.length * STYLE.lineHeight + 32)));
  const gapH = inGap.map((list, g) => Math.max(g === 0 ? 40 : 28, 20 + 12 * list.length));
  const gapY = [];
  const rowY = [];
  let y = head.height;
  for (let g = 0; g <= n; g++) {
    gapY.push(y);
    y += gapH[g];
    if (g < n) { rowY.push(y); y += rowH[g]; }
  }
  inGap.forEach((list, g) => evenly(gapY[g], gapH[g], list, ({ r, k }, v) => { r[`y${k}`] = v; }));
  const levelH = [];
  for (const p of pills.values()) levelH[p.level] = Math.max(levelH[p.level] || 0, p.h);
  const levelY = levelH.map((_, k) => y + levelH.slice(0, k).reduce((s, h) => s + h + 12, 0));
  for (const p of pills.values()) Object.assign(p, { x: laneLeft(p.lane) + 8, y: levelY[p.level] });
  const bottom = levelH.length ? levelY[levelH.length - 1] + levelH[levelH.length - 1] : y;

  const ends = new Map();
  const endAt = (key) => {
    if (!ends.has(key)) ends.set(key, []);
    const list = ends.get(key);
    const token = {};
    list.push(token);
    return token;
  };
  for (const r of routes) {
    r.start = endAt(`${r.i}|${r.back ? 'top' : 'bottom'}|${r.from}`);
    if (!r.ending) r.finish = endAt(`${r.j}|${r.back ? 'bottom' : 'top'}|${r.into}`);
  }
  for (const [key, list] of ends) list.forEach((token, k) => { token.x = centre(Number(key.split('|')[2])) + (k - (list.length - 1) / 2) * 14; });

  const sideEntries = new Map();
  const links = routes.map((r) => {
    const xa = r.start.x;
    const pts = [[xa, r.back ? rowY[r.i] : rowY[r.i] + rowH[r.i]], [xa, r.y0]];
    let atY = r.y0;
    if (r.detour) {
      const gx = r.detour.side === 'right' ? right + 10 + 10 * r.detour.k : X0 - 10 - 10 * r.detour.k;
      pts.push([gx, r.y0], [gx, r.y1]);
      atY = r.y1;
    }
    const p = r.ending && pills.get(r.ending.id);
    if (!p) pts.push([r.finish.x, atY], [r.finish.x, r.back ? rowY[r.j] + rowH[r.j] : rowY[r.j]]);
    else if (p.level === 0) pts.push([p.x + p.w / 2, atY], [p.x + p.w / 2, p.y]);
    else {
      const m = sideEntries.get(p.lane) || 0;
      sideEntries.set(p.lane, m + 1);
      const sx = laneLeft(p.lane) + COL - 12 - 6 * m;
      pts.push([sx, atY], [sx, p.y + p.h / 2], [p.x + p.w, p.y + p.h / 2]);
    }
    return { from: `stage:${stages[r.i].id}`, to: p ? p.s.id : `stage:${stages[r.j].id}`, back: r.back, handed: !p && !r.back, pts: clean(pts.map(([px, py]) => ({ x: px, y: py }))) };
  });

  const dot = (x, yy) => `<circle cx="${x + 9}" cy="${yy - 2}" r="3.5" fill="${C.ink}"/>`;
  const key = legend([
    { text: 'Stage, over the lanes of its own diagram', swatch: box({}) },
    { text: 'A lane with steps in the stage', swatch: dot },
    { text: 'Handed on to the next stage', swatch: line(C.ink, 1.7) },
    { text: 'Back to an earlier stage', swatch: line(C.soft, 1.2, true) },
    { text: 'Ends', swatch: box(NODE_STYLE.success, 6) },
  ], bottom + 40);
  const W = Math.ceil(Math.max(right + 16 + 10 * toRight, key.right));
  const H = Math.ceil(bottom + 64);
  const parts = [svgOpen(W, H, slug, title)];
  lanes.forEach((_, k) => {
    if (k % 2 === 0) parts.push(`<rect x="${laneLeft(k)}" y="0" width="${COL}" height="${bottom + 16}" fill="${C.paper2}" fill-opacity="0.5"/>`);
    if (k > 0) parts.push(`<line x1="${laneLeft(k)}" y1="0" x2="${laneLeft(k)}" y2="${bottom + 16}" stroke="${C.rule}"/>`);
  });
  parts.push(head.svg);
  const entry = arr(w.entry_steps).find((id) => stageAt(id) !== undefined);
  if (entry !== undefined) {
    const ex = centre(laneIndex.get(actorOf(steps.get(entry))));
    const ey = rowY[stageAt(entry)];
    parts.push(startMark({ x: ex, y: ey - 26 }, { x: ex, y: ey - 22 }, { x: ex, y: ey - 3 }, slug));
  }
  for (const l of links) parts.push(arrowedPath(l.pts, 6, l.back, slug, l.handed));
  const bandTexts = [];
  pieces.forEach((list, i) => list.forEach((p) => {
    const tw = Math.max(...p.lines.map((l) => l.length)) * OVERVIEW.bandCharWidth;
    bandTexts.push({ x: p.x + p.w / 2 - tw / 2, y: rowY[i] + 8, w: tw, h: p.lines.length * STYLE.lineHeight });
    parts.push(linkedTo(stages[i].href, `<rect x="${p.x}" y="${rowY[i]}" width="${p.w}" height="${rowH[i]}" rx="8" fill="${C.paper}" stroke="${C.ink}" stroke-width="1.5"/>`
      + centredLines(`text-anchor="middle" font-size="${STYLE.size}" font-weight="600" fill="${C.ink}"`, p.x + p.w / 2, rowY[i] + 20, STYLE.lineHeight, p.lines)));
  }));
  withSteps.forEach((list, i) => list.forEach((k) => parts.push(`<circle cx="${centre(k)}" cy="${rowY[i] + rowH[i] - 9}" r="3.5" fill="${C.ink}"/>`)));
  for (const p of pills.values()) {
    const s = NODE_STYLE[p.ok ? 'success' : 'neutral'];
    parts.push(`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="10" ${paint(s)}/>`
      + centredLines(`text-anchor="middle" font-size="${STYLE.size}" font-weight="600" fill="${C.ink}"`, p.x + p.w / 2, p.y + 19, STYLE.lineHeight, p.lines));
  }
  parts.push(key.svg, '</svg>');
  const geometry = {
    boxes: [
      ...pieces.flatMap((list, i) => list.map((p) => ({ id: `stage:${stages[i].id}`, x: p.x, y: rowY[i], w: p.w, h: rowH[i], kind: 'band' }))),
      ...[...pills.values()].map((p) => ({ id: p.s.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: 'outcome' })),
    ],
    texts: [...head.texts, ...bandTexts, ...[...pills.values()].map((p) => ({ x: p.x + p.w / 2 - p.tw / 2, y: p.y + 7, w: p.tw, h: p.lines.length * STYLE.lineHeight })), ...key.texts],
    links: links.map((l) => ({ from: l.from, to: l.to, pts: l.pts })),
    lanes: lanes.map((name, k) => ({ name, x: laneLeft(k), w: COL })),
  };
  return { svg: parts.join(''), geometry };
}

function drawInLaneStages(w, stages, outcomeResult, slug, drawStage) {
  const { stages: parts } = split(w, stages, { refusal: (s) => outcomeResult(s.outcome) === 'failure', stubLane: actorOf });
  const lanes = new Map(parts.map(({ stage, flow }) => [stage.id, lanesOf(w, flow.steps)]));
  const drawn = parts.map(({ stage, number, flow }) => ({
    role: 'stage',
    stage: stage.id,
    ...drawStage(flow, lanes.get(stage.id), { title: `${w.name}, stage ${number}: ${stage.name}`, slug: `${slug}-${number}` }),
  }));
  const overview = laneOverview(w, stages, stages.map((st) => lanes.get(st.id) || []), outcomeResult, { title: `${w.name}: the stages`, slug: `${slug}-stages` });
  return [{ role: 'overview', ...overview }, ...drawn];
}

function drawLanes(w, diagram, outcomeResult, slug) {
  const kind = diagram.kind;
  const stages = arr(diagram.stages);
  if (!stages.length) return [{ role: 'whole', ...drawLaneFlow(w, lanesOf(w, arr(w.steps)), { kind, title: w.name, slug }, outcomeResult) }];
  return drawInLaneStages(w, stages, outcomeResult, slug, (flow, lanes, sheet) => drawLaneFlow(flow, lanes, { kind, ...sheet }, outcomeResult));
}

module.exports = { LANE_KINDS, drawLanes, drawInLaneStages, lanesOf, actorOf };
