'use strict';
// Deterministic checks over the whole map. Every message names the file, the place, and the fix.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { KINDS, ENTITY_KINDS, CLAIMABLE, arr, of } = store;
const schema = require('./schema');
const { REL_TYPES, edges, liveEvidence } = require('./graph');
const { gaps, covers } = require('./gaps');
const { stageOf } = require('./split');
const { settingKind, conditionSets, conditionWords } = require('./settings');
const { impossibleMoves } = require('./state-machine');
const { systems } = require('./works-with');
const { pathAt, cited, decidingLine, range } = require('./paths');

// The evidence types that can back each assessment.
const SUPPORT = {
  code_supported: ['source_trace', 'existing_test'],
  test_supported: ['executed_test'],
  runtime_verified: ['browser_observation', 'api_response', 'database_observation', 'runtime_execution'],
};
const NEEDS_COMMIT = ['source_trace', 'existing_test', 'executed_test', 'git_history'];
const NEEDS_SOURCE = ['source_trace', 'existing_test'];
const NEEDS_RUNTIME = SUPPORT.runtime_verified;
const IN_PROGRESS = ['scoped', 'tracing', 'verifying', 'reconciled'];
// ponytail: a fixed count. A cited symbol on more lines of its file than this is too common to locate a claim.
const COMMON = 5;
// Parameter values that stand in for a value nobody found.
const PLACEHOLDER = /^\s*(|unknown|n\/?a|tbd|tbc|\?+|-+|varies|configurable|configured|see .*|set in .*|from .*setting.*)\s*$/i;

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

const SUMMARY_ADVICE = 'Write one or two sentences on what the product does for its business, in the words of the product\'s users';

