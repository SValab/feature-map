'use strict';
const { arr } = require('./store');
const { STYLE, esc, stepHook, wrap, svgOpen, legend, textBlock } = require('./svg');
const { readingOrder } = require('./reading-order');

const C = STYLE.color;
const TASK_PAGE_FIGURE = 670;
const X0 = 32;
const AXIS = TASK_PAGE_FIGURE - X0 - 24;
const EDGE = { left: X0 - 12, right: X0 + AXIS + 12 };
const R = 9;
const STACK = 2 * R + 4;
const DOT = 4.5;
const RISE = 20;
const BAND = 2 * R + 12;
const BAND_LABEL = 'Day set by a setting';
const TICKS = [1, 2, 7, 14, 30, 60, 90, 180, 365];
const MOST_TICKS = 12;
const OPEN_REPEATS = 3;
const INDENT = { day: 2 * R + 8, then: 2 * R + 20 };
const CHARS = Math.floor((AXIS - INDENT.then) / STYLE.charWidth);

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
const fromAnchor = (d) => `${days(Math.abs(d))} ${d < 0 ? 'before' : 'after'}`;
const everyWords = (every) => `every ${every === 1 ? 'day' : days(every)}`;

function dayWords(when, settings) {
  const { anchor, offset_days: offset, setting, repeat_days: every, repeat_until_days: until } = when;
  const named = arr(settings).find((s) => s.id === setting);
  const first = named ? `On the day the setting “${named.name}” picks, counted from the ${anchor}`
    : setting !== undefined ? `On a day a setting picks, counted from the ${anchor}`
      : offset === 0 ? `On the ${anchor}` : `${fromAnchor(offset)} the ${anchor}`;
  if (!every) return first;
  const end = until === undefined ? '' : until === 0 ? ` until the ${anchor}` : ` until ${fromAnchor(until)}`;
  return `${first}, then ${everyWords(every)}${end}`;
}

function repeatDays({ offset_days: from, repeat_days: every, repeat_until_days: until }) {
  const out = [];
  if (!every) return out;
  for (let d = from + every; d <= (until ?? from + OPEN_REPEATS * every); d += every) out.push(d);
  return out;
}

function entriesOf(w, route, stages) {
  const entries = [];
  for (const { step, stage } of readingOrder(w, route, stages)) {
    const last = entries[entries.length - 1];
    if (step.when || !last || last.stage !== stage) entries.push({ stage, when: step.when, steps: [step] });
    else last.steps.push(step);
  }
  entries.filter((e) => e.when).forEach((e, i) => void (e.n = i + 1));
  return entries;
}

const bullet = (s, outcomeResult) => (s.type === 'decision' ? '?' : s.type !== 'outcome' ? '•' : outcomeResult(s.outcome) === 'success' ? '✓' : '→');

