'use strict';
const { arr } = require('./store');
const { asSetUp } = require('./setup');
const { allows } = require('./settings');
const { alongRoute } = require('./main-route');
const { systems, same } = require('./works-with');

const TINTS = ['yellow', 'lilac', 'green', 'sky', 'peach', 'rose'];
const spoken = (actor) => actor.replace(/_/g, ' ');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const unique = (list) => [...new Set(list)];

function taskView(contents, setup, t) {
  const views = t.flows.map((w) => (setup ? asSetUp(setup, w) : { flow: w, settled: {} }));
  const flows = views.map((v) => v.flow);
  const endings = unique(flows.flatMap((w) => arr(w.steps)).map((s) => s.outcome).filter(Boolean)).map(contents.get).filter(Boolean);
  const [trigger] = views.flatMap(({ flow, settled }) => arr(flow.triggers).filter((x) => allows(x.only_when, settled)));
  return {
    id: t.f.id,
    name: t.f.name,
    summary: t.f.summary || '',
    area: t.area,
    group: t.cap ? t.cap.name : '',
    who: arr(t.f.actors).map(spoken),
    start: trigger ? trigger.description : '',
    good: endings.filter((o) => o.result === 'success').map((o) => o.name),
    bad: endings.filter((o) => o.result === 'failure').length,
    rules: t.rules.length,
  };
}

function linksBetween(contents, tasks) {
  const areaOf = new Map(tasks.map((t) => [t.id, t.area]));
  const { on } = alongRoute(contents.route, tasks);
  const links = new Map();
  for (const { from, to, carries } of [...contents.handovers, ...contents.opens.map((o) => ({ ...o, carries: null }))]) {
    if (from === to || !areaOf.has(from) || !areaOf.has(to)) continue;
    const passes = contents.handovers.some((h) => h.from === from && h.to === to);
    const link = links.get(`${from}>${to}`) || { from, to, passes, carries: [], main: passes && on({ from, to }) };
    if (carries && !link.carries.includes(carries)) link.carries.push(carries);
    links.set(`${from}>${to}`, link);
  }
  return [...links.values()];
}

function overview(contents, setup) {
  const shown = contents.tasks.filter((t) => contents.areas.some((a) => a.d.id === t.area)).map((t) => taskView(contents, setup, t));
  const actors = shown.flatMap((t) => t.who);
  const asFirstSpelt = (who) => actors.find((actor) => same(actor, who));
  const tasks = shown.map((t) => ({ ...t, who: unique(t.who.map(asFirstSpelt)) }));
  const areas = contents.areas.map((a, i) => ({ id: a.d.id, name: a.d.name, summary: a.d.summary || '', tint: TINTS[i % TINTS.length], tasks: tasks.filter((t) => t.area === a.d.id) }));
  const usedBy = (who) => areas.filter((a) => a.tasks.some((t) => t.who.some((w) => same(w, who)))).map((a) => a.id);
  const outside = systems(contents.product).map((s, i) => ({ id: `system-${i + 1}`, name: s.name, summary: s.summary, areas: areas.map((a) => a.id).filter((id) => s.areas.includes(id) || usedBy(s.name).includes(id)) }));
  const people = unique(tasks.flatMap((t) => t.who)).filter((who) => !outside.some((s) => same(s.name, who)))
    .map((who, i) => ({ id: `person-${i + 1}`, who, name: capital(who), areas: usedBy(who) }));
  return { name: contents.product.name, summary: contents.product.summary || '', people, systems: outside, areas, tasks, links: linksBetween(contents, tasks) };
}

module.exports = { overview, TINTS };
