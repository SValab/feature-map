'use strict';
const { arr, of, dataOf, day } = require('./store');
const { draftOf, placeOf, lineReleases } = require('./release');

const AT = {
  index: 'versions/index.html',
  since: 'versions/changes-since.html',
  release: (id) => `versions/${id}.html`,
};

const lastRelease = (map) => dataOf(map, draftOf(map).starting_release) || null;
const GONE = 'a part no longer in the map';

const MARKS = [
  { mark: 'New', is: (e) => !e.before },
  { mark: 'Removed', is: (e) => !e.after },
  { mark: 'Changed', is: () => true },
];
const markOf = (e) => MARKS.find(({ is }) => is(e)).mark;
const GLANCE = ['New', 'Changed', 'Removed'];
const BEFORE_AND_AFTER = ['rule', 'outcome'];

function pageOf(contents, at, id) {
  for (const t of contents.tasks) {
    if (t.f.id === id) return at.task(id);
    if (t.flows.some((w) => w.id === id)) return `${at.task(t.f.id)}#${id}`;
  }
  for (const a of contents.areas) {
    if (a.d.id === id) return at.area(id);
    if (a.groups.some((g) => g.cap && g.cap.id === id)) return `${at.area(a.d.id)}#${id}`;
    if (a.rules.some((r) => r.id === id)) return `${at.rules(a.d.id)}#${id}`;
    if (a.messages.some((o) => o.id === id)) return `${at.messages(a.d.id)}#${id}`;
  }
  return null;
}

function changes(map, kit, at, { entries, corrections, reader_text: snapshot = {} }) {
  const { esc, link, heading, notYet, quoted, contents } = kit;
  const stored = new Map([...Object.entries(snapshot), ...[...entries, ...corrections].map((e) => [e.record, e.after || e.before])]);
  const known = (id) => [stored.get(id) || {}, dataOf(map, id) || {}];
  const ends = (id) => {
    const [was, now] = known(id);
    return [was.from || now.from, was.to || now.to].filter(Boolean);
  };
  const placed = (id) => ends(id).map((end) => placeOf(map, end)).find((p) => p.task) || placeOf(map, id);
  const nameOf = (id) => {
    const pair = ends(id);
    if (pair.length === 2) return `Link from ${pair.map((end) => nameOf(placeOf(map, end).task || end)).join(' to ')}`;
    const [was, now] = known(id);
    return was.name || now.name || GONE;
  };
  const named = (id, live) => {
    const to = live && pageOf(contents, kit.manualAt, id);
    return to ? link(at, to, nameOf(id)) : esc(nameOf(id));
  };
  const words = (t) => [esc(t.summary), ...t.statements.map(esc), ...t.messages.map(quoted), t.next_step && esc(`What to do: ${t.next_step}`), t.carries && esc(`Passes on: ${t.carries}`)].filter(Boolean).join(' ');
  const beforeAndAfter = (e) => `${e.before ? `<p><strong>Before:</strong> ${words(e.before)}</p>` : ''}${e.after ? `<p><strong>Now:</strong> ${words(e.after)}</p>` : ''}`;
  const details = (e) => {
    if (BEFORE_AND_AFTER.includes(e.kind)) return beforeAndAfter(e);
    if (e.kind === 'feature' && !e.after && e.before) return `<p><strong>Last summary:</strong> ${esc(e.before.summary)}</p>`;
    return '';
  };
  const meta = (e) => {
    const parts = [
      arr(e.roles).length ? `Affects: ${esc(e.roles.map((r) => r.replace(/_/g, ' ')).join(', '))}` : '',
      ...arr(e.also_in).map((id) => (map.byId.has(id) ? `Also in ${link(at, AT.release(id), map.byId.get(id).data.label)}` : '')),
    ].filter(Boolean);
    return parts.length ? `<p class="meta">${parts.join(' · ')}</p>` : '';
  };
  const body = (e) => `${meta(e)}<p>${e.note ? esc(e.note) : notYet()}</p>${details(e)}`;
  const title = (e) => `<strong class="mark">${markOf(e)}</strong> ${named(e.record, e.after)}`;
  const entry = (level, e) => `<section class="entry">${heading(level, e.record, [e.record], title(e))}${body(e)}</section>`;
  const group = (level, id, records, name, own) => (own
    ? `${heading(level, id, records, title(own))}${body(own)}`
    : heading(level, id, records, name));

  const areas = new Map();
  for (const e of entries) {
    const { area, task } = placed(e.record);
    if (!areas.has(area)) areas.set(area, new Map());
    const tasks = areas.get(area);
    if (!tasks.has(task)) tasks.set(task, []);
    tasks.get(task).push(e);
  }
  const byName = (a, b) => (a === null) - (b === null) || nameOf(a).localeCompare(nameOf(b));
  const listed = [...areas].sort(([a], [b]) => byName(a, b)).map(([area, tasks]) => {
    const records = [...tasks.values()].flat().map((e) => e.record);
    const loose = tasks.get(null) || [];
    const ownArea = loose.find((e) => e.record === area);
    const parts = [group(2, area ? `area-${area}` : 'across-the-product', records, area ? named(area, true) : 'Across the product', ownArea)];
    parts.push(...loose.filter((e) => e !== ownArea).map((e) => entry(3, e)));
    for (const [task, list] of [...tasks].filter(([t]) => t !== null).sort(([a], [b]) => byName(a, b))) {
      const own = list.find((e) => e.record === task);
      parts.push(group(3, `task-${task}`, list.map((e) => e.record), named(task, true), own));
      parts.push(...list.filter((e) => e !== own).map((e) => entry(4, e)));
    }
    return parts.join('\n');
  });

  const glance = [...GLANCE.map((m) => `${entries.filter((e) => markOf(e) === m).length} ${m.toLowerCase()}`), kit.plural(corrections.length,'correction to this manual', 'corrections to this manual')];
  const fixed = corrections.map((c) => `<section class="entry">${heading(3, c.record, [c.record], named(c.record, c.after))}<p>${c.note ? esc(c.note) : notYet()}</p>${beforeAndAfter(c)}</section>`);
  return [
    `${heading(2, 'at-a-glance', [...entries, ...corrections].map((e) => e.record), 'At a glance')}<ul class="glance">${glance.map((g) => `<li>${g}</li>`).join('')}</ul>`,
    ...listed,
    `${heading(2, 'corrections', corrections.map((c) => c.record), 'Corrections to this manual')}${fixed.length ? fixed.join('\n') : '<p>None.</p>'}`,
  ].join('\n');
}

