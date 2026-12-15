'use strict';
const { stableHash } = require('./hash');
const { arr, stepsById } = require('./store');
const { split } = require('./split');
const { STYLE, NODE_STYLE, esc, linkedTo, paint, labelBoxSvg, nodeText, checkBadge, LABEL_SPOTS, placeLabels, stepHook, linkHook, wrap, linkLabelLines, svgOpen, arrowedPath, startMark, legend, stackRuns, ROOM_AFTER_MISSED_ROUNDS, missedRounds, withRoomForLabels } = require('./svg');
const { tagged, paintTags, routes } = require('./settings');
const { drawStateMachine } = require('./state-machine');
const { drawTimeline } = require('./timeline');
const { drawBlueprint } = require('./blueprint');
const { LANE_KINDS, drawLanes } = require('./lanes');
const { drawSequences, sequenceSize } = require('./sequence');
const partsPicture = require('./parts-picture');

const C = STYLE.color;

const DRAWN_WHOLE = {
  state_machine: { ready: (steps) => steps.some((s) => s.status), draw: (w, route, stages, outcomeResult, slug) => drawStateMachine(w, route, outcomeResult, slug) },
  timeline: { ready: (steps) => steps.some((s) => s.when), draw: drawTimeline },
  service_blueprint: { ready: (steps) => steps.every((s) => s.layer), draw: drawBlueprint },
};

const LAYOUTS = {
  top_down: { diamonds: true, chars: 26, spine: false },
  spine_and_exits: { diamonds: false, chars: 28, spine: true },
};


function fingerprint(w, diagram = w.diagram) {
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return stableHash({
    steps: arr(w.steps).map((s) => ({ id: s.id, type: s.type, actor: s.actor, status: s.status, layer: s.layer, when: s.when, only_when: s.only_when })).sort(byId),
    actors: [...arr(w.actors)].sort(),
    entry_steps: [...arr(w.entry_steps)].sort(),
    links: arr(w.transitions).map((t) => `${t.from}->${t.to}${t.if_status ? ` if ${t.if_status}` : ''}${t.only_when ? ` only when ${JSON.stringify(t.only_when)}` : ''}`).sort(),
    stages: arr(diagram && diagram.stages).map((s) => ({ id: s.id, steps: [...arr(s.steps)].sort() })),
  });
}

const choiceOutOfDate = (w) => !!w.diagram && w.diagram.fingerprint !== fingerprint(w);

function chosenRouteAsFarAsItHolds(w, steps, chosen) {
  const linked = (a, b) => arr(w.transitions).some((t) => t.from === a && t.to === b);
  const route = [chosen[0]];
  for (const id of chosen.slice(1)) {
    if (!steps.has(id) || route.includes(id) || !linked(route[route.length - 1], id)) break;
    route.push(id);
  }
  return route;
}

function usualRoute(w, steps, outcomeResult) {
  const ending = (id) => steps.get(id).type === 'outcome';
  const route = [];
  for (let at = arr(w.entry_steps)[0]; steps.has(at) && !route.includes(at);) {
    route.push(at);
    if (ending(at)) break;
    const ways = arr(w.transitions).filter((t) => t.from === at && steps.has(t.to)).map((t) => t.to);
    const carriesOn = (id) => !ending(id) && !route.includes(id);
    const succeeds = (id) => ending(id) && outcomeResult(steps.get(id).outcome) === 'success';
    const doesNotFail = (id) => ending(id) && outcomeResult(steps.get(id).outcome) !== 'failure';
    const any = () => true;
    at = [carriesOn, succeeds, doesNotFail, any].map((usual) => ways.find(usual)).find(Boolean);
  }
  return route;
}

function mainRoute(w, diagram, outcomeResult = () => undefined) {
  const steps = stepsById(w);
  const chosen = arr(diagram && diagram.main_route);
  return arr(w.entry_steps).includes(chosen[0]) && steps.has(chosen[0]) ? chosenRouteAsFarAsItHolds(w, steps, chosen) : usualRoute(w, steps, outcomeResult);
}