function validateMap(map) {
  const errors = [];
  const warnings = [];
  const err = (rec, at, msg) => errors.push(`${rec.rel}: ${at ? at + ': ' : ''}${msg}`);
  const warn = (rec, at, msg) => warnings.push(`${rec.rel}: ${at ? at + ': ' : ''}${msg}`);
  const manifestRec = { rel: '.feature-map/manifest.json' };

  if (map.manifestError) err(manifestRec, '', `cannot be read (${map.manifestError}). Fix the JSON, or run "fmap init" in a repository with no map.`);
  else for (const m of schema.validate('manifest.schema.json', map.manifest)) err(manifestRec, '', m);
  const product = map.manifest && map.manifest.product;
  if (product && !String(product.summary || '').trim()) {
    warn(manifestRec, 'product.summary', `is empty, so the manual's home page opens with a blank line. ${SUMMARY_ADVICE}, and run fmap summary "<text>".`);
  }
  if (product && !String(product.audience || '').trim()) warn(manifestRec, 'product.audience', 'is empty, so the manual\'s About page shows "Not yet described" under "Who it is for". Write who uses the product and what for, as the code shows it, and run fmap about --audience "<text>".');
  if (product && !arr(product.strengths).length) warn(manifestRec, 'product.strengths', 'is empty, so the manual\'s About page shows "Not yet described" under "What sets it apart". Write what the product does that others in its field may not, as the code shows it, and run fmap about --strength "<text>" once for each.');

  // Schema, file name, and identity.
  const good = [];
  const seen = new Map();
  for (const rec of map.records) {
    if (rec.error) {
      err(rec, '', `is not valid JSON (${rec.error}). A merge conflict marker is a common cause; resolve it by hand.`);
      continue;
    }
    const before = errors.length;
    for (const m of schema.validate(`${rec.kind}.schema.json`, rec.data)) err(rec, '', m);
    const id = rec.data && typeof rec.data === 'object' ? rec.data.id : null;
    if (typeof id !== 'string') continue;
    if (id !== rec.stem) err(rec, 'id', `"${id}" does not match the file name. Rename the file to ${id}.json or correct the id.`);
    if (seen.has(id)) err(rec, 'id', `"${id}" is also the id of ${seen.get(id).rel}. Give one of them another id.`);
    else seen.set(id, rec);
    if (errors.length === before) good.push(rec);
  }

  // Aliases share the id namespace.
  const aliasOwner = new Map();
  for (const rec of good) {
    for (const alias of arr(rec.data.aliases)) {
      if (seen.has(alias) && seen.get(alias) !== rec) err(rec, 'aliases', `"${alias}" is the id of ${seen.get(alias).rel}. Remove the alias or retire that record.`);
      if (aliasOwner.has(alias)) err(rec, 'aliases', `"${alias}" is also an alias of ${aliasOwner.get(alias).rel}. An alias belongs to one record.`);
      else aliasOwner.set(alias, rec);
    }
  }

  // Two records of one kind with the same name are one concept recorded twice.
  const names = new Map();
  for (const rec of good) {
    if (!ENTITY_KINDS.includes(rec.kind)) continue;
    const key = `${rec.kind}|${norm(rec.data.name)}`;
    if (names.has(key)) err(rec, 'name', `"${rec.data.name}" duplicates ${names.get(key).rel}. Merge the two records, or rename one if they are different concepts.`);
    else names.set(key, rec);
  }

  // References.
  const ref = (rec, at, id, kinds) => {
    if (id === undefined || id === null) return null;
    const target = seen.get(id);
    if (!target) {
      const owner = aliasOwner.get(id);
      err(rec, at, owner ? `"${id}" is an alias. Refer to the record by its id "${owner.data.id}".` : `"${id}" does not exist. Create the record or correct the id.`);
      return null;
    }
    if (!kinds.includes(target.kind)) {
      err(rec, at, `"${id}" is a ${target.kind}; this place takes a ${kinds.join(' or ')}.`);
      return null;
    }
    return target;
  };
  for (const rec of good) {
    const d = rec.data;
    if (d.lifecycle) ref(rec, 'lifecycle.superseded_by', d.lifecycle.superseded_by, [rec.kind]);
    if (rec.kind === 'domain') ref(rec, 'parent', d.parent, ['domain']);
    if (rec.kind === 'capability') ref(rec, 'domain', d.domain, ['domain']);
    if (rec.kind === 'component') {
      arr(d.modules).forEach((m, i) => ref(rec, `modules[${i}]`, m, ['module']));
      const targets = arr(d.uses).map((u) => u.to);
      targets.forEach((to, i) => {
        const first = targets.indexOf(to);
        if (to === d.id) err(rec, `uses[${i}].to`, 'a component cannot use itself. Take this link out.');
        else if (first < i) err(rec, `uses[${i}].to`, `"${to}" is also the target of uses[${first}]. Say everything it is used for in one link.`);
        else ref(rec, `uses[${i}].to`, to, ['component']);
      });
    }
    if (rec.kind === 'feature') {
      const c = d.classification || {};
      ref(rec, 'classification.domain', c.domain, ['domain']);
      const cap = ref(rec, 'classification.capability', c.capability, ['capability']);
      arr(c.modules).forEach((m, i) => ref(rec, `classification.modules[${i}]`, m, ['module']));
      ref(rec, 'parent', d.parent, ['feature']);
      arr(d.workflows).forEach((w, i) => ref(rec, `workflows[${i}]`, w, ['workflow']));
      arr(d.rules).forEach((r, i) => ref(rec, `rules[${i}]`, r, ['rule']));
      const queued = good.some((t) => t.kind === 'exploration-task' && t.data.work === 'classify' && t.data.state !== 'complete' && `${t.data.target} ${t.data.objective}`.includes(d.id));
      if (!c.domain && !queued) warn(rec, 'classification.domain', `the feature has no owning domain. Name one with fmap set ${d.id} classification.domain <domain id>, after fmap new domain <domain id> --name <name> --write when the map has none that fits. Or queue a classify task that names it, with fmap task add --target ${d.id} --work classify --objective "<what to settle>".`);
      if (cap && c.domain && cap.data.domain && cap.data.domain !== c.domain) {
        warn(rec, 'classification', `capability ${c.capability} belongs to ${cap.data.domain}, and the feature belongs to ${c.domain}. Confirm the cross-domain classification.`);
      }
    }
    if (rec.kind === 'workflow') {
      arr(d.rules).forEach((r, i) => ref(rec, `rules[${i}]`, r, ['rule']));
      arr(d.steps).forEach((s, i) => ref(rec, `steps[${i}].outcome`, s.outcome, ['outcome']));
    }
    if (rec.kind === 'action') {
      const feat = ref(rec, 'feature', d.feature, ['feature']);
      ref(rec, 'outcome', d.outcome, ['outcome']);
      if (feat && !arr(feat.data.entry_points).some((e) => e.id === d.entry)) err(rec, 'entry', `${d.feature} has no entry point "${d.entry}". Name one of its entry_points ids.`);
      const { declared, coerce } = require('./action');
      for (const [key, decl] of Object.entries(d.inputs || {})) {
        const { type, fallback } = declared(String(decl));
        const c = fallback === undefined ? {} : coerce(type, fallback);
        if (c.error) err(rec, `inputs.${key}`, `the default "${fallback}" ${c.error}. Give a default that fits the type ${type}.`);
      }
      for (const [key, words] of Object.entries(d.facts || {})) {
        if (typeof words === 'string' && !words.includes('{value}')) err(rec, `facts.${key}`, 'one sentence for every value must hold {value}. Give a sentence per value instead when the values are a closed set.');
      }
      for (const [value, setting] of Object.entries(d.boundary_inputs || {})) {
        if (('input' in setting) === ('cannot' in setting)) err(rec, `boundary_inputs.${value}`, 'give exactly one of input, the input that sets the value, or cannot, why the action cannot set it.');
      }
      // The forbid routes are the forbid properties that the schema checks as a route.
      const forbidProps = schema.loadSchema('action.schema.json').properties.forbid.properties;
      for (const slot of Object.keys(forbidProps).filter((k) => forbidProps[k].$ref === '#/$defs/route')) {
        const route = d.forbid?.[slot];
        if (route && ('node' in route) === ('na' in route)) err(rec, `forbid.${slot}`, 'give exactly one of node, what the route tries, or na, why the route does not apply.');
      }
      if (d.forbid?.kind === 'page' && !d.forbid.typed_url) err(rec, 'forbid.typed_url', 'a page target needs a typed_url slot: the check types the page\'s URL and expects refusal.');
      const { PAGE_ROUTES, landsOn } = require('./action');
      const unlanded = d.forbid?.kind === 'page' ? PAGE_ROUTES.filter((slot) => !landsOn(d.forbid, slot) && (slot === 'typed_url' || d.forbid[slot]?.node)) : [];
      if (unlanded.length) err(rec, 'forbid.lands_on', `a page target needs lands_on, the page a user ends on when the product refuses a route, and ${unlanded.join(' and ')} name${unlanded.length === 1 ? 's' : ''} none. Give the block a lands_on, or the route its own. A check that only asserts the user is not on the target also passes on an error page.`);
      if (d.forbid?.direct_proc?.lands_on) err(rec, 'forbid.direct_proc.lands_on', 'a procedure call lands on no page. Take lands_on out of direct_proc.');
      // fmap action accept names its good input run, which is in the map only once fmap import puts it there.
      if (d.accepted?.evidence && seen.get(d.accepted.evidence)?.kind !== 'evidence') err(rec, 'accepted.evidence', `${d.accepted.evidence} is no record in the map. Import the good input run of the acceptance with fmap import <run folder>, or accept ${d.id} again.`);
      if (d.accepted && !d.accepted.proves) warn(rec, 'accepted.proves', `the acceptance has no proves sentence, so no person can see what the check proves. Accept ${d.id} again with --proves "<sentence>".`);
    }
    if (rec.kind === 'relationship') {
      const rule = REL_TYPES[d.type];
      const from = ref(rec, 'from', d.from, rule.from);
      const to = ref(rec, 'to', d.to, rule.to);
      if (from && to && rule.sameKind && from.kind !== to.kind) err(rec, 'type', `${d.type} joins two records of one kind; found ${from.kind} and ${to.kind}.`);
      if (d.from === d.to) err(rec, 'to', 'a relationship cannot join a record to itself.');
    }
    if (rec.kind === 'evidence') {
      arr(d.claims).forEach((c, i) => ref(rec, `claims[${i}].record`, c.record, CLAIMABLE));
      arr(d.contradicts).forEach((e, i) => ref(rec, `contradicts[${i}]`, e, ['evidence']));
      [].concat(d.supersedes || []).forEach((e) => ref(rec, 'supersedes', e, ['evidence']));
      // A file outside the repository, such as a run in a folder that is cleaned out, can vanish.
      arr(d.artifacts).forEach((a, i) => {
        if (!/^[a-z]+:\/\//i.test(a) && (path.isAbsolute(a) || /^([a-z]:[\\/]|\.\.([\\/]|$))/i.test(a))) warn(rec, `artifacts[${i}]`, `${a} lies outside the repository. Copy it into the map with fmap attach ${d.id} "${a}", and take this path out with fmap set ${d.id} artifacts- "${a}".`);
      });
      // reaffirm writes this method for claims carried as they were. A claim added or reworded since is a new reading.
      const old = typeof d.supersedes === 'string' && seen.get(d.supersedes);
      if (old && /^Re-read at [0-9a-f]{7}, and the claims still hold/.test(d.method || '')) {
        const was = new Set(arr(old.data.claims).map((c) => `${c.record}|${c.claim}`));
        if (arr(d.claims).some((c) => !was.has(`${c.record}|${c.claim}`))) warn(rec, 'method', `it says the claims still hold, and claims were added or changed since ${d.supersedes}. Say what you re-read and what you found, with fmap set ${d.id} method "<text>".`);
      }
    }
    if (rec.kind === 'exploration-task') {
      arr(d.blocked_by).forEach((t, i) => ref(rec, `blocked_by[${i}]`, t, ['exploration-task']));
      arr(d.evidence).forEach((e, i) => ref(rec, `evidence[${i}]`, e, ['evidence']));
    }
    if (rec.kind === 'checkpoint') ref(rec, 'active_task', d.active_task, ['exploration-task']);
    if (rec.kind === 'revision') {
      arr(d.changes).forEach((c, i) => ref(rec, `changes[${i}].record`, c.record, CLAIMABLE));
      arr(d.tasks).forEach((t, i) => ref(rec, `tasks[${i}]`, t, ['exploration-task']));
    }
  }
  if (map.manifest && map.manifest.sync) ref(manifestRec, 'sync.open_revision', map.manifest.sync.open_revision, ['revision']);

  // A relationship record must add a fact, not repeat one.
  const all = edges({ records: good });
  const derived = new Set(all.filter((e) => !e.via.startsWith('record ')).map((e) => `${e.from}|${e.type}|${e.to}`));
  const stored = new Map();
  for (const rec of good.filter((r) => r.kind === 'relationship')) {
    const key = `${rec.data.from}|${rec.data.type}|${rec.data.to}`;
    if (derived.has(key)) err(rec, '', `repeats an edge that a record field already states. Delete this relationship record.`);
    if (stored.has(key)) err(rec, '', `repeats ${stored.get(key).rel}. Delete one of them.`);
    else stored.set(key, rec);
  }

  // Hierarchies must be trees.
  for (const kind of ['domain', 'feature']) {
    const parent = new Map(good.filter((r) => r.kind === kind).map((r) => [r.data.id, r.data.parent]));
    for (const rec of good.filter((r) => r.kind === kind && r.data.parent)) {
      const path = [rec.data.id];
      for (let p = rec.data.parent; p; p = parent.get(p)) {
        if (path.includes(p)) {
          if (p === rec.data.id) err(rec, 'parent', `the ${kind} hierarchy loops: ${[...path, p].join(' -> ')}. Remove one parent link.`);
          break;
        }
        path.push(p);
      }
    }
  }

  for (const rec of good.filter((r) => r.kind === 'workflow')) checkWorkflow(rec, err, warn);

  // Evidence must carry the provenance its type calls for.
  const live = liveEvidence({ records: good });
  for (const rec of good.filter((r) => r.kind === 'evidence')) {
    const d = rec.data;
    if (NEEDS_COMMIT.includes(d.type) && !d.commit) err(rec, 'commit', `${d.type} evidence needs the exact commit it was observed at.`);
    if (NEEDS_SOURCE.includes(d.type) && !arr(d.sources).length) err(rec, 'sources', `${d.type} evidence needs at least one source with a path.`);
    if (d.type === 'executed_test') {
      const lacks = d.test ? ['name', 'result'].filter((k) => !d.test[k]).map((k) => `test.${k}`) : [];
      if (!d.test || lacks.length) err(rec, 'test', `executed_test evidence needs test: { name, command, result }, and it ${d.test ? `lacks ${lacks.join(' and ')}` : 'has no test'}. Name the test, the command that ran it, and passed, failed, skipped, or not_run.`);
    }
    if (NEEDS_RUNTIME.includes(d.type) && !d.runtime) err(rec, 'runtime', `${d.type} evidence needs runtime.environment.`);
    if ((d.type === 'executed_test' || NEEDS_RUNTIME.includes(d.type)) && !d.observed) err(rec, 'observed', 'record what was actually observed.');
    // Sync can tell a run is out of date only from the code it exercised, at the commit it ran.
    if (NEEDS_RUNTIME.includes(d.type) || d.type === 'executed_test') {
      if (!arr(d.sources).length) warn(rec, 'sources', `cite the product code this ${d.type.replace(/_/g, ' ')} exercised, so that sync can tell when that code changes.`);
      else if (!d.commit) err(rec, 'commit', 'sources need the commit the observation was made at, so that sync can compare them.');
    }
    // A check added anywhere in the procedure can falsify an absence, so its evidence watches the whole procedure,
    // or the whole file. checkSourceLocations confirms that the range starts where the procedure is declared.
    if (arr(d.claims).some((c) => c.absence)) {
      arr(d.sources).forEach((s, i) => {
        if (s.lines && !s.symbol) err(rec, `sources[${i}]`, 'a claim of absence rests on a whole procedure or a whole file. Give the procedure as "symbol" with "lines" covering all of it, or remove "lines".');
      });
      // "Does not check the status or the closing date" becomes half true when one of the two checks is added.
      // ponytail: reads only "or" in the clause after a negated verb; "and" there more often names what is checked.
      // The negation keeps "the check admits only an invited or enrolled Supplier" from matching.
      // Superseded evidence is history and stays as written, so only live evidence draws the warning.
      if (live.some((e) => e.id === d.id)) arr(d.claims).forEach((c, i) => {
        const m = c.absence && String(c.claim || '').match(/\b(?:not|never|neither|nor|no)\b[^,.;]*?\b(?:check|read|test|verif|validat|compar)\w*\s+([^,.;]*?\bor\b[^,.;]*)/i);
        if (m) warn(rec, `claims[${i}].claim`, `this claim of absence names more than one missing check ("${m[1].trim()}"). When the change adds one of them, the claim becomes half true. Write one claim of absence for each check.`);
        // "Does not read Session("X")" turns false when the code reads X for some other purpose, while the
        // check the claim is about can still be missing.
        const v = c.absence && String(c.claim || '').match(/\b(?:does not|doesn't|never)\s+(read|use|reference|look at)s?\b/i);
        if (v) warn(rec, `claims[${i}].claim`, `this claim of absence says what the code does not ${v[1].toLowerCase()}. The code can come to ${v[1].toLowerCase()} that value without making the check. Name the missing check and what follows from its absence, such as "does not refuse the question when clarifications are switched off".`);
      });
    }
    // A cited folder with no search term is flagged by any change under it. A cited folder records a search that
    // found nothing, so each claim that rests on it says something is absent.
    if (map.source && !d.repository && live.some((e) => e.id === d.id)) arr(d.sources).forEach((s, i) => {
      if (!s.path || !fs.statSync(path.join(map.source, s.path), { throwIfNoEntry: false })?.isDirectory()) return;
      if (!s.symbol) warn(rec, `sources[${i}]`, `${s.path} is a folder. Give the term you searched for as "symbol", so that sync flags this evidence only when a changed line holds it.`);
      arr(d.claims).forEach((c, j) => {
        if (!c.absence && store.restsOn(c, s)) warn(rec, `claims[${j}].absence`, `the claim rests on a search of the folder ${s.path}, which records that something is absent. Set absence to true.`);
      });
    });
    arr(d.claims).forEach((c, i) => arr(c.rests_on).forEach((sym, j) => {
      const hits = arr(d.sources).filter((s) => store.names(s, sym));
      if (!hits.length) err(rec, `claims[${i}].rests_on[${j}]`, `"${sym}" names no source of this evidence. Name the symbol of a source the claim rests on, or the path of a source with no symbol.`);
      const paths = new Set(hits.map((s) => s.path));
      if (hits.length > 1) err(rec, `claims[${i}].rests_on[${j}]`, `two sources have the symbol "${sym}", so rests_on cannot tell them apart. ${paths.size === hits.length ? `Name each by its path and symbol, such as "${hits[0].path}:${sym}".` : 'Give one of them a symbol of its own.'}`);
    }));
    if (arr(d.claims).length && arr(d.claims).every((c) => arr(c.rests_on).length) && live.some((e) => e.id === d.id)) arr(d.sources).forEach((s, i) => {
      if (!d.claims.some((c) => c.rests_on.some((n) => store.names(s, n)))) warn(rec, `sources[${i}]`, `no claim rests on ${s.symbol || s.path}, so a change to it flags no record. Name its ${s.symbol ? 'symbol' : 'path'} in the rests_on of each claim that rests on it, or take the source out.`);
    });
    checkPaths(rec, seen, ref, err);
    // A change anywhere in a long range flags every record whose claims rest on it, even a cosmetic edit.
    // ponytail: a fixed length. Lower it if broad ranges still flag records that a change could not alter.
    const LONG = 60;
    const loose = arr(d.claims).filter((c) => !arr(c.rests_on).length);
    const claimed = new Set(arr(d.claims).map((c) => c.record)).size;
    if (claimed > 1 && loose.length && live.some((e) => e.id === d.id)) arr(d.sources).forEach((s, i) => {
      const [a, b = a] = String(s.lines || '').split('-').map(Number);
      if (s.lines && b - a + 1 > LONG) warn(rec, `sources[${i}]`, `lines ${s.lines} of ${s.path} are ${b - a + 1} lines, and back claims on ${claimed} records. Cite the lines each claim rests on as a source of its own, with a symbol, and list those symbols in the claim's rests_on, so that a change flags only the records it can alter.`);
    });
    if (/^\s*TODO\b/.test(d.method || '')) err(rec, 'method', 'Replace the TODO with what you re-read and what you found.');
    if (d.observed_at && Date.parse(d.observed_at) > Date.now() + 5 * 60 * 1000) {
      warn(rec, 'observed_at', `${d.observed_at} is in the future. Right after you re-read the source, run fmap set ${d.id} observed_at now.`);
    }
    if (d.type === 'documentation' && live.some((e) => e.id === d.id)) {
      warn(rec, 'type', `documentation evidence takes its claims from a document, and the map is built from code only. Replace it with evidence of the code, or of what a person with authority over the business said: run fmap new evidence <id> --type source_trace --supersedes ${d.id}, or the same with --type stakeholder_confirmation.`);
    }
    if (d.type === 'stakeholder_confirmation') {
      arr(d.claims).forEach((c, i) => {
        if ((c.aspect || 'implemented') === 'implemented') {
          err(rec, `claims[${i}].aspect`, 'a stakeholder confirmation states intent or classification. It is not proof of implemented behaviour; set aspect to "intended" or "classification".');
        }
      });
    }
  }

  checkSourceLocations(map, live.filter((e) => e.commit && (arr(e.sources).some((s) => s.lines || s.symbol) || arr(e.claims).some((c) => c.absence))), good, err, warn);

  checkPathLines(map, live.filter((e) => e.commit && arr(e.paths).length), seen, err);
  checkAlways(map, live.filter((e) => e.commit && e.type === 'source_trace' && arr(e.claims).some((c) => c.always)), seen, warn);

  // Quality claims must be backed.
  const head = map.source ? map.head() : null;
  // Evidence whose commit is not in this repository cannot be compared, so it does not count as stale here.
  const stale = head ? new Set(require('./sync').stale({ ...map, records: good }, head).filter((s) => s.status !== 'unknown_commit').map((s) => s.evidence)) : null;
  const openRevision = map.manifest && map.manifest.sync && map.manifest.sync.open_revision;
  const support = new Map();
  for (const e of live) {
    for (const c of arr(e.claims)) {
      if (!support.has(c.record)) support.set(c.record, []);
      support.get(c.record).push({ evidence: e, aspect: c.aspect || 'implemented' });
    }
  }
  for (const rec of good) {
    const d = rec.data;
    const backing = support.get(d.id) || [];
    const k = d.knowledge;
    // A removed record keeps the assessment it had while the code held it, and its evidence describes older code.
    if (k && store.live(d)) {
      const types = SUPPORT[k.assessment];
      const implemented = backing.filter((b) => b.aspect === 'implemented').map((b) => b.evidence);
      const backers = types ? implemented.filter((e) => types.includes(e.type) && (e.type !== 'executed_test' || (e.test && e.test.result) === 'passed')) : [];
      if (types && !backers.length) {
        err(rec, 'knowledge.assessment', `"${k.assessment}" needs live evidence of type ${types.join(' or ')} that claims ${d.id}. Add the evidence or lower the assessment.`);
      }
      // An assessment made at the checked-out commit cannot rest on evidence that describes older code. While a
      // revision is open, sync is replacing that evidence, so the mismatch is only reported.
      if (stale && backers.length && backers.every((e) => stale.has(e.id))) {
        const ids = backers.map((e) => e.id).join(', ');
        const atHead = d.provenance && d.provenance.last_assessed_commit === head;
        if (atHead && !openRevision) err(rec, 'knowledge.assessment', `"${k.assessment}" is assessed at the checked-out commit, but the code changed under all of its evidence (${ids}). Gather evidence at this commit, or lower the assessment.`);
        else warn(rec, 'knowledge.assessment', `"${k.assessment}" rests only on stale evidence (${ids}). Synchronize to re-assess it.`);
      }
      if (k.assessment === 'contradicted' && !implemented.some((e) => arr(e.contradicts).length)) {
        err(rec, 'knowledge.assessment', `"contradicted" needs evidence that claims ${d.id} and lists the evidence it contradicts.`);
      }
      if (k.coverage === 'scoped_complete' && !k.scope) {
        err(rec, 'knowledge.scope', 'scoped_complete needs a statement of the scope that was examined.');
      }
      if (k.coverage === 'scoped_complete' && ['discovered', 'inferred', 'unknown'].includes(k.assessment)) {
        err(rec, 'knowledge.coverage', `scoped_complete cannot rest on an assessment of "${k.assessment}". Gather evidence or lower the coverage.`);
      }
    }
    // A severity tells a stakeholder how much a concern matters. Without the impact, it does not say why.
    if (d.severity && !d.impact) err(rec, 'impact', 'a severity needs an impact: who is affected and the consequence for the business.');
    arr(d.observations).forEach((o, i) => {
      if (o.severity && !o.impact) err(rec, `observations[${i}].impact`, 'a severity needs an impact: who is affected and the consequence for the business.');
    });
    if (rec.kind === 'rule') {
      arr(d.parameters).forEach((p, i) => {
        if (!('value' in p) && !p.setting) err(rec, `parameters[${i}]`, 'give the value, or the setting that holds it when the source does not fix it.');
        if (typeof p.value === 'string' && PLACEHOLDER.test(p.value)) err(rec, `parameters[${i}].value`, `"${p.value}" is not a value. Remove "value" and name the setting that holds it in "setting", or give the value the source fixes.`);
      });
      const intended = d.intended || { status: 'unknown' };
      if (intended.status !== 'unknown') {
        if (!intended.statement) err(rec, 'intended.statement', `an intended status of "${intended.status}" needs the intended statement.`);
        if (!backing.some((b) => b.aspect === 'intended')) err(rec, 'intended', `needs evidence with a claim on ${d.id} whose aspect is "intended".`);
      }
      const disc = d.discrepancy;
      const open = store.openDiscrepancy(d);
      if (open) {
        if (!disc.description) err(rec, 'discrepancy.description', 'describe how the implemented and intended behaviour disagree.');
        if (!intended.statement) err(rec, 'intended.statement', 'a discrepancy needs both the implemented statement and the intended statement.');
      }
      const concerns = [d.enforcement === 'display' ? 'is enforced only on screen' : '', open ? `has a ${disc.status} discrepancy` : ''].filter(Boolean);
      if (concerns.length && !d.severity && store.live(d)) warn(rec, 'severity', `the rule ${concerns.join(' and ')}, but has no severity, so fmap coverage lists it last as not rated. Rate it as "Concerns" in references/taxonomy.md describes, with fmap set ${d.id} severity <critical, high, medium, or low> impact "<who is affected and the consequence for the business>".`);
    }
  }

  const tasks = good.filter((r) => r.kind === 'exploration-task').map((r) => r.data);
  const goodMap = { ...map, records: good, byId: new Map(good.map((r) => [r.data.id, r])) };
  for (const g of gaps(goodMap)) if (!tasks.some((t) => covers(t, g))) (g.level === 'warning' ? warn : err)(seen.get(g.record), g.gap, g.text);

  for (const { name, areas } of systems(product)) {
    const gone = areas.filter((id) => !(store.kindOf(goodMap, id, 'domain') && store.live(store.dataOf(goodMap, id))));
    if (gone.length) err(manifestRec, 'product.works_with', `"${name}" names ${gone.join(', ')}, which is not a live business area. Run fmap works-with "${name}" --area <domain id>, once for each area that uses it.`);
    else if (!areas.length) warn(manifestRec, 'product.works_with', `"${name}" names no business area that uses it, so the manual's front picture draws it joined to nothing. Run fmap works-with "${name}" --area <domain id>, once for each area.`);
  }

  // Frontier and checkpoints.
  const openKeys = new Map();
  for (const rec of good.filter((r) => r.kind === 'exploration-task')) {
    const d = rec.data;
    if (['blocked', 'needs_review'].includes(d.state) && !d.stop_reason) err(rec, 'stop_reason', `a ${d.state} task needs a stop reason.`);
    if (d.state === 'complete' && arr(d.remaining).length) err(rec, 'remaining', 'a complete task has remaining work. Queue the work as new tasks and clear the list.');
    if (IN_PROGRESS.includes(d.state) && d.run == null) err(rec, 'run', `a ${d.state} task must belong to a run. Claim tasks with "fmap task next".`);
    if (d.state === 'complete') continue;
    if (openKeys.has(d.dedup_key)) err(rec, 'dedup_key', `duplicates the open task ${openKeys.get(d.dedup_key).rel}. Delete one.`);
    else openKeys.set(d.dedup_key, rec);
  }
  const seqs = new Map();
  for (const rec of good.filter((r) => r.kind === 'checkpoint')) {
    const d = rec.data;
    if (d.id !== `checkpoint.${String(d.seq).padStart(4, '0')}`) err(rec, 'seq', `does not match the id. Checkpoint ${d.seq} is named checkpoint.${String(d.seq).padStart(4, '0')}.`);
    if (seqs.has(d.seq)) err(rec, 'seq', `repeats ${seqs.get(d.seq).rel}.`);
    else seqs.set(d.seq, rec);
  }
  const cps = of({ records: good }, 'checkpoint').sort((a, b) => a.seq - b.seq);
  for (let i = 1; i < cps.length; i++) {
    if (cps[i].run < cps[i - 1].run) errors.push(`.feature-map/exploration/checkpoints/${cps[i].id}.json: run: run ${cps[i].run} follows run ${cps[i - 1].run}. Run numbers never go down.`);
  }

  // A sync is not finished while its revision is open.
  const openRevs = good.filter((r) => r.kind === 'revision' && r.data.status === 'open');
  const openId = map.manifest && map.manifest.sync ? map.manifest.sync.open_revision : null;
  for (const rec of openRevs) if (rec.data.id !== openId) err(rec, 'status', 'is open, and the manifest does not name it as the open revision. Set sync.open_revision or complete the revision.');
  if (openRevs.length > 1) err(openRevs[1], 'status', 'more than one revision is open. Complete one before starting another.');

  // Records that still lean on something retired.
  for (const e of all) {
    const to = seen.get(e.to);
    const from = seen.get(e.from);
    if (!to || !from || store.live(to.data) || e.type === 'supersedes') continue;
    if (store.live(from.data)) warn(from, '', `${e.type} points at ${e.to}, which is removed.`);
  }

  return { errors, warnings };
}

// Checks each cited symbol against the file as it was at the evidence commit, so a wrong line range is caught
// when it is written. Skipped when Git is absent or the commit is not in this repository.
function checkSourceLocations(map, evidence, good, err, warn) {
  const absent = (e) => arr(e.claims).some((c) => c.absence);
  const wanted = [...new Set(evidence.flatMap((e) => e.sources.filter((s) => s.lines || s.symbol || absent(e)).map((s) => `${e.commit}:${s.path}`)))];
  if (!wanted.length) return;
  const files = store.readBlobs(map.source, wanted);
  if (!files) return;
  const byId = new Map(good.map((r) => [r.data.id, r]));
  for (const e of evidence) {
    const rec = byId.get(e.id);
    e.sources.forEach((s, i) => {
      const text = files.get(`${e.commit}:${s.path}`);
      if (text === undefined) return;
      const lines = text.split(/\r?\n/);
      const at = `sources[${i}]`;
      let [from, to] = [1, lines.length];
      if (s.lines) {
        [from, to = from] = s.lines.split('-').map(Number);
        if (to < from) return err(rec, `${at}.lines`, `"${s.lines}" ends before it starts.`);
        if (to > lines.length) return err(rec, `${at}.lines`, `"${s.lines}" runs past the end of ${s.path}, which has ${lines.length} lines at ${e.commit.slice(0, 7)}.`);
      }
      if (!s.symbol) return;
      const has = store.symbolIn(s.symbol);
      const found = lines.map((l, n) => (has(l) ? n + 1 : 0)).filter(Boolean);
      // Text on many lines of the file proves little about which lines the claim rests on, unless the file
      // declares it: a procedure is defined once and may be called often. A document or a test names its subject
      // on many lines by nature, such as a ticket id in a changelog or the procedure each test case calls.
      const esc = s.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const earlierNames = '(?:[\\w$]+\\s*(?:=[^,()\\[\\]{}"\']*)?,\\s*)*';
      const declared = new RegExp(`\\b(?:(?:function|sub|def|class|procedure|property\\s+(?:get|let|set))\\s+|(?:const|let|var|dim)\\s+${earlierNames})${esc}\\b`, 'i');
      if (found.length > COMMON && !['documentation', 'existing_test'].includes(e.type) && !lines.some((l) => declared.test(l))) {
        warn(rec, `${at}.symbol`, `"${s.symbol}" appears on ${found.length} lines of ${s.path}, so it does not show which lines the claim rests on. Use text that marks the condition itself, such as a control id, a setting name, or a message the check shows.`);
      }
      // A declaration may sit under lines that mark it, such as decorators or attributes: lines at its indent that
      // start with a mark rather than a word. The range may start at the first of them.
      const decl = found.find((n) => n >= from);
      const indent = (l) => l.match(/^\s*/)[0];
      const marks = decl && lines.slice(from - 1, decl - 1).every((l) => /^\s*[^\w\s)\]}]/.test(l) && indent(l) === indent(lines[decl - 1]));
      if (s.lines && arr(e.claims).some((c) => c.absence) && !marks) {
        return err(rec, `${at}.lines`, `a claim of absence covers the whole of "${s.symbol}", so "${s.lines}" must start at the line that declares it, or at the first of the lines directly above it that mark it, such as decorators.${found.length ? ` "${s.symbol}" appears at line(s) ${found.slice(0, 5).join(', ')}.` : ''}`);
      }
      if (found.some((n) => n >= from && n <= to)) return;
      err(rec, at, `"${s.symbol}" is not in ${s.lines ? `lines ${s.lines} of ` : ''}${s.path} at ${e.commit.slice(0, 7)}. ${found.length ? `It appears at line(s) ${found.slice(0, 5).join(', ')}; correct the range.` : 'It does not appear in the file; correct the symbol or the path.'}`);
    });
  }
}

