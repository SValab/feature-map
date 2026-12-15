'use strict';
const { arr, stepsById } = require('./store');

const ending = (s) => s.type === 'outcome';

function stageOf(stages) {
  const first = new Map();
  stages.forEach((st, i) => arr(st.steps).forEach((id) => { if (!first.has(id)) first.set(id, i); }));
  return first;
}

function split(w, stages, { refusal, stubLane = () => undefined }) {
  const byId = stepsById(w);
  const inStage = new Map([...stageOf(stages)].filter(([id]) => byId.has(id) && !ending(byId.get(id))));
  const links = arr(w.transitions).filter((t) => inStage.has(t.from) && byId.has(t.to) && (inStage.has(t.to) || ending(byId.get(t.to))));
  const once = (list, link) => { if (!list.some((x) => x.from === link.from && x.to === link.to && x.condition === link.condition)) list.push(link); };
  const box = (i) => `stage:${stages[i].id}`;
  const numbered = (i) => `${i + 1}: ${stages[i].name}`;

  const endings = new Map();
  const overviewLinks = [];
  for (const t of links) {
    const to = byId.get(t.to);
    if (ending(to) ? refusal(to) : inStage.get(t.to) === inStage.get(t.from)) continue;
    if (ending(to)) endings.set(to.id, to);
    once(overviewLinks, { from: box(inStage.get(t.from)), to: ending(to) ? to.id : box(inStage.get(t.to)) });
  }
  const overview = {
    steps: [...stages.map((st, i) => ({ id: box(i), type: 'stage', description: `Stage ${numbered(i)}`, link: st.href })), ...endings.values()],
    transitions: overviewLinks,
    entry_steps: [...new Set(arr(w.entry_steps).filter((id) => inStage.has(id)).map((id) => box(inStage.get(id))))],
  };

  const held = new Set(inStage.values());
  const parts = stages.flatMap((stage, i) => {
    if (!held.has(i)) return [];
    const addedBoxes = new Map();
    const transitions = [];
    const stub = (other, stageBox, description, next) => {
      const lane = stubLane(next);
      const id = lane === undefined ? stageBox : `${stageBox}@${lane}`;
      if (!addedBoxes.has(id)) addedBoxes.set(id, { id, type: 'stub', description, actor: lane, link: stages[other].href });
      return id;
    };
    for (const t of links) {
      const to = byId.get(t.to);
      const [from, into] = [inStage.get(t.from), inStage.get(t.to)];
      if (from === i && ending(to)) addedBoxes.set(to.id, to);
      if (from === i && (into === i || ending(to))) once(transitions, t);
      else if (from === i) once(transitions, { from: t.from, to: stub(into, `to:${stages[into].id}`, `${into < i ? 'Back to' : 'Continues in'} stage ${numbered(into)}`, to), condition: t.condition, carries: t.carries, only_when: t.only_when });
      else if (into === i) once(transitions, { from: stub(from, `from:${stages[from].id}`, `From stage ${numbered(from)}`, to), to: t.to, carries: t.carries });
    }
    const entries = [...addedBoxes.keys()].filter((id) => id.startsWith('from:'));
    return {
      stage,
      number: i + 1,
      flow: { steps: [...arr(w.steps).filter((s) => inStage.get(s.id) === i), ...addedBoxes.values()], transitions, entry_steps: [...entries, ...arr(w.entry_steps).filter((id) => inStage.get(id) === i)] },
    };
  });
  return { overview, stages: parts };
}

module.exports = { split, stageOf };
