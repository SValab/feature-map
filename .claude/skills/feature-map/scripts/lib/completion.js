'use strict';
const fs = require('fs');
const { Stop, arr, dataOf, kindOf, live, of, restsOn } = require('./store');
const { stableHash } = require('./hash');
const { liveEvidence, resolve } = require('./graph');
const { cited, decidingLine, inPart, leftOut, readInPart, recordsOf, survey, traces, unchecked } = require('./paths');
const { tooThin, mostlyLeft } = require('./described');
const { plural, cut } = require('./prose');

const SHOWN = 40;

function tracedFeature(map, task) {
  const rec = task.work === 'trace' ? resolve(map, task.target) : null;
  return rec && rec.kind === 'feature' && live(rec.data) ? rec.data : null;
}

function wordsOf(map, id) {
  const { knowledge, provenance, diagram, not_seen_working, lifecycle, classification, ...words } = dataOf(map, id);
  return stableHash(words);
}

const savedAt = (map, id) => fs.statSync(map.byId.get(id).file).mtimeMs;

function pathsLeft(map, task) {
  if (tracedFeature(map, task) || !task.claimed_at) return [];
  const saved = new Set(liveEvidence(map).filter((e) => savedAt(map, e.id) >= Date.parse(task.claimed_at)).flatMap((e) => arr(e.claims).map((c) => c.record)));
  if (!saved.size) return [];
  return of(map, 'feature').filter(live).flatMap(({ id }) => {
    const records = recordsOf(map, id);
    const { paths } = records.some((r) => saved.has(r)) ? survey(map, records) : { paths: [] };
    const left = paths.filter((p) => !p.entry).length;
    return left ? [`${left} of ${paths.length} paths in the code cited for ${id} are not accounted for. Run fmap paths ${id}.`] : [];
  });
}

function rulesWithNoCondition(map, records) {
  const evidence = traces(map).filter((e) => arr(e.claims).some((c) => records.includes(c.record)));
  const read = cited(map, evidence);
  const shows = (e, c) => c.always || decidingLine(read, e, c) || arr(e.sources).some((s) => restsOn(c, s) && (readInPart(s.path) || read.unread(e, s.path)));
  return records.filter((id) => kindOf(map, id, 'rule')).filter((id) => {
    const claims = evidence.flatMap((e) => arr(e.claims).filter((c) => c.record === id && !c.absence).map((c) => [e, c]));
    return claims.length && !claims.some(([e, c]) => shows(e, c));
  });
}

const entriesNaming = (map, id) => liveEvidence(map).flatMap((e) => arr(e.paths).flatMap((p, i) => (p.task === id ? [`${e.id} paths.${i}: ${p.path}:${p.line}`] : [])));

function refuseNamed(map, id) {
  const named = entriesNaming(map, id);
  if (named.length) {
    throw new Stop([
      `${id} still accounts for ${plural(named.length, 'line')} of code, and a complete task accounts for none:`,
      ...named.map((n) => `- ${n}`),
      'Replace each entry with the record that describes the path, or with another open task, as in fmap set <evidence id> paths.<n> \'{"path": "<path>", "line": <line>, "record": "<record id>", "means": "<what happens on this path>"}\' --json.',
    ].join('\n'));
  }
}

