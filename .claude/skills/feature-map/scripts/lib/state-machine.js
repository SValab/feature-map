'use strict';
const { arr, stepsById } = require('./store');
const { STYLE, esc, hook, wrap, svgOpen, arrowedPath, startMark, legend } = require('./svg');
const { conditionSets, allows } = require('./settings');

const C = STYLE.color;
const COL = 260;
const GAP = 48;
const X0 = 48;
const TOP = 16;
const PAD = 14;
const ARC = { first: 18, step: 16 };
const LINE = { head: 17, bullet: STYLE.lineHeight, group: 8 };

const conditionOfAny = (steps) => ([...steps].every((s) => s.only_when) ? [...steps].flatMap((s) => conditionSets(s.only_when)) : undefined);
// shortcut: the AND pairs every set of one with every set of the other; fine for a few settings, drop sets another set covers once a page grows heavy.
const conditionOfBoth = (fromStatus, own) => (!fromStatus || !own ? fromStatus || own : fromStatus.flatMap((x) => own.filter((y) => allows(y, x)).map((y) => ({ ...x, ...y }))));

function lifeOf(w, outcomeResult) {
  const steps = stepsById(w);
  const out = new Map([...steps.keys()].map((id) => [id, []]));
  for (const t of arr(w.transitions)) if (out.has(t.from) && steps.has(t.to)) out.get(t.from).push(t);
  const life = { starts: new Map(), changes: new Map(), stays: new Map(), succeeds: new Set() };
  const note = (map, key, fields, s) => {
    if (!map.has(key)) map.set(key, { ...fields, steps: new Set() });
    map.get(key).steps.add(s);
  };
  const seen = new Set();
  const queue = arr(w.entry_steps).filter((id) => steps.has(id)).map((id) => ({ id, held: null }));
  while (queue.length) {
    const { id, held } = queue.shift();
    if (seen.has(`${id}\n${held}`)) continue;
    seen.add(`${id}\n${held}`);
    const s = steps.get(id);
    const now = s.status || held;
    if (now !== held && held === null) note(life.starts, now, {}, s);
    if (now !== held && held !== null) note(life.changes, `${held}\n${now}`, { from: held, to: now }, s);
    const leaving = out.get(id);
    if (!leaving.length && now !== null) {
      note(life.stays, now, {}, s);
      if (s.type === 'outcome' && outcomeResult(s.outcome) === 'success') life.succeeds.add(now);
    }
    for (const t of leaving) if (!t.if_status || t.if_status === now) queue.push({ id: t.to, held: now });
  }
  return { ...life, steps };
}

function arrivals(life) {
  const arriving = new Map();
  const add = (st, steps) => arriving.set(st, [...(arriving.get(st) || []), ...steps]);
  for (const [st, { steps }] of life.starts) add(st, steps);
  for (const c of life.changes.values()) add(c.to, c.steps);
  return arriving;
}

const statusWhen = (arriving) => new Map([...arriving].map(([st, steps]) => [st, conditionOfAny(steps)]));

const changeWhen = (whenOf, change) => conditionOfBoth(whenOf.get(change.from), conditionOfAny(change.steps));

function impossibleMoves(w) {
  const life = lifeOf(w, () => undefined);
  const arriving = arrivals(life);
  const whenOf = statusWhen(arriving);
  return [...life.changes.values()].filter((c) => changeWhen(whenOf, c)?.length === 0).flatMap(({ from, to, steps }) => {
    const fromWhen = whenOf.get(from);
    const setters = [...new Set(arriving.get(from).map((s) => s.id))];
    return [...steps].map((s) => {
      const when = conditionSets(s.only_when);
      const clash = [...new Set(fromWhen.flatMap((x) => when.flatMap((y) => Object.keys(y).filter((id) => id in x && x[id] !== y[id]))))];
      return { step: s.id, from, to, when, fromWhen, clash, setters };
    });
  });
}

function statusOrder(life, route) {
  const found = new Set([...life.starts.keys(), ...[...life.changes.values()].flatMap((c) => [c.from, c.to])]);
  const along = route.map((id) => life.steps.get(id).status).filter((st) => found.has(st));
  return [...new Set([...along, ...found])];
}

