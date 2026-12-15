'use strict';
const { arr } = require('./store');

const systemOf = (item) => (typeof item === 'string' ? { name: item, summary: '', areas: [] } : { name: item.name, summary: item.summary || '', areas: arr(item.areas) });

const systems = (product) => arr(product && product.works_with).filter(Boolean).map(systemOf);

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const named = (name) => (item) => same(systemOf(item).name, name);

function put(product, name, { summary, areas }) {
  const list = arr(product.works_with);
  const at = list.findIndex(named(name));
  const was = at < 0 ? { name, summary: '', areas: [] } : systemOf(list[at]);
  const now = { name: was.name, summary: summary === undefined ? was.summary : summary, areas: areas.length ? areas : was.areas };
  const item = { name: now.name, ...(now.summary ? { summary: now.summary } : {}), ...(now.areas.length ? { areas: now.areas } : {}) };
  product.works_with = at < 0 ? [...list, item] : list.map((x, i) => (i === at ? item : x));
}

function remove(product, name) {
  const list = arr(product.works_with);
  const kept = list.filter((item) => !named(name)(item));
  product.works_with = kept;
  return kept.length < list.length;
}

const line = ({ name, summary, areas }) => `${name}${summary ? `: ${summary}` : ''}${areas.length ? ` [${areas.join(', ')}]` : ''}`;

module.exports = { systems, put, remove, same, line };