function refuseUntraced(map, task, { closing = false, unseconded, noPaths } = {}) {
  const feature = tracedFeature(map, task);
  if (!feature) return [];
  const { id } = feature;
  const records = recordsOf(map, id);
  const claimed = closing || !task.claimed_at ? null : Date.parse(task.claimed_at);
  const savedSince = (record) => claimed !== null && savedAt(map, record) >= claimed;
  const traced = records.filter((r) => !kindOf(map, r, 'outcome'));
  const idle = claimed !== null && !liveEvidence(map).some((e) => arr(e.claims).some((c) => traced.includes(c.record)) && savedSince(e.id));
  const judged = new Map(arr(task.verdicts).map((v) => [v.record, v.words]));
  const judging = closing || unseconded ? [] : traced.filter((r) => r === id || savedSince(r));
  const unjudged = judging.filter((r) => !judged.has(r));
  const reworded = judging.filter((r) => judged.get(r) && judged.get(r) !== wordsOf(map, r));
  const { paths, skipped, outside, partly } = survey(map, records);
  const left = paths.filter((p) => !p.entry);
  const unread = outside.filter((o) => !of(map, 'exploration-task').some((t) => t.target === o.path));
  const thin = tooThin(map, records, paths);
  const deferred = mostlyLeft(paths);
  const rules = rulesWithNoCondition(map, records);
  const unexplained = closing ? [] : arr(feature.entry_points).filter((e) => e.type === 'api' && !e.called_by).map((e) => e.id);
  const problems = [
    idle && [
      `No evidence on this feature was saved since the task was claimed at ${task.claimed_at}.`,
      'Records written before that do not count as the work of this task. Read the code again, correct the records, and write the evidence.',
    ],
    left.length && [
      `${plural(left.length, 'line')} of the cited code ${left.length === 1 ? 'decides' : 'decide'} something, and nothing accounts for ${left.length === 1 ? 'it' : 'them'}:`,
      ...left.slice(0, SHOWN).map((p) => `- ${p.path}:${p.line}  ${cut(p.text)}${p.lapsed ? ` (${p.lapsed})` : ''}`),
      ...(left.length > SHOWN ? [`and ${left.length - SHOWN} more.`] : []),
      `Give each an entry in the paths of the evidence that cites it, with fmap set <evidence id> paths+ '<entry>' --json: the record that describes the path and what it means, the open task that will describe it, or why it is technical. fmap paths ${id} lists every line, and fmap paths ${id} --json prints entries to complete.`,
    ],
    unread.length && [
      `${plural(unread.length, 'cited file')} ${unread.length === 1 ? 'holds' : 'hold'} more decisions than the evidence reaches, and no task targets ${unread.length === 1 ? 'it' : 'them'}:`,
      ...unread.map((o) => `- ${leftOut(o)}`),
      `Cite each part that this feature passes through. For the rest, run fmap task add --target <the file's path> --work discover --objective "<what is left to read>", and name what is left out in the limitations of ${id}.`,
    ],
    thin && [
      `The records of ${id} hold ${plural(thin.sentences, 'sentence')} for ${plural(thin.paths, 'path')}, too few to say what each path does:`,
      ...thin.records.map((r) => `- ${r.id}: ${plural(r.paths, 'path')}, ${plural(r.sentences, 'sentence')}`),
      'The manual never shows the means of an entry, so a reader learns only what the record says. Write what happens on each path into the record its entry names, or into a rule or outcome of its own, and name that one.',
    ],
    deferred && [
      `Other tasks hold ${deferred.paths} of the ${plural(deferred.total, 'path')}, so most of ${id} is not traced:`,
      ...deferred.tasks.map((t) => `- ${t.id}: ${plural(t.paths, 'path')}`),
      'Follow those paths now, write what each does into a record, and name that record in the entry. Leave to other tasks only the smaller part that this one will not follow.',
    ],
    !paths.length && !noPaths && [
      'The cited code holds no line that decides anything, so there is no path to account for.',
      ...skipped.map((s) => `- ${s.evidence}: ${s.reason}`),
      ...inPart(partly).map((s) => `- ${s}`),
      'Cite the code that decides what happens. When none of the code does, run the command again with --no-paths "<why the code decides nothing>".',
    ],
    rules.length && [
      `${plural(rules.length, 'rule')} ${rules.length === 1 ? 'cites' : 'cite'} no line that decides anything, so nothing shows when ${rules.length === 1 ? 'it applies' : 'they apply'}: ${rules.join(', ')}.`,
      'Cite the line that tests the condition as a source the claim on the rule rests on. When the rule holds on every path, run fmap set <evidence id> claims.<n>.always true --json.',
    ],
    unexplained.length && [
      `${plural(unexplained.length, 'entry point')} of type api ${unexplained.length === 1 ? 'does' : 'do'} not say what calls ${unexplained.length === 1 ? 'it' : 'them'}: ${unexplained.join(', ')}.`,
      `Search for ${unexplained.length === 1 ? 'its' : 'their'} callers, then run fmap set ${id} entry_points.<entry point id>.called_by "<what calls it, and with which values, or what you searched when nothing does>".`,
    ],
    !closing && (feature.knowledge || {}).assessment === 'discovered' && [
      'The feature is still marked discovered.',
      `Run fmap set ${id} knowledge.assessment <assessment>, with what its evidence supports.`,
    ],
    (unjudged.length || reworded.length) && [
      ...(unjudged.length ? [`${plural(unjudged.length, 'record waits', 'records wait')} for a second reader: ${unjudged.join(', ')}.`] : []),
      ...(reworded.length ? [`${plural(reworded.length, 'record changed after its verdict, so that verdict no longer counts', 'records changed after their verdicts, so those verdicts no longer count')}: ${reworded.join(', ')}.`] : []),
      `Have an agent that did not write them try to break each, as protocols/second-reader.md says. Record what it found with fmap task verdict ${task.id} <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>". When nobody else can read them, complete the task with --no-second-reader "<why>".`,
    ],
  ].filter(Boolean);
  if (problems.length) throw new Stop([`${task.id} traces ${id}, and is not finished.`, ...problems.map((p) => p.join('\n'))].join('\n\n'));
  return [...skipped.map(unchecked), ...outside.map(leftOut), ...inPart(partly)];
}

module.exports = { tracedFeature, wordsOf, pathsLeft, entriesNaming, refuseNamed, refuseUntraced };