function arcs(changes, side, ends) {
  const placed = [];
  const spans = changes.map((c) => ({ c, side, ...ends.get(c), lo: Math.min(ends.get(c).from, ends.get(c).to), hi: Math.max(ends.get(c).from, ends.get(c).to) }));
  for (const a of spans.sort((p, q) => p.hi - p.lo - (q.hi - q.lo) || p.lo - q.lo)) {
    const under = placed.filter((p) => p.lo < a.hi + 4 && a.lo < p.hi + 4);
    placed.push({ ...a, level: 1 + Math.max(0, ...under.map((p) => p.level)) });
  }
  return placed;
}

function cardLines(st, life, order) {
  const chars = Math.floor((COL - 2 * PAD) / STYLE.charWidth);
  const lines = [];
  const group = (head, steps) => {
    if (lines.length) lines.push({ gap: true });
    wrap(head, chars, Infinity).forEach((text) => lines.push({ text, head: true }));
    for (const way of new Set([...steps].map((s) => s.description))) wrap(way, chars - 2, Infinity).forEach((text, i) => lines.push({ text: i ? text : `• ${text}`, indent: i ? 12 : 0 }));
  };
  if (life.starts.has(st)) group('Starts here when', life.starts.get(st).steps);
  const onward = [...life.changes.values()].filter((c) => c.from === st).sort((a, b) => order.indexOf(a.to) - order.indexOf(b.to));
  for (const c of onward) group(`Moves to ${c.to} when`, c.steps);
  if (life.stays.has(st)) group('Stays here for good when', life.stays.get(st).steps);
  if (!lines.length) group('Nothing moves it on.', []);
  return lines;
}

const linesHeight = (lines) => lines.reduce((h, l) => h + (l.gap ? LINE.group : l.head ? LINE.head : LINE.bullet), 0);
const textWidth = (lines) => Math.max(...lines.filter((l) => !l.gap).map((l) => (l.indent || 0) + l.text.length * STYLE.charWidth));