function checkPaths(rec, seen, ref, err) {
  const { paths, sources, claims } = rec.data;
  const first = new Map();
  arr(paths).forEach((p, i) => {
    const at = `paths[${i}]`;
    if (['record', 'task', 'technical'].filter((k) => k in p).length !== 1) err(rec, at, 'give exactly one of record, the record that describes the path, task, the open task that will, or technical, why the path means nothing to the business.');
    const key = `${p.path}:${p.line}`;
    if (first.has(key)) err(rec, at, `repeats line ${p.line} of ${p.path}, which paths[${first.get(key)}] accounts for. Delete one of them.`);
    else first.set(key, i);
    if (!arr(sources).some((s) => s.path === p.path)) err(rec, `${at}.path`, `no source of this evidence cites ${p.path}. Correct the path, or add the source the line is in.`);
    if (!p.record || !ref(rec, `${at}.record`, p.record, CLAIMABLE)) return;
    if (!p.means) err(rec, `${at}.means`, `say in one sentence what happens on this path, as ${p.record} describes it.`);
    if (seen.get(p.record).kind !== 'rule') return;
    const onRule = claims.filter((c) => c.record === p.record);
    const holds = (s) => s.path === p.path && (!s.lines || (p.line >= range(s.lines).from && p.line <= range(s.lines).to));
    if (!onRule.length) err(rec, `${at}.record`, `this evidence makes no claim on ${p.record}. Add the claim that line ${p.line} of ${p.path} supports, or name the record the line does support.`);
    else if (!onRule.some((c) => arr(sources).some((s) => holds(s) && store.restsOn(c, s)))) err(rec, `${at}.record`, `the claim on ${p.record} rests on no source that holds line ${p.line} of ${p.path}. Add line ${p.line} to the lines of a source the claim rests on, or cite it as a source and name that source in the claim's rests_on.`);
  });
}

