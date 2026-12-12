'use strict';
const { arr, stepsById } = require('./store');
const { STYLE } = require('./svg');

const settingKind = (s) => s.kind || 'choice';

const conditionSets = (onlyWhen) => (onlyWhen ? [].concat(onlyWhen) : []);

const conditionWords = (onlyWhen, words) => conditionSets(onlyWhen).map((set) => Object.entries(set).map(words).join(' and ')).join(', or ');

const allows = (onlyWhen, answers) => !onlyWhen || conditionSets(onlyWhen).some((set) => Object.entries(set).every(([id, value]) => !(id in answers) || answers[id] === value));

const tagKey = (id, value) => `${id}=${value}`;

function tagsOf(w) {
  const list = arr(w.settings).flatMap((s) => arr(s.values).map((v) => ({ key: tagKey(s.id, v.id), label: v.tag || v.name })));
  const values = new Map(list.map((v, at) => [v.key, { ...v, at }]));
  const groups = (onlyWhen) => conditionSets(onlyWhen)
    .map((set) => Object.entries(set).map(([id, value]) => values.get(tagKey(id, value))).filter(Boolean).sort((a, b) => a.at - b.at))
    .filter((group) => group.length);
  const shape = (g) => JSON.stringify(g.map((group) => group.map((v) => v.key).join(' ')).sort());
  const steps = stepsById(w);
  return {
    keys: list.map((v) => v.key),
    step: (s) => groups(s.only_when),
    link: (t) => {
      const own = groups(t.only_when);
      return [t.from, t.to].some((id) => steps.has(id) && shape(groups(steps.get(id).only_when)) === shape(own)) ? [] : own;
    },
  };
}

const PLACEHOLDER = { firstTag: 0xe000, prefixStart: 0xec00, lastTag: 0xf7ff, or: '\uf8fd', space: '\uf8fe', end: '\uf8ff' };
const TAG_STARTS = `${String.fromCharCode(PLACEHOLDER.firstTag)}-${String.fromCharCode(PLACEHOLDER.lastTag)}`;
const PLACEHOLDER_MARK = new RegExp(`([${TAG_STARTS}])([^${TAG_STARTS}${PLACEHOLDER.end}]*)${PLACEHOLDER.end}|${PLACEHOLDER.or}${PLACEHOLDER.end}`, 'g');
const STRAY_PLACEHOLDER = new RegExp(`[${TAG_STARTS}${PLACEHOLDER.or}${PLACEHOLDER.space}${PLACEHOLDER.end}]`, 'g');
const tagStart = (v, first) => String.fromCharCode((first ? PLACEHOLDER.prefixStart : PLACEHOLDER.firstTag) + v.at);
const layoutPlaceholders = (groups) => groups
  .map((g, k) => g.map((v, i) => `${tagStart(v, k === 0 && i === 0)}${v.label.replace(/ /g, PLACEHOLDER.space)}${PLACEHOLDER.end}`).join(' '))
  .join(` ${PLACEHOLDER.or}${PLACEHOLDER.end} `);
const withTagPrefix = (groups, text) => (groups.length ? `${layoutPlaceholders(groups)}${text ? ` ${text}` : ''}` : text);

function tagged(w) {
  const tags = tagsOf(w);
  return {
    ...w,
    steps: arr(w.steps).map((s) => ({ ...s, description: withTagPrefix(tags.step(s), s.description) })),
    transitions: arr(w.transitions).map((t) => ({ ...t, condition: withTagPrefix(tags.link(t), t.condition) })),
  };
}

function paintTags(svg, w) {
  const { keys } = tagsOf(w);
  const at = { prefix: 0, group: 0 };
  const place = () => `data-prefix="${at.prefix}" data-group="${at.group}"`;
  return svg
    .replace(PLACEHOLDER_MARK, (_, start, label) => {
      if (!start) {
        at.group += 1;
        return `<tspan ${place()}>or</tspan>`;
      }
      const code = start.charCodeAt(0);
      const first = code >= PLACEHOLDER.prefixStart;
      if (first) Object.assign(at, { prefix: at.prefix + 1, group: 0 });
      const key = keys[code - (first ? PLACEHOLDER.prefixStart : PLACEHOLDER.firstTag)];
      return `<tspan data-tag="${key}" ${place()} font-weight="700" fill="${STYLE.color.tag}">[${label.split(PLACEHOLDER.space).join(' ')}]</tspan>`;
    })
    .replace(STRAY_PLACEHOLDER, (c) => (c === PLACEHOLDER.space ? ' ' : ''));
}

function narrow(w, answers) {
  const steps = arr(w.steps).filter((s) => allows(s.only_when, answers));
  const ids = new Set(steps.map((s) => s.id));
  const links = arr(w.transitions).filter((t) => allows(t.only_when, answers) && ids.has(t.from) && ids.has(t.to));
  const reached = new Set();
  const todo = arr(w.entry_steps).filter((id) => ids.has(id));
  while (todo.length) {
    const id = todo.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    links.filter((t) => t.from === id).forEach((t) => todo.push(t.to));
  }
  return { ...w, steps: steps.filter((s) => reached.has(s.id)), transitions: links.filter((t) => reached.has(t.from)), entry_steps: arr(w.entry_steps).filter((id) => reached.has(id)) };
}

const settingsTheDrawingNames = (w) => new Set([...arr(w.steps), ...arr(w.transitions)].flatMap((x) => conditionSets(x.only_when).flatMap(Object.keys)));

// shortcut: tries every combination of the values that some only_when names, which stays small for a handful of
// settings; past that, skip the settings whose applies_when an answer rules out.
function routes(w) {
  const named = settingsTheDrawingNames(w);
  let combinations = [{}];
  for (const s of arr(w.settings).filter((x) => named.has(x.id))) combinations = combinations.flatMap((c) => arr(s.values).map((v) => ({ ...c, [s.id]: v.id })));
  const found = new Map();
  for (const answers of combinations) {
    const flow = narrow(w, answers);
    const shape = JSON.stringify([flow.steps.map((s) => s.id), flow.transitions.map((t) => [t.from, t.to, t.condition])]);
    if (!found.has(shape)) found.set(shape, { answers: [], flow });
    found.get(shape).answers.push(answers);
  }
  return [...found.values()];
}

module.exports = { settingKind, conditionSets, conditionWords, allows, narrow, tagsOf, tagged, paintTags, routes, settingsTheDrawingNames };
