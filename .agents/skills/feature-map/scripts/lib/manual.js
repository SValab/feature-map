'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const store = require('./store');
const { arr, stepsById, of, dataOf, kindOf, live, day } = store;
const { Stop } = require('./frontier');
const { filesIn } = require('./action');
const { searchIndex, searchPage, searchForm } = require('./search');
const { draw, choiceOutOfDate, mainRoute, STYLE } = require('./diagram');
const { sentences, plural, andList } = require('./prose');
const { defects } = require('./gaps');
const { stageOf } = require('./split');
const { settingKind, conditionSets, conditionWords, allows, tagsOf, settingsTheDrawingNames } = require('./settings');
const { asSetUp } = require('./setup');
const versions = require('./versions');
const { reportPanel } = require('./report');
const handovers = require('./handovers');
const architecture = require('./architecture');
const home = require('./home');
const { systems } = require('./works-with');

const AT = {
  home: 'index.html',
  css: 'manual.css',
  coverage: 'coverage.html',
  area: (id) => `areas/${id}.html`,
  task: (id) => `tasks/${id}.html`,
  rules: (id) => `rules/${id}.html`,
  messages: (id) => `messages/${id}.html`,
  az: 'a-to-z.html',
  about: 'about.html',
  technical: 'technical.html',
  search: 'search.html',
  script: 'manual.js',
  homeCss: 'home.css',
  homeScript: 'home.js',
};

const NEVER_SHOWN = ['screen'];
const HIDDEN = { reader: [...NEVER_SHOWN, 'intended', 'discrepancy', 'knowledge.limitations', 'recommendation'], developer: NEVER_SHOWN };
const shown = (ctx, field) => !HIDDEN[ctx.copy].includes(field);
const developerCopy = (ctx) => ctx.copy === 'developer';
const readerSafe = (ctx, defect) => developerCopy(ctx) || defect.security === false;
const DEVELOPER_COPY = 'developer-security-problems-do-not-send';

const SET_BY = { setup: 'Set for the whole system', organisation: 'Set by each organisation', tender: 'Follows from the type of tender' };
const PER_ORGANISATION = 'Each organisation sets its own. Whoever looks after the settings can tell you yours.';

const ASSUMED = ['Assumed', 'This is worked out from what is around it, and nobody has checked it yet.'];
const MARKS = {
  code_supported: ['Read from the code', 'Nobody has seen this work in the product yet.'],
  inferred: ASSUMED,
  discovered: ASSUMED,
  unknown: ASSUMED,
  contradicted: ['Not settled', 'What the product does here is in doubt, and the team is looking into it.'],
};
const SEEN_NOTHING = ['code_supported', 'inferred', 'discovered', 'unknown'];
const GROUPS = ['task', 'rule', 'message', 'business area', 'module', 'technical part'];
const GROUP_OF = { feature: 'task', workflow: 'task', rule: 'rule', outcome: 'message', domain: 'business area', capability: 'business area', module: 'module', component: 'technical part' };
const HOW_SURE = 'how-sure';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const firstSentence = (s) => sentences(s)[0] || '';

function href(from, to) {
  const [file, id] = to.split('#');
  const rel = path.posix.relative(path.posix.dirname(from), file) || path.posix.basename(file);
  return id ? `${rel}#${id}` : rel;
}

const notYet = () => '<span class="not-yet">Not yet described</span>';

const heading = (level, id, records, text) => `<h${level} id="${esc(id)}" data-records="${esc(arr(records).join(' '))}">${text}</h${level}>`;

const releaseWords = (ctx) => (ctx.release ? ctx.release.label : ctx.lastRelease ? `Unreleased, after release ${ctx.lastRelease.label}` : 'Unreleased, no release yet');

const saysHowSure = (ctx) => [...ctx.said.values()].some((keys) => keys.size);

function stamp(ctx, at) {
  const commit = ctx.commit ? `Source commit <code>${esc(ctx.commit.slice(0, 7))}</code>` : 'Source commit not known';
  const setup = ctx.setup ? ` · Built for ${esc(ctx.setup.name)}, settings read on ${esc(ctx.setup.readOn)}` : '';
  const sure = saysHowSure(ctx) ? ` · ${link(at, `${AT.home}#${HOW_SURE}`, 'How sure this manual is')}` : '';
  return `<p class="stamp">${esc(releaseWords(ctx))} · ${commit} · Built ${esc(ctx.date)}${setup}${sure}</p>`;
}

const warning = (ctx) => (developerCopy(ctx) ? '\n<p class="warning">Developer copy: it holds security problems. Do not send it outside the team.</p>' : '');

function page(ctx, { title, path: at, body, side = '', records = [], front = false }) {
  const name = esc(ctx.product.name);
  const report = { title: title || ctx.product.name, path: at, records: records.join(' '), release: releaseWords(ctx), commit: ctx.commit || '', built: ctx.date, copy: ctx.copy, ...(ctx.setup ? { setup: ctx.setup.name, read: ctx.setup.readOn } : {}) };
  const find = searchForm('find', href(at, AT.search), 'placeholder="Find a task, rule, or message (press /)" aria-label="Find in the manual"');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title ? `${esc(title)} · ` : ''}${name} manual</title><link rel="stylesheet" href="${href(at, AT.css)}">${front ? `<link rel="stylesheet" href="${href(at, AT.homeCss)}">` : ''}<script src="${href(at, AT.script)}" defer></script>${front ? `<script src="${href(at, AT.homeScript)}" defer></script>` : ''}</head><body>
