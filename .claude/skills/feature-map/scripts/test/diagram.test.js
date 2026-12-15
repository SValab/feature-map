'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { draw, drawParts } = require('../lib/diagram');
const { zoomPicture, INSIDE } = require('../lib/zoom-picture');
const mainRoute = require('../lib/main-route');
const { overlaps, faults } = require('../testing/overlaps');
const samples = require('../testing/samples');

const flow = (id, steps, links, entry = [steps[0][0]]) => ({
  id: `flow.${id}`,
  kind: 'workflow',
  name: id,
  entry_steps: entry,
  steps: steps.map(([sid, type, description, outcome]) => ({ id: sid, type, description, ...(outcome ? { outcome } : {}) })),
  transitions: links.map(([from, to, condition]) => ({ from, to, ...(condition ? { condition } : {}) })),
});

const RESULTS = { 'outcome.ok': 'success', 'outcome.no': 'failure' };
const outcomeResult = (id) => RESULTS[id];

const order = flow('order', [
  ['check-supplier', 'decision', 'Is the supplier active?'],
  ['check-lines', 'decision', 'Does the order have at least one line?'],
  ['total', 'action', 'The order total is calculated'],
  ['check-total', 'decision', 'Is the total above the approval threshold?'],
  ['submitted', 'outcome', 'The order is submitted', 'outcome.ok'],
  ['pending', 'outcome', 'The order waits for approval', 'outcome.ok'],
  ['refused-supplier', 'outcome', 'The order is refused: the supplier is not active', 'outcome.no'],
  ['refused-empty', 'outcome', 'The order is refused: it has no lines', 'outcome.no'],
], [
  ['check-supplier', 'check-lines', 'Yes'], ['check-supplier', 'refused-supplier', 'No'],
  ['check-lines', 'total', 'Yes'], ['check-lines', 'refused-empty', 'No'],
  ['total', 'check-total'], ['check-total', 'pending', 'Yes'], ['check-total', 'submitted', 'No'],
]);

const claim = flow('claim', [
  ['submit', 'action', 'The claimant submits the expense claim'],
  ['complete', 'decision', 'Is the claim complete?'],
  ['correct', 'action', 'The claimant corrects the claim'],
  ['review', 'decision', 'Does the reviewer approve the claim?'],
  ['paid', 'outcome', 'The claim is paid', 'outcome.ok'],
  ['refused', 'outcome', 'The claim is refused', 'outcome.no'],
], [
  ['submit', 'complete'], ['complete', 'review', 'Yes'], ['complete', 'correct', 'No, a receipt or an amount is missing'],
  ['correct', 'submit'], ['review', 'paid', 'Approved'], ['review', 'refused', 'Rejected'],
]);

const onboarding = flow('onboarding', [
  ['register', 'action', 'The supplier registers with a company email address'],
  ['email-known', 'decision', 'Is the email address already registered?'],
  ['email-refused', 'outcome', 'Registration is refused: the email address is in use', 'outcome.no'],
  ['verify', 'wait', 'The supplier opens the verification link in the email'],
  ['verified', 'decision', 'Was the link opened within 7 days?'],
  ['lapsed', 'outcome', 'The registration lapses', 'outcome.no'],
  ['details', 'action', 'The supplier fills in the company details'],
  ['tax-valid', 'decision', 'Is the tax number valid?'],
  ['fix-tax', 'action', 'The supplier corrects the tax number'],
  ['restricted', 'decision', 'Is the supplier based in a restricted country?'],
  ['compliance', 'action', 'Compliance reviews the supplier'],
  ['compliance-ok', 'decision', 'Does compliance approve the supplier?'],
  ['compliance-refused', 'outcome', 'Registration is refused by compliance', 'outcome.no'],
  ['documents', 'action', 'The supplier uploads the company documents'],
  ['documents-complete', 'decision', 'Are the documents complete?'],
  ['reminder', 'external', 'The mail service sends a reminder for the missing documents'],
  ['manager', 'action', 'An account manager is assigned'],
  ['large', 'decision', 'Is the supplier a large supplier?'],
  ['active-contract', 'outcome', 'The supplier is active, with a framework contract', 'outcome.ok'],
  ['active', 'outcome', 'The supplier is active', 'outcome.ok'],
], [
  ['register', 'email-known'], ['email-known', 'email-refused', 'Yes'], ['email-known', 'verify', 'No'],
  ['verify', 'verified'], ['verified', 'details', 'Yes'], ['verified', 'lapsed', 'No, the link expired'],
  ['details', 'tax-valid'], ['tax-valid', 'fix-tax', 'No, the tax number fails the check'], ['fix-tax', 'tax-valid'],
  ['tax-valid', 'restricted', 'Yes'], ['restricted', 'compliance', 'Yes'], ['restricted', 'documents', 'No'],
  ['compliance', 'compliance-ok'], ['compliance-ok', 'documents', 'Yes'], ['compliance-ok', 'compliance-refused', 'No'],
  ['documents', 'documents-complete'], ['documents-complete', 'reminder', 'No'], ['reminder', 'documents'],
  ['documents-complete', 'manager', 'Yes'], ['manager', 'large'], ['large', 'active-contract', 'Yes, above the yearly spend limit'],
  ['large', 'active', 'No'],
]);

const signIn = flow('sign-in', [
  ['has-account', 'decision', 'Does the person have an account?'],
  ['sign-in', 'action', 'The person signs in with their password'],
  ['signed-in', 'outcome', 'The person is signed in', 'outcome.ok'],
  ['register', 'action', 'The person registers'],
  ['confirm', 'action', 'The person confirms their email address'],
  ['profile', 'action', 'The person sets up their profile'],
  ['ready', 'outcome', 'The account is ready', 'outcome.ok'],
], [
  ['has-account', 'sign-in', 'Yes'], ['sign-in', 'signed-in'], ['has-account', 'register', 'No'],
  ['register', 'confirm'], ['confirm', 'profile'], ['profile', 'ready'],
]);

const payment = flow('payment', [
  ['wait', 'wait', 'The approved invoice waits to be paid.'],
  ['record', 'action', 'Finance staff record the payment date and payment reference.'],
  ['report', 'external', 'The finance system reports the payment.'],
  ['paid', 'outcome', 'The invoice is paid.', 'outcome.ok'],
], [['wait', 'record', 'Finance staff record the payment.'], ['wait', 'report'], ['record', 'paid'], ['report', 'paid']]);

const queried = { ...claim, id: 'flow.queried-claim', transitions: [...claim.transitions, { from: 'review', to: 'correct', condition: 'The reviewer asks for more information' }] };

const setting = (id, values) => ({ id, name: id, set_by: 'organisation', question: `Which ${id}?`, values: values.map((v) => ({ id: v, name: v, answer: v })) });
const dispatch = {
  ...flow('dispatch', [
    ['raise', 'action', 'The buyer raises the order'],
    ['approve', 'action', 'A manager approves the order'],
    ['release', 'action', 'The order is released to the supplier'],
    ['by-email', 'action', 'The supplier gets the order by email'],
    ['by-post', 'action', 'The supplier gets the order by post'],
    ['sent', 'outcome', 'The supplier has the order', 'outcome.ok'],
  ], [['raise', 'approve'], ['raise', 'release'], ['approve', 'release'], ['release', 'by-email'], ['release', 'by-post'], ['by-email', 'sent'], ['by-post', 'sent']]),
  settings: [setting('approval', ['on', 'off']), setting('delivery', ['email', 'post']), setting('currency', ['rand', 'dollar'])],
};
Object.assign(dispatch.steps[1], { only_when: { approval: 'on' } });
Object.assign(dispatch.steps[3], { only_when: { delivery: 'email' } });
Object.assign(dispatch.steps[4], { only_when: { delivery: 'post' } });
Object.assign(dispatch.transitions[1], { only_when: { approval: 'off' } });

const ROUTES = {
  [order.id]: ['check-supplier', 'check-lines', 'total', 'check-total', 'submitted'],
  [claim.id]: ['submit', 'complete', 'review', 'paid'],
  [queried.id]: ['submit', 'complete', 'review', 'paid'],
  [onboarding.id]: ['register', 'email-known', 'verify', 'verified', 'details', 'tax-valid', 'restricted', 'documents', 'documents-complete', 'manager', 'large', 'active'],
  [signIn.id]: ['has-account', 'sign-in', 'signed-in'],
  [payment.id]: ['wait', 'record', 'paid'],
};
const STAGES = {
  [onboarding.id]: [
    { id: 'register', name: 'Register', steps: ['register', 'email-known', 'verify', 'verified'] },
    { id: 'company', name: 'Company details', steps: ['details', 'tax-valid', 'fix-tax', 'restricted', 'compliance', 'compliance-ok'] },
    { id: 'documents', name: 'Documents and account', steps: ['documents', 'documents-complete', 'reminder', 'manager', 'large'] },
  ],
  [queried.id]: [
    { id: 'send', name: 'Send in the claim', steps: ['submit', 'complete', 'correct'] },
    { id: 'review', name: 'Review the claim', steps: ['review'] },
  ],
};
const choice = (w, layout) => ({ kind: 'flowchart', layout, main_route: ROUTES[w.id] });
const staged = (w, layout = 'top_down') => ({ ...choice(w, layout), stages: STAGES[w.id] });
const whole = (w, diagram, results = outcomeResult) => {
  const { diagrams } = draw(w, diagram, { outcomeResult: results });
  assert.deepStrictEqual(diagrams.map((d) => d.role), ['whole']);
  return diagrams[0];
};

const LANE_SAMPLES = [samples.invoice, samples.paperCapture];
const LANE_KINDS = ['swimlane', 'process'];
const laneChoice = (w, kind, stages) => ({ ...w.diagram, kind, ...(stages ? { stages } : {}) });
const WORKFLOW_SAMPLES = Object.values(samples).filter((s) => s && s.kind === 'workflow');
const everySample = (kinds) => WORKFLOW_SAMPLES.flatMap((w) => kinds.flatMap(([name, kind]) => [undefined, samples.STAGES[w.id] || w.diagram.stages]
  .filter((stages, i) => i === 0 || stages)
  .map((stages) => [`${w.id} as a ${name}${stages ? ' in stages' : ''}`, w, { ...w.diagram, ...kind, stages }, samples.outcomeResult])));