function checkPathLines(map, evidence, seen, err) {
  const read = cited(map, evidence);
  for (const e of evidence) e.paths.forEach((p, i) => {
    const text = read.text(e, p.path);
    if (text === undefined || pathAt(text, p.path, p.line)) return;
    err(seen.get(e.id), `paths[${i}].line`, `line ${p.line} of ${p.path} at ${e.commit.slice(0, 7)} starts no decision and no call that fmap finds. Run "fmap paths ${e.id}" to list the lines that do.`);
  });
}

function checkAlways(map, evidence, seen, warn) {
  const read = cited(map, evidence);
  for (const e of evidence) e.claims.forEach((c, i) => {
    const at = c.always && decidingLine(read, e, c);
    if (at) warn(seen.get(e.id), `claims[${i}].always`, `line ${at.line} of ${at.path} decides something, so the rule may have a condition. When it has one, say it in the rule, and run fmap set ${e.id} claims.${i}.always null --json. When it has none, let the claim rest only on lines that decide nothing.`);
  });
}

function checkWorkflow(rec, err, warn) {
  const d = rec.data;
  const steps = arr(d.steps);
  if (!steps.length) return;
  const ids = new Set();
  for (const s of steps) {
    if (ids.has(s.id)) err(rec, 'steps', `step id "${s.id}" is used twice.`);
    ids.add(s.id);
  }
  if (!arr(d.entry_steps).length) err(rec, 'entry_steps', 'a workflow with steps needs at least one entry step.');
  arr(d.entry_steps).forEach((s, i) => {
    if (!ids.has(s)) err(rec, `entry_steps[${i}]`, `"${s}" is not a step of this workflow.`);
  });
  const out = new Map(steps.map((s) => [s.id, []]));
  const pairs = new Set();
  arr(d.transitions).forEach((t, i) => {
    if (!ids.has(t.from)) err(rec, `transitions[${i}].from`, `"${t.from}" is not a step of this workflow.`);
    if (!ids.has(t.to)) err(rec, `transitions[${i}].to`, `"${t.to}" is not a step of this workflow.`);
    if (!ids.has(t.from) || !ids.has(t.to)) return;
    const key = `${t.from}|${t.to}|${t.condition || ''}`;
    if (pairs.has(key)) err(rec, `transitions[${i}]`, 'repeats an earlier transition.');
    pairs.add(key);
    out.get(t.from).push(t);
  });
  checkStatuses(rec, err);
  checkActors(rec, err);
  checkSettings(rec, err, warn);
  checkDaysAndColumns(rec, err);
  const route = arr(d.diagram && d.diagram.main_route);
  const off = route.findIndex((id, i) => (i ? !arr(out.get(route[i - 1])).some((t) => t.to === id) : !arr(d.entry_steps).includes(id)));
  if (off >= 0) {
    const why = off ? `no transition leads from "${route[off - 1]}" to "${route[off]}"` : `"${route[0]}" is not an entry step`;
    err(rec, `diagram.main_route[${off}]`, `${why}. The main route starts at an entry step and follows transitions. Run fmap diagram ${d.id} --main-route <step>,<step>,... to set it.`);
  }
  const stages = arr(d.diagram && d.diagram.stages);
  if (stages.length) {
    const run = `Run fmap diagram ${d.id} --stage <id>=<name>:<step>,<step>,... once for each stage.`;
    const fix = `Every step but an ending belongs to one stage. ${run}`;
    const first = stageOf(stages);
    for (const s of steps) {
      const holders = stages.filter((st) => arr(st.steps).includes(s.id)).map((st) => st.id);
      if (holders.length > 1) err(rec, 'diagram.stages', `step "${s.id}" is in ${holders.length} stages: ${holders.join(', ')}. ${fix}`);
      if (!first.has(s.id) && s.type !== 'outcome') err(rec, 'diagram.stages', `step "${s.id}" is in no stage. ${fix}`);
    }
    const notEndings = new Set(steps.filter((s) => s.type !== 'outcome').map((s) => s.id));
    for (const st of stages) {
      for (const id of arr(st.steps)) if (!ids.has(id)) err(rec, 'diagram.stages', `stage "${st.id}" lists "${id}", which is not a step of this workflow. ${run}`);
      if (!arr(st.steps).some((id) => notEndings.has(id))) err(rec, 'diagram.stages', `stage "${st.id}" holds no step but endings. Each stage holds at least one step that is not an ending. ${run}`);
    }
  }
  const partial = !d.knowledge || ['unexplored', 'partial'].includes(d.knowledge.coverage);
  for (const s of steps) {
    const leaving = out.get(s.id);
    if (s.type === 'outcome') {
      if (!s.outcome) err(rec, `steps.${s.id}`, 'an outcome step needs the id of its outcome record.');
      if (leaving.length) err(rec, `steps.${s.id}`, 'an outcome step ends the workflow and has no transitions out.');
      continue;
    }
    if (s.type === 'decision') {
      if (leaving.length < 2 && !(partial && leaving.length === 1)) err(rec, `steps.${s.id}`, 'a decision needs at least two transitions out.');
      if (leaving.length === 1) warn(rec, `steps.${s.id}`, 'only one branch of this decision is recorded. Queue a task for the others.');
      if (leaving.some((t) => !t.condition)) err(rec, `steps.${s.id}`, 'every transition out of a decision needs a condition.');
    }
    if (!leaving.length) {
      const msg = 'the step leads nowhere. Add a transition, or end the branch with an outcome step.';
      if (partial) warn(rec, `steps.${s.id}`, msg + ' Queue a task for the unexplored branch.');
      else err(rec, `steps.${s.id}`, msg);
    }
  }
  const reached = new Set(arr(d.entry_steps).filter((s) => ids.has(s)));
  const todo = [...reached];
  while (todo.length) {
    for (const t of out.get(todo.pop())) {
      if (!reached.has(t.to)) {
        reached.add(t.to);
        todo.push(t.to);
      }
    }
  }
  // One broken transition cuts off every step after it. Report the first cut-off step of each chain, and name
  // the steps after it, so one cause reads as one error.
  const lost = new Set(steps.map((s) => s.id).filter((id) => !reached.has(id)));
  const fed = new Set([...lost].flatMap((id) => arr(out.get(id)).filter((t) => t.to !== id).map((t) => t.to)));
  const covered = new Set();
  // Roots first; a loop of cut-off steps that nothing else leads to is reported from its first step.
  for (const id of [...[...lost].filter((x) => !fed.has(x)), ...lost]) {
    if (covered.has(id)) continue;
    covered.add(id);
    const after = new Set();
    const next = [id];
    while (next.length) {
      for (const t of arr(out.get(next.pop()))) {
        if (lost.has(t.to) && t.to !== id && !after.has(t.to)) {
          after.add(t.to);
          covered.add(t.to);
          next.push(t.to);
        }
      }
    }
    err(rec, `steps.${id}`, `no path from an entry step reaches this step${after.size ? `, nor the ${after.size} step(s) after it: ${[...after].join(', ')}` : ''}.`);
  }
}