<header class="masthead"><a class="brand" href="${href(at, AT.home)}">${name}<span>Product manual</span></a>${find}</header>${warning(ctx)}
<div class="layout${side ? '' : ' single'}${front ? ' front' : ''}">${side ? `<nav class="side" aria-label="Manual contents">${side}</nav>` : ''}<main class="column${front ? ' front' : ''}"${front ? ' data-view="words"' : ''}>${body}</main></div>
${reportPanel(Object.entries(report).map(([k, v]) => ` data-${k}="${esc(v)}"`).join(''))}
<footer class="footer">${stamp(ctx, at)}</footer>
</body></html>
`;
}

const listedAsMessage = (o) => o.result === 'failure' || Boolean(o.message);

function contents(map, { setup, developer }) {
  const get = (id) => dataOf(map, id);
  const message = (id) => kindOf(map, id, 'outcome') && listedAsMessage(get(id));
  const reach = new Map();
  const turnedOff = [];
  const leftOut = new Set();
  const rulesOf = (f, flows) => [...new Set([...arr(f.rules), ...flows.flatMap((w) => arr(w.rules))])].filter((id) => kindOf(map, id, 'rule')).map(get).filter(live);
  const endings = (flows) => flows.flatMap((w) => {
    const steps = stepsById(w);
    return arr(w.transitions).map((t) => ({ t, from: steps.get(t.from), to: steps.get(t.to) })).filter(({ to }) => to && message(to.outcome));
  });
  const tasks = of(map, 'feature').filter(live).flatMap((f) => {
    const all = arr(f.workflows).filter((id) => kindOf(map, id, 'workflow')).map(get).filter(live);
    const flows = setup ? all.filter((w) => !asSetUp(setup, w).off) : all;
    if (all.length && !flows.length) {
      turnedOff.push(f);
      [...rulesOf(f, all), ...endings(all).map(({ to }) => get(to.outcome))].forEach((x) => leftOut.add(x));
      return [];
    }
    const rules = rulesOf(f, flows);
    const messages = [];
    for (const { t, from, to } of endings(flows)) {
      if (!reach.has(to.outcome)) reach.set(to.outcome, []);
      reach.get(to.outcome).push({ f, check: from && from.type === 'decision' ? from.description : null, answer: t.condition });
      if (!messages.includes(get(to.outcome))) messages.push(get(to.outcome));
    }
    const c = f.classification || {};
    return [{ f, area: kindOf(map, c.domain, 'domain') ? c.domain : null, cap: kindOf(map, c.capability, 'capability') ? get(c.capability) : null, flows, rules, messages }];
  });
  const kept = (id) => !turnedOff.some((f) => f.id === id);
  const on = (h) => kept(h.from) && kept(h.to);
  const work = handovers.work(map);
  const areas = of(map, 'domain').filter(live).map((d) => {
    const mine = tasks.filter((t) => t.area === d.id);
    const caps = of(map, 'capability').filter((c) => live(c) && c.domain === d.id);
    const groups = caps.map((cap) => ({ cap, tasks: mine.filter((t) => t.cap === cap) })).filter((g) => g.tasks.length);
    const loose = mine.filter((t) => !t.cap || !caps.includes(t.cap));
    if (loose.length) groups.push({ cap: null, tasks: loose });
    const unique = (list) => [...new Set(list)];
    return { d, groups, tasks: mine, rules: unique(mine.flatMap((t) => t.rules)), messages: unique(mine.flatMap((t) => t.messages)), turnedOff: turnedOff.some((f) => (f.classification || {}).domain === d.id) };
  });
  const all = (kind) => of(map, kind).filter(live);
  const modules = all('module').map((m) => {
    const opens = (f) => arr((f.classification || {}).modules).includes(m.id);
    return { m, areas: areas.map((a) => ({ a, count: a.tasks.filter((t) => opens(t.f)).length })).filter((x) => x.count), turnedOff: turnedOff.some(opens) };
  });
  const unreached = {
    tasks: tasks.filter((t) => !t.area).map((t) => t.f),
    rules: all('rule').filter((r) => !leftOut.has(r) && !areas.some((a) => a.rules.includes(r))),
    messages: all('outcome').filter((o) => listedAsMessage(o) && !leftOut.has(o) && !areas.some((a) => a.messages.includes(o))),
  };
  return {
    product: map.manifest.product, tasks, areas, modules, components: developer ? all('component') : [], reach, get, handovers: work.handovers.filter(on), opens: handovers.makesPossible(map).filter(on), flows: all('workflow'), unreached, outcomeResult: (id) => (get(id) || {}).result,
    route: arr((map.manifest.main_route || {}).order), turnedOff,
  };
}

function route(contents, w) {
  const steps = stepsById(w);
  const ids = mainRoute(w, w.diagram, contents.outcomeResult);
  return ids.map((id, i) => {
    const ways = arr(w.transitions).filter((t) => t.from === id && steps.has(t.to));
    const main = ways.find((t) => t.to === ids[i + 1]);
    return { step: steps.get(id), main, branches: ways.filter((t) => t !== main).map((t) => ({ to: steps.get(t.to), condition: t.condition, link: t })) };
  });
}

function stepsHtml(contents, t, w, at, view) {
  const ending = (s) => {
    const o = contents.get(s.outcome);
    return o && listedAsMessage(o) && t.area ? `<a href="${href(at, `${AT.messages(t.area)}#${s.outcome}`)}">${esc(s.description)}</a>` : esc(s.description);
  };
  const tags = tagsOf(w);
  const tag = (groups) => (groups.length ? `<span class="tag">${groups.map((g, k) => `${k ? `<span data-group="${k}">or</span> ` : ''}${g.map((v) => `<span data-tag="${esc(v.key)}" data-group="${k}">[${esc(v.label)}]</span>`).join(' ')}`).join(' ')}</span> ` : '');
  const item = ({ step, main, branches }) => {
    if (step.type === 'outcome') return `<li class="end">${tag(tags.step(step))}${esc(step.description)}</li>`;
    const lead = step.type === 'decision' ? `<strong>Check:</strong> ${tag(tags.step(step))}${esc(step.description)}${main && main.condition ? ` <span class="cond">${tag(tags.link(main))}${esc(main.condition)}: carry on.</span>` : ''}` : `${tag(tags.step(step))}${esc(step.description)}`;
    const ways = branches.map(({ to, condition, link: t }) => `<li><span class="cond">${tag(tags.link(t))}${esc(condition || 'Otherwise')}:</span> ${tag(tags.step(to))}${to.type === 'outcome' ? ending(to) : esc(to.description)}</li>`).join('');
    const values = arr(step.shows).map((id) => printed(w, id, view)).join('');
    return `<li>${lead}${values}${ways ? `<ul class="branches">${ways}</ul>` : ''}</li>`;
  };
  const stages = arr(w.diagram && w.diagram.stages);
  if (!stages.length) return `<ol class="steps">${route(contents, w).map(item).join('')}</ol>`;
  const first = stageOf(stages);
  const runs = [];
  route(contents, w).forEach((r, i) => {
    const last = runs[runs.length - 1];
    const stage = r.step.type === 'outcome' ? last && last.stage : stages[first.get(r.step.id)];
    if (!last || last.stage !== stage) runs.push({ stage, start: i + 1, items: [] });
    runs[runs.length - 1].items.push(item(r));
  });
  return runs.map(({ stage, start, items }) => `${stage ? heading(3, `${w.id}.step-${start}`, [w.id], esc(stage.name)) : ''}<ol class="steps" start="${start}">${items.join('')}</ol>`).join('');
}

const link = (at, to, text) => `<a href="${href(at, to)}">${esc(text)}</a>`;
const card = (at, to, name, rest) => `<a class="card" href="${href(at, to)}"><strong>${esc(name)}</strong>${rest}</a>`;
const HANDOVER_KIT = { esc, link, heading, notYet, AT };
const HOME_KIT = { AT, esc, link, heading, notYet, href };

const PART = /\{([^}]*)\}/g;
const quoted = (message) => `“${esc(message).replace(PART, '<var>$1</var>')}”`;
const ITALICS = '<p>In a message, the words in italics change from case to case, such as a name or a reason.</p>';

const messageLines = (o) => [
  `<p class="said"><strong>What you see:</strong> ${o.message ? quoted(o.message) : o.shown === false ? 'Nothing tells you' : notYet()}</p>`,
  `<p class="said"><strong>What it means:</strong> ${esc(o.summary)}</p>`,
  o.next_step ? `<p class="said"><strong>What to do:</strong> ${esc(o.next_step)}</p>` : o.result === 'failure' ? `<p class="said"><strong>What to do:</strong> ${notYet()}</p>` : '',
];

const mark = (word, note) => `<p class="doubt"><strong>${word}</strong> ${note}</p>`;
const recommend = (ctx, words) => (shown(ctx, 'recommendation') ? `<p class="meta"><strong>Recommendation:</strong> ${words}</p>` : '');

const unattached = (d) => [
  ...arr(d.observations).filter((o) => o && typeof o === 'object' && !o.severity && o.recommendation).map((o) => `${esc(o.statement)} ${esc(o.recommendation)}`),
  ...(d.recommendation && !defects(d).some((x) => x.at === 'discrepancy') ? [esc(d.recommendation)] : []),
];

const unseenParts = (ctx, d) => (ctx.nothingSeen.has(d.id) ? [] : arr(d.not_seen_working).map((part) => part.replace(/\.$/, '')));

const NOTE = 'note:';
const ASSESSED = Object.fromEntries(Object.values(MARKS).map(([word, note]) => [`assessment:${word}`, mark(word, note)]));
const markOf = (key) => ({ key, html: ASSESSED[key] || esc(key.slice(NOTE.length)) });
const isNote = (m) => m.key.startsWith(NOTE);
const agentNotes = (notes) => (notes.length ? `<p class="meta"><strong>Agent notes:</strong> ${notes.map((m) => m.html).join(' ')}</p>` : '');
const markup = (list) => `${list.filter((m) => !isNote(m)).map((m) => m.html).join('')}${agentNotes(list.filter(isNote))}`;

function ownMarks(ctx, d) {
  const k = d.knowledge || {};
  return [
    ...(MARKS[k.assessment] ? [`assessment:${MARKS[k.assessment][0]}`] : []),
    ...(shown(ctx, 'knowledge.limitations') ? arr(k.limitations).map((note) => `${NOTE}${note}`) : []),
  ];
}

function marks(ctx, d) {
  const said = ctx.said.get(GROUP_OF[d.kind]) || new Set();
  return ownMarks(ctx, d).filter((key) => !said.has(key)).map(markOf);
}

function doubt(ctx, d, skip = new Set()) {
  const own = marks(ctx, d).filter((m) => !skip.has(m.key));
  return [
    ...own.filter((m) => !isNote(m)).map((m) => m.html),
    ...unseenParts(ctx, d).filter((part) => !skip.has(part)).map((part) => mark('Not seen working', esc(part))),
    agentNotes(own.filter(isNote)),
    ...unattached(d).map((words) => recommend(ctx, words)),
  ].join('');
}

function sharedMarks(ctx, items, noun) {
  const [first = [], ...rest] = items.map((d) => marks(ctx, d));
  const common = rest.length ? first.filter((m) => rest.every((others) => others.some((x) => x.key === m.key))) : [];
  return { html: common.length ? `<div class="shared"><p class="meta">For every ${noun} below:</p>${markup(common)}</div>` : '', keys: new Set(common.map((m) => m.key)) };
}

const problems = (ctx, d) => defects(d).filter((x) => readerSafe(ctx, x)).map((x) => [
  `<p class="problem"><strong>${x.security ? 'Known security problem' : 'Known problem'}:</strong> ${x.words ? `${esc(x.words)} ` : ''}${x.impact ? esc(x.impact) : notYet()}</p>`,
  x.recommendation ? recommend(ctx, esc(x.recommendation)) : '',
].join('')).join('');

const settings = (d) => arr(d.parameters).filter((p) => p.setting).map((p) => `<p class="setting"><strong>${esc(p.name)}:</strong> ${p.set_by ? SET_BY[p.set_by] : notYet()}</p>`).join('');

const notes = (ctx, d, skip) => `${settings(d)}${problems(ctx, d)}${doubt(ctx, d, skip)}`;

function questionsAndAnswers(ctx, above, items, noun, question, answer) {
  const holders = new Map();
  for (const d of items) for (const part of unseenParts(ctx, d)) if (!above.has(part)) holders.set(part, [...(holders.get(part) || []), d]);
  const shared = [...holders].filter(([, ds]) => ds.length > 1);
  const common = sharedMarks(ctx, items, noun);
  const skip = new Set([...above, ...shared.map(([part]) => part), ...common.keys]);
  const entries = items.map((d) => `<dt>${question(d)}</dt><dd>${answer(d)}${notes(ctx, d, skip)}</dd>`).join('');
  return `${common.html}<dl class="qa">${entries}</dl>${shared.map(([part, ds]) => mark('Not seen working', `${esc(part)} · Applies to: ${ds.map((d) => esc(d.name)).join('; ')}`)).join('')}`;
}

const DIAGRAM_KINDS = {
  flowchart: { label: 'Flowchart', hint: 'Follow the arrows from the start: each box is a step, and at each check the way splits by the answer.' },
  swimlane: { label: 'Swimlane', hint: 'Each column is a person, team, or system, and each step sits in the column of whoever does it. A darker arrow passes the work to another column.' },
  process: { label: 'Process map', hint: 'Each column is a person, team, or system, and each step sits in the column of whoever does it. An arrow into another column names what is handed on.' },
  sequence: { label: 'Sequence', hint: 'Each line down the page is a person or system. Read the rows from top to bottom: an arrow from one line to another is a message between them.' },
  state_machine: { label: 'State machine', hint: 'Each box is a status, and the card under it lists what moves it on to each next status.' },
  timeline: { label: 'Timeline', hint: 'The line counts days before and after a date the business knows, and each numbered mark is a step on its day.' },
  service_blueprint: { label: 'Service blueprint', hint: 'Each column is a stage. Above the line is what the person does and sees, and below it is the work they do not see.' },
};

function figures(contents, w) {
  const stages = arr(w.diagram && w.diagram.stages);
  const anchor = { overview: `${w.id}.stages`, stage: (id) => `${w.id}.stage-${id}` };
  const { diagrams } = draw(w, w.diagram, { outcomeResult: contents.outcomeResult, ...(stages.length ? { stageHref: (id) => `#${anchor.stage(id)}` } : {}) });
  const caption = (d) => {
    const { label, hint } = DIAGRAM_KINDS[d.kind];
    const at = stages.findIndex((st) => st.id === d.stage);
    const where = d.role === 'overview' ? ' The stages. Click a stage to open its diagram.'
      : at >= 0 ? ` Stage ${at + 1} of ${stages.length}: ${esc(stages[at].name)} · <a href="#${esc(anchor.overview)}">All stages</a>` : '';
    return `<figcaption class="drawing-kind"><span class="kind-tag" title="${esc(hint)}">${label}</span>${where}</figcaption>`;
  };
  const routes = diagrams.filter((d) => d.role === 'route');
  const routeFigure = (d) => {
    const marks = `data-route="${d.route}"${d.stage ? ` data-stage="${esc(d.stage)}"` : ''} data-answers="${esc(JSON.stringify(d.answers))}" hidden`;
    return d.skipped ? `<p class="route-skips" ${marks}>With these settings, this stage is skipped.</p>` : `<figure class="diagram route" ${marks}>${caption(d)}${d.svg}</figure>`;
  };
  const needs = entryConditions(w);
  const whole = (svg) => (needs ? svg.replace(/^<svg /, `<svg data-only-when="${esc(JSON.stringify(needs))}" `) : svg);
  const figure = (d) => {
    if (d.role === 'overview') return `<figure class="diagram" id="${esc(anchor.overview)}">${caption(d)}${whole(d.svg)}</figure>`;
    const opens = d.role === 'stage' ? `<span class="diagram-anchor" id="${esc(anchor.stage(d.stage))}"></span>` : '';
    return `${opens}<figure class="diagram">${caption(d)}${whole(d.svg)}</figure>${routes.filter((r) => r.stage === d.stage).map(routeFigure).join('')}`;
  };
  return diagrams.filter((d) => d.role !== 'route').map(figure).join('');
}