const drawsClear = (what, w, diagram, linkEnds) => {
  const { diagrams } = draw(w, diagram, { outcomeResult: samples.outcomeResult });
  assert.match(diagrams.map((d) => d.role).join(' '), diagram.stages ? /^(whole|overview( stage)+)( route)*$/ : /^whole( route)*$/, what);
  for (const d of diagrams) assert.deepStrictEqual(faults(d, linkEnds), [], `${what}: ${d.role} ${d.stage || ''}`);
};
const FLOW_AND_LANE_KINDS = [
  ['top_down flowchart', { kind: 'flowchart', layout: 'top_down' }],
  ['spine_and_exits flowchart', { kind: 'flowchart', layout: 'spine_and_exits' }],
  ['swimlane', { kind: 'swimlane' }],
  ['process', { kind: 'process' }],
];

const guidanceWhenApproved = (condition) => ({ ...samples.guidance, transitions: samples.guidance.transitions.map((t) => (t.from === 'approve' && t.to === 'publish-document' ? { ...t, condition } : t)) });
const WIDER_THAN_HALF_A_SPINE_BOX = ['Yes: the officer is emailed.', 'Yes: the officer who asked is emailed.', 'Yes: the officer gets an email about it.', 'Yes, and the officer is emailed.'];

const TAG_ALONE = 'raise->release';
const linkLabels = (links) => links.map(([link, label]) => `${link}${label ? ' labelled' : ''}`).sort();

test('a flowchart or a lane diagram draws every step, link, and label, with each link joined to its boxes and nothing overlapping', () => {
  const rows = [
    ...[order, claim, onboarding, signIn, payment].flatMap((w) => ['top_down', 'spine_and_exits'].map((layout) => [`${w.id} ${layout}`, w, choice(w, layout)])),
    [`${order.id} with no diagram choice`, order, undefined],
    [`${order.id} as a state machine with no step status`, order, { ...choice(order, 'top_down'), kind: 'state_machine' }],
    ...[onboarding, queried].flatMap((w) => ['top_down', 'spine_and_exits'].map((layout) => [`${w.id} ${layout} in stages`, w, staged(w, layout)])),
    ...everySample(FLOW_AND_LANE_KINDS),
    ...['top_down', 'spine_and_exits'].map((layout) => [`${dispatch.id}, with settings, ${layout}`, dispatch, { kind: 'flowchart', layout, main_route: ['raise', 'release', 'by-email', 'sent'] }]),
    ...WIDER_THAN_HALF_A_SPINE_BOX.map((condition) => [`a spine beside a returning loop, with "${condition}" on it`, guidanceWhenApproved(condition), { ...samples.guidance.diagram, kind: 'flowchart', layout: 'spine_and_exits' }, samples.outcomeResult]),
  ];
  for (const [what, w, diagram, results = outcomeResult] of rows) {
    const { diagrams } = draw(w, diagram, { outcomeResult: results });
    const drawn = diagrams.filter((d) => d.role !== 'overview').flatMap((d) => d.geometry.boxes.filter((b) => b.kind !== 'stub').map((b) => b.id));
    assert.deepStrictEqual([...new Set(drawn)].sort(), w.steps.map((s) => s.id).sort(), `${what} draws each step`);
    for (const d of diagrams.filter((x) => x.role === 'whole')) {
      const recorded = w.transitions.map((t) => [`${t.from}->${t.to}`, t.condition || (diagram && diagram.kind === 'process' && t.carries)]);
      assert.deepStrictEqual(linkLabels(d.geometry.links.map((l) => [`${l.from}->${l.to}`, l.label])), linkLabels(recorded.map(([link, label]) => [link, label || link === TAG_ALONE])), `${what} draws each link, with its label`);
    }
    for (const d of diagrams) assert.deepStrictEqual(faults(d, d.role === 'overview' ? 'boxes' : 'down'), [], `${what}: ${d.role} ${d.stage || ''}`);
  }
});

test('an overview has one box per stage and the endings that are not refusals, and no conditions on its links', () => {
  const rows = [
    [onboarding, ['active', 'active-contract', 'stage:company', 'stage:documents', 'stage:register'], ['stage:company->stage:documents', 'stage:documents->active', 'stage:documents->active-contract', 'stage:register->stage:company']],
    [queried, ['paid', 'stage:review', 'stage:send'], ['stage:review->paid', 'stage:review->stage:send', 'stage:send->stage:review']],
  ];
  for (const [w, boxes, links] of rows) {
    const { geometry } = draw(w, staged(w), { outcomeResult }).diagrams.find((d) => d.role === 'overview');
    assert.deepStrictEqual(geometry.boxes.map((b) => b.id).sort(), boxes, w.id);
    assert.deepStrictEqual(geometry.links.map((l) => `${l.from}->${l.to}${l.label ? ' labelled' : ''}`).sort(), links, w.id);
  }
});

test('a stage diagram names the stage each link comes from, continues in, or goes back to', () => {
  const text = (svg) => svg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const [, send, review] = draw(queried, staged(queried), { outcomeResult }).diagrams;
  const stubs = (d) => d.geometry.links.filter((l) => /^(from|to):/.test(l.from) || /^(from|to):/.test(l.to)).map((l) => `${l.from}->${l.to}`).sort();
  assert.deepStrictEqual([stubs(send), stubs(review)], [
    ['complete->to:review', 'from:review->correct'],
    ['from:send->review', 'review->to:send'],
  ]);
  const STUBS = ['From stage 1: Send in the claim', 'From stage 2: Review the claim', 'Continues in stage 2: Review the claim', 'Back to stage 1: Send in the claim'];
  const says = (d) => STUBS.filter((s) => text(d.svg).includes(` ${s} `));
  assert.deepStrictEqual([says(send), says(review)], [
    ['From stage 2: Review the claim', 'Continues in stage 2: Review the claim'],
    ['From stage 1: Send in the claim', 'Back to stage 1: Send in the claim'],
  ]);
});

test('a step listed in two stages draws in the first of them only', () => {
  const [send, review] = STAGES[queried.id];
  const [, first, second] = draw(queried, { ...staged(queried), stages: [send, { ...review, steps: ['complete', 'review'] }] }, { outcomeResult }).diagrams;
  const steps = (d) => d.geometry.boxes.filter((b) => !['stub', 'outcome'].includes(b.kind)).map((b) => b.id).sort();
  assert.deepStrictEqual([steps(first), steps(second)], [['complete', 'correct', 'submit'], ['review']]);
});

const laneOf = (geometry, box) => geometry.lanes.find((l) => box.x >= l.x && box.x + box.w <= l.x + l.w);
const laneAt = (geometry, x) => geometry.lanes.find((l) => x > l.x && x < l.x + l.w);
const actorOf = (w, id) => w.steps.find((s) => s.id === id).actor;
const ending = (w, id) => w.steps.find((s) => s.id === id).type === 'outcome';
const inStages = (w, kind, stages = samples.STAGES[w.id]) => draw(w, laneChoice(w, kind, stages), { outcomeResult: samples.outcomeResult }).diagrams;

test('a lane diagram puts each step in its actor\'s lane, and a stage diagram keeps only the lanes that hold its boxes', () => {
  for (const w of LANE_SAMPLES) {
    for (const kind of LANE_KINDS) {
      const whole = draw(w, laneChoice(w, kind), { outcomeResult: samples.outcomeResult }).diagrams;
      for (const d of [...whole, ...inStages(w, kind).filter((x) => x.role === 'stage')]) {
        const what = `${w.id} ${kind} ${d.role} ${d.stage || ''}`;
        const steps = d.geometry.boxes.filter((b) => b.kind !== 'stub');
        assert.deepStrictEqual(steps.map((b) => [b.id, (laneOf(d.geometry, b) || {}).name]), steps.map((b) => [b.id, actorOf(w, b.id)]), what);
        const holding = d.geometry.lanes.filter((l) => d.geometry.boxes.some((b) => laneOf(d.geometry, b) === l));
        assert.deepStrictEqual(d.geometry.lanes.map((l) => l.name), holding.map((l) => l.name), what);
      }
    }
  }
  assert.deepStrictEqual(inStages(samples.invoice, 'swimlane').filter((d) => d.role === 'stage').map((d) => d.geometry.lanes.map((l) => l.name)), [
    ['Venue', 'Larkfield', 'Officer'],
    ['Venue', 'Larkfield', 'Officer', 'Approver', 'Finance staff'],
    ['Finance staff', 'Finance system'],
  ]);
});

test('a box for another stage sits in the lane of whoever does the next step', () => {
  for (const w of LANE_SAMPLES) {
    for (const kind of LANE_KINDS) {
      const stages = samples.STAGES[w.id];
      inStages(w, kind).filter((d) => d.role === 'stage').forEach((d, i) => {
        const here = new Set(stages[i].steps);
        const stubLane = new Map(d.geometry.boxes.filter((b) => b.kind === 'stub').map((b) => [b.id, (laneOf(d.geometry, b) || {}).name]));
        const drawn = d.geometry.links.flatMap((l) => (stubLane.has(l.to) ? [`${l.from} -> ${stubLane.get(l.to)}`] : stubLane.has(l.from) ? [`${stubLane.get(l.from)} -> ${l.to}`] : []));
        const handovers = w.transitions.flatMap((t) => {
          if (here.has(t.from) && !here.has(t.to) && !ending(w, t.to)) return [`${t.from} -> ${actorOf(w, t.to)}`];
          if (!here.has(t.from) && here.has(t.to) && !ending(w, t.from)) return [`${actorOf(w, t.to)} -> ${t.to}`];
          return [];
        });
        assert.deepStrictEqual([...new Set(drawn)].sort(), [...new Set(handovers)].sort(), `${w.id} ${kind} stage ${stages[i].id}`);
      });
    }
  }
});

const ENDINGS = { [samples.invoice.id]: ['deleted', 'paid'], [samples.paperCapture.id]: ['capture-complete'] };