function drawStateMachine(w, route, outcomeResult, slug) {
  const life = lifeOf(w, outcomeResult);
  const order = statusOrder(life, route);
  const x = (st) => X0 + order.indexOf(st) * (COL + GAP);
  const names = new Map(order.map((st) => [st, wrap(st, Math.floor((COL - 24) / STYLE.charWidth), Infinity)]));
  const rowH = Math.max(...[...names.values()].map((l) => l.length)) * STYLE.lineHeight + 22;

  const changes = [...life.changes.values()];
  const onward = changes.filter((c) => order.indexOf(c.to) > order.indexOf(c.from));
  const back = changes.filter((c) => order.indexOf(c.to) < order.indexOf(c.from));
  const ends = new Map(changes.map((c) => [c, {}]));
  for (const list of [onward, back]) {
    for (const st of order) {
      const here = list.filter((c) => c.from === st || c.to === st);
      const other = (c) => order.indexOf(c.from === st ? c.to : c.from);
      here.sort((a, b) => other(a) - other(b)).forEach((c, i) => void (ends.get(c)[c.from === st ? 'from' : 'to'] = x(st) + 24 + ((COL - 48) * (i + 1)) / (here.length + 1)));
    }
  }
  const above = arcs(onward, 'top', ends);
  const below = arcs(back, 'bottom', ends);
  const deepest = (list) => Math.max(0, ...list.map((a) => a.level));

  const rowTop = TOP + ARC.first + Math.max(0, deepest(above) - 1) * ARC.step + 8;
  const rowBottom = rowTop + rowH;
  const level = (a) => (a.side === 'top' ? rowTop - ARC.first - (a.level - 1) * ARC.step : rowBottom + ARC.first + (a.level - 1) * ARC.step);
  const links = [...above, ...below].map((a) => {
    const edge = a.side === 'top' ? rowTop : rowBottom;
    return { from: a.c.from, to: a.c.to, steps: a.c.steps, dashed: a.side === 'bottom', pts: [{ x: a.from, y: edge }, { x: a.from, y: level(a) }, { x: a.to, y: level(a) }, { x: a.to, y: edge }] };
  });
  const rowMiddle = rowTop + rowH / 2;
  const starts = [...life.starts].map(([st, { steps }]) => ({ from: 'start', to: st, steps, dot: { x: x(st) - 30, y: rowMiddle }, pts: [{ x: x(st) - 26, y: rowMiddle }, { x: x(st), y: rowMiddle }] }));

  const cardTop = rowBottom + (below.length ? ARC.first + (deepest(below) - 1) * ARC.step + 16 : 24);
  const cards = new Map(order.map((st) => [st, cardLines(st, life, order)]));
  const cardH = Math.max(...[...cards.values()].map(linesHeight)) + 2 * PAD;
  const legendY = cardTop + cardH + 34;
  const line = (dash) => (x, y) => `<line x1="${x}" y1="${y - 2}" x2="${x + 18}" y2="${y - 2}" stroke="${C.soft}" stroke-width="1.2"${dash}/>`;
  const key = legend([
    { text: 'Start', swatch: (x, y) => `<circle cx="${x + 9}" cy="${y - 2}" r="4" fill="${C.ink}"/>` },
    { text: w.subject ? `${w.subject} status` : 'Status', swatch: (x, y) => `<rect x="${x}" y="${y - 8}" width="18" height="12" rx="3" fill="${C.paper}" stroke="${C.ink}" stroke-width="1.2"/>` },
    { text: 'Moves on', swatch: line('') },
    { text: 'Goes back', swatch: line(' stroke-dasharray="5,4"') },
  ], legendY);
  const W = Math.ceil(Math.max(X0 + order.length * (COL + GAP) - GAP + 24, key.right));
  const H = Math.ceil(legendY + 24);

  const parts = [svgOpen(W, H, slug, w.name)];
  const whenOf = statusWhen(arrivals(life));
  const arrow = (l, svg) => `<g${hook('change', `${l.from}->${l.to}`, changeWhen(whenOf, l))}>${svg}</g>`;
  for (const l of links) parts.push(arrow(l, arrowedPath(l.pts, 6, l.dashed, slug)));
  for (const s of starts) parts.push(arrow(s, startMark(s.dot, s.pts[0], s.pts[1], slug)));
  for (const st of order) {
    const ok = life.succeeds.has(st);
    const lines = names.get(st);
    const top = rowMiddle - ((lines.length - 1) * STYLE.lineHeight) / 2 + 4;
    let y = cardTop + PAD;
    const spans = [];
    for (const l of cards.get(st)) {
      if (!l.gap) spans.push(`<tspan x="${x(st) + PAD + (l.indent || 0)}" y="${y + 12}"${l.head ? ` font-weight="600" fill="${C.ink}"` : ''}>${esc(l.text)}</tspan>`);
      y += l.gap ? LINE.group : l.head ? LINE.head : LINE.bullet;
    }
    parts.push(`<g${hook('status', st, whenOf.get(st))}>`
      + `<rect x="${x(st)}" y="${rowTop}" width="${COL}" height="${rowH}" rx="8" fill="${ok ? C.tint : C.paper}" stroke="${ok ? C.accent : C.ink}" stroke-width="${ok ? 1.6 : 1.2}"/>`
      + `<text text-anchor="middle" font-size="${STYLE.size}" font-weight="600" fill="${C.ink}">${lines.map((l, i) => `<tspan x="${x(st) + COL / 2}" y="${top + i * STYLE.lineHeight}">${esc(l)}</tspan>`).join('')}</text>`
      + `<rect x="${x(st)}" y="${cardTop}" width="${COL}" height="${cardH}" rx="6" fill="${C.paper}" stroke="${C.rule}"/><text font-size="${STYLE.size}" fill="${C.soft}">${spans.join('')}</text></g>`);
  }
  parts.push(key.svg, '</svg>');

  const geometry = {
    boxes: [
      ...order.map((st) => ({ id: st, x: x(st), y: rowTop, w: COL, h: rowH, kind: 'status' })),
      ...order.map((st) => ({ id: `card of ${st}`, x: x(st), y: cardTop, w: COL, h: cardH, kind: 'card' })),
    ],
    texts: [
      ...order.map((st) => {
        const tw = Math.max(...names.get(st).map((l) => l.length)) * STYLE.charWidth;
        const th = names.get(st).length * STYLE.lineHeight;
        return { x: x(st) + COL / 2 - tw / 2, y: rowMiddle - th / 2, w: tw, h: th };
      }),
      ...order.map((st) => ({ x: x(st) + PAD, y: cardTop + PAD, w: textWidth(cards.get(st)), h: linesHeight(cards.get(st)) })),
      ...key.texts,
    ],
    links: [...links, ...starts].map((l) => ({ from: l.from, to: l.to, pts: l.pts })),
  };
  return { svg: parts.join(''), geometry };
}

module.exports = { drawStateMachine, impossibleMoves };