const effect = (v) => (v.effect ? esc(v.effect) : notYet());

function settingsPanel(ctx, w, view, first, level) {
  if (!arr(w.settings).length) return '';
  const { settled = {}, defaults = {}, missing = [] } = view || {};
  const startsThisWay = (s, v) => {
    const types = Object.entries(defaults[s.id] || {}).filter(([, id]) => id === v.id).map(([type]) => esc(type));
    return types.length ? ` A new ${types.join(' or ')} starts this way.` : '';
  };
  const values = (s) => (arr(s.values).length ? `<ul>${s.values.map((v) => `<li><strong>${esc(v.name)}:</strong> ${effect(v)}${startsThisWay(s, v)}</li>`).join('')}</ul>` : '');
  const fact = (v) => `<p><strong>${esc(v.name)}:</strong> ${effect(v)}</p>`;
  const about = (s) => {
    if (settingKind(s) !== 'choice') return `<p>${ctx.setup ? `Shown below, as ${esc(ctx.setup.name)} has it set.` : PER_ORGANISATION}</p>`;
    return s.id in settled ? fact(s.values.find((v) => v.id === settled[s.id])) : `${s.question ? `<p>${esc(s.question)}</p>` : ''}${values(s)}`;
  };
  const setting = (s) => `<dt>${esc(s.name)} <span class="setby">${SET_BY[s.set_by]}</span></dt><dd>${about(s)}</dd>`;
  const lead = !ctx.setup
    ? '<p>This task does not run the same way everywhere. It depends on the settings below, and whoever looks after them can tell you how yours are set.</p>'
    : first ? `<p>This page shows the task as ${esc(ctx.setup.name)} runs it, with the settings read on ${esc(ctx.setup.readOn)}. Other setups may work differently.</p>` : '';
  const unread = missing.length ? `${heading(level + 1, `${w.id}.not-yet-described`, [w.id], notYet())}<p>These settings were not read for ${esc(ctx.setup.name)}, so this page shows every way they can go.</p><ul>${missing.map((s) => `<li>${esc(s.name)}</li>`).join('')}</ul>` : '';
  return `${heading(level, `${w.id}.settings`, [w.id], 'Settings that change this task')}${lead}${onlySomeSetups(w, view)}<dl class="settings">${w.settings.map(setting).join('')}</dl>${unread}`;
}