test('a lane overview draws each stage as a band over exactly the lanes of its stage diagram, and runs each handover, and each ending that is not a refusal, from the lane that hands over to the lane that takes over', () => {
  const reordered = { ...samples.paperCapture, actors: ['Applicant', 'Data clerk', 'Branch office', 'Head office', 'Team leader'] };
  for (const [w, kind] of [[samples.invoice, 'swimlane'], [samples.paperCapture, 'process'], [reordered, 'process']]) {
    const stages = samples.STAGES[w.id];
    const [overview, ...parts] = inStages(w, kind);
    const g = overview.geometry;
    const centre = (l) => l.x + l.w / 2;
    const under = (st) => g.lanes.filter((l) => g.boxes.some((b) => b.kind === 'band' && b.id === `stage:${st.id}` && centre(l) > b.x && centre(l) < b.x + b.w)).map((l) => l.name);
    const own = (i) => g.lanes.map((l) => l.name).filter((name) => parts[i].geometry.lanes.some((l) => l.name === name));
    assert.deepStrictEqual(stages.map(under), stages.map((_, i) => own(i)), `${w.id} ${kind}`);
    const stageOf = (id) => stages.find((st) => st.steps.includes(id));
    const endings = ENDINGS[w.id];
    assert.deepStrictEqual(g.boxes.filter((b) => b.kind === 'outcome').map((b) => b.id).sort(), endings, `${w.id} ${kind}`);
    const handovers = w.transitions.filter((t) => (ending(w, t.to) ? endings.includes(t.to) : stageOf(t.from) !== stageOf(t.to)))
      .map((t) => `stage:${stageOf(t.from).id} ${actorOf(w, t.from)} -> ${ending(w, t.to) ? t.to : `stage:${stageOf(t.to).id}`} ${actorOf(w, t.to)}`);
    const drawn = g.links
      .map((l) => `${l.from} ${(laneAt(g, l.pts[0].x) || {}).name} -> ${l.to} ${(laneAt(g, l.pts[l.pts.length - 1].x) || {}).name}`);
    assert.deepStrictEqual([...new Set(drawn)].sort(), [...new Set(handovers)].sort(), `${w.id} ${kind}`);
  }
  const [overview] = inStages(reordered, 'process');
  const g = overview.geometry;
  assert.deepStrictEqual(g.lanes.filter((l) => g.boxes.some((b) => b.id === 'stage:receive' && l.x + l.w / 2 > b.x && l.x + l.w / 2 < b.x + b.w)).map((l) => l.name), ['Applicant', 'Branch office', 'Head office']);
});

const talk = (messages, { intoEnding = true } = {}) => {
  const says = intoEnding ? messages : messages + 1;
  const ids = Array.from({ length: says }, (_, i) => `say-${i + 1}`);
  const w = flow(`talk-${messages}`, [...ids.map((id, i) => [id, 'action', `Message ${i + 1} of the talk`]), ['agreed', 'outcome', 'They agree', 'outcome.ok']], [...ids.slice(1), 'agreed'].map((id, i) => [ids[i], id]));
  w.actors = ['Buyer', 'Supplier'];
  w.steps.forEach((s, i) => void (s.actor = w.actors[(intoEnding ? i : Math.min(i, says - 1)) % 2]));
  const half = Math.ceil(says / 2);
  return { ...w, diagram: { kind: 'sequence', layout: 'top_down', main_route: [...ids, 'agreed'], stages: [{ id: 'open', name: 'Open the talk', steps: ids.slice(0, half) }, { id: 'close', name: 'Close the talk', steps: ids.slice(half) }] } };
};
const inSequenceStages = (w) => ({ ...w.diagram, stages: samples.STAGES[w.id] });
const byCommittee = samples.guidanceByCommittee;
const openedByApplicants = {
  ...byCommittee,
  steps: [...byCommittee.steps, { id: 'open-answer', type: 'action', actor: 'Applicants in the round', description: 'Each applicant opens the Round Guidance document from the email.' }],
  transitions: [
    ...byCommittee.transitions.filter((t) => t.to !== 'answer-published'),
    { from: 'notify-applicants', to: 'open-answer', carries: 'Round Guidance published email, with a link' },
    { from: 'open-answer', to: 'answer-published' },
  ],
  diagram: {
    ...byCommittee.diagram,
    main_route: [...byCommittee.diagram.main_route.slice(0, -1), 'open-answer', 'answer-published'],
    stages: samples.STAGES[byCommittee.id].map((st) => (st.id === 'publish' ? { ...st, steps: [...st.steps, 'open-answer'] } : st)),
  },
};
const SEQUENCES = [
  ['5 lifelines, 8 messages', samples.guidance, inSequenceStages(samples.guidance), 'whole'],
  ['6 lifelines, the sixth named only by an ending', byCommittee, inSequenceStages(byCommittee), 'whole'],
  ['6 lifelines, each named by a step that is not an ending', openedByApplicants, openedByApplicants.diagram, 'split'],
  ['2 lifelines, 12 messages', talk(12), talk(12).diagram, 'whole'],
  ['2 lifelines, 13 messages, the last into an ending', talk(13), talk(13).diagram, 'whole'],
  ['2 lifelines, 13 messages, none into an ending', talk(13, { intoEnding: false }), talk(13, { intoEnding: false }).diagram, 'split'],
];

test('a sequence with stages stays whole within 5 lifelines and 12 messages, not counting its endings, and splits past either into its lifelines\' overview and one diagram per stage', () => {
  const roles = (n) => ['overview', ...Array(n).fill('stage')];
  for (const [what, w, diagram, want] of SEQUENCES) {
    const { diagrams } = draw(w, diagram, { outcomeResult: samples.outcomeResult });
    assert.deepStrictEqual(diagrams.map((d) => d.role), want === 'whole' ? ['whole'] : roles(diagram.stages.length), what);
  }
});

test('a sequence lays out with no text on text, no box on box, and no message through a box, whole or split, even with no stages past its budget', () => {
  const rows = [
    ...SEQUENCES.filter(([, w]) => !WORKFLOW_SAMPLES.includes(w)),
    ...everySample([['sequence', { kind: 'sequence' }]]),
  ];
  for (const [what, w, diagram] of rows) drawsClear(what, w, diagram, 'lifelines');
});

test('a sequence runs each message from the lifeline that sends it to the one that gets it, says what it carries and its condition before the step, and dashes a notice', () => {
  const w = samples.guidance;
  const [{ svg, geometry }] = draw(w, w.diagram, { outcomeResult: samples.outcomeResult }).diagrams;
  const lifelines = geometry.boxes.filter((b) => b.kind === 'lifeline');
  const lifelineAt = ({ x }) => (lifelines.find((b) => Math.abs(b.x + b.w / 2 - x) <= 12) || {}).id;
  const messages = geometry.links.map(({ to, pts }) => {
    const [, arrow, label] = svg.match(new RegExp(`<g data-step="${to}"><g data-link="[^"]*">(<path[^>]*>)</g>((?:<text[^>]*>.*?</text>)+)`));
    const { description } = w.steps.find((s) => s.id === to);
    const said = svgText(label);
    assert.ok(said.endsWith(description), `${to}: ${said}`);
    return [to, `${lifelineAt(pts[0])} -> ${lifelineAt(pts[pts.length - 1])}`.replace(/lifeline:/g, ''), said.slice(0, -description.length).trim(), arrow.includes('stroke-dasharray') ? 'notice' : 'message'];
  });
  assert.deepStrictEqual(messages, [
    ['questions-open', 'Applicant -> Larkfield', 'Question about the round', 'message'],
    ['record-question', 'Larkfield -> Larkfield', '[Yes]', 'message'],
    ['alert-officer', 'Larkfield -> Larkfield', '', 'message'],
    ['answer-or-link', 'Larkfield -> Officer', 'New question alert', 'notice'],
    ['write-answer', 'Officer -> Officer', '[No]', 'message'],
    ['approval-needed', 'Officer -> Larkfield', 'Guidance answer', 'message'],
    ['request-approval', 'Larkfield -> Officer', 'Answer saved, waiting for approval [Yes]', 'message'],
    ['notify-approver', 'Officer -> Larkfield', 'Approval request', 'message'],
    ['approve', 'Larkfield -> Guidance approver', 'Approval request alert', 'notice'],
    ['publish-document', 'Guidance approver -> Larkfield', 'Approval of the answers [Yes: Larkfield emails the officer]', 'message'],
    ['document-published', 'Larkfield -> Larkfield', '', 'message'],
    ['notify-applicants', 'Larkfield -> Larkfield', '[Yes]', 'message'],
    ['answer-published', 'Larkfield -> Applicants in the round', 'Round Guidance published email, with a link', 'notice'],
  ]);
});

test('a sequence writes each other way as an "If …" line across every lifeline, under the step where it branches, in the record\'s own words and case', () => {
  const w = samples.guidance;
  const [{ svg, geometry }] = draw(w, w.diagram, { outcomeResult: samples.outcomeResult }).diagrams;
  const lines = [...svg.matchAll(/<g data-way="([^"]*)">([\s\S]*?)<\/g>/g)].map(([, way, body]) => [way.split(' ')[0], svgText(body)]);
  assert.deepStrictEqual(lines, [
    ['questions-open', 'If No → The question is refused because questions have closed for the round. The task ends here.'],
    ['answer-or-link', 'If Yes → The officer links the question to the answer that covers it, and chooses who can see it. Is the covering answer already published, in a round where the officer publishes answers?'],
    ['covering-published', 'If Yes → It rejoins the usual route: Larkfield marks the waiting answers published and adds the Round Guidance document to the round page.'],
    ['covering-published', 'If No: the covering answer waits to be published again → It rejoins the usual route: Must a guidance approver approve the answers before applicants see them?'],
    ['approval-needed', 'If No → The officer publishes the guidance answers. It rejoins the usual route: Larkfield marks the waiting answers published and adds the Round Guidance document to the round page.'],
    ['approve', 'If No → Larkfield emails the officer who asked that the approval was declined, with the approver\'s reasons. It goes back to an earlier step: The officer writes or revises the answer to the question.'],
    ['approve', 'If The round closes before the approver decides → The round closes first: the approval request is withdrawn and the answer is never published. The task ends here.'],
    ['document-published', 'If No → The answers count as published, but the Round Guidance document did not reach applicants. The task ends here.'],
  ]);
  const route = w.diagram.main_route;
  const nestedUnder = { 'covering-published': 'answer-or-link' };
  const rowOf = (id) => nestedUnder[id] || id;
  const arrowY = (id) => Math.max(...geometry.links.find((l) => l.to === id).pts.map((p) => p.y));
  const lifelines = geometry.boxes.filter((b) => b.kind === 'lifeline').map((b) => b.x + b.w / 2);
  const placed = geometry.boxes.filter((b) => b.kind === 'way').map((b) => {
    const at = rowOf(b.id.slice('way:'.length).split('>')[0]);
    const next = route[route.indexOf(at) + 1];
    return [b.id, b.x < Math.min(...lifelines) && b.x + b.w > Math.max(...lifelines), b.y > arrowY(at) && b.y + b.h < Math.min(...geometry.links.find((l) => l.to === next).pts.map((p) => p.y))];
  });
  assert.deepStrictEqual(placed, placed.map(([id]) => [id, true, true]));
  assert.strictEqual(placed.length, lines.length);
});

