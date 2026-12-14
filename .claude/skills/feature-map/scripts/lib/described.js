'use strict';
const { dataOf } = require('./store');
const { sentences } = require('./prose');

const PATHS_PER_SENTENCE = 2;
const NOT_PROSE = ['id', 'name', 'unit', 'entry_points', 'knowledge', 'provenance', 'classification', 'lifecycle', 'diagram', 'not_seen_working'];

function sentencesIn(value) {
  if (typeof value === 'string') return /\s/.test(value.trim()) ? sentences(value).length : 0;
  if (!value || typeof value !== 'object') return 0;
  return Object.entries(value).filter(([key]) => !NOT_PROSE.includes(key)).reduce((n, [, v]) => n + sentencesIn(v), 0);
}

function tally(ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

function tooThin(map, records, paths) {
  const named = paths.flatMap((p) => (p.entry && p.entry.record ? [p.entry.record] : []));
  const written = new Map([...new Set([...records, ...named])].map((id) => [id, sentencesIn(dataOf(map, id))]));
  const total = [...written.values()].reduce((a, b) => a + b, 0);
  if (named.length <= PATHS_PER_SENTENCE * total) return null;
  return {
    paths: named.length,
    sentences: total,
    records: tally(named).filter(([id, n]) => n > PATHS_PER_SENTENCE * written.get(id)).map(([id, n]) => ({ id, paths: n, sentences: written.get(id) })),
  };
}

function mostlyLeft(paths) {
  const left = paths.flatMap((p) => (p.entry && p.entry.task ? [p.entry.task] : []));
  return left.length * 2 > paths.length ? { paths: left.length, total: paths.length, tasks: tally(left).map(([id, n]) => ({ id, paths: n })) } : null;
}

module.exports = { tooThin, mostlyLeft };