const emptyWords = (s) => (s.when_empty ? esc(s.when_empty) : notYet());
const rows = (s, list) => (list.length ? `<ul class="rows">${list.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : emptyWords(s));
const valueHtml = (s, value) => (value === undefined ? notYet() : typeof value === 'string' ? (value.trim() ? esc(value) : emptyWords(s)) : Array.isArray(value) ? rows(s, value)
  : `<dl class="rows">${Object.entries(value).map(([type, list]) => `<dt>${esc(type)}</dt><dd>${rows(s, list)}</dd>`).join('')}</dl>`);

function printed(w, id, view, where = '') {
  const s = arr(w.settings).find((x) => x.id === id);
  return s ? `<div class="printed${where}"><strong>${esc(s.name)}:</strong> ${view ? valueHtml(s, view.printed[id]) : PER_ORGANISATION}</div>` : '';
}

function underTheDrawing(w, view) {
  if (!view) return '';
  const shown = new Set(arr(w.steps).flatMap((s) => arr(s.shows)));
  return arr(w.settings).filter((s) => settingKind(s) !== 'choice' && !shown.has(s.id)).map((s) => printed(w, s.id, view, ' under-drawing')).join('');
}

const askedAs = (s) => s.question || s.name;
const answeredAs = (v) => v.answer || v.name;

function answersIn(w, onlyWhen, words) {
  const settings = new Map(arr(w.settings).map((s) => [s.id, s]));
  return conditionWords(onlyWhen, ([id, value]) => {
    const s = settings.get(id) || {};
    const v = arr(s.values).find((x) => x.id === value) || {};
    return words(`“${askedAs(s) || id}”`, `“${answeredAs(v) || value}”`);
  });
}

const ruledOutReason = (w, appliesWhen) => `Does not apply with your answers: only asked when ${answersIn(w, appliesWhen, (question, answer) => `the answer to ${question} is ${answer}`)}.`;

function entryConditions(flow) {
  const steps = stepsById(flow);
  const starts = arr(flow.entry_steps).map((id) => steps.get(id));
  return starts.length && starts.every((s) => s && s.only_when) ? starts.flatMap((s) => conditionSets(s.only_when)) : null;
}

function onlySomeSetups(w, view) {
  const { flow = w, settled = {} } = view || {};
  const needs = entryConditions(flow);
  if (!needs) return '';
  const open = needs.filter((set) => allows(set, settled))
    .map((set) => Object.fromEntries(Object.entries(set).filter(([id]) => !(id in settled))));
  if (open.some((set) => !Object.keys(set).length)) return '';
  return `<p>Only setups that ${esc(answersIn(w, open, (question, answer) => `answer ${answer} to ${question}`))} have this task.</p>`;
}

function questions(w, { settled = {}, defaults = {}, flow = w } = {}) {
  const drawn = settingsTheDrawingNames(flow);
  const asked = arr(w.settings).filter((s) => settingKind(s) === 'choice' && arr(s.values).length && drawn.has(s.id) && !(s.id in settled) && allows(s.applies_when, settled));
  if (!asked.length) return '';
  const choice = (s, value, words, checked) => `<label><input type="radio" name="${esc(`${w.id}:${s.id}`)}" value="${esc(value)}"${checked ? ' checked' : ''}> ${esc(words)}</label>`;
  const preset = (s) => {
    const starts = new Set(Object.values(defaults[s.id] || {}));
    return starts.size === 1 ? [...starts][0] : '';
  };
  const question = (s) => [
    `<fieldset class="question" data-setting="${esc(s.id)}"${s.applies_when ? ` data-applies-when="${esc(JSON.stringify(s.applies_when))}"` : ''}><legend>${esc(askedAs(s))}</legend>`,
    choice(s, '', 'Not sure', !preset(s)),
    ...s.values.map((v) => choice(s, v.id, answeredAs(v), v.id === preset(s))),
    s.applies_when ? `<p class="ruled-out" hidden>${esc(ruledOutReason(w, s.applies_when))}</p>` : '',
    '</fieldset>',
  ].join('');
  return `<form class="questions"><p>Answer what you know, and the diagram narrows to your route.</p>${asked.map(question).join('')}</form>`;
}

const grouped = (a) => a.groups.some((g) => g.cap && g.tasks.length > 1);

function taskPage(ctx, contents, t) {
  const at = AT.task(t.f.id);
  const area = t.area && contents.get(t.area);
  const place = contents.areas.find((a) => a.d.id === t.area);
  const cap = place && grouped(place) && (place.groups.find((g) => g.tasks.includes(t)) || {}).cap;
  const crumbs = cap ? `<p class="crumbs">${link(at, `${AT.area(area.id)}#${cap.id}`, cap.name)}</p>` : '';
  const firstSet = t.flows.find((w) => arr(w.settings).length);
  const many = t.flows.length > 1;
  const above = (n) => new Set([t.f, ...t.flows].slice(0, n).flatMap((d) => unseenParts(ctx, d)));
  const top = above(t.flows.length + 1);
  const titleMarks = marks(ctx, t.f).map((m) => m.key);
  const flow = (w, i) => {
    const view = ctx.setup ? asSetUp(ctx.setup, w) : null;
    const drawn = view ? view.flow : w;
    const howItGoes = heading(2, w.id, [w.id], `How it goes${many ? `: ${esc(w.name)}` : ''}`);
    return `${howItGoes}${questions(w, view || {})}${figures(contents, drawn)}${underTheDrawing(drawn, view)}${stepsHtml(contents, t, drawn, at, view)}${notes(ctx, w, new Set([...above(i + 1), ...titleMarks]))}${settingsPanel(ctx, w, view, w === firstSet, many ? 3 : 2)}`;
  };
  const flows = t.flows.length
    ? t.flows.map(flow).join('\n')
    : `${heading(2, 'how-it-goes', [t.f.id], 'How it goes')}<p>${notYet()}</p>`;
  const rules = t.rules.length ? `${heading(2, 'rules', t.rules.map((r) => r.id), 'Rules this task follows')}${questionsAndAnswers(ctx, top, t.rules, 'rule', (r) => (area ? link(at, `${AT.rules(area.id)}#${r.id}`, r.name) : esc(r.name)), (r) => esc(r.statement))}` : '';
  const fails = t.messages.length ? `${heading(2, 'messages', t.messages.map((o) => o.id), 'Messages you may see')}${questionsAndAnswers(ctx, top, t.messages, 'message', (o) => (area ? link(at, `${AT.messages(area.id)}#${o.id}`, o.name) : esc(o.name)), (o) => messageLines(o).join(''))}` : '';
  const known = problems(ctx, t.f);
  const knownPart = known ? `${heading(2, 'known-problems', [t.f.id], 'Known problems')}${known}` : '';
  const who = arr(t.f.actors).length ? `<p class="meta">Who: ${esc(t.f.actors.map((a) => a.replace(/_/g, ' ')).join(', '))}</p>` : '';
  const handoverSections = handovers.taskSections(HANDOVER_KIT, at, contents, t);
  return { title: t.f.name, path: at, area: t.area, records: [t.f.id], body: `${home.zoomStrip(HOME_KIT, contents, at, t.area, t)}${crumbs}<h1>${esc(t.f.name)}</h1>\n<p class="lead">${esc(t.f.summary)}</p>${who}${doubt(ctx, t.f)}\n${handoverSections.before}${flows}\n${handoverSections.next}${rules}\n${fails}\n${knownPart}` };
}

function areaPage(ctx, contents, a) {
  const at = AT.area(a.d.id);
  const cards = (tasks) => `<div class="cards">${tasks.map((t) => card(at, AT.task(t.f.id), t.f.name, `<span>${esc(firstSentence(t.f.summary))}</span>`)).join('')}</div>`;
  const common = sharedMarks(ctx, a.groups.map((g) => g.cap).filter(Boolean), 'entry');
  const groups = grouped(a) ? common.html + a.groups.map(({ cap, tasks }) => [
    cap ? heading(2, cap.id, [cap.id], esc(cap.name)) : heading(2, 'other-tasks', tasks.map((t) => t.f.id), 'Other tasks'),
    cap && cap.summary ? `<p>${esc(cap.summary)}</p>` : '',
    cap ? notes(ctx, cap, common.keys) : '',
    cards(tasks),
  ].join('')).join('\n') : a.tasks.length ? `${heading(2, 'tasks', a.tasks.map((t) => t.f.id), 'Tasks')}${cards(a.groups.flatMap((g) => g.tasks))}` : '';
  const count = (n, one) => `<span class="count">${plural(n, one)}</span>`;
  const lookups = `${heading(2, 'rules-and-messages', [a.d.id], 'Rules and messages')}<div class="cards">${card(at, AT.rules(a.d.id), 'Rules', count(a.rules.length, 'rule'))}${card(at, AT.messages(a.d.id), 'Messages and problems', count(a.messages.length, 'message'))}</div>`;
  return { title: a.d.name, path: at, area: a.d.id, records: [a.d.id], body: `${home.zoomStrip(HOME_KIT, contents, at, a.d.id)}<h1>${esc(a.d.name)}</h1>\n<p class="lead">${esc(a.d.summary)}</p>${notes(ctx, a.d)}\n${groups || `<p>${notYet()}</p>`}${handovers.areaSections(HANDOVER_KIT, at, contents, a)}\n${lookups}` };
}

const ENFORCED = {
  reader: { server: 'The system checks this.', both: 'The system checks this.' },
  developer: {
    server: 'The system checks this.',
    display: 'The screen shows this, and the system does not check it.',
    both: 'The screen shows this, and the system checks it.',
  },
};

function rulesPage(ctx, contents, a) {
  const at = AT.rules(a.d.id);
  const users = (r) => a.tasks.filter((t) => t.rules.includes(r));
  const enforced = ENFORCED[ctx.copy];
  const common = sharedMarks(ctx, a.rules, 'rule');
  const rules = a.rules.map((r) => [
    `<section class="entry">${heading(2, r.id, [r.id], esc(r.name))}<p>${esc(r.statement)}</p>`,
    enforced[r.enforcement] ? `<p class="meta">${enforced[r.enforcement]}</p>` : '',
    settings(r),
    arr(r.exceptions).length ? `<p><strong>Except:</strong></p><ul>${r.exceptions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '',
    shown(ctx, 'intended') && r.intended && r.intended.statement ? `<p><strong>Intended:</strong> ${esc(r.intended.statement)}</p>` : '',
    shown(ctx, 'discrepancy') && r.discrepancy && r.discrepancy.description ? `<p><strong>Discrepancy:</strong> ${esc(r.discrepancy.description)}</p>` : '',
    problems(ctx, r),
    doubt(ctx, r, common.keys),
    `<p><strong>Applies to:</strong> ${users(r).map((t) => link(at, AT.task(t.f.id), t.f.name)).join(', ')}</p></section>`,
  ].join('')).join('\n');
  return { title: `Rules in ${a.d.name}`, path: at, area: a.d.id, records: [a.d.id], body: `<p class="crumbs">${link(at, AT.area(a.d.id), a.d.name)}</p><h1>Rules in ${esc(a.d.name)}</h1>\n<p class="lead">What the product allows and refuses, and why.</p>\n${common.html}${rules || '<p>No rules are recorded in this area.</p>'}` };
}

function messagesPage(ctx, contents, a) {
  const at = AT.messages(a.d.id);
  const when = (o) => arr(contents.reach.get(o.id)).filter((x) => a.tasks.some((t) => t.f === x.f)).map((x) => `<li>${link(at, AT.task(x.f.id), x.f.name)}${x.check ? `: at “${esc(x.check)}”, the answer is “${esc(x.answer || 'otherwise')}”` : ''}</li>`).join('');
  const common = sharedMarks(ctx, a.messages, 'message');
  const entries = a.messages.map((o) => {
    const [see, means, todo] = messageLines(o);
    return `<section class="entry">${heading(2, o.id, [o.id], esc(o.name))}${see}${means}${todo}<p><strong>When it happens:</strong></p><ul>${when(o)}</ul>${notes(ctx, o, common.keys)}</section>`;
  }).join('\n');
  const italics = a.messages.some((o) => (o.message || '').search(PART) >= 0) ? `${ITALICS}\n` : '';
  return { title: `Messages and problems in ${a.d.name}`, path: at, area: a.d.id, records: [a.d.id], body: `<p class="crumbs">${link(at, AT.area(a.d.id), a.d.name)}</p><h1>Messages and problems in ${esc(a.d.name)}</h1>\n<p class="lead">Each message and problem a person can meet here, what it means, and what to do next.</p>\n${italics}${common.html}${entries || '<p>No messages are recorded in this area.</p>'}` };
}

function coveragePage(ctx, contents) {
  const at = AT.coverage;
  const named = (w) => {
    const t = contents.tasks.find((x) => x.flows.includes(w));
    return t ? link(at, AT.task(t.f.id), w.name) : esc(w.name);
  };
  const part = (id, records, title, lead, items) => `<section>${heading(2, id, records.map((r) => r.id), title)}<p>${lead}</p>${items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : '<p>None.</p>'}</section>`;
  const notChosen = contents.flows.filter((w) => !w.diagram);
  const outOfDate = contents.flows.filter(choiceOutOfDate);
  const { tasks, rules, messages } = contents.unreached;
  const noParts = !contents.components.length;
  return { title: 'What this manual does not show yet', path: at, body: [
    `<p class="crumbs">${link(at, AT.home, 'Start')}</p><h1>What this manual does not show yet</h1>`,
    '<p class="lead">For the people who keep the manual up to date: what an agent still has to choose or connect before every page draws and links as it should.</p>',
    part('not-chosen', notChosen, 'Diagram kind not chosen', 'These workflows draw as a top-down flowchart until an agent chooses how to draw them.', notChosen.map(named)),
    part('out-of-date', outOfDate, 'Diagram choice out of date', 'These workflows changed shape since their diagram was chosen.', outOfDate.map(named)),
    part('unreached', [...tasks, ...rules, ...messages], 'Not reached from any area', 'No area page links to these. A task needs a business area; a rule, a task that applies it; a message, a workflow that ends in it.', [
      ...tasks.map((f) => `Task: ${link(at, AT.task(f.id), f.name)}`),
      ...rules.map((r) => `Rule: ${esc(r.name)}`),
      ...messages.map((o) => `Message: ${esc(o.name)}`),
    ]),
    part('parts-not-described', noParts ? [contents.product] : [], 'Parts not described', 'The page on how the product is built stays empty until an agent records the apps, services, jobs, data stores, and outside systems that the code shows.', noParts ? [link(at, AT.technical, architecture.TITLE.technical)] : []),
  ].join('\n') };
}