test('a sequence that stays whole heads the rows of each stage with its name', () => {
  const w = samples.guidance;
  const [{ svg, geometry }] = draw(w, inSequenceStages(w), { outcomeResult: samples.outcomeResult }).diagrams;
  const headings = [...svg.matchAll(/<g data-stage="([^"]*)"><line[^>]*y1="([\d.]+)"/g)].map(([, name, y]) => ({ name, y: Number(y) }));
  assert.deepStrictEqual(headings.map((h) => h.name), ['Stage 1: Ask the question', 'Stage 2: Answer and approve', 'Stage 3: Publish the answer']);
  const stepped = w.diagram.main_route.filter((id) => samples.STAGES[w.id].some((st) => st.steps.includes(id)) && geometry.links.some((l) => l.to === id));
  const under = (id) => headings.filter((h) => h.y < geometry.links.find((l) => l.to === id).pts[0].y).pop().name;
  const stageName = (id) => samples.STAGES[w.id].map((st, i) => (st.steps.includes(id) ? `Stage ${i + 1}: ${st.name}` : null)).find(Boolean);
  assert.deepStrictEqual(stepped.map(under), stepped.map(stageName));
});

test('the spine runs down the main route, even where a longer route leaves it', () => {
  for (const w of [signIn, onboarding, order]) {
    const { geometry } = whole(w, choice(w, 'spine_and_exits'));
    const centre = (b) => b.x + b.w / 2;
    const first = geometry.boxes.find((b) => b.id === ROUTES[w.id][0]);
    const spine = geometry.boxes.filter((b) => Math.abs(centre(b) - centre(first)) < 0.5).sort((a, b) => a.y - b.y).map((b) => b.id);
    assert.deepStrictEqual(spine, ROUTES[w.id], w.id);
  }
});

test('a loop returns along the outside edge of the diagram', () => {
  for (const layout of ['top_down', 'spine_and_exits']) {
    const { geometry } = whole(claim, choice(claim, layout));
    const left = Math.min(...geometry.boxes.map((b) => b.x));
    const loop = geometry.links.find((l) => l.from === 'correct' && l.to === 'submit');
    assert.ok(Math.min(...loop.pts.map((p) => p.x)) < left, `${layout}: the loop runs left of every box`);
  }
});

const statusChanges = (geometry) => {
  const statuses = new Set(geometry.boxes.filter((b) => b.kind === 'status').map((b) => b.id));
  return geometry.links.filter((l) => statuses.has(l.from) && statuses.has(l.to)).map((l) => `${l.from} -> ${l.to}`).sort();
};

test('a state machine draws only the status changes that a step makes along links its if_status allows', () => {
  const { geometry } = whole(samples.bid, samples.bid.diagram, samples.outcomeResult);
  assert.deepStrictEqual(statusChanges(geometry), [
    'Awarded -> Declined',
    'Awarded -> Received',
    'Declined -> Received',
    'Not submitted -> Declined',
    'Not submitted -> Received',
    'Received -> Awarded',
    'Received -> Declined',
    'Received -> Not submitted',
  ]);
});

const lifecycle = (n) => {
  const ids = Array.from({ length: n }, (_, i) => `set-${i + 1}`);
  const status = (i) => `Stage ${i + 1}${i % 3 ? '' : ' of the long review and approval round'}`;
  const links = [
    ...ids.slice(1).map((id, i) => [ids[i], id]),
    ...ids.flatMap((id, i) => (i % 2 === 0 && i + 2 < n ? [[id, ids[i + 2], 'The review is waived']] : [])),
    ...ids.flatMap((id, i) => (i % 4 === 3 ? [[id, ids[i - 3], 'The case is sent back']] : [])),
    ...ids.flatMap((id, i) => (i % 5 === 4 ? [[id, 'dropped', 'The case is dropped']] : [])),
    [ids[n - 1], 'closed'],
  ];
  const w = flow(`lifecycle-${n}`, [
    ...ids.map((id, i) => [id, 'action', `The case reaches stage ${i + 1} once the work before it is checked and signed off`]),
    ['closed', 'outcome', 'The case is closed', 'outcome.ok'],
    ['dropped', 'outcome', 'The case is dropped', 'outcome.no'],
  ], links);
  ids.forEach((id, i) => void (w.steps[i].status = status(i)));
  return { ...w, subject: 'Case', diagram: { kind: 'state_machine', layout: 'top_down', main_route: [...ids, 'closed'] } };
};

test('a state machine lays out with no overlap, even with more statuses than fit across one screen', () => {
  const SCREEN = 1920;
  for (const [w, results, statuses] of [
    [samples.bid, samples.outcomeResult, ['Not submitted', 'Received', 'Awarded', 'Declined']],
    [lifecycle(14), outcomeResult, lifecycle(14).steps.filter((s) => s.status).map((s) => s.status)],
  ]) {
    const drawing = whole(w, w.diagram, results);
    const drawn = drawing.geometry.boxes.filter((b) => b.kind === 'status');
    assert.deepStrictEqual(drawn.map((b) => b.id), statuses, `${w.id} draws each status once, in main route order`);
    assert.deepStrictEqual(faults(drawing), [], w.id);
  }
  const wide = whole(lifecycle(14), lifecycle(14).diagram).geometry.boxes;
  assert.ok(Math.max(...wide.map((b) => b.x + b.w)) > SCREEN, 'the statuses run past one screen');
  drawsClear(samples.invoiceStatusBySettings.id, samples.invoiceStatusBySettings, samples.invoiceStatusBySettings.diagram);
});

const EXPIRY_STAGES = [
  { id: 'before', name: 'Before the certificate expires', steps: ['record-certificate', 'away-check', 'notify-before', 'rota-check', 'remind', 'renewed'] },
  { id: 'after', name: 'After the certificate expires', steps: ['mark-expired', 'role-check', 'lose-role', 'notify-after', 'expiry-letter', 'minibus-check', 'clear-minibus', 'log-expiry'] },
];
const expiryInStages = { ...samples.certificateExpiry.diagram, stages: EXPIRY_STAGES };

test('a state machine, a timeline, and a service blueprint each stay one whole diagram, even when the choice has stages', () => {
  const ids = samples.bid.steps.map((s) => s.id);
  const bidStages = [
    { id: 'bidding', name: 'Bidding', steps: ids.slice(0, 7) },
    { id: 'evaluation', name: 'Evaluation', steps: ids.slice(7, 13) },
    { id: 'award', name: 'Award', steps: ids.slice(13) },
  ];
  const count = (w, test) => w.steps.filter(test).length;
  const rows = [
    [samples.bid, { ...samples.bid.diagram, stages: bidStages }, 'status', 4],
    [samples.certificateExpiry, expiryInStages, 'mark', count(samples.certificateExpiry, (s) => s.when)],
    [samples.registration, samples.registration.diagram, 'column', samples.registration.diagram.stages.length],
    [queried, { ...staged(queried), kind: 'timeline' }, 'decision', count(queried, (s) => s.type === 'decision')],
  ];
  const drawn = ([w, diagram, kind]) => [w.id, draw(w, diagram, { outcomeResult: samples.outcomeResult }).diagrams.map((d) => [d.role, d.geometry.boxes.filter((b) => b.kind === kind).length])];
  assert.deepStrictEqual(rows.map(drawn), rows.map(([w, , , n]) => [w.id, [['whole', n]]]));
});

const closing = samples.roundClosing;
const everyDayBySetting = { ...closing, id: 'flow.every-day-by-setting', steps: closing.steps.map((s) => (s.when && s.when.setting ? s : { ...s, when: undefined })) };
const axisY = (svg) => Number(svg.match(/<line data-axis="[^"]*" x1="[^"]*" y1="([^"]*)"/)[1]);
const bandOf = (svg, anchor) => svg.match(new RegExp(`<g data-band="${anchor}">([\\s\\S]*?)</g>`))[1];
const TASK_PAGE_FIGURE = 670;
const drawnWidth = ({ svg, geometry }) => Math.max(Number(svg.match(/^<svg[^>]*? width="([\d.]+)"/)[1]), ...[...geometry.boxes, ...geometry.texts].map((r) => r.x + r.w));
const SEVEN = [1, 2, 3, 4, 5, 6, 7];
const sevenPicked = flow('seven-picked', SEVEN.map((n) => [`check-${n}`, 'action', `Check ${n} is made`]), SEVEN.slice(1).map((n) => [`check-${n - 1}`, `check-${n}`]));
sevenPicked.steps.forEach((s) => void (s.when = { anchor: 'round closing date', setting: `${s.id}-days`, repeat_days: 7 }));
sevenPicked.diagram = { kind: 'timeline', layout: 'top_down', main_route: sevenPicked.steps.map((s) => s.id) };

const TIMELINES = [
  ['certificate expiry', samples.certificateExpiry, samples.certificateExpiry.diagram],
  ['certificate expiry in stages', samples.certificateExpiry, expiryInStages],
  ['round closing', closing, closing.diagram],
  ['every day set by a setting', everyDayBySetting, closing.diagram],
  ['seven days set by settings', sevenPicked, sevenPicked.diagram],
];

