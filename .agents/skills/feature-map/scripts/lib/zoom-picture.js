'use strict';
const { esc } = require('./svg');
const { plural } = require('./prose');

const AREA = { w: 300, h: 190, gapX: 130, gapY: 112 };
const INSIDE = { w: 1000, h: 1000 * AREA.h / AREA.w, top: 146, side: 34, withGates: 205 };
const CARD = { w: 200, h: 120, gapX: 54, gapY: 34 };
const DETAIL = { w: 1000, h: 600 };
const PERSON = { w: 165, h: 60, gap: 24 };
const SYSTEM = { w: 190, h: 76, gap: 22 };
const GATE = { w: 150, h: 92, gap: 14, most: 4 };
const FRAME = { pad: 26, top: 62, gap: 50 };
const WINDOW = { w: 1190, h: 800 };
const SHOWN_AT_MOST = 3;
const CORNER = 14;
const LARGEST_WORDS = 1.4;

const insideScale = AREA.w / INSIDE.w;
const stackHeight = (n, { h, gap }) => Math.max(0, n * h + (n - 1) * gap);
const middle = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const place = (r) => `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
const rectOf = (r) => [r.x, r.y, r.w, r.h].map((n) => Math.round(n * 100) / 100).join(' ');
const round = (n) => Math.round(n * 10) / 10;

function gridFor(n) {
  const scale = (cols) => Math.min(WINDOW.w / (cols * (AREA.w + AREA.gapX) + PERSON.w + SYSTEM.w + 2 * FRAME.gap), WINDOW.h / (Math.ceil(n / cols) * (AREA.h + AREA.gapY) + FRAME.top));
  const cols = Array.from({ length: n }, (_, i) => i + 1).reduce((best, c) => (scale(c) > scale(best) ? c : best), 1);
  return { cols, rows: Math.ceil(n / cols), slot: (i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, n - row * cols);
    return { x: (i % cols + (cols - inRow) / 2) * (AREA.w + AREA.gapX), y: row * (AREA.h + AREA.gapY) };
  } };
}

function shortestArrows(ids, pairs, slot) {
  const order = [...ids];
  const length = () => pairs.reduce((sum, [a, b]) => {
    const [p, q] = [slot(order.indexOf(a)), slot(order.indexOf(b))];
    return sum + Math.hypot(p.x - q.x, p.y - q.y);
  }, 0);
  const swap = (i, j) => { [order[i], order[j]] = [order[j], order[i]]; };
  let best = length();
  for (let better = true; better;) {
    better = false;
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        swap(i, j);
        const now = length();
        if (now < best - 0.01) { best = now; better = true; } else swap(i, j);
      }
    }
  }
  return order;
}

function edgePoint(r, towards) {
  const c = middle(r);
  const dx = towards.x - c.x;
  const dy = towards.y - c.y;
  const k = Math.min(dx ? (r.w / 2 + 5) / Math.abs(dx) : Infinity, dy ? (r.h / 2 + 6) / Math.abs(dy) : Infinity);
  return { x: c.x + dx * k, y: c.y + dy * k };
}

const arrowPath = (d, classes) => `<path class="${classes}" d="${d}" marker-end="url(#arrow-tip)"/>`;

function straight(a, b, shift = 0) {
  const p = edgePoint(a, middle(b));
  const q = edgePoint(b, middle(a));
  const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const off = { x: -(q.y - p.y) / length * shift, y: (q.x - p.x) / length * shift };
  const [from, to] = [p, q].map((at) => ({ x: at.x + off.x, y: at.y + off.y }));
  return { d: `M${round(from.x)} ${round(from.y)}L${round(to.x)} ${round(to.y)}`, pts: [from, to], middle: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } };
}

function crosses(p, q, r) {
  let enter = 0;
  let leave = 1;
  for (const [start, move, low, high] of [[p.x, q.x - p.x, r.x, r.x + r.w], [p.y, q.y - p.y, r.y, r.y + r.h]]) {
    if (Math.abs(move) < 1e-9) {
      if (start < low || start > high) return false;
    } else {
      const [first, last] = [(low - start) / move, (high - start) / move].sort((x, y) => x - y);
      enter = Math.max(enter, first);
      leave = Math.min(leave, last);
    }
  }
  return enter < leave;
}

const turned = (r) => ({ x: r.y, y: r.x, w: r.h, h: r.w });
const turnedPoint = (p) => ({ x: p.y, y: p.x });

function rounded(pts) {
  const corner = (p, i) => {
    const towards = (q) => {
      const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const k = Math.min(CORNER, length / 2) / length;
      return `${round(p.x + (q.x - p.x) * k)} ${round(p.y + (q.y - p.y) * k)}`;
    };
    return `L${towards(pts[i])}Q${round(p.x)} ${round(p.y)} ${towards(pts[i + 2])}`;
  };
  const [start, end] = [pts[0], pts[pts.length - 1]];
  return `M${round(start.x)} ${round(start.y)}${pts.slice(1, -1).map(corner).join('')}L${round(end.x)} ${round(end.y)}`;
}

function cheapestWay(from, to, others, lanes) {
  const x1 = middle(from).x;
  const x2 = middle(to).x;
  return lanes.map((y) => {
    const pts = [{ x: x1, y: y < from.y ? from.y - 4 : from.y + from.h + 5 }, { x: x1, y }, { x: x2, y }, { x: x2, y: y < to.y ? to.y - 6 : to.y + to.h + 7 }];
    const hits = others.filter((r) => pts.slice(1).some((p, i) => crosses(pts[i], p, r))).length + [from, to].filter((r) => y > r.y && y < r.y + r.h).length;
    return { pts, hits, cost: hits * 1e5 + Math.abs(y - pts[0].y) + Math.abs(y - pts[3].y) };
  }).reduce((best, w) => (w.cost < best.cost ? w : best));
}

function around(from, to, others, lanes) {
  if (!others.some((r) => crosses(middle(from), middle(to), r))) return straight(from, to);
  const across = cheapestWay(from, to, others, lanes.rows);
  const down = cheapestWay(turned(from), turned(to), others.map(turned), lanes.columns);
  const pts = down.hits < across.hits ? down.pts.map(turnedPoint) : across.pts;
  return { d: rounded(pts), pts };
}

const tint = (a) => `--tint:var(--${a.tint})`;
const linkClass = (l) => `link${l.passes ? '' : ' opens'}${l.main ? ' main' : ''}`;
const words = (l) => l.carries.join('; ');

function withoutLoops(links) {
  const kept = [];
  const reaches = (from, to) => {
    const seen = new Set([from]);
    for (const id of seen) kept.filter((l) => l.from === id).forEach((l) => seen.add(l.to));
    return seen.has(to);
  };
  for (const l of links) if (!reaches(l.to, l.from)) kept.push(l);
  return kept;
}

function columnsOf(tasks, links) {
  const depth = new Map(tasks.map((t) => [t.id, 0]));
  const onward = withoutLoops(links);
  tasks.forEach(() => onward.forEach((l) => depth.set(l.to, Math.min(5, Math.max(depth.get(l.to), depth.get(l.from) + 1)))));
  const columns = [];
  for (const t of tasks.filter((x) => links.some((l) => l.from === x.id || l.to === x.id))) (columns[depth.get(t.id)] ||= []).push(t);
  return Array.from(columns, (c) => c || []);
}

function cardsIn(tasks, links, room) {
  const columns = columnsOf(tasks, links);
  const linkedRows = Math.max(0, ...columns.map((c) => c.length));
  const alone = tasks.filter((t) => !columns.flat().includes(t)).sort((x, y) => x.group.localeCompare(y.group, 'en'));
  const span = (n, size, gap) => n * size + (n - 1) * gap;
  const grid = (cols) => {
    const rows = linkedRows + Math.ceil(alone.length / cols);
    const w = span(cols, CARD.w, CARD.gapX);
    const h = span(rows, CARD.h, CARD.gapY);
    return { cols, w, h, k: Math.min(room.w / w, room.h / h, 1.25) };
  };
  const least = Math.max(1, columns.length);
  const best = Array.from({ length: Math.max(1, tasks.length - least + 1) }, (_, i) => grid(least + i)).reduce((a, b) => (b.k > a.k ? b : a));
  const left = room.x + (room.w - best.w * best.k) / 2;
  const top = room.y + (room.h - best.h * best.k) / 2;
  const at = new Map();
  const put = (t, col, row) => at.set(t.id, { x: left + col * (CARD.w + CARD.gapX) * best.k, y: top + row * (CARD.h + CARD.gapY) * best.k, w: CARD.w * best.k, h: CARD.h * best.k });
  columns.forEach((list, col) => list.forEach((t, i) => put(t, col, i + (linkedRows - list.length) / 2)));
  alone.forEach((t, i) => put(t, i % best.cols, linkedRows + Math.floor(i / best.cols)));
  return { at, k: best.k };
}

function gatesAt(x, links, end, room, taskOf) {
  const group = (key) => {
    const by = new Map();
    for (const l of links) by.set(key(l[end]), [...(by.get(key(l[end])) || []), l]);
    return [...by];
  };
  const perTask = group((id) => id);
  const groups = perTask.length > GATE.most ? group((id) => taskOf(id).area) : perTask;
  const h = Math.min(GATE.h, (room.h - (groups.length - 1) * GATE.gap) / groups.length);
  const top = room.y + (room.h - groups.length * h - (groups.length - 1) * GATE.gap) / 2;
  return groups.map(([id, ls], i) => ({ id, links: ls, end, rect: { x, y: top + i * (h + GATE.gap), w: GATE.w, h } }));
}

function zoomPicture(view, { areaHref, taskHref }) {
  const { areas, tasks, people, systems, links } = view;
  const areaOf = (id) => areas.find((a) => a.id === id);
  const taskOf = (id) => tasks.find((t) => t.id === id);
  const into = (id, html, { classes, style = '', title = '' }) => `<a class="${classes}" data-go="${esc(id)}" href="${taskOf(id) ? taskHref(id) : areaHref(id)}"${style ? ` style="${style}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${html}</a>`;

  const between = new Map();
  for (const l of links) {
    const [from, to] = [taskOf(l.from).area, taskOf(l.to).area];
    if (from !== to) between.set(`${from}>${to}`, [...(between.get(`${from}>${to}`) || []), l]);
  }
  const { cols, rows, slot } = gridFor(areas.length);
  const order = shortestArrows(areas.map((a) => a.id), [...between.keys()].map((k) => k.split('>')), slot);

  const frame = { x: PERSON.w + FRAME.gap, w: cols * AREA.w + (cols - 1) * AREA.gapX + FRAME.pad * 2, h: FRAME.top + rows * AREA.h + (rows - 1) * AREA.gapY + FRAME.pad };
  const size = { w: frame.x + frame.w + FRAME.gap + SYSTEM.w, h: Math.max(frame.h, stackHeight(systems.length, SYSTEM) + 40, stackHeight(people.length, PERSON) + 40) };
  frame.y = (size.h - frame.h) / 2;
  const rects = new Map();
  order.forEach((id, i) => {
    const at = slot(i);
    rects.set(id, { x: frame.x + FRAME.pad + at.x, y: frame.y + FRAME.top + at.y, w: AREA.w, h: AREA.h });
  });
  const stack = (list, box, x) => list.forEach((p, i) => rects.set(p.id, { x, y: (size.h - stackHeight(list.length, box)) / 2 + i * (box.h + box.gap), w: box.w, h: box.h }));
  stack(people, PERSON, 0);
  stack(systems, SYSTEM, size.w - SYSTEM.w);

  const hop = (end, l) => into(l[end], `<b>${esc(taskOf(l[end]).name)}</b>${esc(words(l) || (l.passes ? '' : end === 'from' ? 'Makes this task possible' : 'Becomes possible after this task'))}`, { classes: 'hop', style: tint(areaOf(taskOf(l[end]).area)) });
  const hops = (end, list) => list.slice(0, SHOWN_AT_MOST).map((l) => hop(end, l)).join('') + (list.length > SHOWN_AT_MOST ? `<p>And ${list.length - SHOWN_AT_MOST} more, on the full page.</p>` : '');

  function detail(t) {
    const before = links.filter((l) => l.to === t.id);
    const after = links.filter((l) => l.from === t.id);
    const endings = [
      ...t.good.slice(0, SHOWN_AT_MOST).map((name) => `<li>${esc(name)}</li>`),
      t.good.length > SHOWN_AT_MOST ? `<li>${plural(t.good.length - SHOWN_AT_MOST, 'more good ending')}</li>` : '',
      t.bad ? `<li class="bad">${plural(t.bad, 'way')} it can be refused or fail</li>` : '',
    ].join('');
    return [
      `<strong class="title">${esc(t.name)}</strong><div class="body"><p class="sum">${esc(t.summary)}</p><div class="trio">`,
      `<section><strong>How it starts</strong><p class="start">${esc(t.start) || 'Not yet described'}</p>${hops('from', before)}</section>`,
      `<section><strong>How it can end</strong>${endings ? `<ul>${endings}</ul>` : '<p>Not yet described</p>'}</section>`,
      `<section><strong>What comes next</strong>${hops('to', after) || '<p>Nothing is recorded after this task.</p>'}</section></div>`,
      `<a class="full" href="${taskHref(t.id)}">Open the full page: every step${t.rules ? `, ${plural(t.rules, 'rule')}` : ''}, and messages</a></div>`,
    ].join('');
  }

  function card(t, r, k) {
    const group = t.group && t.group !== t.name ? `<small>${esc(t.group)}</small>` : '';
    return `<div class="task" data-id="${esc(t.id)}" data-name="${esc(t.name)}" data-area="${esc(t.area)}" data-who="${esc(t.who.join('|'))}" data-rect="${rectOf(rects.get(t.id))}" style="${place(r)}">`
      + `<div class="face" style="width:${CARD.w}px;height:${CARD.h}px;transform:scale(${k});--larger:${round(Math.min(LARGEST_WORDS, Math.max(1, 1 / k)))}">${into(t.id, `${group}<b>${esc(t.name)}</b>${people.length > 1 ? `<em>${esc(t.who.join(', '))}</em>` : ''}`, { classes: 'cover' })}</div>`
      + `<div class="inside detail" tabindex="-1" role="group" aria-label="${esc(t.name)}" style="width:${DETAIL.w}px;height:${DETAIL.h}px;transform:scale(${CARD.w / DETAIL.w * k})">${detail(t)}</div></div>`;
  }

  function inside(a) {
    const mine = new Set(a.tasks.map((t) => t.id));
    const within = links.filter((l) => mine.has(l.from) && mine.has(l.to));
    const arriving = links.filter((l) => !mine.has(l.from) && mine.has(l.to));
    const leaving = links.filter((l) => mine.has(l.from) && !mine.has(l.to));
    const left = arriving.length ? INSIDE.withGates : INSIDE.side;
    const right = leaving.length ? INSIDE.withGates : INSIDE.side;
    const room = { x: left, y: INSIDE.top, w: INSIDE.w - left - right, h: INSIDE.h - INSIDE.top - INSIDE.side };
    const { at, k } = cardsIn(a.tasks, within, room);
    const base = rects.get(a.id);
    at.forEach((r, id) => rects.set(id, { x: base.x + r.x * insideScale, y: base.y + r.y * insideScale, w: r.w * insideScale, h: r.h * insideScale }));
    const gates = [...gatesAt(16, arriving, 'from', room, taskOf), ...gatesAt(INSIDE.w - GATE.w - 16, leaving, 'to', room, taskOf)];
    const solid = [...at.values(), ...gates.map((g) => g.rect)];
    const beside = (start, length, gap, low, high) => [...new Set([...at.values()].flatMap((r) => [r[start] - gap * k / 2, r[start] + r[length] + gap * k / 2]).map(Math.round))].filter((n) => n > low && n < high);
    const lanes = { rows: beside('y', 'h', CARD.gapY, 108, INSIDE.h - 8), columns: beside('x', 'w', CARD.gapX, 8, INSIDE.w - 8) };
    const join = (p, q, l) => ({ ...around(p, q, solid.filter((r) => r !== p && r !== q), lanes), link: l });
    const arrows = [
      ...within.map((l) => join(at.get(l.from), at.get(l.to), l)),
      ...gates.flatMap((g) => g.links.map((l) => (g.end === 'from' ? join(g.rect, at.get(l.to), l) : join(at.get(l.from), g.rect, l)))),
    ];
    const gate = (g) => {
      const there = areaOf(g.id) || areaOf(taskOf(g.id).area);
      return into(g.id, `${g.end === 'from' ? 'From' : 'To'} ${esc(there.name)}<b>${areaOf(g.id) ? plural(new Set(g.links.map((l) => l[g.end])).size, 'task') : esc(taskOf(g.id).name)}</b>`, { classes: 'gate', style: `${place(g.rect)};${tint(there)}`, title: g.links.map(words).filter(Boolean).join('; ') });
    };
    const html = `<strong class="title">${esc(a.name)}</strong><p class="sum">${esc(a.summary)}</p><svg aria-hidden="true">${arrows.map((x) => arrowPath(x.d, linkClass(x.link))).join('')}</svg>${gates.map(gate).join('')}${a.tasks.map((t) => card(t, at.get(t.id), k)).join('')}`;
    return { id: a.id, html, cards: [...at].map(([id, r]) => ({ id, ...r })), gates: gates.map((g) => ({ id: g.id, ...g.rect })), arrows: arrows.map((x) => ({ from: x.link.from, to: x.link.to, pts: x.pts })) };
  }

  const insides = areas.map(inside);
  const main = [...between].map(([key, ls]) => {
    const [from, to] = key.split('>');
    const passing = ls.filter((l) => l.passes);
    const path = straight(rects.get(from), rects.get(to), between.has(`${to}>${from}`) ? 16 : 0);
    const said = [...new Set(passing.flatMap((l) => l.carries))];
    const first = said[0] || `${taskOf(ls[0].from).name} leads to ${taskOf(ls[0].to).name}`;
    const label = `<div class="says" style="left:${round(path.middle.x)}px;top:${round(path.middle.y)}px" title="${esc(said.join('; ') || first)}"><span>${esc(first)}</span>${ls.length > 1 ? ` <b>+${ls.length - 1}</b>` : ''}</div>`;
    return { from, to, path: arrowPath(path.d, linkClass({ passes: passing.length > 0, main: ls.some((l) => l.main) })), label };
  });
  const threads = [...people, ...systems].flatMap((p) => p.areas.map((id) => `<path class="thread" data-of="${p.id}" d="${straight(rects.get(p.id), rects.get(id)).d}"/>`)).join('');
  const swatches = (ids) => (ids.length ? `<i class="swatches">${ids.map(areaOf).map((a) => `<i style="${tint(a)}" title="${esc(a.name)}"></i>`).join('')}</i>` : '');
  const heading = (text, x) => `<div class="colhead" style="left:${x}px">${text}</div>`;
  const whole = { x: -14, y: -34, w: size.w + 28, h: size.h + 54 };

  const html = [
    `<div class="world" data-id="product" data-name="${esc(view.name)}" data-rect="${rectOf(whole)}"><div class="frame" style="${place(frame)}"><b>${esc(view.name)}</b></div>`,
    `<svg aria-hidden="true"><defs><marker id="arrow-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs></svg><svg class="far" aria-hidden="true">${threads}${main.map((m) => m.path).join('')}</svg>`,
    people.length ? heading('Who takes part', 0) : '',
    ...people.map((p) => `<button type="button" class="person" id="${p.id}" data-show="${p.id}" data-who="${esc(p.who)}" aria-pressed="false" style="${place(rects.get(p.id))}"><span>${esc(p.name)}</span>${swatches(p.areas)}</button>`),
    systems.length ? heading('What it works with', size.w - SYSTEM.w) : '',
    ...systems.map((s) => `<button type="button" class="system" id="${s.id}" data-show="${s.id}" data-areas="${esc(s.areas.join(' '))}" aria-pressed="false" title="${esc(s.summary || s.name)}" style="${place(rects.get(s.id))}"><span>${esc(s.name)}</span>${swatches(s.areas)}</button>`),
    ...areas.map((a, i) => [
      `<div class="zone" data-id="${esc(a.id)}" data-name="${esc(a.name)}" data-tint="${a.tint}" data-who="${esc([...new Set(a.tasks.flatMap((t) => t.who))].join('|'))}" data-rect="${rectOf(rects.get(a.id))}" style="${place(rects.get(a.id))};${tint(a)}">`,
      into(a.id, `<b>${esc(a.name)}</b><span>${esc(a.summary)}</span><em>${plural(a.tasks.length, 'task')}</em>`, { classes: 'cover' }),
      `<div class="inside" tabindex="-1" role="group" aria-label="${esc(a.name)}" style="width:${INSIDE.w}px;height:${round(INSIDE.h)}px;transform:scale(${insideScale})">${insides[i].html}</div></div>`,
    ].join('')),
    ...main.map((m) => m.label),
    '</div>',
  ].join('');
  const at = (list) => list.map((x) => ({ id: x.id, ...rects.get(x.id) }));
  return { html, geometry: { size, frame, areas: at(areas), people: at(people), systems: at(systems), between: main.map(({ from, to }) => ({ from, to })), insides: insides.map(({ html: _, ...rest }) => rest) } };
}

module.exports = { zoomPicture, INSIDE };