function howSure(ctx) {
  const holders = (key) => GROUPS.filter((g) => ctx.said.get(g).has(key));
  const said = [...new Set(GROUPS.flatMap((g) => [...ctx.said.get(g)]))].map(markOf);
  const entry = (m) => `${markup([m])}<p class="meta">This holds for every ${andList(holders(m.key))} in this manual.</p>`;
  return said.length ? `${heading(2, HOW_SURE, [ctx.product.id], 'How sure this manual is')}${[...said.filter((m) => !isNote(m)), ...said.filter(isNote)].map(entry).join('')}` : '';
}

function homePage(ctx, contents) {
  const at = AT.home;
  const off = contents.turnedOff.length ? `${heading(2, 'not-part-of-this-setup', contents.turnedOff.map((f) => f.id), 'Not part of this setup')}<p>${esc(ctx.setup.name)} does not use these tasks.</p><ul>${contents.turnedOff.map((f) => `<li>${esc(f.name)}</li>`).join('')}</ul>` : '';
  const find = searchForm('bigfind', AT.search, 'id="find-home" placeholder="For example: approve a supplier, or paste the message"', { label: '<label for="find-home">What do you want to do, or what message did you see?</label>' });
  const more = [link(at, AT.az, 'All tasks, A to Z'), link(at, AT.about, ABOUT), link(at, versions.AT.index, 'Versions'), ...(developerCopy(ctx) ? [link(at, AT.technical, architecture.TITLE.technical), link(at, AT.coverage, 'What this manual does not show yet')] : [])];
  return home.homePage(HOME_KIT, ctx, contents, {
    hero: `<section class="hero"><h1>${esc(contents.product.name)}</h1>\n<p class="lead">${esc(contents.product.summary)}</p>\n${find}</section>`,
    notes: `${howSure(ctx)}${off}\n<p class="meta">${more.join(' · ')}</p>`,
  });
}

const ABOUT = 'About this product';
const WHAT_IT_HOLDS = { value: 'A value the task shows.', list: 'A list of rows the task shows.' };

function setupValue(ctx, s, flows) {
  const [first, ...rest] = flows.map((w) => {
    const view = asSetUp(ctx.setup, w);
    return s.id in view.settled ? view.settled[s.id] : view.printed[s.id];
  });
  if (first === undefined || rest.some((v) => JSON.stringify(v) !== JSON.stringify(first))) return '';
  return settingKind(s) === 'choice' ? esc(s.values.find((v) => v.id === first).name) : valueHtml(s, first);
}