function makeNode(step, look, outcomeResult) {
  const result = step.type === 'outcome' ? outcomeResult(step.outcome) || 'neutral' : null;
  const diamond = look.diamonds && step.type === 'decision';
  const lines = wrap(step.description, diamond ? 20 : look.chars, diamond ? 6 : Infinity);
  const tw = Math.max(...lines.map((l) => l.length)) * STYLE.charWidth;
  const th = lines.length * STYLE.lineHeight;
  const base = { id: step.id, type: step.type, result, lines, tw, th, link: step.link, hook: ['stage', 'stub'].includes(step.type) ? '' : stepHook(step) };
  if (diamond) return { ...base, shape: 'diamond', w: Math.round(1.9 * tw + 24), h: Math.round(1.9 * th + 20), inset: 0.2 };
  if (step.type === 'outcome' && look.diamonds) return { ...base, shape: 'oval', w: Math.round(tw + 40), h: th + 20, inset: 0.15 };
  return { ...base, shape: 'rect', w: Math.round(tw + 28), h: th + 18, inset: 0.1 };
}

const MARGIN = 28;
const BACK_LANE = 14;
const SEP = { node: 36, dummy: 14 };
const LABEL_CLEARANCE = 16;

function labelSize(label) {
  const lines = linkLabelLines(label);
  return { lines, w: Math.max(...lines.map((l) => l.length)) * STYLE.labelCharWidth + 10, h: lines.length * STYLE.labelLineHeight + 6 };
}

function linksBack(ids, edges, entries, isMain) {
  const outIdx = new Map(ids.map((i) => [i, []]));
  edges.forEach((e, i) => outIdx.get(e.from).push(i));
  for (const list of outIdx.values()) list.sort((a, b) => isMain(edges[b]) - isMain(edges[a]));
  const ON_PATH = 1;
  const DONE = 2;
  const state = new Map();
  const back = new Set();
  const visit = (u) => {
    state.set(u, ON_PATH);
    for (const i of outIdx.get(u)) {
      const v = edges[i].to;
      if (state.get(v) === ON_PATH) back.add(i);
      else if (!state.has(v)) visit(v);
    }
    state.set(u, DONE);
  };
  [...entries, ...ids].forEach((id) => { if (!state.has(id)) visit(id); });
  return back;
}

function layerOfEachStep(ids, edges, back) {
  const preds = new Map(ids.map((i) => [i, []]));
  edges.forEach((e, i) => { if (!back.has(i)) preds.get(e.to).push(e.from); });
  const layer = new Map();
  const calc = (id) => {
    if (!layer.has(id)) layer.set(id, Math.max(0, ...preds.get(id).map((p) => calc(p) + 1)));
    return layer.get(id);
  };
  ids.forEach(calc);
  return layer;
}

const ABOVE_FIRST_LAYER = -1;

