'use strict';
// The relationship rules, and the edge list derived from the records.
const { READER_KINDS, arr } = require('./store');

// stored: false means the edge comes from a field on a record and a relationship record
// of that type is refused. Each fact then has one home.
const REL_TYPES = {
  belongs_to_domain: { stored: false, from: ['feature', 'capability'], to: ['domain'] },
  supports_capability: { stored: false, from: ['feature'], to: ['capability'] },
  exposed_in_module: { stored: false, from: ['feature'], to: ['module'] },
  delivers_module: { stored: false, from: ['component'], to: ['module'] },
  uses_component: { stored: false, from: ['component'], to: ['component'] },
  contains: { stored: false, from: ['domain', 'feature'], to: ['domain', 'feature'], sameKind: true },
  realized_by: { stored: false, from: ['feature'], to: ['workflow'] },
  governed_by: { stored: false, from: ['feature', 'workflow'], to: ['rule'] },
  shares_rule: { stored: false, from: ['feature'], to: ['feature'] },
  produces: { stored: true, from: ['feature', 'workflow'], to: ['outcome'] },
  depends_on: { stored: true, from: ['feature', 'capability', 'module', 'workflow'], to: ['feature', 'capability', 'module', 'workflow', 'rule'] },
  enables: { stored: true, from: ['feature', 'workflow', 'outcome'], to: ['feature', 'workflow'] },
  invokes: { stored: true, from: ['feature', 'workflow'], to: ['feature', 'workflow'] },
  affects: { stored: true, from: ['feature', 'workflow', 'rule', 'outcome'], to: ['feature', 'workflow', 'rule', 'outcome', 'capability', 'domain'] },
  precedes: { stored: true, from: ['feature', 'workflow'], to: ['feature', 'workflow'] },
  triggers: { stored: true, from: ['feature', 'workflow', 'outcome'], to: ['feature', 'workflow'] },
  supersedes: { stored: true, from: READER_KINDS, to: READER_KINDS, sameKind: true },
  related_to: { stored: true, from: READER_KINDS, to: READER_KINDS },
};

// Every edge in the graph: { from, type, to, via }. via names the field or record the edge comes from.
function edges(map) {
  const out = [];
  const add = (from, type, to, via) => {
    if (typeof from === 'string' && typeof to === 'string') out.push({ from, type, to, via });
  };
  const featuresByRule = new Map();
  const workflowRules = new Map();
  const note = (rule, feature) => {
    if (!featuresByRule.has(rule)) featuresByRule.set(rule, new Set());
    featuresByRule.get(rule).add(feature);
  };
  for (const { kind, data: d } of map.records) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') continue;
    if (kind === 'domain') add(d.parent, 'contains', d.id, 'parent');
    if (kind === 'capability') add(d.id, 'belongs_to_domain', d.domain, 'domain');
    if (kind === 'component') {
      for (const m of arr(d.modules)) add(d.id, 'delivers_module', m, 'modules');
      for (const u of arr(d.uses)) add(d.id, 'uses_component', u && u.to, 'uses');
    }
    if (kind === 'workflow') {
      workflowRules.set(d.id, arr(d.rules));
      for (const r of arr(d.rules)) add(d.id, 'governed_by', r, 'rules');
      for (const o of new Set(arr(d.steps).map((s) => s && s.outcome).filter(Boolean))) add(d.id, 'produces', o, 'steps');
    }
    if (kind === 'relationship') add(d.from, d.type, d.to, `record ${d.id}`);
  }
  for (const { kind, data: d } of map.records) {
    if (kind !== 'feature' || !d || typeof d !== 'object' || typeof d.id !== 'string') continue;
    const c = d.classification || {};
    add(d.id, 'belongs_to_domain', c.domain, 'classification.domain');
    add(d.id, 'supports_capability', c.capability, 'classification.capability');
    for (const m of arr(c.modules)) add(d.id, 'exposed_in_module', m, 'classification.modules');
    add(d.parent, 'contains', d.id, 'parent');
    for (const r of arr(d.rules)) {
      add(d.id, 'governed_by', r, 'rules');
      note(r, d.id);
    }
    for (const w of arr(d.workflows)) {
      add(d.id, 'realized_by', w, 'workflows');
      for (const r of workflowRules.get(w) || []) note(r, d.id);
    }
  }
  for (const [rule, features] of featuresByRule) {
    const list = [...features].sort();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) add(list[i], 'shares_rule', list[j], `rule ${rule}`);
  }
  return out;
}

// Resolves an id or an alias to a record.
function resolve(map, idOrAlias) {
  if (map.byId.has(idOrAlias)) return map.byId.get(idOrAlias);
  return map.records.find((r) => r.data && arr(r.data.aliases).includes(idOrAlias)) || null;
}

// Evidence that no later evidence record supersedes. One record may supersede several.
function liveEvidence(map) {
  const all = map.records.filter((r) => r.kind === 'evidence' && r.data).map((r) => r.data);
  const superseded = new Set(all.flatMap((e) => [].concat(e.supersedes || [])));
  return all.filter((e) => !superseded.has(e.id));
}

module.exports = { REL_TYPES, edges, resolve, liveEvidence };
