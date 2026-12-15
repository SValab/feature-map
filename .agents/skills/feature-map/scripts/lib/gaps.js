'use strict';
const schema = require('./schema');
const { arr, stepsById, live, openDiscrepancy, dataOf, kindOf } = require('./store');
const { liveEvidence } = require('./graph');
const { LIMIT, sentences, words, tooLong, plural } = require('./prose');
const { BUDGET, overBudget } = require('./svg');
const { sizeOf } = require('./diagram');

const failure = (d) => d.result === 'failure';
const kindIs = (kind) => (d) => !!d.diagram && d.diagram.kind === kind;
const stateMachine = kindIs('state_machine');
const timeline = kindIs('timeline');
const blueprint = kindIs('service_blueprint');
const stepsWithout = (d, field) => arr(d.steps).filter((s) => !s[field]).map((s) => s.id);
const SHORT_FIELDS = { feature: 'summary', workflow: 'summary', outcome: 'summary', rule: 'statement' };
const hasSteps = (map, id) => kindOf(map, id, 'workflow') && live(dataOf(map, id)) && arr(dataOf(map, id).steps).length > 0;

const handover = (d) => d.type === 'triggers';
const successOutcome = (map, id) => kindOf(map, id, 'outcome') && dataOf(map, id).result === 'success';
const startOf = (map, id) => {
  const r = map.byId.get(id);
  if (!r) return 'no record';
  if (r.kind !== 'outcome') return `a ${r.kind}`;
  return r.data.result ? `a ${r.data.result} outcome` : 'an unrated outcome';
};

function routes(d) {
  const next = new Map();
  for (const t of arr(d.transitions)) next.set(t.from, [...(next.get(t.from) || []), t.to]);
  const steps = stepsById(d);
  return (start) => {
    const seen = new Set([start]);
    for (const todo = [start]; todo.length;) for (const n of next.get(todo.pop()) || []) if (!seen.has(n) && seen.add(n)) todo.push(n);
    return [...seen].map((id) => steps.get(id) || { id });
  };
}

const firstPairApart = (list, apart) => {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (apart(list[i], list[j])) return [list[i], list[j]];
  return null;
};
const disjoint = (a, b) => !a.some((x) => b.includes(x));
const neverMeetAgain = ([, successesA], [, successesB]) => disjoint(successesA, successesB);

function hiddenTasks(d, map) {
  const route = routes(d);
  const successes = (start) => route(start).filter((s) => s.type === 'outcome' && successOutcome(map, s.outcome)).map((s) => s.outcome);
  return arr(d.steps).filter((s) => s.type === 'decision').map((s) => {
    const ways = [...new Set(arr(d.transitions).filter((t) => t.from === s.id).map((t) => t.to))].map((to) => [to, successes(to)]).filter(([, won]) => won.length);
    const pair = firstPairApart(ways, neverMeetAgain);
    return pair && { decision: s.id, from: pair.map(([to]) => to) };
  }).filter(Boolean);
}

function separateStarts(d) {
  const route = routes(d);
  const working = (start) => route(start).filter((s) => s.type !== 'outcome').map((s) => s.id);
  return firstPairApart(arr(d.entry_steps), (a, b) => disjoint(working(a), working(b)));
}

const judged = (d, gap) => `complete a fill task on ${d.id} that lists ${gap}, saying so. fmap task add --target ${d.id} --work fill adds one.`;
const SPLIT = 'each route is a task of its own: split the feature by "One task per choice" in protocols/explore.md.';
const JUDGED_GAPS = ['hidden_tasks', 'separate_starts'];
const SPLIT_GAPS = [...JUDGED_GAPS, 'stages'];

const unstagedSize = (d, map) => (arr(d.diagram && d.diagram.stages).length ? null : sizeOf(d, (id) => (dataOf(map, id) || {}).result));
const pastBudget = (d, map) => overBudget(unstagedSize(d, map) || {});
const counted = (entries) => entries.map(([what, n]) => `${n} ${what}`).join(' and ');
const choiceFlags = (d) => (d.diagram ? '' : ' --kind <kind> --layout <layout> --main-route <step>,<step>,...');

const SEEN_WORKING = ['runtime_verified', 'test_supported'];
const seenWorking = (d) => SEEN_WORKING.includes((d.knowledge || {}).assessment);
const SHOWN_KINDS = ['domain', 'capability', 'feature', 'workflow', 'rule', 'outcome'];

function defects(d) {
  const observed = arr(d.observations).flatMap((o, i) => (o && typeof o === 'object' && o.severity ? [{ at: `observations.${i}`, security: o.security, words: o.statement, impact: o.impact, recommendation: o.recommendation }] : []));
  const disc = openDiscrepancy(d) ? [{ at: 'discrepancy', security: d.discrepancy.security, words: null, impact: d.impact, recommendation: d.recommendation }] : [];
  return [...observed, ...disc];
}
const unmarked = (d) => defects(d).filter((x) => typeof x.security !== 'boolean');
const unowned = (d) => arr(d.parameters).map((p, i) => ({ ...p, at: `parameters.${i}` })).filter((p) => p.setting && !p.set_by);

