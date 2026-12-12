'use strict';
const { stableHash } = require('./hash');
const { overBudget } = require('./svg');

const END_AT = { task: (t) => t.id, capability: (t) => t.capability, area: (t) => t.area };

function linksAt(work, level) {
  const tasks = new Map(work.tasks.map((t) => [t.id, t]));
  const end = (id) => (tasks.has(id) ? END_AT[level](tasks.get(id)) : null);
  const pairs = work.handovers.map((h) => ({ from: end(h.from), to: end(h.to) })).filter(({ from, to }) => from && to && from !== to);
  return [...new Map(pairs.map((l) => [`${l.from}>${l.to}`, l])).values()];
}

const fits = (links) => !overBudget({ boxes: new Set(links.flatMap((l) => [l.from, l.to])).size, links: links.length }).length;
const level = (work) => ['task', 'capability'].find((l) => fits(linksAt(work, l))) || 'area';

const stopsAt = (route, tasks) => (tasks.some((t) => route.includes(t.id)) ? 'task' : 'area');

function alongRoute(route, tasks) {
  const stop = new Map(tasks.map((t) => [t.id, route.indexOf(END_AT[stopsAt(route, tasks)](t))]));
  const at = (id) => (stop.has(id) ? stop.get(id) : -1);
  return { at, on: ({ from, to }) => at(from) >= 0 && at(to) === at(from) + 1 };
}

function routeHandovers({ work, route }) {
  const { at, on } = alongRoute(route, work.tasks);
  const links = linksAt(work, 'task').filter(on);
  const gaps = route.slice(1).map((to, i) => [route[i], to]).filter((_, i) => !links.some((l) => at(l.from) === i));
  return { links, gaps };
}

function fingerprint({ work, route }) {
  const on = new Set(route);
  const links = linksAt(work, stopsAt(route, work.tasks)).filter((l) => on.has(l.from) || on.has(l.to)).map((l) => `${l.from}>${l.to}`).sort();
  const gone = route.filter((id) => ![...work.areas, ...work.tasks].some((x) => x.id === id));
  return stableHash({ level: level(work), links, ...(gone.length ? { gone } : {}) });
}

module.exports = { level, alongRoute, routeHandovers, fingerprint };