function layered(nodes, edges, entries, spine, crowded = new Map()) {
  const ids = nodes.map((n) => n.id);
  const onRoute = new Set(spine || []);
  const isMain = (e) => onRoute.has(e.from) && spine[spine.indexOf(e.from) + 1] === e.to;
  const back = linksBack(ids, edges, entries, isMain);
  const layer = layerOfEachStep(ids, edges, back);

  const all = new Map(nodes.map((n) => [n.id, { id: n.id, layer: layer.get(n.id), height: n.h, width: n.w, n }]));
  const pinned = new Set(onRoute);
  const chains = [];
  edges.forEach((e, i) => {
    if (back.has(i)) return;
    const chain = [e.from];
    for (let l = layer.get(e.from) + 1; l < layer.get(e.to); l++) {
      const id = `~${i}_${l}`;
      all.set(id, { id, layer: l, height: 0, width: 10, dummy: true });
      if (isMain(e)) pinned.add(id);
      chain.push(id);
    }
    chain.push(e.to);
    chains.push({ i, ids: chain });
  });

  const seq = [];
  const seen = new Set();
  const add = (id) => { if (!seen.has(id)) { seen.add(id); seq.push(id); } };
  entries.forEach(add);
  chains.forEach((c) => c.ids.forEach(add));
  ids.forEach(add);
  const lay = Array.from({ length: Math.max(...[...all.values()].map((n) => n.layer)) + 1 }, () => []);
  seq.forEach((id) => lay[all.get(id).layer].push(id));

  const up = new Map([...all.keys()].map((id) => [id, []]));
  const down = new Map([...all.keys()].map((id) => [id, []]));
  chains.forEach((c) => c.ids.slice(1).forEach((id, k) => { down.get(c.ids[k]).push(id); up.get(id).push(c.ids[k]); }));

  const pos = new Map();
  const pinFirst = (list) => list.sort((a, b) => pinned.has(b) - pinned.has(a));
  lay.forEach((list) => pinFirst(list).forEach((id, i) => pos.set(id, i)));
  const sweeps = (n, fn) => {
    for (let it = 0; it < n; it++) {
      const goDown = it % 2 === 0;
      const order = goDown ? lay.map((_, i) => i).slice(1) : lay.map((_, i) => i).slice(0, -1).reverse();
      for (const l of order) fn(lay[l], goDown ? up : down);
    }
  };
  sweeps(8, (list, nb) => {
    const bary = new Map(list.map((id) => [id, nb.get(id).length ? nb.get(id).reduce((s, x) => s + pos.get(x), 0) / nb.get(id).length : pos.get(id)]));
    pinFirst(list.sort((a, b) => bary.get(a) - bary.get(b) || pos.get(a) - pos.get(b))).forEach((id, i) => pos.set(id, i));
  });

  const chainOf = new Map(chains.map((c) => [c.i, c]));
  const leavingFrom = (id) => edges.flatMap((e, i) => (e.from === id ? [i] : []));
  const labelRoomBeside = new Map();
  const roomRightOfPort = new Map();
  const alongLink = (i) => chainOf.get(i)?.ids.slice(0, -1) || [edges[i].from];
  edges.forEach((e, i) => {
    if (missedRounds(crowded, i) < ROOM_AFTER_MISSED_ROUNDS.beside) return;
    const { w } = labelSize(e.label);
    alongLink(i).forEach((id) => labelRoomBeside.set(id, Math.max(labelRoomBeside.get(id) || 0, w)));
    if (!(spine && pinned.has(e.from))) roomRightOfPort.set(i, w + LABEL_CLEARANCE);
  });
  const usualPortGap = (n, count) => (n.n.w * (1 - 2 * n.n.inset)) / (count + 1);
  const portGaps = (n, keys) => keys.map((key) => Math.max(roomRightOfPort.get(key) || 0, usualPortGap(n, keys.length)));
  const sum = (list) => list.reduce((s, x) => s + x, 0);
  for (const id of ids) {
    const outs = leavingFrom(id);
    if (!outs.some((i) => roomRightOfPort.has(i))) continue;
    const n = all.get(id);
    const widestInAnyOrder = portGaps(n, outs).sort((a, b) => b - a).slice(0, -1);
    const span = sum(widestInAnyOrder) / 2 + usualPortGap(n, outs.length);
    n.width = Math.max(n.width, Math.ceil((2 * span) / (1 - 2 * n.n.inset)));
  }
  const beside = (id) => labelRoomBeside.get(id) || 0;
  const sep = (a, b) => (all.get(a).width + all.get(b).width) / 2 + beside(a) + beside(b) + (all.get(a).dummy || all.get(b).dummy ? SEP.dummy : SEP.node);
  const centreX = new Map();
  lay.forEach((list) => {
    let x = 0;
    list.forEach((id, i) => { if (i) x += sep(list[i - 1], id); centreX.set(id, x); });
  });
  const placeClosestTo = (list, desired) => {
    const off = [0];
    for (let i = 1; i < list.length; i++) off.push(off[i - 1] + sep(list[i - 1], list[i]));
    const blocks = [];
    list.forEach((id, i) => {
      blocks.push({ sum: desired[i] - off[i], n: 1, from: i });
      while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
        const b = blocks.pop();
        const a = blocks.pop();
        blocks.push({ sum: a.sum + b.sum, n: a.n + b.n, from: a.from });
      }
    });
    blocks.forEach((b) => { for (let i = b.from; i < b.from + b.n; i++) centreX.set(list[i], b.sum / b.n + off[i]); });
  };
  sweeps(12, (list, nb) => placeClosestTo(list, list.map((id) => (nb.get(id).length ? nb.get(id).reduce((s, x) => s + centreX.get(x), 0) / nb.get(id).length : centreX.get(id)))));
  if (spine) {
    const half = Math.max(...[...pinned].map((id) => all.get(id).width / 2));
    for (const list of lay) {
      let prev = null;
      for (const id of list) {
        const n = all.get(id);
        const least = pinned.has(id) ? 0 : Math.max(half + SEP.node + n.width / 2, prev === null ? -Infinity : centreX.get(prev) + sep(prev, id));
        centreX.set(id, pinned.has(id) ? 0 : Math.max(centreX.get(id), least));
        prev = id;
      }
    }
  }

  const nBack = back.size;
  const labelRoomLeftOfSpine = edges.flatMap((e, i) => (isMain(e) && missedRounds(crowded, i) >= ROOM_AFTER_MISSED_ROUNDS.beside ? [centreX.get(e.from) - labelSize(e.label).w - LABEL_CLEARANCE] : []));
  const minLo = Math.min(...labelRoomLeftOfSpine, ...[...all.values()].map((n) => centreX.get(n.id) - n.width / 2));
  const shift = MARGIN + (nBack ? BACK_LANE * nBack + 8 : 0) - minLo;
  for (const id of centreX.keys()) centreX.set(id, centreX.get(id) + shift);

  const ports = (id, list, leaving = false) => {
    const n = all.get(id);
    const span = n.width / 2 - n.width * n.n.inset;
    const out = new Map();
    const spread = (items, from, to) => items.forEach((it, k) => out.set(it.key, from + ((to - from) * (k + 1)) / (items.length + 1)));
    const sorted = [...list].sort((a, b) => a.other - b.other || a.key - b.key);
    if (spine && pinned.has(id)) {
      const main = sorted.filter((it) => it.main);
      main.forEach((it) => out.set(it.key, 0));
      const rest = sorted.filter((it) => !it.main);
      spread(rest.filter((it) => it.other < centreX.get(id)), -span, 0);
      spread(rest.filter((it) => it.other >= centreX.get(id)), 0, span);
    } else if (leaving && sorted.some((it) => roomRightOfPort.has(it.key))) {
      const gaps = portGaps(n, sorted.map((it) => it.key)).slice(0, -1);
      let at = -sum(gaps) / 2;
      sorted.forEach((it, k) => { out.set(it.key, at); at += gaps[k]; });
    } else spread(sorted, -span, span);
    return out;
  };
  const backLane = new Map([...back].map((i, k) => [i, MARGIN + BACK_LANE * k]));
  const outPort = new Map();
  const inPort = new Map();
  for (const id of ids) {
    const outs = leavingFrom(id).map((i) => (back.has(i) ? { key: i, other: -Infinity } : { key: i, other: centreX.get(chainOf.get(i).ids[1]), main: isMain(edges[i]) }));
    const ins = [
      ...chains.filter((c) => c.ids[c.ids.length - 1] === id).map((c) => ({ key: c.i, other: centreX.get(c.ids[c.ids.length - 2]), main: isMain(edges[c.i]) })),
      ...[...back].filter((i) => edges[i].to === id).map((i) => ({ key: i, other: -Infinity })),
      ...(entries.includes(id) ? [{ key: `entry:${id}`, other: centreX.get(id), main: true }] : []),
    ];
    for (const [k, v] of ports(id, outs, true)) outPort.set(k, v);
    for (const [k, v] of ports(id, ins)) inPort.set(k, v);
  }

  const layerHeight = lay.map((list) => Math.max(0, ...list.map((id) => all.get(id).height)));
  const runs = [];
  const edgeFromMiddle = (n, port) => (n.n && n.n.shape === 'diamond' ? (n.height / 2) * (1 - Math.abs(port) / (n.width / 2)) : n.height / 2);
  const legs = new Map();
  chains.forEach((c) => {
    const pts = [];
    for (let k = 0; k + 1 < c.ids.length; k++) {
      const a = all.get(c.ids[k]);
      const b = all.get(c.ids[k + 1]);
      const xFrom = k === 0 ? centreX.get(a.id) + outPort.get(c.i) : centreX.get(a.id);
      const xTo = k + 2 === c.ids.length ? centreX.get(b.id) + inPort.get(c.i) : centreX.get(b.id);
      const from = k === 0 ? { node: a, port: outPort.get(c.i) } : { layerEnd: a.layer };
      const to = k + 2 === c.ids.length ? { node: b, port: inPort.get(c.i) } : { layerStart: b.layer };
      const run = Math.abs(xFrom - xTo) > 0.5 ? { gap: a.layer, xFrom, xTo, labelOf: k === 0 ? c.i : null } : null;
      if (run) runs.push(run);
      pts.push({ from, to, xFrom, xTo, run });
    }
    legs.set(c.i, pts);
  });
  for (const i of back) {
    const e = edges[i];
    const u = all.get(e.from);
    const v = all.get(e.to);
    const lane = backLane.get(i);
    const leave = { gap: u.layer, xFrom: centreX.get(u.id) + outPort.get(i), xTo: lane, labelOf: i };
    const enter = { gap: v.layer === 0 ? ABOVE_FIRST_LAYER : v.layer - 1, xFrom: lane, xTo: centreX.get(v.id) + inPort.get(i) };
    runs.push(leave, enter);
    legs.set(i, { back: true, u, v, leave, enter });
  }
  const byGap = new Map();
  for (const r of runs) {
    if (!byGap.has(r.gap)) byGap.set(r.gap, []);
    byGap.get(r.gap).push(r);
  }
  const gapSize = new Map(lay.map((_, g) => [g, 0]));
  for (const [g, list] of byGap) gapSize.set(g, 40 + 16 * list.length);
  for (let g = 0; g < lay.length - 1; g++) gapSize.set(g, Math.max(gapSize.get(g), 64));
  const labelRoom = new Map();
  edges.forEach((e, i) => {
    if (!e.label || back.has(i)) return;
    const g = layer.get(e.from);
    labelRoom.set(g, Math.max(labelRoom.get(g) || 0, linkLabelLines(e.label).length * STYLE.labelLineHeight + 30));
  });
  for (const [g, room] of labelRoom) gapSize.set(g, Math.max(gapSize.get(g), room + 16 * (byGap.get(g) || []).length));
  const roomAfterMisses = (i) => (missedRounds(crowded, i) >= ROOM_AFTER_MISSED_ROUNDS.above ? labelSize(edges[i].label).h + LABEL_CLEARANCE : 0);
  const roomAbove = (run) => roomAfterMisses(run.labelOf);
  const stacksLast = (run) => missedRounds(crowded, run.labelOf) >= ROOM_AFTER_MISSED_ROUNDS.beside && !roomRightOfPort.has(run.labelOf);
  const roomBelowRuns = new Map();
  edges.forEach((e, i) => {
    if (back.has(i) || legs.get(i)[0].run) return;
    const g = layer.get(e.from);
    roomBelowRuns.set(g, Math.max(roomBelowRuns.get(g) || 0, roomAfterMisses(i)));
  });
  const stacks = [...byGap].map(([g, list]) => {
    const right = list.filter((s) => s.xTo > s.xFrom).sort((a, b) => b.xFrom - a.xFrom);
    const left = list.filter((s) => s.xTo < s.xFrom).sort((a, b) => a.xFrom - b.xFrom);
    const stack = stackRuns(gapSize.get(g), [...right, ...left].sort((a, b) => stacksLast(a) - stacksLast(b)), roomAbove);
    gapSize.set(g, stack.size + (roomBelowRuns.get(g) || 0));
    return [g, stack.placed];
  });
  const layerTop = [];
  const TOP = 46;
  const above = gapSize.get(ABOVE_FIRST_LAYER);
  let acc = TOP + (above ? above + 30 : 0);
  lay.forEach((_, l) => { layerTop.push(acc); acc += layerHeight[l] + gapSize.get(l); });
  const middleY = (n) => layerTop[n.layer] + layerHeight[n.layer] / 2;
  const gapTop = (g) => (g === ABOVE_FIRST_LAYER ? TOP : layerTop[g] + layerHeight[g]);
  for (const [g, placed] of stacks) placed.forEach(({ run, offset }) => { run.lane = gapTop(g) + offset; });

  const point = (y, x) => ({ x, y });
  const clean = (pts) => pts.filter((p, i) => !(i > 0 && Math.abs(p.x - pts[i - 1].x) < 0.1 && Math.abs(p.y - pts[i - 1].y) < 0.1))
    .filter((p, i, a) => !(i > 0 && i < a.length - 1 && ((Math.abs(p.x - a[i - 1].x) < 0.1 && Math.abs(p.x - a[i + 1].x) < 0.1) || (Math.abs(p.y - a[i - 1].y) < 0.1 && Math.abs(p.y - a[i + 1].y) < 0.1))));
  const sceneEdges = edges.map((e, i) => {
    const leg = legs.get(i);
    if (leg.back) {
      const { u, v, leave, enter } = leg;
      return { from: e.from, to: e.to, label: e.label, hook: e.hook, dashed: true, pts: clean([
        point(middleY(u) + edgeFromMiddle(u, outPort.get(i)), leave.xFrom), point(leave.lane, leave.xFrom), point(leave.lane, leave.xTo),
        point(enter.lane, enter.xFrom), point(enter.lane, enter.xTo), point(middleY(v) - edgeFromMiddle(v, inPort.get(i)), enter.xTo),
      ]) };
    }
    const pts = [];
    for (const s of leg) {
      pts.push(point(s.from.node ? middleY(s.from.node) + edgeFromMiddle(s.from.node, s.from.port) : layerTop[s.from.layerEnd] + layerHeight[s.from.layerEnd], s.xFrom));
      if (s.run) pts.push(point(s.run.lane, s.xFrom), point(s.run.lane, s.xTo));
      pts.push(point(s.to.node ? middleY(s.to.node) - edgeFromMiddle(s.to.node, s.to.port) : layerTop[s.to.layerStart], s.xTo));
    }
    return { from: e.from, to: e.to, label: e.label, hook: e.hook, pts: clean(pts) };
  });
  const sceneNodes = nodes.map((n) => {
    const w = all.get(n.id).width;
    return { ...n, w, x: centreX.get(n.id) - w / 2, y: middleY(all.get(n.id)) - n.h / 2 };
  });
  const entryMarks = entries.map((id) => {
    const n = all.get(id);
    const port = inPort.get(`entry:${id}`);
    return { x: centreX.get(id) + port, y: middleY(n) - edgeFromMiddle(n, port) - 24 };
  });
  return { nodes: sceneNodes, edges: sceneEdges, entryMarks };
}