test('a timeline and a service blueprint lay out with no overlap, even with five events on one day', () => {
  const fiveOnOneDay = samples.certificateExpiry.steps.filter((s) => s.when && s.when.offset_days === 1).length;
  assert.strictEqual(fiveOnOneDay, 5, 'the expiry sample has five events on one day');
  const { registration } = samples;
  const blueprints = [['service blueprint', registration, { ...registration.diagram, stages: undefined }], ['service blueprint in stages', registration, registration.diagram]];
  for (const [what, w, diagram] of [...TIMELINES, ...blueprints]) assert.deepStrictEqual(faults(whole(w, diagram, samples.outcomeResult)), [], what);
});

test('a timeline fits the task page column', () => {
  const tooWide = TIMELINES.map(([what, w, diagram]) => [what, drawnWidth(whole(w, diagram, samples.outcomeResult))]).filter(([, width]) => width > TASK_PAGE_FIGURE);
  assert.deepStrictEqual(tooWide, [], `a timeline drawn wider than the ${TASK_PAGE_FIGURE} px inside the task page's figure`);
});

const dayScale = (svg) => {
  const ticks = [...svg.matchAll(/<text[^>]*text-anchor="middle"><tspan x="([\d.]+)"[^>]*>([+−]?\d+)<\/tspan>/g)].map(([, x, day]) => ({ x: Number(x), day: Number(day.replace('−', '-')) }));
  assert.ok(ticks.length, 'the day axis has ticks to read a day from');
  const [first, last] = [ticks[0], ticks[ticks.length - 1]];
  return (x) => Number((first.day + ((x - first.x) * (last.day - first.day)) / (last.x - first.x)).toFixed(2));
};

test('a timeline marks each step on its day, or in the band when a setting picks the day', () => {
  const expiry = ['clear-minibus on day 1', 'expiry-letter on day 1', 'log-expiry on day 1', 'lose-role on day 1', 'mark-expired on day 1', 'remind on day -28'];
  const picked = ['questions-close', 'remind-officer'];
  const expected = {
    'certificate expiry': [expiry, [-21, -14, -7], []],
    'certificate expiry in stages': [expiry, [-21, -14, -7], []],
    'round closing': [['close on day 0', 'remind-closing on day -7'], [], picked, ['Day set by a setting', '2', 'every 2 days', '3']],
    'every day set by a setting': [[], [], picked, ['Day set by a setting', '1', 'every 2 days', '2']],
    'seven days set by settings': [[], [], sevenPicked.steps.map((s) => s.id), ['Day set by a setting', ...SEVEN.flatMap((n) => [String(n), 'every 7 days'])]],
  };
  for (const [what, w, diagram] of TIMELINES) {
    const [onAxis, repeats, inBand, bandReads] = expected[what];
    const { geometry, svg } = whole(w, diagram, samples.outcomeResult);
    const marks = (kind) => geometry.boxes.filter((b) => b.kind === kind);
    const onDay = dayScale(svg);
    assert.deepStrictEqual([marks('mark').map((b) => `${b.id} on day ${onDay(b.x + b.w / 2)}`).sort(), marks('band mark').map((b) => b.id).sort()], [onAxis, inBand], what);
    const hollow = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="[\d.]+" fill="#ffffff"/g)].filter(([, , y]) => Number(y) === axisY(svg));
    assert.deepStrictEqual(hollow.map(([, x]) => onDay(Number(x))), repeats, `${what}: the days it repeats`);
    const numbers = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>(\d+)<\/text>/g)].map((m) => m.slice(1).map(Number));
    const numberIn = (b) => (numbers.find(([x, y]) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) || [])[2];
    const listed = marks('entry').sort((a, b) => a.y - b.y).map((b, n) => [b.id.replace(' in the list', ''), n + 1]);
    assert.deepStrictEqual(marks('entry').map(numberIn), listed.map(([, n]) => n), `${what}: the list counts up from 1`);
    const marked = [...marks('mark'), ...marks('band mark')].map((b) => [b.id, numberIn(b)]);
    assert.deepStrictEqual(marked.sort(([, a], [, b]) => a - b), listed, `${what}: each mark has its entry's number`);
    assert.strictEqual(svg.includes('data-band='), inBand.length > 0, `${what}: a band only when a setting picks a day`);
    if (!inBand.length) continue;
    const band = bandOf(svg, 'round closing date');
    const [bx, by, bw, bh] = band.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/).slice(1).map(Number);
    const inside = (b) => b.x > bx && b.x + b.w < bx + bw && b.y > by && b.y + b.h < by + bh;
    assert.ok(marks('mark').every((b) => b.y + b.h < axisY(svg)) && by > axisY(svg) && marks('band mark').every(inside), `${what}: marks above the axis, the band below it, holding its marks`);
    const texts = [...band.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
    assert.deepStrictEqual([texts, band.match(/<circle/g).length], [bandReads, inBand.length], `${what}: the band's label, then each mark with any repeat note beside it, and no hollow marks`);
  }
});

test('a timeline lists its entries under a heading for each stage, and an entry on no set day opens with a plain lead-in', () => {
  const { svg } = whole(samples.certificateExpiry, expiryInStages, samples.outcomeResult);
  const groups = [];
  for (const [, what, value] of svg.matchAll(/data-(stage|entry)="([^"]*)"/g)) {
    if (what === 'stage') groups.push([value, []]);
    else groups[groups.length - 1][1].push(value);
  }
  assert.deepStrictEqual(groups, [
    ['Before the certificate expires', ['record-certificate', 'remind']],
    ['After the certificate expires', ['mark-expired', 'lose-role', 'expiry-letter', 'clear-minibus', 'log-expiry']],
  ]);
  assert.strictEqual(entryDay(svg, 'record-certificate'), 'At any time:');
});