function pages(ctx, map, kit) {
  const { esc, link } = kit;
  const draft = draftOf(map);
  const last = lastRelease(map);
  const since = `Changes since ${last ? last.label : day(draft.baseline.captured_at)}`;
  const line = lineReleases(map).releases;
  const crumbs = (at) => `<p class="crumbs">${link(at, AT.index, 'Versions')}</p>`;

  const at = AT.index;
  const list = line.length
    ? `<dl class="versions">${line.map((r) => `<dt>${link(at, AT.release(r.id), r.label)}</dt><dd>${esc(day(r.source_commit_date))}</dd>`).join('')}</dl>`
    : '<p>No version has been released yet.</p>';
  const index = { title: 'Versions', path: at, body: `<p class="crumbs">${link(at, kit.manualAt.home, 'Start')}</p><h1>Versions</h1>\n<p>${link(at, AT.since, since)} <span class="meta">Not released yet.</span></p>\n${list}` };

  const sincePage = { title: since, path: AT.since, body: `${crumbs(AT.since)}<h1>${esc(since)}</h1>\n<p class="lead">Not released yet.</p>\n${changes(map, kit, AT.since, draft)}` };

  const releasePages = of(map, 'release').map((r) => {
    const to = AT.release(r.id);
    const start = map.byId.get(r.starting_release);
    const lead = r.starting_release === null
      ? 'This is the first version this manual describes.'
      : `Changes since ${start ? link(to, AT.release(start.data.id), start.data.label) : 'an earlier release'}.`;
    const body = [
      `${crumbs(to)}<h1>${esc(r.label)}</h1>`,
      `<p class="meta">Released ${esc(day(r.source_commit_date))}, from source commit <code>${esc(r.source_commit.slice(0, 7))}</code>.</p>`,
      `<p class="lead">${lead}</p>`,
      changes(map, kit, to, r),
    ].join('\n');
    return { title: r.label, path: to, body };
  });
  return [index, sincePage, ...releasePages];
}

module.exports = { AT, lastRelease, pages };