const FLOW_LABELS = { size: (e) => e.label && labelSize(e.label), spots: LABEL_SPOTS.slice(0, 7), gap: { beside: 5, above: 4 }, orderCost: 0.001 };
const placeFlowLabels = (scene, crowded) => placeLabels(scene, crowded, FLOW_LABELS);

function shapeSvg(shape, { x, y, w, h }, s, outcome) {
  if (shape === 'diamond') return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" ${paint(s)}/>`;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${shape === 'oval' ? h / 2 : outcome ? 10 : 6}" ${paint(s)}/>`;
}

function nodeSvg(n) {
  const s = NODE_STYLE[n.result || n.type] || {};
  return linkedTo(n.link, `<g${n.hook}>${shapeSvg(n.shape, n, s, n.type === 'outcome')}${nodeText(n, s)}${n.type === 'decision' && n.shape !== 'diamond' ? checkBadge(n) : ''}</g>`);
}

const legendItems = (look) => [
  ['rect', 'Step', NODE_STYLE.action],
  [look.diamonds ? 'diamond' : 'rect', 'Check', NODE_STYLE.decision],
  ['rect', 'Another system', NODE_STYLE.external],
  ['rect', 'Waits', NODE_STYLE.wait],
  [look.diamonds ? 'oval' : 'rect', 'Succeeds', NODE_STYLE.success],
  [look.diamonds ? 'oval' : 'rect', 'Refused or fails', NODE_STYLE.failure],
].map(([shape, text, s]) => ({ text, swatch: (x, y) => shapeSvg(shape, { x, y: y - 8, w: 18, h: 12 }, s, false) }));

function render(scene, { look, title, slug }) {
  let maxX = 0;
  let maxY = 0;
  const grow = (x, y) => { maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  scene.nodes.forEach((n) => grow(n.x + n.w, n.y + n.h));
  scene.edges.forEach((e) => {
    e.pts.forEach((p) => grow(p.x, p.y));
    if (e.labelBox) grow(e.labelBox.x + e.labelBox.w, e.labelBox.y + e.labelBox.h);
  });
  const legY = maxY + 34;
  const key = legend(legendItems(look), legY);
  const W = Math.ceil(Math.max(maxX + 32, key.right));
  const H = Math.ceil(legY + 24);
  const parts = [svgOpen(W, H, slug, title)];
  for (const m of scene.entryMarks) parts.push(startMark(m, { x: m.x, y: m.y + 4 }, { x: m.x, y: m.y + 20 }, slug));
  for (const e of scene.edges) parts.push(`<g${e.hook}>${arrowedPath(e.pts, 8, e.dashed, slug)}</g>`);
  for (const n of scene.nodes) parts.push(nodeSvg(n));
  for (const { labelBox: b, hook: marks } of scene.edges.filter((e) => e.labelBox)) {
    parts.push(`<g${marks}>${labelBoxSvg(b)}</g>`);
  }
  parts.push(key.svg, '</svg>');
  const geometry = {
    boxes: scene.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, kind: n.type })),
    texts: [
      ...scene.nodes.map((n) => ({ x: n.x + n.w / 2 - n.tw / 2, y: n.y + n.h / 2 - n.th / 2, w: n.tw, h: n.th })),
      ...scene.edges.filter((e) => e.labelBox).map(({ labelBox: b }) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      ...key.texts,
    ],
    links: scene.edges.map((e) => ({ from: e.from, to: e.to, pts: e.pts, ...(e.labelBox ? { label: { x: e.labelBox.x, y: e.labelBox.y, w: e.labelBox.w, h: e.labelBox.h } } : {}) })),
  };
  return { svg: parts.join(''), geometry };
}

function drawFlow(flow, sheet, spine, outcomeResult) {
  const steps = arr(flow.steps);
  const known = new Set(steps.map((s) => s.id));
  const links = arr(flow.transitions).filter((t) => known.has(t.from) && known.has(t.to)).map((t) => ({ from: t.from, to: t.to, label: t.condition, hook: linkHook(t) }));
  const entries = arr(flow.entry_steps).filter((id) => known.has(id));
  if (spine) entries.sort((a, b) => (b === spine[0]) - (a === spine[0]));
  const nodes = steps.map((s) => makeNode(s, sheet.look, outcomeResult)).map((n) => (n.id === entries[0] ? { ...n, hook: `${n.hook} data-anchor="start"` } : n));
  return render(withRoomForLabels((crowded) => layered(nodes, links, entries, spine, crowded), placeFlowLabels, ROOM_AFTER_MISSED_ROUNDS.beside), sheet);
}

const ofKind = (kind, drawings) => drawings.map((d) => ({ ...d, kind }));

function drawChoice(w, diagram, outcomeResult, slug) {
  const steps = arr(w.steps);
  if (!steps.length) return [];
  const whole = diagram && Object.hasOwn(DRAWN_WHOLE, diagram.kind) ? DRAWN_WHOLE[diagram.kind] : null;
  if (whole && whole.ready(steps)) return ofKind(diagram.kind, [{ role: 'whole', ...whole.draw(w, mainRoute(w, diagram, outcomeResult), arr(diagram.stages), outcomeResult, slug) }]);
  if (diagram && LANE_KINDS.includes(diagram.kind)) return ofKind(diagram.kind, drawLanes(w, diagram, outcomeResult, slug));
  if (diagram && diagram.kind === 'sequence') return ofKind('sequence', drawSequences(w, diagram, outcomeResult, slug, (flow, chosen) => mainRoute(flow, { main_route: chosen }, outcomeResult)));
  return ofKind('flowchart', drawFlowchart(w, diagram, outcomeResult, slug, whole));
}

function drawFlowchart(w, diagram, outcomeResult, slug, whole) {
  const stages = whole ? [] : arr(diagram && diagram.stages);
  if (stages.length) {
    const { overview, stages: parts } = split(w, stages, { refusal: (s) => outcomeResult(s.outcome) === 'failure' });
    return [
      { role: 'overview', ...drawFlow(overview, { look: LAYOUTS.top_down, title: `${w.name}: the stages`, slug: `${slug}-stages` }, null, outcomeResult) },
      ...parts.map(({ stage, number, flow }) => ({ role: 'stage', stage: stage.id, ...drawFlow(flow, { look: LAYOUTS.top_down, title: `${w.name}, stage ${number}: ${stage.name}`, slug: `${slug}-${number}` }, null, outcomeResult) })),
    ];
  }
  const look = LAYOUTS[(diagram && diagram.layout) || 'top_down'] || LAYOUTS.top_down;
  const route = look.spine ? mainRoute(w, diagram, outcomeResult) : [];
  return [{ role: 'whole', ...drawFlow(w, { look, title: w.name, slug }, route.length ? route : null, outcomeResult) }];
}

function routeDrawings(w, diagram, outcomeResult, slug, stageIds) {
  const found = routes(w);
  if (found.length < 2) return [];
  const byStage = new Map(stageIds.map((id) => [id, new Map()]));
  found.forEach(({ answers, flow }, i) => {
    const drawn = drawChoice(flow, diagram, outcomeResult, `${slug}-route-${i + 1}`).filter((x) => x.role !== 'overview');
    const skipped = stageIds.filter((id) => !drawn.some((d) => d.stage === id)).map((stage) => ({ stage, skipped: true }));
    for (const d of [...drawn, ...skipped]) {
      if (!byStage.has(d.stage)) byStage.set(d.stage, new Map());
      const drawings = byStage.get(d.stage);
      const shape = d.skipped ? 'skipped' : JSON.stringify(d.geometry);
      if (!drawings.has(shape)) drawings.set(shape, { ...d, role: 'route', answers: [] });
      drawings.get(shape).answers.push(...answers);
    }
  });
  return [...byStage.values()].filter((drawings) => drawings.size > 1).flatMap((drawings) => [...drawings.values()].map((d, k) => ({ ...d, route: k + 1 })));
}

const withStageLinks = (diagram, stageHref) => (stageHref && diagram && diagram.stages ? { ...diagram, stages: diagram.stages.map((st) => ({ ...st, href: stageHref(st.id) })) } : diagram);

function draw(w, diagram, { outcomeResult = () => undefined, stageHref } = {}) {
  const slug = String(w.id).replace(/[^a-z0-9]+/gi, '-');
  const linked = withStageLinks(diagram, stageHref);
  const full = drawChoice(tagged(w), linked, outcomeResult, slug).map((d) => ({ ...d, svg: paintTags(d.svg, w) }));
  const stageIds = full.filter((d) => d.role === 'stage').map((d) => d.stage);
  return { diagrams: [...full, ...routeDrawings(w, linked, outcomeResult, slug, stageIds)], fingerprint: fingerprint(w, diagram) };
}

function boxesAndLinks(w) {
  const working = new Set(arr(w.steps).filter((s) => s.type !== 'outcome').map((s) => s.id));
  return { boxes: working.size, links: arr(w.transitions).filter((t) => working.has(t.from) && working.has(t.to)).length };
}

const SIZE = {
  flowchart: boxesAndLinks,
  ...Object.fromEntries(LANE_KINDS.map((kind) => [kind, boxesAndLinks])),
  sequence: (w, outcomeResult) => sequenceSize(w, mainRoute(w, w.diagram, outcomeResult)),
};

const sizeOf = (w, outcomeResult) => {
  const measure = SIZE[w.diagram ? w.diagram.kind : 'flowchart'];
  return measure ? measure(w, outcomeResult) : null;
};


const drawParts = (parts, { href } = {}) => partsPicture.draw(parts, { layered, placeLabels: placeFlowLabels, href });

module.exports = { draw, drawParts, sizeOf, fingerprint, choiceOutOfDate, mainRoute, STYLE };