test('a timeline draws its day axis with the anchor marked, even when a setting picks every day', () => {
  const rows = [
    [samples.certificateExpiry, 'certificate expiry date'],
    [closing, 'round closing date'],
    [everyDayBySetting, 'round closing date'],
  ];
  const axes = ([w]) => [...whole(w, w.diagram, samples.outcomeResult).svg.matchAll(/<line data-(axis|anchor)="([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepStrictEqual(rows.map(axes), rows.map(([, anchor]) => [`axis ${anchor}`, `anchor ${anchor}`]));
});

const LAYER_ROWS = { person: 'The person does', seen: 'They see', behind: 'Behind the scenes', support: 'Other systems' };

test("a service blueprint's columns are its choice's stages, and each step sits with its words in its stage's column and its layer's row, under the line of visibility when hidden", () => {
  const w = samples.registration;
  const { geometry, svg } = whole(w, w.diagram, samples.outcomeResult);
  const columns = geometry.boxes.filter((b) => b.kind === 'column');
  assert.deepStrictEqual(columns.map((c) => c.id), w.diagram.stages.map((s) => s.id));
  const columnOf = (box) => columns.find((c) => box.x >= c.x && box.x + box.w <= c.x + c.w).id;
  const stageOfStep = (id) => w.diagram.stages.find((s) => s.steps.includes(id)).id;
  const boxes = geometry.boxes.filter((b) => b.kind !== 'column');
  assert.deepStrictEqual(boxes.map((b) => [b.id, columnOf(b)]).sort(), w.steps.map((s) => [s.id, stageOfStep(s.id)]).sort());
  const rows = [...svg.matchAll(/<text font-size="([\d.]+)"[^>]*text-anchor="end"><tspan x="[^"]*" y="([\d.]+)">([^<]*)</g)].map(([, size, y, text]) => ({ top: y - size, text }));
  const rowOf = (box) => rows.filter((r) => r.top <= box.y).pop().text;
  const wordsOf = (id) => svgText(svg.match(new RegExp(`<g data-step="${id}">([\\s\\S]*?)</g>`))[1]);
  assert.deepStrictEqual(boxes.map((b) => [b.id, rowOf(b), wordsOf(b.id)]).sort(), w.steps.map((s) => [s.id, LAYER_ROWS[s.layer], `${s.actor} ${s.type === 'decision' ? '? ' : ''}${s.description}`]).sort());
  const line = Number(svg.match(/<line[^>]*data-visibility[^>]*y1="([\d.]+)"/)[1]);
  const below = (b) => b.y > line;
  assert.deepStrictEqual(boxes.filter(below).map((b) => b.id).sort(), w.steps.filter((s) => ['behind', 'support'].includes(s.layer)).map((s) => s.id).sort());
});

test('a status card lists what moves the subject to each next status, grouped by that status, then what makes it stay', () => {
  const { svg } = whole(samples.bid, samples.bid.diagram, samples.outcomeResult);
  const card = svg.match(/<g data-status="Not submitted">[\s\S]*?<\/text>([\s\S]*?)<\/g>/)[1];
  assert.strictEqual([...card.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]).join(' '), [
    'Starts here when',
    '• The applicant starts a bid for a grant in an open round on the Larkfield website.',
    'Moves to Received when',
    '• The applicant submits the complete bid before the closing date and time, and gets a confirmation.',
    'Moves to Declined when',
    '• The round is cancelled, and every bid in it is declined as cancelled.',
    '• Larkfield declines a withdrawn bid that the applicant did not submit again, as withdrawn by the applicant.',
    'Stays here for good when',
    '• The applicant never submitted the bid, and it stays not submitted.',
  ].join(' '));
});

const svgText = (markup) => [...markup.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]).join(' ');
const entryDay = (svg, step) => svgText(svg.match(new RegExp(`<g data-entry="${step}">[\\s\\S]*?<text[^>]*data-day[^>]*>([\\s\\S]*?)</text>`))[1]);

test('a timeline entry opens with its day in words', () => {
  const day = (when, settings) => {
    const w = { ...flow('reminder', [['remind', 'action', 'A reminder goes out'], ['done', 'outcome', 'Done', 'outcome.ok']], [['remind', 'done']]), settings };
    w.steps[0].when = when;
    return entryDay(whole(w, { kind: 'timeline', layout: 'top_down', main_route: ['remind', 'done'] }).svg, 'remind');
  };
  const anchor = 'certificate expiry date';
  const rows = [
    [{ anchor, offset_days: -28, repeat_days: 7, repeat_until_days: -7 }, '28 days before the certificate expiry date, then every 7 days until 7 days before'],
    [{ anchor, offset_days: -1 }, '1 day before the certificate expiry date'],
    [{ anchor, offset_days: 0 }, 'On the certificate expiry date'],
    [{ anchor, offset_days: 1 }, '1 day after the certificate expiry date'],
    [{ anchor, offset_days: 30, repeat_days: 1 }, '30 days after the certificate expiry date, then every day'],
    [{ anchor, offset_days: -3, repeat_days: 1, repeat_until_days: 0 }, '3 days before the certificate expiry date, then every day until the certificate expiry date'],
    [{ anchor, offset_days: 1, repeat_days: 14, repeat_until_days: 29 }, '1 day after the certificate expiry date, then every 14 days until 29 days after'],
    [{ anchor: 'round closing date', setting: 'question-days' }, 'On a day a setting picks, counted from the round closing date'],
    [{ anchor: 'round closing date', setting: 'question-days' }, 'On the day the setting “Last day for questions” picks, counted from the round closing date',
      [{ id: 'question-days', name: 'Last day for questions', kind: 'value', set_by: 'tender', question: 'How many days before closing do questions stop?', values: [{ id: 'any', name: 'Any number of days', answer: 'It varies' }] }]],
  ];
  assert.deepStrictEqual(rows.map(([when, , settings]) => day(when, settings)), rows.map(([, words]) => words));
});

const words = (markup) => markup.replace(/<tspan x=/g, ' <tspan x=').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const taggedParts = (svg) => [...svg.matchAll(/<g data-(step|link)="([^"]+)"[^>]*>((?:(?!<\/g>)[\s\S])*)<\/g>/g)]
  .filter(([, , , inner]) => inner.includes(' data-tag="'))
  .map(([, what, id, inner]) => `${what} ${id.replace(/&gt;/g, '>')}: ${words(inner.match(/<text[\s\S]*?<\/text>/)[0])}`).sort();

test('the full diagram tags each step only some setups take, joins alternatives with "or", and tags a link only when its tag differs from both its steps', () => {
  const c = samples.guidanceBySettings;
  const APPROVER = '[Approval on] [Committee]';
  const OFFICER = '[Approval off] or [No committee]';
  const tagged = [
    `step approve: ${APPROVER} Does the approver approve the guidance answers?`,
    `step officer-publish: ${OFFICER} The officer publishes the guidance answers.`,
    `step covering-published: ${OFFICER} Is the covering answer already published?`,
    `step notify-approver: ${APPROVER} Larkfield emails the chosen approver that guidance answers await approval.`,
    `step notify-declined: ${APPROVER} Larkfield emails the officer who asked that the approval was declined, with the approver's reasons.`,
    `step request-approval: ${APPROVER} The officer asks a guidance approver to approve the answers.`,
  ];
  const remind = '[Reminder] Larkfield emails the officer a reminder that the round has unanswered questions.';
  const untaggedReminder = { ...c, steps: c.steps.map((s) => (s.id === 'remind-officer' ? { ...s, only_when: undefined } : s)) };
  const rows = [
    ['a swimlane', c, c.diagram, [...tagged, `step remind-officer: ${remind}`]],
    ['a flowchart', c, { ...c.diagram, kind: 'flowchart' }, [...tagged, `step remind-officer: ${remind}`]],
    ['a swimlane whose reminder step carries no condition of its own', untaggedReminder, c.diagram, [
      ...tagged,
      'link alert-officer->remind-officer: [Reminder] The set number of days after closing, the round still has an unanswered question',
      'link remind-officer->closing-passed: [Reminder]',
    ].sort()],
  ];
  for (const [what, w, diagram, expected] of rows) {
    const [full] = draw(w, diagram, { outcomeResult: samples.outcomeResult }).diagrams;
    assert.deepStrictEqual(taggedParts(full.svg), expected.sort(), what);
  }
});

test('a flowchart, a lane diagram, a sequence, a timeline, and a service blueprint mark each step for the page to find, with its setting condition', () => {
  const marked = (svg) => [...svg.matchAll(/<g data-step="([^"]+)"( data-only-when="[^"]*")?/g)].map(([, id, when]) => `${id}${when ? ' when' : ''}`).sort();
  const rows = [
    [dispatch, { kind: 'flowchart', layout: 'top_down', main_route: ['raise'] }],
    [dispatch, { kind: 'sequence', main_route: ['raise', 'approve', 'release', 'by-email', 'sent'] }],
    [samples.invoice, samples.invoice.diagram],
    [{ ...samples.certificateExpiry, settings: dispatch.settings, steps: samples.certificateExpiry.steps.map((s) => (s.id === 'remind' ? { ...s, only_when: { approval: 'on' } } : s)) }, samples.certificateExpiry.diagram],
    [samples.registration, samples.registration.diagram],
  ];
  for (const [w, diagram] of rows) {
    const [full] = draw(w, diagram, { outcomeResult: samples.outcomeResult }).diagrams;
    assert.deepStrictEqual(marked(full.svg), w.steps.map((s) => `${s.id}${s.only_when ? ' when' : ''}`).sort(), `${w.id} as a ${diagram.kind}`);
  }
});

test('a workflow with settings draws once per distinct route, marked with the answers it stands for', () => {
  const stages = [{ id: 'request', name: 'Request', steps: ['raise'] }, { id: 'approval', name: 'Approval', steps: ['approve'] }, { id: 'send', name: 'Send', steps: ['release', 'by-email', 'by-post'] }];
  const title = (svg) => svg.match(/<title [^>]*>([^<]*)<\/title>/)[1];
  const stubs = (svg) => words(svg).match(/(?:Continues in|Back to|From) stage \d+/g) || [];
  const shown = (d) => (d.skipped ? 'skipped' : `${title(d.svg)}: ${[...d.geometry.boxes.filter((b) => b.kind !== 'stub').map((b) => b.id).sort(), ...stubs(d.svg).sort()].join(', ')}`);
  const each = (answers) => answers && answers.map((a) => Object.values(a).join(' '));
  const rows = [
    ['a whole flowchart', { kind: 'flowchart', layout: 'top_down', main_route: ['raise', 'release', 'by-email', 'sent'] }, [
      ['whole', undefined, undefined, undefined, 'dispatch: approve, by-email, by-post, raise, release, sent'],
      ['route', undefined, 1, ['on email'], 'dispatch: approve, by-email, raise, release, sent'],
      ['route', undefined, 2, ['on post'], 'dispatch: approve, by-post, raise, release, sent'],
      ['route', undefined, 3, ['off email'], 'dispatch: by-email, raise, release, sent'],
      ['route', undefined, 4, ['off post'], 'dispatch: by-post, raise, release, sent'],
    ]],
    ['a flowchart in stages, whose approval stage a route skips', { kind: 'flowchart', layout: 'top_down', stages }, [
      ['overview', undefined, undefined, undefined, 'dispatch: the stages: sent, stage:approval, stage:request, stage:send'],
      ['stage', 'request', undefined, undefined, 'dispatch, stage 1: Request: raise, Continues in stage 2, Continues in stage 3'],
      ['stage', 'approval', undefined, undefined, 'dispatch, stage 2: Approval: approve, Continues in stage 3, From stage 1'],
      ['stage', 'send', undefined, undefined, 'dispatch, stage 3: Send: by-email, by-post, release, sent, From stage 1, From stage 2'],
      ['route', 'request', 1, ['on email', 'on post'], 'dispatch, stage 1: Request: raise, Continues in stage 2'],
      ['route', 'request', 2, ['off email', 'off post'], 'dispatch, stage 1: Request: raise, Continues in stage 3'],
      ['route', 'approval', 1, ['on email', 'on post'], 'dispatch, stage 2: Approval: approve, Continues in stage 3, From stage 1'],
      ['route', 'approval', 2, ['off email', 'off post'], 'skipped'],
      ['route', 'send', 1, ['on email'], 'dispatch, stage 3: Send: by-email, release, sent, From stage 2'],
      ['route', 'send', 2, ['on post'], 'dispatch, stage 3: Send: by-post, release, sent, From stage 2'],
      ['route', 'send', 3, ['off email'], 'dispatch, stage 3: Send: by-email, release, sent, From stage 1'],
      ['route', 'send', 4, ['off post'], 'dispatch, stage 3: Send: by-post, release, sent, From stage 1'],
    ]],
  ];
  for (const [what, diagram, expected] of rows) {
    const { diagrams } = draw(dispatch, diagram, { outcomeResult });
    assert.deepStrictEqual(diagrams.map((d) => [d.role, d.stage, d.route, each(d.answers), shown(d)]), expected, what);
  }
});

test('a lane diagram with settings splits by stage, then draws each stage once per distinct route it takes', () => {
  const w = samples.guidanceBySettings;
  const { diagrams } = draw(w, { ...w.diagram, stages: samples.STAGES[w.id] }, { outcomeResult: samples.outcomeResult });
  const each = (answers) => answers.map((a) => Object.values(a).join(' '));
  assert.deepStrictEqual(diagrams.map((d) => [d.role, d.stage, d.route, d.answers && each(d.answers)]), [
    ['overview', undefined, undefined, undefined],
    ['stage', 'ask', undefined, undefined],
    ['stage', 'answer', undefined, undefined],
    ['stage', 'publish', undefined, undefined],
    ['route', 'ask', 1, ['required has-committee on', 'required no-committee on', 'not-required has-committee on', 'not-required no-committee on']],
    ['route', 'ask', 2, ['required has-committee off', 'required no-committee off', 'not-required has-committee off', 'not-required no-committee off']],
    ['route', 'answer', 1, ['required has-committee on', 'required has-committee off']],
    ['route', 'answer', 2, ['required no-committee on', 'not-required has-committee on', 'not-required no-committee on', 'required no-committee off', 'not-required has-committee off', 'not-required no-committee off']],
  ]);
  const steps = (d) => d.geometry.boxes.filter((b) => b.kind !== 'stub').map((b) => b.id).sort();
  assert.deepStrictEqual(diagrams.filter((d) => d.role === 'route').map(steps), [
    ['alert-officer', 'ask', 'closing-passed', 'questions-closed', 'questions-open', 'record-question', 'remind-officer'],
    ['alert-officer', 'ask', 'questions-closed', 'questions-open', 'record-question'],
    ['answer-or-link', 'approve', 'closing-passed', 'link-question', 'notify-approver', 'notify-declined', 'request-approval', 'write-answer'],
    ['answer-or-link', 'closing-passed', 'covering-published', 'link-question', 'officer-publish', 'write-answer'],
  ]);
});

