'use strict';
const { Stop, arr, dataOf, kindOf, live, restsOn } = require('./store');
const { liveEvidence, resolve } = require('./graph');
const { cited, decisions, range, recordsOf, survey } = require('./paths');
const { plural, cut } = require('./prose');

const SHOWN = 40;

function tracedFeature(map, task) {
  const rec = task.work === 'trace' ? resolve(map, task.target) : null;
  return rec && rec.kind === 'feature' && live(rec.data) ? rec.data : null;
}

function rulesWithNoCondition(map, records) {
  const evidence = liveEvidence(map).filter((e) => e.type === 'source_trace' && e.commit);
  const read = cited(map, evidence);
  const shows = (e, c) => c.always || read.unread(e) || arr(e.sources).some((s) => {
    const text = restsOn(c, s) ? read.text(e, s.path) : undefined;
    const { from, to } = s.lines ? range(s.lines) : { from: 1, to: Infinity };
    return text !== undefined && decisions(text, s.path).some((d) => d.line >= from && d.line <= to);
  });
  return records.filter((id) => kindOf(map, id, 'rule')).filter((id) => {
    const claims = evidence.flatMap((e) => arr(e.claims).filter((c) => c.record === id && !c.absence).map((c) => [e, c]));
    return claims.length && !claims.some(([e, c]) => shows(e, c));
  });
}

function refuseUntraced(map, task, { closing = false } = {}) {
  const feature = tracedFeature(map, task);
  if (!feature || (closing && (feature.knowledge || {}).assessment === 'discovered')) return [];
  const { id } = feature;
  const records = recordsOf(map, id);
  const { paths, skipped } = survey(map, records);
  const left = paths.filter((p) => !p.entry);
  const rules = rulesWithNoCondition(map, records);
  const unexplained = closing ? [] : arr(feature.entry_points).filter((e) => e.type === 'api' && !e.called_by).map((e) => e.id);
  const problems = [
    left.length && [
      `${plural(left.length, 'line')} of the cited code ${left.length === 1 ? 'decides' : 'decide'} something, and nothing accounts for ${left.length === 1 ? 'it' : 'them'}:`,
      ...left.slice(0, SHOWN).map((p) => `- ${p.path}:${p.line}  ${cut(p.text)}`),
      ...(left.length > SHOWN ? [`and ${left.length - SHOWN} more.`] : []),
      `Give each an entry in the paths of the evidence that cites it, with fmap set <evidence id> paths+: the record that describes the path and what it means, the open task that will describe it, or why it is technical. fmap paths ${id} lists every line, and fmap paths ${id} --json prints entries to complete.`,
    ],
    rules.length && [
      `${plural(rules.length, 'rule')} ${rules.length === 1 ? 'cites' : 'cite'} no line that decides anything, so nothing shows when ${rules.length === 1 ? 'it applies' : 'they apply'}: ${rules.join(', ')}.`,
      'Cite the line that tests the condition as a source the claim on the rule rests on. When the rule holds on every path, run fmap set <evidence id> claims.<n>.always true --json.',
    ],
    unexplained.length && [
      `${plural(unexplained.length, 'entry point')} of type api ${unexplained.length === 1 ? 'does' : 'do'} not say what calls ${unexplained.length === 1 ? 'it' : 'them'}: ${unexplained.join(', ')}.`,
      `Search for ${unexplained.length === 1 ? 'its' : 'their'} callers, then run fmap set ${id} entry_points.<entry point id>.called_by "<what calls it, and with which values, or what you searched when nothing does>".`,
    ],
  ].filter(Boolean);
  if (problems.length) throw new Stop([`${task.id} traces ${id}, and is not finished.`, ...problems.map((p) => p.join('\n'))].join('\n\n'));
  return skipped;
}

module.exports = { tracedFeature, refuseUntraced };