function drawTimeline(w, route, stages, outcomeResult, slug) {
  const entries = entriesOf(w, route, stages);
  const parts = [];
  const boxes = [];
  const texts = [];
  const links = [];
  const write = (...args) => {
    const { svg, box } = textBlock(...args);
    parts.push(svg);
    texts.push(box);
    return box.h;
  };
  const badge = (id, kind, cx, cy, n) => {
    const square = { x: cx - R, y: cy - R, w: 2 * R, h: 2 * R };
    boxes.push({ id, kind, ...square });
    texts.push(square);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="${C.ink}"/><text x="${cx}" y="${cy + 3.8}" text-anchor="middle" font-size="${STYLE.labelSize}" font-weight="700" fill="${C.paper}">${n}</text>`);
  };
  const dot = (x, y, fill) => `<circle cx="${x}" cy="${y}" r="${DOT}" fill="${fill}" stroke="${C.ink}" stroke-width="1.5"/>`;

  let y = 16;
  const anchored = entries.filter((e) => e.when);
  for (const anchor of new Set(anchored.map((e) => e.when.anchor))) {
    const onADay = [];
    const picked = [];
    for (const e of anchored) if (e.when.anchor === anchor) (typeof e.when.offset_days === 'number' ? onADay : picked).push(e);
    const all = onADay.flatMap((e) => [e.when.offset_days, ...repeatDays(e.when)]);
    const lo = Math.min(0, ...all);
    const span = Math.max(0, ...all) - lo || 1;
    const X = (d) => X0 + ((d - lo) * AXIS) / span;
    const marks = [];
    for (const e of [...onADay].sort((a, b) => a.when.offset_days - b.when.offset_days || a.n - b.n)) {
      const x = X(e.when.offset_days);
      let level = 0;
      while (marks.some((m) => m.level === level && Math.abs(m.x - x) < STACK)) level++;
      marks.push({ e, x, level });
    }
    y += write(X0, y, [`Days before and after the ${anchor}`], { size: STYLE.labelSize, fill: C.soft });
    const axisY = y + 6 + R + Math.max(0, ...marks.map((m) => m.level)) * STACK + RISE;
    const rise = (level) => axisY - RISE - level * STACK;
    parts.push(`<line data-axis="${esc(anchor)}" x1="${EDGE.left}" y1="${axisY}" x2="${EDGE.right}" y2="${axisY}" stroke="${C.ink}"/>`);
    const tick = TICKS.find((t) => span / t <= MOST_TICKS) || TICKS[TICKS.length - 1];
    for (let d = Math.ceil(lo / tick) * tick; d <= lo + span; d += tick) {
      parts.push(`<line x1="${X(d)}" y1="${axisY - 4}" x2="${X(d)}" y2="${axisY + 4}" stroke="${C.soft}"/>`);
      write(X(d), axisY + 8, [d === 0 ? '0' : d > 0 ? `+${d}` : `−${-d}`], { size: STYLE.labelSize, fill: C.soft, anchor: 'middle' });
    }
    parts.push(`<line data-anchor="${esc(anchor)}" x1="${X(0)}" y1="${axisY - 10}" x2="${X(0)}" y2="${axisY + 10}" stroke="${C.accent}" stroke-width="2"/>`);
    for (const e of onADay) for (const d of repeatDays(e.when)) parts.push(dot(X(d), axisY, C.paper));
    for (const { e, x, level } of marks) {
      parts.push(dot(x, axisY, C.ink));
      if (!level) {
        const pts = [{ x, y: axisY - DOT }, { x, y: rise(0) + R }];
        links.push({ from: 'day axis', to: e.steps[0].id, pts });
        parts.push(`<line x1="${x}" y1="${pts[0].y}" x2="${x}" y2="${pts[1].y}" stroke="${C.rule}"/>`);
      }
      badge(e.steps[0].id, 'mark', x, rise(level), e.n);
    }
    y = axisY + 8 + STYLE.labelLineHeight + 24;
    if (picked.length) {
      const top = y - 14;
      const first = X0 + BAND_LABEL.length * STYLE.labelCharWidth + 12 + R;
      const placed = [];
      let x = first;
      let row = 0;
      for (const e of picked) {
        const note = e.when.repeat_days ? everyWords(e.when.repeat_days) : '';
        const room = STACK + (note ? note.length * STYLE.labelCharWidth + 8 : 0);
        if (x > first && x + room > EDGE.right) [x, row] = [first, row + 1];
        placed.push({ e, note, x, row });
        x += room;
      }
      const height = (row + 1) * BAND;
      parts.push(`<g data-band="${esc(anchor)}"><rect x="${EDGE.left}" y="${top}" width="${EDGE.right - EDGE.left}" height="${height}" rx="4" fill="${C.wash}" stroke="${C.rule}"/>`);
      const labelY = (r) => top + r * BAND + (BAND - STYLE.labelLineHeight) / 2;
      write(X0, labelY(0), [BAND_LABEL], { size: STYLE.labelSize, fill: C.soft });
      for (const { e, note, x: at, row: r } of placed) {
        badge(e.steps[0].id, 'band mark', at, top + r * BAND + BAND / 2, e.n);
        if (note) write(at + R + 6, labelY(r), [note], { size: STYLE.labelSize, fill: C.soft });
      }
      parts.push('</g>');
      y = top + height + 24;
    }
  }

  let stage;
  for (const e of entries) {
    if (e.stage !== undefined && e.stage !== stage) {
      stage = e.stage;
      y += 10;
      parts.push(`<line x1="${X0}" y1="${y}" x2="${X0 + AXIS}" y2="${y}" stroke="${C.accent}" stroke-width="1.2" stroke-dasharray="6,4"/>`);
      y += 8;
      y += write(X0, y, wrap(stages[stage].name, CHARS, Infinity), { weight: 700, fill: C.accent, attrs: ` data-stage="${esc(stages[stage].name)}"` }) + 10;
    }
    parts.push(`<g data-entry="${esc(e.steps[0].id)}">`);
    const step = (s, words) => {
      parts.push(`<g${stepHook(s)}>`);
      words();
      parts.push('</g>');
    };
    if (e.n) badge(`${e.steps[0].id} in the list`, 'entry', X0 + R, y + R, e.n);
    const lead = e.n ? dayWords(e.when, w.settings) : 'At any time:';
    y += write(X0 + INDENT.day, y + 1, wrap(lead, CHARS, Infinity), { weight: 600, fill: C.soft, attrs: ' data-day=""' }) + 1;
    step(e.steps[0], () => { y += write(X0 + INDENT.day, y, wrap(e.steps[0].description, CHARS, Infinity), { weight: 600 }); });
    for (const s of e.steps.slice(1)) step(s, () => { y += write(X0 + INDENT.then, y, wrap(`${bullet(s, outcomeResult)} ${s.description}`, CHARS, Infinity), { fill: C.soft }); });
    parts.push('</g>');
    y += 12;
  }

  const key = legend([
    { text: 'Happens on a set day', swatch: (x, ky) => dot(x + 9, ky - 2, C.ink) },
    { text: 'Happens again', swatch: (x, ky) => dot(x + 9, ky - 2, C.paper) },
    { text: 'The day the days count from', swatch: (x, ky) => `<line x1="${x + 9}" y1="${ky - 9}" x2="${x + 9}" y2="${ky + 5}" stroke="${C.accent}" stroke-width="2"/>` },
  ], y + 22);
  const W = Math.ceil(Math.max(X0 + AXIS + 24, key.right));
  const H = Math.ceil(y + 46);
  return {
    svg: [svgOpen(W, H, slug, w.name), ...parts, key.svg, '</svg>'].join(''),
    geometry: { boxes, texts: [...texts, ...key.texts], links },
  };
}

module.exports = { drawTimeline };