test('the fingerprint follows the shape of a workflow and ignores its wording', () => {
  const base = { ...claim, diagram: { stages: [{ id: 'send', name: 'Send in the claim', steps: ['submit', 'complete', 'correct'] }, { id: 'review', name: 'Review the claim', steps: ['review'] }] } };
  const changed = (fn) => {
    const w = JSON.parse(JSON.stringify(base));
    fn(w);
    return draw(w, w.diagram).fingerprint !== draw(base, base.diagram).fingerprint;
  };
  const rows = [
    ['reword a step', (w) => void (w.steps[0].description = 'The claimant sends in the claim'), false],
    ['reword a condition', (w) => void (w.transitions[1].condition = 'All there'), false],
    ['name what a link carries', (w) => void (w.transitions[0].carries = 'The claim form'), false],
    ['rename the workflow', (w) => void (w.name = 'Claim expenses'), false],
    ['reorder the steps', (w) => void w.steps.reverse(), false],
    ['reorder the links', (w) => void w.transitions.reverse(), false],
    ['start at another step', (w) => void (w.entry_steps = ['review']), true],
    ['add a step', (w) => void w.steps.push({ id: 'escalate', type: 'action', description: 'Escalate' }), true],
    ['add a link', (w) => void w.transitions.push({ from: 'review', to: 'correct', condition: 'Ask for more' }), true],
    ['add an actor', (w) => void (w.actors = ['reviewer']), true],
    ['give a step an actor', (w) => void (w.steps[3].actor = 'reviewer'), true],
    ['change a step type', (w) => void (w.steps[2].type = 'wait'), true],
    ['give a step a status', (w) => void (w.steps[0].status = 'Submitted'), true],
    ['give a link an if_status', (w) => void (w.transitions[1].if_status = 'Submitted'), true],
    ['give a step a day', (w) => void (w.steps[0].when = { anchor: 'claim date', offset_days: 0 }), true],
    ['give a step a layer', (w) => void (w.steps[0].layer = 'person'), true],
    ['add a setting no step names', (w) => void (w.settings = [setting('approval', ['on', 'off'])]), false],
    ['give a step a setting condition', (w) => void (w.steps[2].only_when = { approval: 'on' }), true],
    ['give a link a setting condition', (w) => void (w.transitions[1].only_when = [{ approval: 'on' }, { region: 'north' }]), true],
    ['rename a stage', (w) => void (w.diagram.stages[0].name = 'Claim'), false],
    ['move a step to another stage', (w) => void w.diagram.stages[1].steps.push(w.diagram.stages[0].steps.pop()), true],
  ];
  assert.deepStrictEqual(rows.map(([what, fn]) => [what, changed(fn)]), rows.map(([what, , want]) => [what, want]));
});

test('each drawing names the kind it draws, and a chosen kind whose steps do not fit it draws, and is named, as a flowchart', () => {
  const withoutDays = { ...samples.certificateExpiry, steps: samples.certificateExpiry.steps.map(({ when, ...s }) => s) };
  const rows = [
    ['no choice', order, undefined, 'flowchart'],
    ['a flowchart in stages, with a drawing per route', dispatch, { kind: 'flowchart', layout: 'top_down', stages: [{ id: 'raise', name: 'Raise', steps: ['raise', 'approve'] }, { id: 'send', name: 'Send', steps: ['release', 'by-email', 'by-post'] }] }, 'flowchart'],
    ['a state machine with no step status', order, { ...choice(order, 'top_down'), kind: 'state_machine' }, 'flowchart'],
    ['a timeline with no step on a set day', withoutDays, withoutDays.diagram, 'flowchart'],
    ['a state machine', samples.bid, samples.bid.diagram, 'state_machine'],
    ['a timeline', samples.certificateExpiry, samples.certificateExpiry.diagram, 'timeline'],
    ['a service blueprint', samples.registration, samples.registration.diagram, 'service_blueprint'],
    ['a swimlane in stages, with a drawing per route', samples.guidanceBySettings, { ...samples.guidanceBySettings.diagram, stages: samples.STAGES[samples.guidanceBySettings.id] }, 'swimlane'],
    ['a process in stages', samples.paperCapture, { ...samples.paperCapture.diagram, stages: samples.STAGES[samples.paperCapture.id] }, 'process'],
    ['a whole sequence', samples.guidance, samples.guidance.diagram, 'sequence'],
    ['a sequence split into stages', openedByApplicants, openedByApplicants.diagram, 'sequence'],
  ];
  for (const [what, w, diagram, kind] of rows) {
    const { diagrams } = draw(w, diagram, { outcomeResult: samples.outcomeResult });
    assert.deepStrictEqual([...new Set(diagrams.map((d) => d.kind))], [kind], what);
  }
});

test('given where each stage opens, an overview links each stage, a stage diagram links each box for another stage to that stage, and the fingerprint stays as it is', () => {
  const words = (svg) => svg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const links = (svg) => [...svg.matchAll(/<a href="([^"]*)">([\s\S]*?)<\/a>/g)].map(([, to, inside]) => [to, words(inside)]);
  const stageHref = (id) => `#open-${id}&`;
  const queriedLinks = draw(queried, staged(queried), { outcomeResult, stageHref }).diagrams.map((d) => [d.role, d.stage, links(d.svg)]);
  assert.deepStrictEqual(queriedLinks, [
    ['overview', undefined, [['#open-send&amp;', 'Stage 1: Send in the claim'], ['#open-review&amp;', 'Stage 2: Review the claim']]],
    ['stage', 'send', [['#open-review&amp;', 'Continues in stage 2: Review the claim'], ['#open-review&amp;', 'From stage 2: Review the claim']]],
    ['stage', 'review', [['#open-send&amp;', 'From stage 1: Send in the claim'], ['#open-send&amp;', 'Back to stage 1: Send in the claim']]],
  ]);
  const rows = [
    ['a swimlane', samples.invoice, { ...samples.invoice.diagram, stages: samples.STAGES[samples.invoice.id] }],
    ['a process', samples.paperCapture, { ...samples.paperCapture.diagram, stages: samples.STAGES[samples.paperCapture.id] }],
    ['a sequence', openedByApplicants, openedByApplicants.diagram],
  ];
  for (const [what, w, diagram] of rows) {
    const { diagrams, fingerprint } = draw(w, diagram, { outcomeResult: samples.outcomeResult, stageHref });
    assert.strictEqual(fingerprint, draw(w, diagram, { outcomeResult: samples.outcomeResult }).fingerprint, what);
    for (const d of diagrams) {
      const shown = d.geometry.boxes.filter((b) => (d.role === 'overview' ? b.kind === 'band' : b.kind === 'stub'));
      const named = links(d.svg).map(([to, inside]) => {
        const [, number] = inside.match(/stage (\d+):/i);
        const stage = diagram.stages[number - 1];
        return [to === `#open-${stage.id}&amp;`, inside.includes(`stage ${number}: ${stage.name}`) || inside.includes(`Stage ${number}: ${stage.name}`)];
      });
      assert.deepStrictEqual(named, shown.map(() => [true, true]), `${what}: ${d.role} ${d.stage || ''}`);
    }
  }
});

const part = (type, name, uses = {}) => ({ id: `component.${name}`, type, name, uses: Object.entries(uses).map(([to, how]) => ({ to: `component.${to}`, how })) });
const drawn = ({ boxes, links }) => [boxes.map((b) => `${b.kind} ${b.id.replace('component.', '')}`).sort(), links.map((l) => `${l.from}>${l.to}`.replace(/component\./g, '')).sort()];
const PORTAL = [
  part('app', 'portal', { orders: 'Submits an order', suppliers: 'Registers a supplier', 'sign-in': 'Checks who is signing in' }),
  part('service', 'orders', { 'order-store': 'Keeps each order', suppliers: 'Asks whether the supplier may trade' }),
  part('service', 'suppliers', { orders: 'Stops the open orders of a suspended supplier' }),
  part('job', 'expiry', { 'order-store': 'Finds and closes stale drafts' }),
  part('service', 'sign-in'),
  part('store', 'order-store'),
];
const GROWN = [
  ...PORTAL,
  part('app', 'admin', { suppliers: 'Approves and suspends suppliers', orders: 'Approves a large order', 'sign-in': 'Checks who is signing in' }),
  part('service', 'clock'),
  part('store', 'reports'),
  part('external', 'bank', { orders: 'Reports each payment' }),
];
const hub = (count) => [part('service', 'hub', Object.fromEntries(Array.from({ length: count }, (_, i) => [`store-${i}`, `Keeps the records of team number ${i}`]))), ...Array.from({ length: count }, (_, i) => part('store', `store-${i}`))];