const discovered = (d) => (d.knowledge || {}).assessment === 'discovered';
const undescribed = (d, map) => ![...arr(d.workflows), ...arr(d.rules)].some((id) => dataOf(map, id) && live(dataOf(map, id)))
  && !liveEvidence(map).some((e) => arr(e.claims).some((c) => c.record === d.id));

const GAP_RULES = [
  {
    kind: 'feature',
    gap: 'trace',
    level: 'warning',
    missing: (d, map) => discovered(d) || undescribed(d, map),
    text: (d) => `the feature ${discovered(d) ? 'is discovered and nothing more' : 'has no workflow, no rule, and no evidence'}, so its manual page is empty, and no open task traces it. Run fmap task add --untraced, which queues a trace task for each such feature.`,
  },
  {
    kind: 'outcome',
    gap: 'result',
    missing: (d) => !('result' in d),
    text: (d) => `the outcome has no result. Ask whether the person did what they set out to do in this workflow, and run fmap set ${d.id} result success, failure, or neutral.`,
  },
  {
    kind: 'outcome',
    gap: 'message',
    missing: (d) => failure(d) && schema.validate('outcome.schema.json#/$defs/told', d).length > 0,
    text: (d) => `a failure needs the exact words the person sees, with each variable part in braces in domain words, or shown false when nothing on screen tells them, and not both. Run fmap set ${d.id} message "<words>", or fmap set ${d.id} shown false --json.`,
  },
  {
    kind: 'outcome',
    gap: 'next_step',
    missing: (d) => failure(d) && !d.next_step,
    text: (d) => `a failure needs what the person does next. Run fmap set ${d.id} next_step "<what they do>".`,
  },
  ...SHOWN_KINDS.map((kind) => ({
    kind,
    gap: 'not_seen_working',
    missing: (d) => arr((d.knowledge || {}).limitations).length > 0 && !('not_seen_working' in d),
    text: (d) => seenWorking(d)
      ? `it is marked ${d.knowledge.assessment}, and its limitations may name parts not seen working. List each part as a short phrase that reads on from the label "Not seen working", with no closing full stop. Add each part with fmap set ${d.id} not_seen_working+ "<part>", or run fmap set ${d.id} not_seen_working [] --json when they name none.`
      : `it is not marked ${SEEN_WORKING.join(' or ')}, so the manual already marks it as not seen working. Run fmap set ${d.id} not_seen_working [] --json.`,
  })),
  ...['feature', 'rule'].map((kind) => ({
    kind,
    gap: 'security',
    missing: (d) => unmarked(d).length > 0,
    text: (d) => `a defect needs a security mark: true when it exposes accounts, passwords, or another organisation's data, else false. The reader copy of the manual leaves out a security defect, and one with no mark. Run ${unmarked(d).map((x) => `fmap set ${d.id} ${x.at}.security <true or false> --json`).join(', and ')}.`,
  })),
  {
    kind: 'rule',
    gap: 'set_by',
    missing: (d) => unowned(d).length > 0,
    text: (d) => `${unowned(d).map((p) => `"${p.name}"`).join(', ')} names a setting but not who sets it. Run ${unowned(d).map((p) => `fmap set ${d.id} ${p.at}.set_by <setup, organisation, or tender>`).join(', and ')}.`,
  },
  {
    kind: 'workflow',
    gap: 'subject',
    missing: (d) => stateMachine(d) && !d.subject,
    text: (d) => `a state machine needs the thing that holds the status, such as a bid. Run fmap set ${d.id} subject "<thing>".`,
  },
  {
    kind: 'workflow',
    gap: 'status',
    missing: (d) => stateMachine(d) && !arr(d.steps).some((s) => s.status),
    text: (d) => `a state machine needs the statuses its steps set. On each step that changes the status, run fmap set ${d.id} steps.<step>.status "<status>".`,
  },
  {
    kind: 'workflow',
    gap: 'when',
    missing: (d) => timeline(d) && !arr(d.steps).some((s) => s.when),
    text: (d) => `a timeline needs the day of each step that happens on a set day. On each such step, run fmap set ${d.id} steps.<step>.when '{"anchor": "<date it counts from>", "offset_days": <days>}' --json.`,
  },
  {
    kind: 'workflow',
    gap: 'layer',
    missing: (d) => blueprint(d) && stepsWithout(d, 'layer').length > 0,
    text: (d) => `a service blueprint needs the layer of every step: person, seen, behind, or support. Run fmap set ${d.id} steps.<step>.layer <layer> for each of: ${stepsWithout(d, 'layer').join(', ')}.`,
  },
  {
    kind: 'workflow',
    gap: 'hidden_tasks',
    level: 'warning',
    missing: (d, map) => hiddenTasks(d, map).length > 0,
    text: (d, map) => `${hiddenTasks(d, map).map((h) => `decision "${h.decision}" leads to routes, from "${h.from[0]}" and "${h.from[1]}", that never meet again and each end in a different success`).join('; ')}. If a person makes this choice, ${SPLIT} If the product makes the check, the workflow stays whole: ${judged(d, 'hidden_tasks')}`,
  },
  {
    kind: 'workflow',
    gap: 'separate_starts',
    level: 'warning',
    missing: (d) => !!separateStarts(d),
    text: (d) => `entry steps "${separateStarts(d).join('" and "')}" start routes that never meet. If a person chooses where to start, ${SPLIT} A start no person chooses, such as a nightly job, becomes a second workflow on the feature. If the routes share a step in the product that the workflow leaves out, add that step to the workflow, and the warning goes. If none of these fits, the workflow stays whole: ${judged(d, 'separate_starts')}`,
  },
  {
    kind: 'workflow',
    gap: 'stages',
    level: 'warning',
    missing: (d, map) => pastBudget(d, map).length > 0,
    text: (d, map) => `its diagram draws ${counted(pastBudget(d, map))}, past the budget of ${counted(Object.keys(unstagedSize(d, map)).map((what) => [what, BUDGET[what]]))}, and has no stages, so the manual draws it whole and too large to read. Split it into stages by "Stages" in references/diagrams.md: run fmap diagram ${d.id}${choiceFlags(d)} --stage <id>=<name>:<step>,<step>,... once for each stage.`,
  },
  {
    kind: 'feature',
    gap: 'workflows',
    missing: (d, map) => arr(d.entry_points).some((e) => e.type === 'ui') && !arr(d.workflows).some((id) => hasSteps(map, id)),
    text: (d) => `a task a person performs on screen needs a workflow with steps, which the manual numbers for the reader. A one-action task gets a linear workflow of one action plus its outcomes. Write it with fmap new workflow <id>, then run fmap set ${d.id} workflows <id> --add.`,
  },
  {
    kind: 'relationship',
    gap: 'from',
    missing: (d, map) => handover(d) && !successOutcome(map, d.from),
    text: (d, map) => `a handover starts at the success outcome of the task that passes work on, and ${d.from} is ${startOf(map, d.from)}. Run fmap set ${d.id} from <success outcome id>. When the link is not a handover by "Find handovers" in Explore, run fmap set ${d.id} type <type> with the type it is.`,
  },
  {
    kind: 'relationship',
    gap: 'carries',
    missing: (d) => handover(d) && !d.carries,
    text: (d) => `a handover names what passes on to the next task. Run fmap set ${d.id} carries "<what passes on>".`,
  },
  {
    kind: 'relationship',
    gap: 'tests',
    missing: (d) => handover(d) && !arr(d.tests).length,
    text: (d) => `a handover names each test it meets: leads_to, queues_for, or requires. Run fmap set ${d.id} tests '["<test>"]' --json.`,
  },
  ...Object.entries(SHORT_FIELDS).map(([kind, field]) => ({
    kind,
    gap: field,
    missing: (d) => tooLong(d[field]),
    text: (d) => `it runs to ${plural(sentences(d[field]).length, 'sentence')} and ${plural(words(d[field]).length, 'word')}. Cut it to ${LIMIT.sentences} sentences and ${LIMIT.words} words at most, of purpose in the business's words. Move each edge case to its rule or failure. Put what a person sees or does along the way in the workflow step where it happens. Drop detail a business reader does not need. Run fmap set ${d.id} ${field} "<words>".`,
  })),
];

function gaps(map) {
  const records = map.records.filter((r) => r.data && typeof r.data === 'object' && live(r.data));
  return records.flatMap((r) => GAP_RULES.filter((k) => k.kind === r.kind && k.missing(r.data, map)).map((k) => ({ record: r.data.id, gap: k.gap, level: k.level || 'error', text: k.text(r.data, map) })));
}

const holdsJudgement = (task, g) => task.state !== 'complete' || JUDGED_GAPS.includes(g.gap);

function covers(task, g) {
  if (task.work === 'fill') return task.target === g.record && arr(task.gaps).includes(g.gap) && holdsJudgement(task, g);
  if (task.state === 'complete' || (g.gap === 'trace' && task.work !== 'trace')) return false;
  if (['reinvestigate', 'trace'].includes(task.work)) return (task.records || [task.target]).includes(g.record);
  return false;
}

module.exports = { GAP_RULES, JUDGED_GAPS, SPLIT_GAPS, gaps, covers, defects, successOutcome };
