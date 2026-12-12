'use strict';
const { arr, live, of, dataOf, kindOf } = require('./store');
const { edges } = require('./graph');
const { successOutcome } = require('./gaps');

function tasksBehind(map) {
  const all = edges(map);
  const featureByWorkflow = new Map(all.filter((e) => e.type === 'realized_by').map((e) => [e.to, e.from]));
  const featureIdOf = (id) => (kindOf(map, id, 'feature') ? id : featureByWorkflow.get(id));
  const liveFeature = (id) => !!id && live(dataOf(map, id));
  const owners = new Map();
  for (const e of all.filter((x) => x.type === 'produces')) {
    const f = featureIdOf(e.from);
    if (liveFeature(f)) owners.set(e.to, [...new Set([...(owners.get(e.to) || []), f])]);
  }
  return { featureIdOf, liveFeature, owners };
}

function handovers(map) {
  const { featureIdOf, liveFeature, owners } = tasksBehind(map);
  return of(map, 'relationship').filter((r) => r.type === 'triggers' && live(r)).flatMap((r) => {
    const to = featureIdOf(r.to);
    if (!successOutcome(map, r.from) || !live(dataOf(map, r.from)) || !liveFeature(to)) return [];
    return arr(owners.get(r.from)).map((from) => ({ id: r.id, from, to, outcome: r.from, carries: r.carries, tests: arr(r.tests) }));
  });
}

function makesPossible(map) {
  const { featureIdOf, liveFeature, owners } = tasksBehind(map);
  return of(map, 'relationship').filter((r) => r.type === 'enables' && live(r)).flatMap((r) => {
    const from = kindOf(map, r.from, 'outcome') ? (live(dataOf(map, r.from)) ? arr(owners.get(r.from)) : []) : [featureIdOf(r.from)];
    return from.filter(liveFeature).map((f) => ({ from: f, to: featureIdOf(r.to) })).filter((l) => liveFeature(l.to));
  });
}

function work(map) {
  const known = (id, kind) => (kindOf(map, id, kind) && live(dataOf(map, id)) ? id : null);
  return {
    areas: of(map, 'domain').filter(live).map((d) => ({ id: d.id, name: d.name })),
    capabilities: of(map, 'capability').filter(live).map((c) => ({ id: c.id, name: c.name, area: known(c.domain, 'domain') })),
    tasks: of(map, 'feature').filter(live).map((f) => {
      const c = f.classification || {};
      return { id: f.id, name: f.name, area: known(c.domain, 'domain'), capability: known(c.capability, 'capability') };
    }),
    handovers: handovers(map),
  };
}

const placeOf = (contents, id) => contents.tasks.find((t) => t.f.id === id);

function list(kit, id, title, items, records) {
  return items.length ? `${kit.heading(2, id, [...new Set(records)], title)}<ul class="handovers">${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '';
}

function taskSections(kit, at, contents, t) {
  const { esc, link, AT, notYet } = kit;
  const carried = (h) => (h.carries ? esc(h.carries) : notYet());
  const taskLink = (id) => {
    const p = placeOf(contents, id);
    const area = p && p.area && p.area !== t.area ? `, in ${esc(contents.get(p.area).name)}` : '';
    return `${link(at, AT.task(id), contents.get(id).name)}${area}`;
  };
  const before = contents.handovers.filter((h) => h.to === t.f.id);
  const next = contents.handovers.filter((h) => h.from === t.f.id);
  return {
    before: list(kit, 'before-this', 'Before this', before.map((h) => `${carried(h)} comes from ${taskLink(h.from)}.`), before.map((h) => h.id)),
    next: list(kit, 'what-comes-next', 'What comes next', next.map((h) => `${carried(h)} goes on to ${taskLink(h.to)}.`), next.map((h) => h.id)),
  };
}

function areaSections(kit, at, contents, a) {
  const { esc, link, AT, notYet } = kit;
  const areaOf = (id) => (placeOf(contents, id) || {}).area || null;
  const taskInArea = (id) => {
    const area = areaOf(id);
    return `${link(at, AT.task(id), contents.get(id).name)}${area && area !== a.d.id ? ` in ${link(at, AT.area(area), contents.get(area).name)}` : ''}`;
  };
  const item = (h) => `${h.carries ? esc(h.carries) : notYet()}, from ${taskInArea(h.from)}, to ${taskInArea(h.to)}`;
  const crossing = contents.handovers.filter((h) => (areaOf(h.from) === a.d.id) !== (areaOf(h.to) === a.d.id));
  const arriving = crossing.filter((h) => areaOf(h.to) === a.d.id);
  const leaving = crossing.filter((h) => areaOf(h.from) === a.d.id);
  return [
    list(kit, 'work-arrives-from', 'Work arrives from', arriving.map(item), arriving.map((h) => h.id)),
    list(kit, 'work-goes-on-to', 'Work goes on to', leaving.map(item), leaving.map((h) => h.id)),
  ].join('');
}

module.exports = { handovers, makesPossible, work, taskSections, areaSections };