test('the parts of a product draw in one picture within 9 boxes and 12 links, else in one picture for each app, service, and job that has links, with no overlap and no link left out', () => {
  const tight = [...PORTAL, part('app', 'admin', { suppliers: 'Approves suppliers', orders: 'Approves orders', 'sign-in': 'Checks who signs in' }), part('external', 'bank', { orders: 'Reports each payment' }), part('store', 'reports', { orders: 'Reads the orders' })];
  const pastLinks = tight.map((p) => (p.name === 'expiry' ? part('job', 'expiry', { 'order-store': 'Finds and closes stale drafts', orders: 'Cancels each stale order' }) : p));
  const whole = (parts) => [['whole', ...drawn({ boxes: parts.map((p) => ({ id: p.id, kind: p.type })), links: parts.flatMap((p) => p.uses.map((u) => ({ from: p.id, to: u.to }))) })]];
  const rows = [
    ['six parts, one of them unlinked to the job and two that use each other', PORTAL, whole(PORTAL)],
    ['nine parts with twelve links', tight, whole(tight)],
    ['nine parts with thirteen links', pastLinks, [
      ['component.portal', ['app portal', 'service orders', 'service sign-in', 'service suppliers'], ['portal>orders', 'portal>sign-in', 'portal>suppliers']],
      ['component.admin', ['app admin', 'service orders', 'service sign-in', 'service suppliers'], ['admin>orders', 'admin>sign-in', 'admin>suppliers']],
      ['component.orders', ['app admin', 'app portal', 'external bank', 'job expiry', 'service orders', 'service suppliers', 'store order-store', 'store reports'], ['admin>orders', 'bank>orders', 'expiry>orders', 'orders>order-store', 'orders>suppliers', 'portal>orders', 'reports>orders', 'suppliers>orders']],
      ['component.suppliers', ['app admin', 'app portal', 'service orders', 'service suppliers'], ['admin>suppliers', 'orders>suppliers', 'portal>suppliers', 'suppliers>orders']],
      ['component.sign-in', ['app admin', 'app portal', 'service sign-in'], ['admin>sign-in', 'portal>sign-in']],
      ['component.expiry', ['job expiry', 'service orders', 'store order-store'], ['expiry>order-store', 'expiry>orders']],
    ]],
    ['ten parts', GROWN, [
      ['component.portal', ['app portal', 'service orders', 'service sign-in', 'service suppliers'], ['portal>orders', 'portal>sign-in', 'portal>suppliers']],
      ['component.admin', ['app admin', 'service orders', 'service sign-in', 'service suppliers'], ['admin>orders', 'admin>sign-in', 'admin>suppliers']],
      ['component.orders', ['app admin', 'app portal', 'external bank', 'service orders', 'service suppliers', 'store order-store'], ['admin>orders', 'bank>orders', 'orders>order-store', 'orders>suppliers', 'portal>orders', 'suppliers>orders']],
      ['component.suppliers', ['app admin', 'app portal', 'service orders', 'service suppliers'], ['admin>suppliers', 'orders>suppliers', 'portal>suppliers', 'suppliers>orders']],
      ['component.sign-in', ['app admin', 'app portal', 'service sign-in'], ['admin>sign-in', 'portal>sign-in']],
      ['component.expiry', ['job expiry', 'store order-store'], ['expiry>order-store']],
    ]],
    ['a service with more stores than one picture holds', hub(11), [['component.hub', ['service hub', ...hub(11).slice(1).map((p) => `store ${p.name}`)].sort(), hub(11).slice(1).map((p) => `hub>${p.name}`).sort()]]],
    ['a link to a part that is not drawn, such as a removed one', [part('app', 'portal', { gone: 'Asked for prices', orders: 'Submits an order' }), part('service', 'orders')], [['whole', ['app portal', 'service orders'], ['portal>orders']]]],
    ['parts with no links', [part('app', 'portal'), part('store', 'reports')], []],
    ['no parts', [], []],
  ];
  for (const [what, parts, expected] of rows) {
    const { diagrams } = drawParts(parts);
    assert.deepStrictEqual(diagrams.map((d) => [d.part || d.role, ...drawn(d.geometry)]), expected, what);
    for (const d of diagrams) assert.deepStrictEqual(faults(d, 'down'), [], `${what}: ${d.part || d.role}`);
  }
});

test('each box in a picture of the parts names its type and links to its entry, and each link says what the part uses the other for', () => {
  const { diagrams: [{ svg }] } = drawParts([part('app', 'Supplier desk', { orders: 'Submits an order' }), part('store', 'orders')], { href: (id) => `#${id}` });
  assert.deepStrictEqual([...svg.matchAll(/<a href="([^"]+)">(.*?)<\/a>/g)].map(([, to, shape]) => [to, ...[...shape.matchAll(/>([^<>]+)</g)].map(([, words]) => words)]), [
    ['#component.Supplier desk', 'Supplier desk', 'App'],
    ['#component.orders', 'orders', 'Data store'],
  ]);
  assert.match(svg, /<tspan[^>]*>Submits an order<\/tspan>/);
});

test('the main route\'s fingerprint changes when an area on the route is removed, even one that no handover touches, and not when an area off the route is', () => {
  const work = { ...samples.purchasing.work, areas: [...samples.purchasing.work.areas, { id: 'domain.quiet', name: 'Quiet' }] };
  const fingerprint = (gone) => mainRoute.fingerprint({ work: { ...work, areas: work.areas.filter((a) => a.id !== gone) }, route: ['domain.quiet', 'domain.requisitions', 'domain.purchasing'] });
  assert.notStrictEqual(fingerprint('domain.quiet'), fingerprint());
  assert.strictEqual(fingerprint('domain.archive'), fingerprint());
});

const pictureOf = (areas, links = [], { people = 2, systems = 2 } = {}) => {
  const tasks = areas.flatMap(([area, n]) => Array.from({ length: n }, (_, i) => ({ id: `${area}.${i + 1}`, name: `Task ${i + 1} of ${area}`, summary: 'Staff do it.', area, group: '', who: ['staff'], start: 'Staff choose it', good: ['Done'], bad: 1, rules: 1 })));
  const some = (n, kind) => Array.from({ length: n }, (_, i) => ({ id: `${kind}-${i + 1}`, who: `${kind} ${i + 1}`, name: `${kind} ${i + 1}`, summary: '', areas: [areas[i % areas.length][0]] }));
  const view = {
    name: 'Demo', summary: '', people: some(people, 'person'), systems: some(systems, 'system'), tasks,
    areas: areas.map(([id]) => ({ id, name: id, summary: `The work of ${id}.`, tint: 'yellow', tasks: tasks.filter((t) => t.area === id) })),
    links: links.map(([from, to]) => ({ from, to, passes: true, main: false, carries: ['Order'] })),
  };
  return zoomPicture(view, { areaHref: (id) => `areas/${id}.html`, taskHref: (id) => `tasks/${id}.html` }).geometry;
};
const within = (outer) => (r) => r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w + 0.01 && r.y + r.h <= outer.y + outer.h + 0.01;
const runsThrough = (pts, r) => pts.slice(1).some((q, i) => Array.from({ length: 101 }, (_, n) => n / 100)
  .some((u) => { const [x, y] = [pts[i].x + (q.x - pts[i].x) * u, pts[i].y + (q.y - pts[i].y) * u]; return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h; }));

test('the front picture keeps every area, person, and outside system apart, every task inside its area, and draws every arrow of an area clear of the tasks it does not join', () => {
  const chain = (area, n) => Array.from({ length: n - 1 }, (_, i) => [`${area}.${i + 1}`, `${area}.${i + 2}`]);
  const many = Array.from({ length: 24 }, (_, i) => [`area${i + 1}`, 3]);
  for (const [what, areas, links, around] of [
    ['one area with one task', [['orders', 1]]],
    ['an area with no task', [['orders', 2], ['stock', 0]]],
    ['one area with 60 tasks that stand alone', [['orders', 60]]],
    ['one task handing over to two areas across a full grid', [['orders', 22], ['stock', 1], ['payments', 1]], [['stock.1', 'orders.1'], ['orders.1', 'stock.1'], ['orders.1', 'payments.1']]],
    ['tasks in a line', [['orders', 5]], chain('orders', 5)],
    ['nine tasks in a line, with a link that skips to the last', [['orders', 9]], [...chain('orders', 9), ['orders.6', 'orders.9']]],
    ['a link that skips a task, and one that goes back', [['orders', 4]], [...chain('orders', 4), ['orders.1', 'orders.4'], ['orders.4', 'orders.1']]],
    ['one task that leads to four others', [['orders', 5]], [2, 3, 4, 5].map((n) => ['orders.1', `orders.${n}`])],
    ['work that arrives from and goes on to other areas', [['orders', 4], ['stock', 2], ['payments', 6]], [['stock.1', 'orders.1'], ['orders.1', 'orders.2'], ['orders.2', 'payments.1'], ['orders.2', 'payments.2'], ['payments.1', 'orders.3']]],
    ['24 areas in a ring, with 12 people and 15 outside systems', many, many.map(([id], i) => [`${id}.1`, `${many[(i + 1) % 24][0]}.2`]), { people: 12, systems: 15 }],
  ]) {
    const { size, frame, areas: drawn, people, systems, insides, between } = pictureOf(areas, links, around);
    const labels = between.map((edge) => edge.label).filter(Boolean);
    assert.deepStrictEqual(overlaps({ boxes: [...drawn, ...labels], texts: [], links: [] }), [], what);
    for (const edge of between) {
      assert.ok(!drawn.some((a) => a.id !== edge.from && a.id !== edge.to && runsThrough(edge.pts, a)), what);
    }
    assert.deepStrictEqual(drawn.map((a) => a.id), areas.map(([id]) => id), what);
    assert.deepStrictEqual(overlaps({ boxes: [...drawn, ...people, ...systems], texts: [], links: [] }), [], what);
    assert.ok(drawn.every(within(frame)) && [frame, ...people, ...systems].every(within({ x: 0, y: 0, ...size })), what);
    for (const { id, cards, gates, arrows } of insides) {
      assert.strictEqual(cards.length, areas.find(([a]) => a === id)[1], `${what}: ${id}`);
      assert.deepStrictEqual(overlaps({ boxes: [...cards, ...gates], texts: [], links: [] }), [], `${what}: ${id}`);
      assert.ok([...cards, ...gates].every(within({ x: 0, y: 0, ...INSIDE })), `${what}: ${id}`);
      const joined = (links || []).filter((l) => l.some((t) => t.startsWith(`${id}.`))).map(([from, to]) => `${from}->${to}`);
      assert.deepStrictEqual(arrows.map((a) => `${a.from}->${a.to}`).sort(), joined.sort(), `${what}: ${id}`);
      const crossed = arrows.flatMap((a) => [...cards, ...gates].filter((c) => c.id !== a.from && c.id !== a.to && runsThrough(a.pts, c)).map((c) => `${a.from}->${a.to} through ${c.id}`));
      assert.deepStrictEqual(crossed, [], `${what}: ${id}`);
    }
  }
});