const KINDS_WITH_ACTORS = ['swimlane', 'process', 'sequence', 'service_blueprint'];

function checkActors(rec, err) {
  const d = rec.data;
  const kind = d.diagram && d.diagram.kind;
  if (!KINDS_WITH_ACTORS.includes(kind)) return;
  const actors = arr(d.actors);
  const drawing = `a ${kind.replace('_', ' ')} names who does each step`;
  for (const s of arr(d.steps)) {
    if (actors.includes(s.actor)) continue;
    const fix = `Run fmap set ${d.id} steps.${s.id}.actor "<actor>" with one of actors (${actors.join(', ')}), or fmap set ${d.id} actors+ "<actor>" to add one.`;
    err(rec, `steps.${s.id}.actor`, s.actor
      ? `"${s.actor}" is not one of the workflow's actors, and ${drawing} from them. ${fix}`
      : `${drawing}, and this step names no actor. ${fix}`);
  }
}

function checkStatuses(rec, err) {
  const statuses = new Set(arr(rec.data.steps).map((s) => s.status).filter(Boolean));
  arr(rec.data.transitions).forEach((t, i) => {
    if (t.if_status && !statuses.has(t.if_status)) err(rec, `transitions[${i}].if_status`, `no step sets the status "${t.if_status}". Name a status that a step's status sets, or remove if_status.`);
  });
}