function settingRows(ctx, contents, at) {
  const bySetting = new Map();
  for (const t of contents.tasks) {
    for (const w of t.flows) {
      for (const s of arr(w.settings)) {
        const row = bySetting.get(s.id) || bySetting.set(s.id, { s, flows: [], tasks: [] }).get(s.id);
        if (!row.flows.includes(w)) row.flows.push(w);
        if (!row.tasks.includes(t)) row.tasks.push(t);
      }
    }
  }
  const ofFlows = [...bySetting.values()].map(({ s, flows, tasks }) => ({
    name: s.name,
    setBy: s.set_by,
    decides: settingKind(s) !== 'choice' ? WHAT_IT_HOLDS[settingKind(s)] : s.question ? esc(s.question) : notYet(),
    ways: arr(s.values).map((v) => v.name),
    setTo: ctx.setup ? setupValue(ctx, s, flows) : '',
    ids: flows.map((w) => w.id),
    to: tasks.map((t) => link(at, AT.task(t.f.id), t.f.name)),
  }));
  const ruleAt = (r) => {
    const area = contents.areas.find((a) => a.rules.includes(r));
    return area ? link(at, `${AT.rules(area.d.id)}#${r.id}`, r.name) : esc(r.name);
  };
  const ofRules = [...new Set(contents.tasks.flatMap((t) => t.rules))].flatMap((r) => arr(r.parameters).filter((p) => p.setting).map((p) => ({
    name: p.name, setBy: p.set_by, decides: 'A value this rule uses.', ways: [], setTo: '', ids: [r.id], to: [ruleAt(r)],
  })));
  return [...ofFlows, ...ofRules].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

function settingsYouCanChange(ctx, contents, at) {
  const rows = settingRows(ctx, contents, at);
  const row = (r) => `<dt>${esc(r.name)} <span class="setby">${r.setBy ? SET_BY[r.setBy] : notYet()}</span></dt><dd><p>${r.decides}</p>`
    + `${r.ways.length ? `<p><strong>Ways it can be set:</strong> ${r.ways.map(esc).join('; ')}</p>` : ''}`
    + `${r.setTo ? `<div class="printed"><strong>As ${esc(ctx.setup.name)} has it set:</strong> ${r.setTo}</div>` : ''}`
    + `<p><strong>Applies to:</strong> ${r.to.join(', ')}</p></dd>`;
  const ids = [...new Set(rows.flatMap((r) => r.ids))];
  return `${heading(2, 'settings-you-can-change', ids.length ? ids : [contents.product.id], 'Settings you can change')}${rows.length ? `<dl class="settings">${rows.map(row).join('')}</dl>` : `<p>${notYet()}</p>`}`;
}

const items = (list) => (arr(list).length ? `<ul>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p>${notYet()}</p>`);

function aboutPage(ctx, contents) {
  const at = AT.about;
  const p = contents.product;
  const filled = (words) => (String(words || '').trim() ? esc(words) : notYet());
  const part = (id, title, html) => `${heading(2, id, [p.id], title)}${html}`;
  const noTask = (turnedOff) => `<p>${turnedOff ? `${esc(ctx.setup.name)} uses no task here.` : notYet()}</p>`;
  const placeOfUse = ({ m, areas, turnedOff }) => `<section class="entry">${heading(3, m.id, [m.id], esc(m.name))}<p>${m.summary ? esc(m.summary) : notYet()}</p>${doubt(ctx, m)}${areas.length ? `<p><strong>Leads to:</strong> ${areas.map(({ a, count }) => `${link(at, AT.area(a.d.id), a.d.name)} (${plural(count, 'task')})`).join(', ')}</p>` : noTask(turnedOff)}</section>`;
  return {
    title: `About ${p.name}`,
    path: at,
    records: [p.id],
    body: [
      `<h1>About ${esc(p.name)}</h1>`,
      `<p class="lead">${filled(p.summary)}</p>`,
      part('who-it-is-for', 'Who it is for', `<p>${filled(p.audience)}</p>`),
      part('what-sets-it-apart', 'What sets it apart', items(p.strengths)),
      `${heading(2, 'where-people-use-it', contents.modules.length ? contents.modules.map((x) => x.m.id) : [p.id], 'Where people use it')}${contents.modules.map(placeOfUse).join('\n') || `<p>${notYet()}</p>`}`,
      part('what-it-works-with', 'What it works with', items(systems(p).map((s) => `${s.name}${s.summary ? `: ${s.summary}` : ''}`))),
      settingsYouCanChange(ctx, contents, at),
    ].join('\n'),
  };
}

function azPage(ctx, contents) {
  const at = AT.az;
  const letter = (t) => t.f.name.charAt(0).toUpperCase();
  const tasks = [...contents.tasks].sort((a, b) => a.f.name.localeCompare(b.f.name, 'en'));
  const letters = [...new Set(tasks.map(letter))];
  const groups = letters.map((l) => {
    const mine = tasks.filter((t) => letter(t) === l);
    return `${heading(2, `letter-${l}`, mine.map((t) => t.f.id), esc(l))}<ul class="az-list">${mine.map((t) => `<li>${link(at, AT.task(t.f.id), t.f.name)}${t.area ? ` <span class="meta">· ${esc(contents.get(t.area).name)}</span>` : ''}</li>`).join('')}</ul>`;
  });
  return { title: 'All tasks, A to Z', path: at, body: `<h1>All tasks, A to Z</h1>\n<nav class="az" aria-label="Jump to a letter">${letters.map((l) => `<a href="#letter-${esc(l)}">${esc(l)}</a>`).join('')}</nav>\n${groups.join('\n')}` };
}

function sideList(ctx, contents, p) {
  const at = p.path;
  const to = (target, text) => (target === at ? `<a href="${href(at, target)}" aria-current="page">${esc(text)}</a>` : link(at, target, text));
  const areas = contents.areas.map((a) => {
    const open = a.d.id !== p.area ? '' : [
      `<ul>${a.groups.flatMap((g) => g.tasks).map((t) => `<li>${to(AT.task(t.f.id), t.f.name)}</li>`).join('')}</ul>`,
      `<ul class="lookups"><li>${to(AT.rules(a.d.id), 'Rules')}</li><li>${to(AT.messages(a.d.id), 'Messages and problems')}</li></ul>`,
    ].join('');
    return `<li>${to(AT.area(a.d.id), a.d.name)} <span class="count">${a.tasks.length}</span>${open}</li>`;
  });
  const technical = developerCopy(ctx) ? ` · ${to(AT.technical, architecture.TITLE.technical)}` : '';
  return `<p>${to(AT.home, 'Start')} · ${to(AT.az, 'All tasks, A to Z')}${technical} · ${to(AT.about, ABOUT)}</p><h2>Business areas</h2><ul class="areas">${areas.join('')}</ul>`;
}

const CSS = `:root{color-scheme:light;--paper:#f3eee4;--surface:#faf7f1;--ink:#1f1e1b;--soft:#6d685f;--rule:#dcd4c6;--line:#2a2824;--link:#3b6a24;--green:#cfe7a6;--yellow:#f5dd93;--lilac:#ddd2f6;--peach:#f7d2b3;--sky:#c4dcf2;--rose:#f3c4c9;--grid:rgba(60,52,40,.06);--warn:#8d4f14;
--hard:0 2px 0 var(--line);--hard-lift:3px 3px 0 var(--line);--radius:12px;
--page:72rem;--side:17rem;--gap:3rem;--edge:1.5rem;
--mono:"JetBrains Mono","Cascadia Mono","Cascadia Code","SF Mono",Menlo,Consolas,ui-monospace,monospace;--sans:var(--mono);--display:var(--mono);--serif:var(--mono);
--find:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' fill='none' stroke='%231f1e1b' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='8' cy='8' r='5.5'/%3E%3Cpath d='m12.5 12.5 4 4'/%3E%3C/svg%3E")}
*{box-sizing:border-box}html{background:var(--paper);color:var(--ink);-webkit-font-smoothing:antialiased}
body{margin:0;font:15.5px/1.75 var(--mono)}::selection{background:var(--green);color:#1f1e1b}
a{color:var(--link);text-decoration-thickness:1.5px;text-decoration-color:color-mix(in srgb,var(--link) 40%,transparent);text-underline-offset:.22em;transition:color .15s,text-decoration-color .15s}a:hover{text-decoration-color:currentColor}a:focus-visible{outline:2px solid var(--line);outline-offset:3px;border-radius:4px}
code{font:.9em var(--mono);padding:.05rem .4rem;border:1px solid var(--rule);border-radius:5px;background:var(--surface)}
.masthead{position:sticky;top:0;z-index:2;min-height:3.2rem;display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.6rem var(--edge);background:var(--paper);color:var(--ink);border-bottom:1.5px solid var(--rule)}
.brand{display:inline-flex;align-items:center;gap:.6rem;color:var(--ink);text-decoration:none;font:700 15px var(--mono);letter-spacing:-.02em;white-space:nowrap}.brand:hover{color:var(--ink)}
.brand::before{content:"";flex:none;width:1.1rem;height:1.1rem;border:1.5px solid #1f1e1b;border-radius:4px;background:var(--yellow);box-shadow:0 2px 0 #1f1e1b}
.brand span{font-size:13px;letter-spacing:-.02em;font-weight:700;color:#1f1e1b;background:var(--green);padding:0 .35rem;border-radius:3px}
.layout{display:grid;grid-template-columns:var(--side) minmax(0,1fr);gap:var(--gap);max-width:var(--page);margin:0 auto;padding:2.2rem var(--edge) 4rem}.layout.single{grid-template-columns:minmax(0,1fr);max-width:46rem}
.side{font:14px/1.45 var(--mono);position:sticky;top:4rem;align-self:start;max-height:calc(100vh - 5rem);overflow:auto;scrollbar-width:thin;scrollbar-color:var(--rule) transparent;padding:0 .4rem 1rem 0}
.column{max-width:42rem}.single .column{margin-inline:auto}
h1{font:800 2.2rem/1.15 var(--mono);letter-spacing:-.02em;margin:.2rem 0 .9rem;text-wrap:balance}
h2{font:700 1.2rem/1.35 var(--mono);letter-spacing:-.01em;margin:2.6rem 0 .7rem;text-wrap:balance}h3{font:700 1rem/1.35 var(--mono);margin:1.6rem 0 .4rem}
.column h2[id],.column h3[id]{scroll-margin-top:4.5rem}
.lead{font-size:1.02rem;line-height:1.7;color:var(--soft)}.meta,.crumbs,.stamp{font:13.5px/1.6 var(--mono);color:var(--soft)}
.crumbs a{color:var(--ink);text-decoration:none}.crumbs a:hover{text-decoration:underline}
.not-yet{color:var(--warn);font-style:italic}
.doubt{font:13.5px/1.6 var(--mono);color:var(--soft)}.doubt strong{display:inline-block;margin-right:.5rem;padding:0 .6rem;border:1.5px solid #1f1e1b;border-radius:999px;background:var(--yellow);box-shadow:0 1.5px 0 #1f1e1b;color:#1f1e1b;font-weight:700;font-size:12.5px}
#how-sure~.doubt{margin:1.1rem 0 0;padding-left:11rem;color:var(--ink)}#how-sure~.doubt strong{float:left;margin-left:-11rem;max-width:10.4rem}#how-sure~.doubt+.meta{margin:.1rem 0 0;padding:0 0 1rem 11rem;border-bottom:1.5px dashed var(--rule)}
@media (max-width:40rem){#how-sure~.doubt,#how-sure~.doubt+.meta{padding-left:0}#how-sure~.doubt strong{float:none;margin:0 .5rem .3rem 0}}
.shared{margin:1.2rem 0;padding:.6rem 1rem;border:1.5px solid color-mix(in srgb,var(--lilac) 60%,#8a78c4);border-radius:var(--radius);background:color-mix(in srgb,var(--lilac) 45%,var(--surface))}.shared p{margin:.3rem 0}
.printed{font:14px/1.6 var(--mono);margin:.4rem 0;padding:.45rem .75rem;border:1.5px solid #1f1e1b;border-radius:8px;background:var(--green);color:#1f1e1b}.rows{margin:.2rem 0;padding-left:1.2rem}dl.rows dt{font-weight:700;margin-top:.3rem}dl.rows dd{margin:0}
.problem{padding:.7rem 1rem;border:1.5px solid color-mix(in srgb,var(--peach) 50%,#b5662a);border-radius:var(--radius);background:color-mix(in srgb,var(--peach) 55%,var(--surface));color:var(--ink)}.setting{font:13.5px/1.6 var(--mono)}
.warning{margin:0;font:700 13.5px/1.6 var(--mono);color:#1f1e1b;background:var(--peach);border-bottom:1.5px solid #1f1e1b;padding:.45rem var(--edge)}
.diagram{margin:1.4rem 0;overflow-x:auto;background:repeating-linear-gradient(30deg,transparent 0 21px,var(--grid) 21px 22px),repeating-linear-gradient(-30deg,transparent 0 21px,var(--grid) 21px 22px),var(--surface);border:1.5px solid var(--rule);border-radius:16px}.side~.column .diagram{width:max-content;min-width:100%;max-width:calc(100vw - 2 * var(--edge))}.side~.column .diagram{translate:min(0px, 100vw - max(0px, (100vw - var(--page)) / 2) - 2 * var(--edge) - var(--side) - var(--gap) - 100%)}.diagram svg{display:block;font-family:${STYLE.font}}.diagram figcaption{padding:.65rem 1rem;font:13px/1.6 var(--mono);color:var(--soft);background:var(--surface);border-top:1.5px solid var(--rule)}
.diagram .faded{opacity:.15}.dropped{display:none}
.diagram figcaption.drawing-kind{contain:inline-size;border-top:0;border-bottom:1.5px solid var(--rule)}.kind-tag{display:inline-block;margin-right:.6rem;padding:0 .65rem;border:1.5px solid #1f1e1b;border-radius:999px;background:var(--green);box-shadow:0 1.5px 0 #1f1e1b;font:700 12px/1.7 var(--mono);color:#1f1e1b;cursor:help}
.diagram-anchor{display:block}.diagram-anchor,.diagram[id]{scroll-margin-top:4.5rem}
.diagram svg a{cursor:pointer}.diagram svg a :is(rect,polygon){transition:stroke-width .15s}.diagram svg a:is(:hover,:focus-visible) :is(rect,polygon){stroke:#1f1e1b;stroke-width:2.5}
.questions{font:14px/1.6 var(--mono);margin:1.2rem 0;padding:.5rem 1.2rem 1.1rem;background:var(--surface);border:1.5px solid var(--rule);border-radius:16px}.question{border:0;padding:0;margin:.9rem 0 0}.question legend{font-weight:700;padding:0}
.question label{display:inline-flex;align-items:center;gap:.45rem;margin:.45rem .45rem 0 0;padding:.2rem .85rem .2rem .6rem;border:1.5px solid var(--rule);border-radius:8px;background:var(--paper);cursor:pointer;transition:border-color .15s,box-shadow .15s,transform .15s}.question label:hover{border-color:var(--ink)}
.question label:has(input:checked){border-color:#1f1e1b;background:var(--green);color:#1f1e1b;font-weight:700;box-shadow:0 2px 0 #1f1e1b}.question input{accent-color:#3b6a24;margin:0}
.question[disabled]{color:var(--soft)}.question[disabled] label{display:none}.ruled-out{margin:.2rem 0;font-size:13px}
.steps{list-style:none;padding-left:0;margin:1.2rem 0}.steps>li{position:relative;padding-left:3rem;margin:0;padding-bottom:1rem}
.steps>li::before{content:counter(list-item);position:absolute;left:0;top:.05rem;width:1.85rem;height:1.85rem;display:grid;place-items:center;border:1.5px solid var(--ink);border-radius:50%;font:700 12.5px/1 var(--mono);color:var(--ink);background:var(--surface);box-shadow:0 0 0 4px var(--paper)}
.steps>li:not(:last-child)::after{content:"";position:absolute;left:calc(.925rem - 1px);top:2.2rem;bottom:.2rem;width:2px;background:var(--rule)}
.steps .end{font-weight:700}.steps>li.end::before{content:"✓";color:#1f1e1b;background:var(--green);border-color:#1f1e1b;box-shadow:0 0 0 4px var(--paper),0 2px 0 4px var(--paper)}
.branches{list-style:none;padding-left:.2rem;margin:.35rem 0;font-size:.93rem}.branches li{margin:.15rem 0}.branches li::before{content:"↳ ";color:var(--soft)}
.cond{font-family:var(--mono);font-size:.9em;color:var(--soft)}
.tag{font:700 .9em var(--mono);color:${STYLE.color.tag}}.setby{display:inline-block;padding:0 .6rem;border:1.5px solid #1f1e1b;border-radius:999px;background:var(--lilac);box-shadow:0 1.5px 0 #1f1e1b;font:700 11.5px/1.7 var(--mono);color:#1f1e1b;white-space:nowrap}
dl.settings{margin:1.2rem 0}dl.settings dt{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.4rem .8rem;margin-top:1rem;padding:1rem 1.25rem .35rem;font:700 1rem/1.45 var(--mono);background:var(--surface);border:1.5px solid var(--rule);border-bottom:0;border-radius:16px 16px 0 0}
dl.settings dd{margin:0;padding:0 1.25rem .4rem;background:var(--surface);border:1.5px solid var(--rule);border-top:0;border-radius:0 0 16px 16px}dl.settings dd>p{margin:.2rem 0 .8rem;color:var(--soft)}dl.settings dd>p strong{color:var(--ink)}
dl.settings dd ul{list-style:none;margin:0 -1.25rem;padding:0}dl.settings dd li{padding:.7rem 1.25rem;border-top:1.5px dashed var(--rule)}dl.settings dd li strong{display:block;font-weight:700;color:var(--ink)}
dl.qa dt{font:700 1rem/1.45 var(--mono);margin-top:1.2rem}dl dd{margin:.2rem 0 0 0}
.said{margin:.35rem 0;padding-left:9rem}.said strong{float:left;width:8.5rem;margin-left:-9rem;font:700 11px/2.46 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--soft)}
.entry .said+p:not(.said){margin:1.1rem 0 .2rem;padding-top:.9rem;border-top:1.5px dashed var(--rule)}.entry .said+p:not(.said) strong{font:700 11px/1.6 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--soft)}
.entry ul{list-style:none;padding-left:0;margin:.3rem 0 .4rem}.entry ul>li{position:relative;padding-left:1.5rem;margin:.35rem 0}.entry ul>li::before{content:"→";position:absolute;left:0;color:var(--soft)}dd>.said:first-child{margin-top:.3rem}.entry .said:first-of-type{margin-top:.6rem}
.entry{margin-top:1.2rem;padding:.3rem 1.3rem 1rem;background:var(--surface);border:1.5px solid var(--rule);border-radius:16px;transition:border-color .2s,box-shadow .2s}.entry:target{border-color:#1f1e1b;box-shadow:var(--hard-lift)}.entry :is(h2,h3){margin-top:1rem}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:1rem;margin-top:1.1rem}
.card{display:flex;flex-direction:column;gap:.4rem;padding:1.1rem 1.15rem 1rem;background:var(--surface);border:1.5px solid var(--rule);border-radius:16px;color:var(--ink);text-decoration:none;font:13.5px/1.6 var(--mono);transition:transform .15s,box-shadow .15s,border-color .15s}
.card:hover,.card:focus-visible{transform:translate(-2px,-2px);border-color:var(--ink);box-shadow:var(--hard-lift);color:var(--ink)}
.card strong{font:700 1rem/1.4 var(--mono);color:var(--ink)}.card strong::after{content:" →";opacity:0;transition:opacity .15s}.card:hover strong::after{opacity:1}
.card>span:not(.count){color:var(--soft)}.card .count{align-self:flex-start;margin-top:auto;padding:0 .55rem;border:1.5px solid var(--rule);border-radius:999px;font-weight:700}
.count{font:12px var(--mono);color:var(--soft)}
.find{position:relative;flex:1 1 15rem;max-width:26rem}.find input{width:100%;font:14px var(--mono);padding:.4rem .6rem .4rem 2rem;color:var(--ink);background:var(--find) no-repeat .65rem 50%/14px,var(--surface);border:1.5px solid var(--rule);border-radius:10px;outline:0;transition:border-color .15s,box-shadow .15s}
.find input::placeholder{color:var(--soft)}.find input:focus{border-color:var(--ink);box-shadow:0 2px 0 var(--ink)}
.hits{background:var(--surface);color:var(--ink);font:13.5px/1.5 var(--mono);max-height:70vh;overflow:auto;border:1.5px solid var(--ink);border-radius:12px;box-shadow:var(--hard-lift)}.find .hits,.bigfind .hits{position:absolute;z-index:3;top:calc(100% + 6px);left:0;right:0}
.hit{display:block;padding:.55rem .85rem;color:var(--ink);text-decoration:none;border-bottom:1.5px dashed var(--rule)}.hit:last-child{border-bottom:0}.hit:hover,.hit.chosen{background:var(--green);color:#1f1e1b}
.kind{display:inline-block;min-width:5.6rem;font:700 10.5px var(--mono);text-transform:uppercase;letter-spacing:.08em;color:var(--soft)}.area{color:var(--soft)}
.more,.none{margin:0;padding:.55rem .85rem;color:var(--soft);font:13px var(--mono)}
.bigfind{position:relative;margin:1.6rem 0}.bigfind label{display:block;font:700 .95rem var(--mono);margin-bottom:.55rem}.bigfind input{width:100%;font:16px var(--mono);padding:.85rem 1.1rem .85rem 2.9rem;color:var(--ink);border:1.5px solid var(--ink);border-radius:14px;background:var(--find) no-repeat 1.1rem 50%/18px,var(--surface);box-shadow:var(--hard);outline:0;transition:box-shadow .15s,transform .15s}
.bigfind input::placeholder{color:var(--soft)}.bigfind input:focus{box-shadow:var(--hard-lift);transform:translate(-1px,-1px)}
#results h2{font-size:.95rem;margin:1.8rem 0 .4rem}#results .hit{background:var(--surface);border-inline:1.5px solid var(--rule)}#results h2+.hit{border-top:1.5px solid var(--rule);border-radius:12px 12px 0 0}#results .hit:has(+:not(.hit)),#results .hit:last-child{border-radius:0 0 12px 12px;border-bottom:1.5px solid var(--rule)}#results h2+.hit:has(+:not(.hit)){border-radius:12px}
.side ul{list-style:none;margin:0;padding:0}.side li{margin:.15rem 0}.side h2{font:700 .72rem var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--soft);margin:1.6rem 0 .5rem .55rem}
.side>p{margin:0 0 0 .55rem;color:var(--soft);line-height:1.8}.side>p a{font-weight:700;color:var(--ink)}
.side .areas>li>a{font-weight:700}.side .areas>li>a::before{content:"";display:inline-block;width:.95rem;height:.72rem;margin-right:.55rem;border:1.5px solid #1f1e1b;border-radius:2px 3px 3px 3px;background:var(--folder,var(--yellow));vertical-align:-.05rem}
.side .areas>li:nth-child(6n+2){--folder:var(--lilac)}.side .areas>li:nth-child(6n+3){--folder:var(--green)}.side .areas>li:nth-child(6n+4){--folder:var(--sky)}.side .areas>li:nth-child(6n+5){--folder:var(--peach)}.side .areas>li:nth-child(6n){--folder:var(--rose)}
.side .areas ul{padding-left:.7rem;margin:.2rem 0 .6rem 1.05rem;border-left:1.5px solid var(--rule)}.side a{color:var(--ink);text-decoration:none}
.side li>a{display:inline-block;padding:.22rem .6rem;border:1.5px solid transparent;border-radius:8px;transition:background .15s,border-color .15s}.side li>a:hover{border-color:var(--rule);background:var(--surface)}
.side a[aria-current]{color:#1f1e1b;font-weight:700;background:var(--green);border-color:#1f1e1b;box-shadow:0 2px 0 #1f1e1b}.side .count{margin-left:.2rem}
.az{position:sticky;top:3.2rem;z-index:1;background:color-mix(in srgb,var(--paper) 92%,transparent);backdrop-filter:blur(8px);display:flex;flex-wrap:wrap;gap:.25rem;padding:.4rem 0;font:700 13.5px var(--mono);border-bottom:1.5px solid var(--rule)}.az a{min-width:1.9rem;padding:.05rem .4rem;text-align:center;color:var(--ink);text-decoration:none;border:1.5px solid transparent;border-radius:6px;transition:background .15s,border-color .15s}.az a:hover{background:var(--green);border-color:#1f1e1b;color:#1f1e1b}
.az-list{list-style:none;padding:0;font:14px/1.5 var(--mono)}.az-list li{margin:0;padding:.45rem 0;border-bottom:1.5px dashed var(--rule)}.az-list a{font-weight:700;color:var(--ink);text-decoration:none}.az-list a:hover{text-decoration:underline}
.report{max-width:var(--page);margin:0 auto;padding:0 var(--edge) 1rem;font:14px/1.6 var(--mono)}.report summary{display:inline-flex;align-items:center;gap:.5rem;padding:.2rem .9rem;border:1.5px solid var(--ink);border-radius:10px;background:var(--surface);box-shadow:var(--hard);cursor:pointer;color:var(--ink);font-weight:700;list-style:none;transition:transform .15s,box-shadow .15s}.report summary::-webkit-details-marker{display:none}
.report summary::before{content:"+";display:inline-block;transition:transform .2s}.report details[open] summary::before{transform:rotate(45deg)}.report summary:hover{transform:translateY(-1px);box-shadow:0 3px 0 var(--line)}
.report label{display:block;margin:.8rem 0}.report select,.report textarea{display:block;width:100%;max-width:42rem;margin-top:.3rem;padding:.45rem .6rem;font:14px var(--mono);color:var(--ink);background:var(--surface);border:1.5px solid var(--rule);border-radius:8px}.report .text{font:12.5px/1.5 var(--mono);background:var(--surface)}
.footer{max-width:var(--page);margin:0 auto;padding:1rem var(--edge) 2rem;border-top:1.5px solid var(--rule)}
.zoom-strip{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem;margin:0 0 1.2rem;font:13px/1.4 var(--mono)}.zoom-strip .out{margin-right:.6rem;padding:.2rem .8rem;border:1.5px solid var(--line);border-radius:999px;background:var(--surface);box-shadow:var(--hard);color:var(--ink);font-weight:700;text-decoration:none}
.zoom-strip .bar{min-width:1.3rem;min-height:1.3rem;border:1.5px solid #1f1e1b;border-radius:5px;background:var(--tint);color:#1f1e1b;text-decoration:none}.zoom-strip .bar:not([aria-current]){opacity:.5}.zoom-strip .bar:hover{opacity:1}.zoom-strip .bar[aria-current]{padding:.1rem .6rem;font-weight:700}
.hero{position:relative;padding:2rem 0 .2rem}.hero+*{margin-top:1.8rem}
.hero h1{font-size:clamp(2.2rem,5.5vw,3.2rem);line-height:1.1;letter-spacing:-.03em;margin:0 0 1rem}
.hero h1::before{content:"Product manual";display:block;width:max-content;margin-bottom:1rem;padding:0 .65rem;border:1.5px solid #1f1e1b;border-radius:999px;background:var(--yellow);box-shadow:0 1.5px 0 #1f1e1b;font:700 .72rem/1.8 var(--mono);letter-spacing:.06em;color:#1f1e1b}
.hero .lead{font-size:1.05rem;max-width:38rem}
@media (prefers-reduced-motion:reduce){*,::before,::after{animation:none!important;transition:none!important}}
@media (max-width:60rem){.brand::before{display:none}.find input,.find input:focus{padding-left:.7rem;background-image:none}}
@media (max-width:52rem){.layout{grid-template-columns:minmax(0,1fr)}.side{position:static;max-height:none}.side~.column .diagram{max-width:100%;translate:none}}
/* shortcut: above 40rem the masthead keeps one row, so a long product name still squeezes the search box there; to wrap it at any width, set .az top from the masthead's height */
@media (max-width:40rem){.layout{padding-bottom:2rem}.stamp{font-size:12.5px}.masthead{position:relative;flex-wrap:wrap}.brand{white-space:normal}.az{top:0}}
`;

const ARCHITECTURE_KIT = { AT, esc, link, heading, notYet, doubt };

function pages(ctx, map, contents) {
  return [
    homePage(ctx, contents),
    azPage(ctx, contents),
    aboutPage(ctx, contents),
    searchPage(AT),
    ...versions.pages(ctx, map, { esc, link, heading, notYet, quoted, plural, manualAt: AT, contents }),
    ...contents.areas.flatMap((a) => [areaPage(ctx, contents, a), rulesPage(ctx, contents, a), messagesPage(ctx, contents, a)]),
    ...contents.tasks.map((t) => taskPage(ctx, contents, t)),
    ...(developerCopy(ctx) ? [architecture.technicalPage(ARCHITECTURE_KIT, ctx, contents), coveragePage(ctx, contents)] : []),
  ];
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const shownRecords = (c) => [...new Set([
  ...c.tasks.flatMap((t) => [t.f, ...t.flows, ...t.rules, ...t.messages]),
  ...c.areas.flatMap((a) => [a.d, ...(grouped(a) ? a.groups.map((g) => g.cap).filter(Boolean) : [])]),
  ...c.modules.map((x) => x.m),
  ...c.components,
])];

function saidOnce(ctx, c) {
  const known = shownRecords(c).filter((d) => d.knowledge);
  return new Map(GROUPS.map((group) => {
    const [first = [], ...rest] = known.filter((d) => GROUP_OF[d.kind] === group).map((d) => ownMarks(ctx, d));
    return [group, new Set(first.filter((key) => rest.every((keys) => keys.includes(key))))];
  }));
}

function nothingSeen(c) {
  const flows = c.tasks.flatMap((t) => t.flows);
  const seenNothing = (d) => SEEN_NOTHING.includes((d.knowledge || {}).assessment);
  const endingIn = (d) => flows.filter((w) => arr(w.steps).some((s) => s.outcome === d.id));
  return new Set(shownRecords(c).filter((d) => (d.knowledge ? seenNothing(d) : endingIn(d).length > 0 && endingIn(d).every(seenNothing))).map((d) => d.id));
}

function buildManual(map, { out: asked, zip: zipped = false, developer = false, setup = null }) {
  const out = developer && !path.basename(asked).includes(DEVELOPER_COPY) ? `${asked}-${DEVELOPER_COPY}` : asked;
  const s = map.manifest.sync || {};
  const commit = s.last_synchronized_commit || map.head();
  const lastRelease = versions.lastRelease(map);
  const c = contents(map, { setup, developer });
  const build = { product: map.manifest.product, release: lastRelease && lastRelease.source_commit === commit ? lastRelease : null, lastRelease, commit, date: day(store.now()), copy: developer ? 'developer' : 'reader', setup };
  const ctx = { ...build, said: saidOnce(build, c), nothingSeen: nothingSeen(c) };
  if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, AT.css))) {
    throw new Stop(`${out} holds files and no manual. Name a new or empty folder with --out.`);
  }
  fs.rmSync(out, { recursive: true, force: true });
  const files = [[AT.css, CSS], ...[AT.script, AT.homeScript, AT.homeCss].map((f) => [f, fs.readFileSync(path.join(__dirname, '..', 'page', f), 'utf8')]), searchIndex(c, AT), ...pages(ctx, map, c).map((p) => [p.path, page(ctx, { ...p, side: p.path === AT.home ? '' : sideList(ctx, c, p) })])];
  for (const [rel, text] of files) store.writeText(path.join(out, rel), text);
  let zipFile = null;
  if (zipped) {
    zipFile = path.join(path.dirname(out), `${slug(ctx.product.name)}-manual-${ctx.release ? slug(ctx.release.label) : 'unreleased'}${setup ? `-${slug(setup.name)}` : ''}${developer ? `-${DEVELOPER_COPY}` : ''}.zip`);
    zip(out, zipFile);
  }
  const unread = setup ? c.tasks.flatMap((t) => t.flows).flatMap((w) => asSetUp(setup, w).missing.map((s) => `${w.id} ${s.id}`)) : [];
  return { out, files: files.map(([rel]) => rel), zipFile, unread };
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
// zlib.crc32 arrived in Node 22.2, and fmap runs on Node 18.
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const ZIP = { version: 20, utf8Names: 0x0800, deflate: 8, local: 0x04034b50, central: 0x02014b50, end: 0x06054b50 };

