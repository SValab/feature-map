'use strict';
const { arr } = require('./store');
const { list, section, page } = require('./coverage');

function impact(map, rev) {
  const get = (id) => (map.byId.get(id) || {}).data;
  const name = (id) => (get(id) ? get(id).name || get(id).summary || id : id);
  const all = arr(rev.changes);
  const listed = (c) => arr(rev.indirect).some((i) => i.record === c.record);
  // A record that classify added, and that no evidence change flagged, was found by re-investigation alone.
  const own = (c) => !listed(c) && c.unflagged && !arr(c.paths).length;
  const direct = all.filter((c) => !listed(c) && !own(c));
  const added = all.filter((c) => own(c) && c.classification === 'feature_added');
  const found = all.filter((c) => own(c) && c.classification !== 'feature_added');
  const render = (c, why = arr(c.reasons)) => {
    const lines = [`**${name(c.record)}** (\`${c.record}\`) — ${c.classification.replace(/_/g, ' ')}`];
    for (const r of why) lines.push(`  - ${r}`);
    if (c.hint) lines.push(`  - Hint: ${c.hint}`);
    if (c.note) lines.push(`  - Finding: ${c.note}`);
    if (c.corrected) lines.push('  - The record was missing from the map or wrong before the change, and re-investigation corrected it.');
    if (c.cause) lines.push(`  - Caused by a change to ${[].concat(c.cause).map((f) => `\`${f}\``).join(' and ')}${c.unflagged && arr(c.paths).length ? `, not by the change that flagged it` : ''}.`);
    return lines.join('\n');
  };
  const un = rev.unmapped || {};
  // How well the diff predicted the re-investigation, once every record has a classification.
  const SAME = ['implementation_only', 'map_corrected', 'evidence_stale', 'impact_uncertain'];
  const changed = (c) => !SAME.includes(c.classification);
  // A record changed by a file other than the one that flagged it is credited to re-investigation, not to the flag.
  const credited = (cs) => cs.filter((c) => changed(c) && !c.unflagged).length;
  const listedChanges = all.filter(listed);
  const unflaggedChanges = all.filter((c) => changed(c) && c.unflagged && c.classification !== 'feature_added');
  // A change in a file that sync listed as new or unreferenced was flagged by that list, though no record was named.
  const unreferenced = new Set([...arr(un.added), ...arr(un.modified)]);
  const viaList = unflaggedChanges.filter((c) => [].concat(c.cause || []).some((f) => unreferenced.has(f)));
  const missed = unflaggedChanges.filter((c) => !viaList.includes(c));
  // A revision written before absence claims stopped reaching other records may still hold weak entries.
  const reached = (weak) => arr(rev.indirect).filter((i) => !!i.weak === weak).map((i) => {
    const through = `Through ${name(i.via)}${arr(i.paths).length ? `, flagged by a change to ${i.paths.map((p) => `\`${p}\``).join(', ')}` : ''}.`;
    const c = all.find((x) => x.record === i.record);
    return c ? render(c, [through]) : `${name(i.record)} (\`${i.record}\`). ${through}`;
  });
  // A record named by a sentence, such as a relationship by its summary, drops its period so the line ends once.
  const names = (cs) => (cs.length ? `: ${cs.map((c) => name(c.record)).join(', ').replace(/\.$/, '')}` : '');
  const weakCount = arr(rev.indirect).filter((i) => i.weak).length;
  const corrected = all.filter((c) => c.classification === 'map_corrected' || c.corrected);
  const uncertain = all.filter((c) => c.classification === 'impact_uncertain');
  const elsewhere = (cs) => {
    const n = cs.filter((c) => direct.includes(c) || listed(c)).length;
    return n ? ` ${n} of those ${n === 1 ? 'was' : 'were'} flagged or listed, but a change to another file made the difference, so they count here and not above.` : '';
  };
  const accuracy = rev.status === 'complete' && all.length
    ? section('How well the change detection did', list([
        `${credited(direct)} of the ${direct.length} record(s) that sync flagged changed in business terms.`,
        `${credited(listedChanges)} of the ${arr(rev.indirect).length} record(s) that sync listed as possibly affected changed in business terms${weakCount ? `. ${weakCount} of those were reached only through a claim that a check is absent` : ''}.`,
        `${missed.length} existing record(s) changed for a reason sync did not flag, and re-investigation found them${names(missed)}.${elsewhere(missed)}`,
        ...(viaList.length ? [`${viaList.length} existing record(s) changed through a file that sync listed as new or with no evidence referring to it, and re-investigation found them${names(viaList)}.${elsewhere(viaList)}`] : []),
        `${added.length} new record(s) were added${names(added)}.`,
        ...(uncertain.length ? [`${uncertain.length} record(s) remain impact_uncertain, because re-investigation could not tell whether their behaviour changed${names(uncertain)}. The numbers above leave them out.`] : []),
        ...(corrected.length ? [`${corrected.length} record(s) were missing from the map or wrong before the change, and re-investigation corrected them${names(corrected)}.${corrected.some(changed) ? ` ${corrected.filter(changed).length} of those also changed in this range, so a line above counts them too.` : ''}`] : []),
      ]))
    : '';
  return page(`Change impact ${rev.baseline_commit.slice(0, 7)} to ${rev.target_commit.slice(0, 7)}`, [
    `Status: **${rev.status}**. A source change is a reason to look again. Only a classification below says what it did to business behaviour.\n`,
    accuracy,
    section('Records whose evidence changed', list(direct.map((c) => render(c)), '_None._')),
    section('Records that may be affected through a shared rule or workflow', list(reached(false), '_None._')),
    weakCount ? section('Records reached only through a claim that a check is absent', 'Check these only if re-investigation finds that the check now exists.\n\n' + list(reached(true))) : '',
    found.length ? section('Records found during re-investigation', 'No evidence change flagged these records.\n\n' + list(found.map((c) => render(c, [])))) : '',
    added.length ? section('New records', list(added.map((c) => render(c, [])))) : '',
    section('Cited files with changes outside the cited lines', list(arr(rev.outside_cited_lines).map((p) => `\`${p}\``), '_None._')),
    section('New files the map has never examined', list(arr(un.added).map((p) => `\`${p}\``), '_None._')),
    section('Changed files that no evidence refers to', list(arr(un.modified).map((p) => `\`${p}\``), '_None._')),
    arr(un.binaries).length ? section('Changed binary files', 'A build made these from source. Check that each was rebuilt from the changed source, and cite it in the successor evidence of the records that rest on it.\n\n' + list(un.binaries.map((p) => `\`${p}\``))) : '',
    section('Re-investigation tasks', list(arr(rev.tasks).map((t) => {
      const task = get(t) || {};
      const last = arr(task.completed_steps).at(-1);
      return `\`${t}\` (${task.target || '?'}) — ${task.state || 'missing'}${last ? `: ${last}` : ''}`;
    }), '_None._')),
  ]);
}

module.exports = { impact };