function checkSettings(rec, err, warn) {
  const d = rec.data;
  const settings = new Map(arr(d.settings).map((s) => [s.id, s]));
  const useListed = (field) => `Name a setting and one of its values from settings with fmap set ${d.id} ${field} '{"<setting>": "<value>"}' --json, or`;
  const newValue = (id) => ({ id, name: '<name>', answer: '<answer>' });
  const addSetting = (field, id, valueId) => `${useListed(field)} add the setting with fmap set ${d.id} settings+ '${JSON.stringify({ id, name: '<name>', set_by: 'setup', question: '<question>', values: [newValue(valueId)] })}' --json.`;
  const addValue = (field, id, valueId) => `${useListed(field)} add the value with fmap set ${d.id} settings.${id}.values+ '${JSON.stringify(newValue(valueId))}' --json.`;
  const conditions = [
    ...arr(d.settings).map((s) => [`settings.${s.id}.applies_when`, s.applies_when, `settings.${s.id}.applies_when`]),
    ...arr(d.steps).map((s) => [`steps.${s.id}.only_when`, s.only_when, `steps.${s.id}.only_when`]),
    ...arr(d.transitions).map((t, i) => [`transitions[${i}].only_when`, t.only_when, `transitions.${t.from}->${t.to}.only_when`]),
    ...arr(d.triggers).map((t, i) => [`triggers[${i}].only_when`, t.only_when, `triggers.${i}.only_when`]),
  ];
  for (const [field, onlyWhen, setAt] of conditions) {
    for (const [id, valueId] of conditionSets(onlyWhen).flatMap(Object.entries)) {
      const values = settings.has(id) ? arr(settings.get(id).values).map((v) => v.id) : [];
      if (!settings.has(id)) err(rec, field, `"${id}" is not one of the workflow's settings (${[...settings.keys()].join(', ') || 'none'}). ${addSetting(setAt, id, valueId)}`);
      else if (!values.includes(valueId)) err(rec, field, `"${valueId}" is not a value of the setting "${id}" (${values.join(', ')}). ${addValue(setAt, id, valueId)}`);
    }
  }
  const said = (sets) => conditionWords(sets, ([id, value]) => `${id} is ${value}`);
  for (const m of impossibleMoves(d)) {
    err(rec, `steps.${m.step}.only_when`, `the step moves the status from "${m.from}" to "${m.to}" only when ${said(m.when)}, and the status is "${m.from}" only when ${said(m.fromWhen)}. The setting${m.clash.length > 1 ? 's' : ''} ${m.clash.map((id) => `"${id}"`).join(', ')} cannot be both, so the move never happens. Fix the step's only_when with fmap set ${d.id} steps.${m.step}.only_when '{"<setting>": "<value>"}' --json, or the only_when of the steps that set "${m.from}": ${m.setters.join(', ')}.`);
  }
  const printable = [...settings.values()].filter((s) => settingKind(s) !== 'choice').map((s) => s.id);
  for (const s of arr(d.steps)) {
    for (const id of arr(s.shows).filter((x) => !printable.includes(x))) err(rec, `steps.${s.id}.shows`, `"${id}" is not one of the workflow's value or list settings (${printable.join(', ') || 'none'}). Run fmap set ${d.id} steps.${s.id}.shows '["<setting>"]' --json with a value or list setting.`);
  }
  for (const s of settings.values()) {
    if (!s.read_from) warn(rec, `settings.${s.id}.read_from`, `say where the live value sits, so an agent can fill a setup's settings file. Run fmap set ${d.id} settings.${s.id}.read_from "<table and column, or where else it sits>".`);
    if (settingKind(s) !== 'choice') {
      if (!s.when_empty) err(rec, `settings.${s.id}.when_empty`, `a value or list setting needs the words a reader sees when a setup leaves it empty. Run fmap set ${d.id} settings.${s.id}.when_empty "<words>".`);
      continue;
    }
    if (!arr(s.values).length) err(rec, `settings.${s.id}.values`, `a choice setting needs the values it can take. Run fmap set ${d.id} settings.${s.id}.values+ '{"id":"<value>","name":"<name>","answer":"<answer>"}' --json once for each value.`);
    if (!s.question) err(rec, `settings.${s.id}.question`, `a setting needs the question the manual asks a reader who is not sure of it. Run fmap set ${d.id} settings.${s.id}.question "<question>".`);
    for (const v of arr(s.values).filter((x) => !x.answer)) err(rec, `settings.${s.id}.values.${v.id}.answer`, `a setting's value needs the answer a reader picks for it. Run fmap set ${d.id} settings.${s.id}.values.${v.id}.answer "<answer>".`);
  }
}