function zip(dir, file) {
  const names = filesIn(dir);
  const locals = [];
  const central = [];
  let offset = 0;
  for (const name of names) {
    const data = fs.readFileSync(path.join(dir, name));
    const packed = zlib.deflateRawSync(data);
    const n = Buffer.from(name, 'utf8');
    const t = fs.statSync(path.join(dir, name)).mtime;
    const time = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1);
    const date = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const common = [[ZIP.version, 2], [ZIP.utf8Names, 2], [ZIP.deflate, 2], [time, 2], [date, 2], [crc32(data), 4], [packed.length, 4], [data.length, 4], [n.length, 2], [0, 2]];
    const local = fields([[ZIP.local, 4], ...common]);
    central.push(Buffer.concat([fields([[ZIP.central, 4], [ZIP.version, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), n]));
    locals.push(local, n, packed);
    offset += local.length + n.length + packed.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = fields([[ZIP.end, 4], [0, 2], [0, 2], [names.length, 2], [names.length, 2], [dirBytes.length, 4], [offset, 4], [0, 2]]);
  store.writeText(file, Buffer.concat([...locals, dirBytes, end]));
}

function fields(list) {
  const buf = Buffer.alloc(list.reduce((n, [, b]) => n + b, 0));
  let at = 0;
  for (const [v, b] of list) at = b === 2 ? buf.writeUInt16LE(v, at) : buf.writeUInt32LE(v >>> 0, at);
  return buf;
}

module.exports = { buildManual, SET_BY };
