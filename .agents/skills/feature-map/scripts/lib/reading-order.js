'use strict';
const { arr, stepsById } = require('./store');
const { stageOf } = require('./split');

function readingOrder(w, route, stages) {
  const steps = stepsById(w);
  const onRoute = new Set(route);
  const ledFrom = new Map();
  const place = (id, from) => {
    if (!steps.has(id) || ledFrom.has(id)) return;
    ledFrom.set(id, from);
    arr(w.transitions).filter((t) => t.from === id && !onRoute.has(t.to)).forEach((t) => place(t.to, id));
  };
  route.forEach((id, i) => place(id, route[i - 1]));
  steps.forEach((_, id) => place(id));
  const first = stageOf(stages);
  const stage = new Map();
  for (const [id, from] of ledFrom) stage.set(id, first.has(id) ? first.get(id) : stage.get(from));
  const NO_STAGE_YET = -1;
  return [...ledFrom.keys()]
    .map((id, at) => ({ step: steps.get(id), at, stage: stage.get(id) }))
    .sort((a, b) => (a.stage ?? NO_STAGE_YET) - (b.stage ?? NO_STAGE_YET) || a.at - b.at);
}

module.exports = { readingOrder };