const MOST_BLUEPRINT_COLUMNS = 6;

function checkDaysAndColumns(rec, err) {
  const d = rec.data;
  for (const s of arr(d.steps).filter((step) => step.when)) {
    const { offset_days: first, repeat_days: every, repeat_until_days: until } = s.when;
    const field = `steps.${s.id}.when`;
    if (until !== undefined && !every) err(rec, field, `repeat_until_days needs repeat_days, how many days apart the step repeats. Run fmap set ${d.id} ${field}.repeat_days <days> --json.`);
    else if (until !== undefined && typeof first === 'number' && until <= first) err(rec, field, `the step repeats until day ${until}, which is not after its first day ${first}. Run fmap set ${d.id} ${field}.repeat_until_days <day> --json, counting days from the anchor as offset_days does.`);
  }
  const stages = arr(d.diagram && d.diagram.stages);
  if (d.diagram && d.diagram.kind === 'service_blueprint' && stages.length > MOST_BLUEPRINT_COLUMNS) {
    err(rec, 'diagram.stages', `a service blueprint draws its stages as columns, at most ${MOST_BLUEPRINT_COLUMNS}, and this one has ${stages.length}. Run fmap diagram ${d.id} --stage <id>=<name>:<step>,<step>,... once for each of at most ${MOST_BLUEPRINT_COLUMNS} stages.`);
  }
}

module.exports = { validateMap, KINDS, SUMMARY_ADVICE, RUNTIME: SUPPORT.runtime_verified };
