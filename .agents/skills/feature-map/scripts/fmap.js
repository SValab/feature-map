#!/usr/bin/env node
'use strict';
// Command-line entry point for the feature-map skill. Needs Node 18 or later and nothing else.
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const { arr, of } = store;
const { validateMap, SUMMARY_ADVICE, RUNTIME } = require('./lib/validate');
const { gaps } = require('./lib/gaps');
const graph = require('./lib/graph');
const frontier = require('./lib/frontier');
const sync = require('./lib/sync');
const { coverage } = require('./lib/coverage');
const { impact } = require('./lib/impact');
const { survey, recordsOf, unchecked, leftOut, inPart } = require('./lib/paths');
const migration = require('./lib/migrate');
const releases = require('./lib/release');
const handovers = require('./lib/handovers');
const mainRoute = require('./lib/main-route');
const compaction = require('./lib/compact');
const worksWith = require('./lib/works-with');
const { Stop } = frontier;
const { andList, cut, plural } = require('./lib/prose');

const QUEUE_ANOTHER = () => 'fmap task add --target <record id> --work <work> --objective "<what to do>", which queues another task';
const TASK_COMMANDS = {
  state: (id) => `fmap task set ${id} --state <state>`,
  work: QUEUE_ANOTHER,
  target: QUEUE_ANOTHER,
  claimed_at: () => 'fmap task next, which claims a task',
  verdicts: (id) => `fmap task verdict ${id} <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>"`,
  no_second_reader: (id) => `fmap task done ${id} --no-second-reader "<why>"`,
  no_paths: (id) => `fmap task done ${id} --no-paths "<why>"`,
};
const LEVEL_PLURALS = { task: 'tasks', area: 'areas' };

// Names the files where this copy of the skill differs from the feature-map repo beside the map's repo, or beside
// the nearest folder above the map that has one, as for a map in <repo>/maps/<name>/.
function skillDrift(root) {
  const mine = path.join(__dirname, '..');
  const master = (dir) => path.join(dir, '..', 'feature-map', '.claude', 'skills', 'feature-map');
  let up = path.resolve(root);
  while (!fs.existsSync(master(up)) && path.dirname(up) !== up) up = path.dirname(up);
  const source = master(up);
  if (!fs.existsSync(source) || fs.realpathSync(source) === fs.realpathSync(mine)) return null;
  const files = (dir) => fs.readdirSync(dir, { recursive: true })
    .filter((f) => !/^(fixture|node_modules)([\\/]|$)|[\\/]node_modules([\\/]|$)/.test(f) && fs.statSync(path.join(dir, f)).isFile());
  const text = (dir, f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n') : null);
  const differ = [...new Set([...files(mine), ...files(source)])].filter((f) => text(mine, f) !== text(source, f)).sort();
  if (!differ.length) return null;
  return `This copy of the feature-map skill, ${mine}, differs from ${source} in ${differ.slice(0, 2).join(' and ')}${differ.length > 2 ? ` and ${differ.length - 2} more file(s)` : ''}. Copy the skill again from ${source}.`;
}

const USAGE = `Usage: node fmap.js <command> [--root <dir>] [--source <repo>]

  --source names the repository the map reads, for a map that sits outside it. Without it, the manifest's
  source, a path from the map root, names it; without that, the map reads the repository that holds it. Git
  reads the source, and action scripts run in it.

  init --name <product name> [--summary <text>]   Create .feature-map/ in the current directory
  summary <text>                                  Set the product's summary, the lead of the manual's front page
  about [--audience <text>] [--strength <text>]...
                                                  Print or set who the product is for and what sets it apart, which
                                                  the manual's About page shows. Give --strength once for each item:
                                                  the items of one command replace the whole list
  works-with [<name> [--summary <text>] [--area <domain id>]... | <name> --remove]
                                                  Print the outside systems the product works with, or add, change,
                                                  or remove one. --area names a business area that uses it, which
                                                  the manual's front picture joins it to. The areas of one command
                                                  replace the ones it held
  migrate                                         Bring a map an older fmap wrote to schema ${store.SCHEMA_VERSION}. Every other
                                                  command refuses an older map. Every command, migrate too,
                                                  refuses a map a newer fmap wrote. Safe to run again: it
                                                  changes only what is still to change
  status                                          Revision, counts, run, open work, sync state
  validate                                        Check every record. Exit 1 on any error
  new <kind> <id> [--name <text>] [--type <evidence type>] [--repo <path> [--repository <url>]]
                  [--supersedes <evidence id>]... [--write]
                                                  Print a skeleton record to fill in, or write it with --write. Kinds:
                                                  domain, capability, module, component, feature, workflow, rule,
                                                  outcome, relationship, action, evidence. For evidence read in another
                                                  repository, --repo <path> fills in its origin URL and checked-out commit.
                                                  --repository <url> gives the URL people clone it from, for a
                                                  repository with no origin URL.
                                                  --supersedes starts evidence that replaces other evidence, with a
                                                  claim to write for each record the old evidence claimed
  schema <kind>                                   Print the fields a record of that kind takes, with what each holds.
                                                  A * marks a required field. Kinds: those of new, and
                                                  exploration-task, checkpoint, revision
  set <id> <field> <value> [<field> <value>]... [--json] [--add [--after <item>] | --remove]
                                                  Change fields of a record, such as statement or claims.0.claim.
                                                  Several pairs change several fields that this kind of record takes;
                                                  a field ending in + appends the value to that list, and one
                                                  ending in - takes out the item the value names. observed_at now
                                                  writes the current time.
                                                  --json reads each value that is JSON as JSON and keeps any other
                                                  value as text, so one command can set a statement and a list.
                                                  Set text that starts with [, {, or a quote mark, or that reads as
                                                  a number, true, false, or null, in a command without --json.
                                                  --json @<file> reads the JSON from that file. With --json,
                                                  null takes the field out. --add appends
                                                  the value to a list, or inserts it after the item --after names, and a JSON list adds
                                                  each of its items; --remove takes the item out. --add and
                                                  --remove take one field. A list item is named by its id,
                                                  a transition by "from->to", a source by "path:symbol", or
                                                  any item by its whole value, as in transitions.a->b.condition.
                                                  A text item or claim can also be named by the start of its text,
                                                  in --after, --remove, and a field path; in a path, give the start
                                                  before its first dot.
  diagram <workflow id> [--kind <kind>] [--layout top_down|spine_and_exits] [--main-route <step>,<step>,...]
          [--stage <id>=<name>:<step>,<step>,...]...
                                                  Write the workflow's diagram choice, made by references/diagrams.md,
                                                  with the fingerprint of the workflow's current shape. Options
                                                  left out keep the choice's current value, so with none it renews
                                                  the fingerprint of a choice that still fits. Give --stage once for
                                                  each stage, in order, to split the diagram; the --stage options
                                                  replace every stage the choice had
  main-route [<area or task>...]                  Write the product's main route, made by references/diagrams.md: the
                                                  areas most work passes through, in order, or the tasks. The
                                                  manual's front picture draws its arrows darker. Stores the
                                                  fingerprint of the handovers on the route. With no ids, it renews
                                                  the fingerprint of the route chosen before
  attach <evidence id> <file or folder>...        Copy a file the repository is to keep with the evidence to
                                                  .feature-map/artifacts/<evidence id>/ and list each copy in the
                                                  evidence's artifacts. A run's captured files are temporary, so
                                                  leave them in the run folder
  ignore <pattern>...                             Add paths that hold no product to the manifest's ignore list, such
                                                  as notes/ or **/*.log, and close the queued discover tasks for them
  find <words...> [--limit <n>]                   Search the map for records that mention the words
  show <id or alias>                              One record with its edges, evidence, and open tasks
  paths <feature id or evidence id> [--json]      List each line of the cited code that decides something, or calls
                                                  a procedure that does, with what accounts for it, and how many
                                                  decisions the cited lines leave out of a file's top level. Exit 2
                                                  while a line is not accounted for. --json prints those lines by evidence
                                                  id: complete the entry of each with record and means, task, or
                                                  technical, and add it with fmap set <evidence id> paths+ '<entry>' --json

  explore start --runtime <how to run the product, or "none: <why>"> [--scope <prefix>] [--budget <n>] [--note <text>]
  task add --target <t> --work <w> --objective <text> [--origin <o>] [--scope <s>]
           [--importance 1-5] [--uncertainty 1-5] [--cost 1-5] [--blocked-by <task>]... [--mandatory]
                                                  A fill task lists the target's gaps, and fmap validate lets them
                                                  pass while it is open, and a listed warning after it is complete
  task add --untraced                             Queue a trace task for each feature with an empty manual page that has
                                                  none: one marked discovered, or one with no workflow, rule, or evidence.
                                                  fmap task done refuses every task while one has none
  task next                                      Resume the interrupted task, or claim the best queued one
  task done <id> [--done <step>]... [--evidence <id or a,b>]... [--no-remaining] [--force]
            [--no-second-reader <why>] [--no-paths <why>]
                                                  Validate, complete a claimed task from any state, and checkpoint. --evidence takes one id or a comma list.
                                                  Refuses while evidence the task wrote has a warning, unless --force,
                                                  while a gap the task covers remains, other than a warning, and while
                                                  the paths of live evidence name the task for a line.
                                                  Refuses a trace task until evidence was saved since it was claimed,
                                                  fmap paths finds nothing unaccounted for, the records hold a
                                                  sentence for every two paths that name them, other tasks hold
                                                  no more than half of the paths, each rule cites its
                                                  condition, each api entry point has called_by, and each record has
                                                  a verdict, or --no-second-reader says why there is none.
                                                  --no-paths says why the cited code decides nothing
  task verdict <task id> <record id> <holds|corrected|doubtful> --note <text>
                                                  Keep what a second reader found on a record of a trace task. --note
                                                  says the case tried, and the code that settles it. A new verdict on
                                                  a record replaces the one before it. A verdict stops counting when
                                                  the words of the record change, and when the task goes back to queued
  task set <id> [--state <s>] [--done <step>]... [--remaining <item>]... [--no-remaining]
           [--evidence <id or a,b>]... [--stop-reason <text>] [--note <text>]
                                                  --note adds dated words to the task and leaves its objective
  task close <id> --done <what was established> [--evidence <id or a,b>]... [--no-paths <why>]
                                                  Complete a task whose work was done outside a run. --evidence takes one id or a comma list
  task list [--state <s>] [--all]                 --state in_progress lists every claimed task
  checkpoint [--note <text>] [--limitation <text>]...

  sync [<baseline>] [<target>]                    Find what a source change may affect; open a revision
  sync classify <record>... <classification> [--note <text>] [--cause <changed file>]... [--corrected]
                                                  --cause names each file whose change made the difference;
                                                  --corrected says the record was also wrong before the change
  sync classify --from <file>                     Classify from a JSON list of {"records": [...], "classification",
                                                  "note", "cause", "corrected"}
  sync complete                                   Close the revision once nothing is unresolved
  sync report [<revision id>]                     Print the feature-impact report of the revision, or of the open
                                                  revision when no id is given
  sync finish [--task <id>]... [--from <file>]    Run the end of a sync in order: task done for each --task,
                                                  sync classify --from, sync complete, checkpoint, and sync report
                                                  for the revision that was open.
                                                  Stops at the first step that fails, and names the steps left
  reaffirm <evidence id>... [--target <commit>] [--drop <record>]... [--removed <record>]... [--draft]
           [--add-source <source>]... [--drop-source <source>]...
                                                  After re-reading, write a successor at the target commit with the
                                                  same claims and the line ranges carried forward. --drop leaves out
                                                  the claims on a record and prints them; --removed also marks the
                                                  record removed, for functionality the change took away; --draft
                                                  writes a successor whose claims you correct with "fmap set". A source is "path",
                                                  "path:symbol", or "path:symbol:lines" at the target commit; the
                                                  source options take one evidence id and combine with --draft.
                                                  Source and document readings
                                                  only; a test or a run must be repeated
  stale [<target>]                                Evidence whose source changed since it was recorded

  release [<label>]                               Name a release: freeze the draft of what changed for readers
                                                  since the last release, at the commit the map is synchronized
                                                  to. Without a label, suggests the branch name when it matches
                                                  the manifest's release_branches (release/* by default), else a
                                                  tag at that commit
  release note <record> <note>                    Write the plain-words note for readers on one change in the
                                                  draft. sync classify --note writes it too
  compact [--dry-run]                             Delete from the working tree the working log the map no longer
                                                  needs: superseded evidence, complete tasks of earlier runs, older
                                                  checkpoints, and revisions a release holds. Deletes only files Git
                                                  holds unchanged, and the manual stays the same. Refuses while a
                                                  revision is open or a task is in progress. --dry-run prints what it
                                                  would delete and deletes nothing

  action run <id> --env <environment> [--input <key>=<value>]... [--commit <commit>] [--work <folder>]
                                                  Run the action's navigate script, then its check script, and
                                                  write the run record to a new run folder under
                                                  <work folder>/<product id>/. The map is unchanged. The work
                                                  folder is --work, else FMAP_WORK, else fmap-work in the temp
                                                  directory. The scripts get the run folder in FMAP_RUN_DIR, and
                                                  the run record lists the files they write there. --env says
                                                  where it ran. --commit names the commit that environment runs,
                                                  when it is not the checked-out one; without it, the action's
                                                  version script, if it has one, names it. Exit 1 when the run
                                                  fails
  action accept <id> --env <environment> [--input <key>=<value>]... --bad-input <key>=<value>... [--commit <commit>]
         [--work <folder>] [--proves <sentence>]
                                                  Show that the check can fail: run it without navigate, then the
                                                  action with the bad inputs over the good ones, and expect both to
                                                  fail; then run the action with the good inputs, and expect it to
                                                  pass. Each run goes to its own run folder, as for action run, and
                                                  the two that must fail hold an accept-probe file. In the map, only
                                                  the acceptance on the action changes, and since, when the action
                                                  has none, becomes the commit the runs were at. --proves is one
                                                  business sentence saying what the check proves, which the
                                                  acceptance keeps. Without it, the sentence of the last acceptance
                                                  stays, unless the check changed since. Exit 1 when any of the
                                                  three goes the other way. For a forbid block with lands_on, the
                                                  good input run must also show the typed URL landing on that page.
                                                  The acceptance names the good input run: import it with fmap import
  action accept <id> --failed-run <run folder> --passed-run <run folder> [--proves <sentence>]
                                                  Accept from two runs of the current check that ran already: one
                                                  that failed in its check, as on the code before a fix, and one that
                                                  passed, as on the fixed code. No script runs. since, when the
                                                  action has none, becomes the commit of the passed run. The
                                                  acceptance names the passed run: import it with fmap import
  action applies <id> <branch>                    Say whether the action applies to the branch: only when its since
                                                  commit is an ancestor of the branch tip
  import <run folder>                             Write the run record in a run folder to the map's evidence,
                                                  without its list of files. supersedes and the cited sources are
                                                  worked out again from the map, at the run's commit. Refuses a
                                                  commit this repository lacks, an action the map lacks, a run
                                                  already in the map, and an accept run that had to fail. A failed
                                                  run queues a reinvestigate task. Only imported runs count
                                                  toward an action's trust

  coverage                                        Print the coverage report: the concerns to act on, what the map
                                                  has examined, and what it has yet to examine
  manual [--out <dir>] [--zip] [--developer]      Build the product manual, a folder of linked pages that opens from
                                                  disk, in .feature-map/manual/ or the folder --out names. --zip
                                                  also writes <product>-manual-unreleased.zip beside the folder.
                                                  It builds while the map still has gaps. --developer builds a copy
                                                  that also shows security defects, recommendations, the agents'
                                                  limitations, intended statements, discrepancies, and the coverage
                                                  page. Its folder and zip names end in
                                                  -developer-security-problems-do-not-send
  manual --setup-template <file>                  Write a blank settings file that lists every workflow setting, for
                                                  an agent to fill from one setup's database and environment. The
                                                  file names a customer, so it must lie outside the repository
  manual --setup <file> [--out <dir>] [--zip]     Build the manual for the setup a filled settings file describes:
                                                  only its routes, its settings stated as facts, its values and
                                                  lists printed in the steps, and its name and read date on every
                                                  page. A setting the file leaves out stays a question
  graph-diff <rev-a> [<rev-b>]                    Records added, removed, and changed between two commits

<command> --help prints the usage of that command.
Exit codes: 0 ok, 1 error, 2 task add found the task already queued or paths found a line not accounted for, 3 budget exhausted, 4 no ready task.`;

function parse(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) {
      pos.push(argv[i]);
      continue;
    }
    const key = argv[i].slice(2);
    // These flags take no value, so "set <id> limitations --add <text>" keeps the text as the value.
    const value = !['json', 'add', 'remove', 'corrected', 'draft', 'force', 'zip', 'developer', 'dry-run', 'untraced'].includes(key) && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    (opt[key] = opt[key] || []).push(value);
  }
  return { pos, opt };
}

const { pos, opt } = parse(process.argv.slice(2));
const one = (key, fallback) => (opt[key] ? opt[key][opt[key].length - 1] : fallback);
const many = (key) => (opt[key] || []).filter((v) => v !== true);
const need = (key) => {
  const v = one(key);
  if (v === undefined || v === true) throw new Stop(`Missing --${key}.`);
  return v;
};
const int = (key, fallback) => {
  const v = one(key, fallback);
  if (v === undefined || v === null) return null;
  if (!/^\d+$/.test(String(v))) throw new Stop(`--${key} takes a whole number.`);
  return Number(v);
};
const say = (s) => console.log(s);
const sourceOpt = () => {
  if (one('source') === true) throw new Stop('--source takes the path of the repository the map reads.');
  return one('source');
};
const load = (root) => store.load(root, { source: sourceOpt() });

function openMap() {
  const root = store.findRoot(one('root', process.cwd()));
  if (!root) throw new Stop('No .feature-map/manifest.json here or in any parent directory. Run "fmap init --name <product>".');
  const map = load(root);
  if (!map.manifest) throw new Stop(`.feature-map/manifest.json cannot be read: ${map.manifestError}`);
  return map;
}

// The validation error of an acceptance that names a run the map does not hold yet. fmap import fixes it.
const unimportedRun = (e) => /^\.feature-map\/actions\/[^:]+: accepted\.evidence: /.test(e);

// The map, when it has no validation error that the command cannot fix. allow tells the errors the command fixes.
function checked(map, allow = () => false) {
  const errors = validateMap(map).errors.filter((e) => !allow(e));
  if (errors.length) throw new Stop(`The map has ${errors.length} validation error(s). Run "fmap validate" and fix them first.`);
  return map;
}

function standing(d) {
  const k = d.knowledge || { coverage: 'unexplored', assessment: 'unknown' };
  return `${k.assessment}, ${k.coverage}`;
}

// A list item is named by its id, such as a workflow step, or by its whole value. A transition can also be
// named by its two ends, such as "check-supplier->check-lines", and a source by "path" or "path:symbol".
const same = (item, x) => {
  if (item && typeof item === 'object' && item.id !== undefined) return item.id === x;
  if (item && typeof item === 'object' && item.from !== undefined && x === `${item.from}->${item.to}`) return true;
  if (item && typeof item === 'object' && item.path !== undefined && (x === item.path || x === `${item.path}:${item.symbol}`)) return true;
  return JSON.stringify(item) === JSON.stringify(x);
};

// The position of the item x names in list, or -1. A text item, a claim, or an observation can also be named by the
// start of its text, so a long sentence need not be typed in full.
const itemText = (item) => (typeof item === 'string' ? item : item && typeof (item.claim || item.statement) === 'string' ? item.claim || item.statement : null);
const position = (list, x, field) => {
  const at = list.findIndex((item) => same(item, x));
  if (at >= 0 || typeof x !== 'string') return at;
  const starts = list.filter((item) => itemText(item) !== null && itemText(item).startsWith(x));
  if (starts.length > 1) throw new Stop(`${starts.length} items of ${field} start with ${JSON.stringify(x)}. Give more of the text.`);
  return list.indexOf(starts[0]);
};

// Changes one field of a record's data for "fmap set". With known, the set of fields a record of its kind takes,
// the field must start with one of them, so that a value split into several arguments is refused rather than read
// as more fields. With add, the value is
// appended to the list the field names, as with --add. With remove, the item the value names is taken out, as
// with --remove.
// Whether a schema lets the field hold null. Only top-level fields do, among them a commit.
function nullable(kind, keys) {
  if (keys.length > 1 || !kind) return false;
  const def = JSON.stringify((require(`../schemas/${kind}.schema.json`).properties || {})[keys[0]] || {});
  return def.includes('"null"') || def.includes('#/$defs/commit');
}

function setField(data, field, value, known, add = !!opt.add, remove = !!opt.remove) {
  const keys = field.split('.');
  if (['id', 'kind', 'schema_version'].includes(keys[0])) throw new Stop(`${keys[0]} names the record. Write a new record instead.`);
  if (known && !known.has(keys[0])) throw new Stop(`${keys[0]} is not a field of this kind of record. A value that holds spaces or a quote mark split into several. Quote it.`);
  // "now" stamps the current time, for evidence written by hand just after the source was read.
  let v = keys.at(-1) === 'observed_at' && value === 'now' ? store.now() : value;
  if (opt.json) {
    // "@<file>" reads the JSON from a file, so a value with quote marks needs no shell quoting.
    let text = value;
    if (value.startsWith('@')) {
      try {
        text = fs.readFileSync(value.slice(1), 'utf8');
      } catch (e) {
        throw new Stop(`--json: cannot read ${value.slice(1)}: ${e.message}`);
      }
    }
    try {
      v = JSON.parse(text);
    } catch (e) {
      // Plain text among JSON values stays text, so one command can set a statement and a list. A value that
      // starts like JSON, or comes from a file, is meant as JSON.
      if (value.startsWith('@') || /^\s*[[{"]/.test(text)) throw new Stop(`--json: ${value} is not JSON: ${e.message}`);
    }
    if (keys.at(-1) === 'observed_at' && v === 'now') v = store.now();
  }
  let node = data;
  for (let i = 0; i < keys.length - 1; i++) {
    let k = keys[i];
    // Inside a list, a key that is not a position names an item, as in "transitions.a->b.condition".
    if (Array.isArray(node) && !/^\d+$/.test(k)) {
      let at = node.findIndex((item) => same(item, k));
      // An item named by a path holds the dots of the path, as in "sources.src/views.py:decide.lines".
      for (let j = i + 1; at < 0 && j < keys.length - 1; j++) {
        const longer = keys.slice(i, j + 1).join('.');
        at = node.findIndex((item) => same(item, longer));
        if (at >= 0) keys.splice(i, j - i + 1, (k = longer));
      }
      let byText = false;
      if (at < 0) {
        at = position(node, k, keys.slice(0, i).join('.'));
        byText = at >= 0;
      }
      const list = keys.slice(0, i).join('.');
      if (at < 0) {
        const hint = node.some((item) => itemText(item) !== null) ? ', or by the start of its text (give the start before its first dot)' : '';
        throw new Stop(`No item of ${list} is "${k}". Name a list item by its position, its id, a transition by its ends such as "a->b"${hint}.`);
      }
      node = node[at];
      if (typeof node === 'string') throw new Stop(`${field}: an item of ${list} that is text has no fields. Replace it with ${list}- and ${list}+.`);
      if (byText && !Object.hasOwn(node, keys[i + 1])) throw new Stop(`${field}: "${keys[i + 1]}" is not a field of the item that "${k}" names. Give the start before its first dot.`);
      continue;
    }
    if (Array.isArray(node) && Number(k) >= node.length) throw new Stop(`${field}: ${keys.slice(0, i).join('.')} has ${node.length} items, so there is no item ${k}.`);
    if (node[k] === undefined) node[k] = {};
    node = node[k];
    if (typeof node !== 'object' || node === null) throw new Stop(`${field}: ${k} holds a value, not an object or a list.`);
  }
  const last = keys.at(-1);
  if (Array.isArray(node) && !/^\d+$/.test(last)) throw new Stop(`${field}: ${keys.slice(0, -1).join('.')} is a list. Name a field of one item, such as ${keys.slice(0, -1).join('.')}.<id>.<field>, or use --add or --remove.`);
  // A JSON list adds each of its items, so several steps or transitions go in with one command.
  const items = opt.json && Array.isArray(v) ? v : [v];
  if (add && last === 'claims' && items.some((x) => typeof x === 'string')) {
    throw new Stop(`A claim names its record. Run fmap set ${data.id} claims+ '{"record": "<id>", "claim": "<text>"}' --json`);
  }
  if (add || remove) {
    if (add && node[last] === undefined) node[last] = [];
    if (!Array.isArray(node[last])) throw new Stop(`--add and --remove change a list, and ${field} is not a list.`);
  }
  // Text that reads as a JSON object, added to a list of objects, was meant as JSON.
  if (add && !opt.json && typeof v === 'string' && /^\s*\{/.test(v) && !node[last].some((item) => typeof item === 'string')) {
    let parsed = null;
    try {
      parsed = JSON.parse(v);
    } catch {
      // Not JSON, so it stays text.
    }
    if (parsed && typeof parsed === 'object') throw new Stop(`${field} takes objects, and ${JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}...` : v)} is JSON. Run the command again with --json.`);
  }
  if (remove) {
    const at = position(node[last], v, field);
    if (at < 0) throw new Stop(`No item of ${field} is ${JSON.stringify(v)}. Name a list item by its id, a transition by its ends such as "a->b", the start of its text, or its whole value with --json.`);
    node[last].splice(at, 1);
  } else if (add && opt.after) {
    // With --json, --after may name an item that has no id by its whole value, such as a transition.
    let after = one('after');
    if (opt.json) {
      try {
        after = JSON.parse(after);
      } catch {
        // A plain id is not JSON, and stays as it is.
      }
    }
    const i = position(node[last], after, field);
    if (i < 0) throw new Stop(`No item of ${field} is "${after}". --after takes the id of a list item, the ends of a transition such as "a->b", the start of its text, or its value.`);
    node[last].splice(i + 1, 0, ...items);
  } else if (add) node[last].push(...items);
  // A field that held a number or a flag keeps its type, so plain text does not silently replace it.
  else if (!opt.json && typeof node[last] === 'number' && v.trim() !== '' && Number.isFinite(Number(v))) node[last] = Number(v);
  else if (!opt.json && typeof node[last] === 'boolean' && ['true', 'false'].includes(v)) node[last] = v === 'true';
  // JSON null takes the field out, unless the field may hold null, such as a task's scope.
  else if (opt.json && v === null && !nullable(data.kind, keys)) delete node[last];
  else node[last] = v;
}

const commands = {
  init() {
    const root = path.resolve(one('root', process.cwd()));
    const file = path.join(root, '.feature-map', 'manifest.json');
    if (fs.existsSync(file)) throw new Stop(`${file} already exists.`);
    const name = need('name');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const repo = store.sourceOf(root, null, { source: sourceOpt() });
    store.writeJson(file, {
      schema_version: store.SCHEMA_VERSION,
      product: { id: `product.${slug}`, name, summary: one('summary', '') },
      repository: store.remoteUrl(repo),
      ...(repo === root ? {} : { source: path.relative(root, repo) }),
      sync: { last_synchronized_commit: store.head(repo), open_revision: null },
      release_branches: 'release/*',
    });
    migration.ignoreBuilt(path.dirname(file));
    releases.captureBaseline(store.load(root));
    say(`Created ${file}`);
  },

  migrate() {
    const done = migration.migrate(openMap());
    say(done.length ? [...done, 'Commit the map.'].join('\n') : `The map is at schema ${store.SCHEMA_VERSION}. Nothing changed.`);
  },

  status() {
    const map = openMap();
    const { errors, warnings } = validateMap(map);
    const head = map.head();
    const counts = {};
    for (const r of map.records) counts[r.kind] = (counts[r.kind] || 0) + 1;
    const tasks = frontier.tasks(map);
    const byState = {};
    for (const t of tasks) byState[t.state] = (byState[t.state] || 0) + 1;
    const cp = frontier.latest(map);
    const active = tasks.filter((t) => frontier.IN_PROGRESS.includes(t.state));
    say(`Root: ${map.root}`);
    say(`Product: ${map.manifest.product.name}`);
    say(`Checked-out commit: ${head || 'not a Git repository'}${head ? ` (${map.git('rev-parse', '--abbrev-ref', 'HEAD')}). Cite it in new evidence.` : ''}`);
    say(`Time now: ${store.now()}`);
    say(`Records: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
    say(`Validation: ${errors.length} error(s), ${warnings.length} warning(s)`);
    const SHOWN = 5;
    for (const m of [...errors.map((e) => `ERROR ${e}`), ...warnings.map((w) => `WARNING ${w}`)].slice(0, SHOWN)) say(`  ${m}`);
    if (errors.length + warnings.length > SHOWN) say(`  ${errors.length + warnings.length - SHOWN} more. "fmap validate" lists them all.`);
    say(`Run: ${cp ? `run ${cp.run}, last checkpoint ${cp.id} at ${cp.created_at}, scope ${cp.scope || 'everything'}, budget ${cp.budget || 'none'}` : 'none started'}`);
    say(`Tasks: ${Object.entries(byState).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
    for (const t of active) say(`Interrupted: ${t.id} is ${t.state} (${t.objective})`);
    const s = map.manifest.sync;
    const moved = head && s.last_synchronized_commit && (sync.diff(map.source, s.last_synchronized_commit, head) || []).some((c) => !c.path.startsWith('.feature-map/'));
    say(`Last synchronized commit: ${s.last_synchronized_commit || 'none'}${moved ? ' (the source has changed since; run "fmap sync")' : ''}`);
    if (head && s.last_synchronized_commit && map.revParse(s.last_synchronized_commit) !== head) {
      const [at, synced] = [head, s.last_synchronized_commit].map((c) => c.slice(0, 7));
      say(`The source is at ${at}, and the map was last synchronized at ${synced}. Stale evidence, assessments, and the coverage report are measured at ${at}. To read the map as synchronized, pass --source with a checkout at ${synced}.`);
    }
    say(`Open revision: ${s.open_revision || 'none'}`);
    if (head) say(`Stale evidence: ${new Set(sync.stale(map, head).map((s) => s.evidence)).size}`);
    const resting = [...errors, ...warnings].filter((m) => /stale evidence|code changed under all of its evidence/.test(m)).length;
    if (resting) say(`Records whose assessment rests only on stale evidence: ${resting}. "fmap validate" lists them.`);
  },

  validate() {
    const map = load(store.findRoot(one('root', process.cwd())) || path.resolve(one('root', process.cwd())));
    const { errors, warnings } = validateMap(map);
    const drift = skillDrift(map.root);
    if (drift) warnings.push(drift);
    for (const w of warnings) say(`WARNING ${w}`);
    for (const e of errors) say(`ERROR ${e}`);
    say(`${map.records.length} record(s): ${errors.length} error(s), ${warnings.length} warning(s).`);
    if (errors.length) process.exitCode = 1;
  },

  new() {
    const map = openMap();
    const [, kind, id] = pos;
    const k = store.KINDS[kind];
    const kinds = [...store.ENTITY_KINDS, 'relationship', 'action', 'evidence'];
    if (!kinds.includes(kind)) throw new Stop(`Usage: fmap new <${kinds.join('|')}> <id>`);
    if (!id || !id.startsWith(k.prefix)) throw new Stop(`A ${kind} id starts with "${k.prefix}", for example ${k.prefix}order.submit.`);
    if (map.byId.has(id)) throw new Stop(`${id} already exists.`);
    const head = map.head();
    // Empty strings fail validation on purpose: each one marks a field to fill in, or to remove when it does not
    // apply. Empty lists are valid and may stay empty.
    const base = { schema_version: store.SCHEMA_VERSION, id, kind };
    const known = { knowledge: { coverage: 'unexplored', assessment: 'inferred', limitations: [] }, provenance: { first_observed_commit: head, last_assessed_commit: head } };
    const named = { ...base, name: one('name', ''), summary: '' };
    const live = { lifecycle: { status: 'active' } };
    let data;
    if (kind === 'evidence') {
      const type = one('type', 'source_trace');
      const ran = RUNTIME.includes(type);
      data = { ...base, type, commit: head, sources: [], claims: [{ record: '', claim: '' }], method: '' };
      // Evidence read in another repository names that repository and its own commit, not this one's.
      if (opt.repository && !opt.repo) throw new Stop('--repository names the URL of the repository --repo reads, so it needs --repo.');
      if (opt.repo) {
        const other = path.resolve(one('repo'));
        const otherHead = store.head(other);
        if (!otherHead) throw new Stop(`${other} is not a Git repository.`);
        const changed = store.git(other, 'diff', '--name-only', 'HEAD');
        if (changed) throw new Stop(`${other} has changes to tracked files, so no commit matches what you read: ${changed.split('\n').join(', ')}. Cite a clean checkout made with \`git worktree add <path> HEAD\` in that repository.`);
        if (one('repository') === true) throw new Stop('--repository takes the URL people clone the repository from.');
        const repository = one('repository') || store.remoteUrl(other);
        if (!repository) throw new Stop(`${other} has no origin URL that identifies it. Pass the URL people clone it from with --repository <url>.`);
        data = { ...base, type, repository, ...data, commit: otherHead };
      }
      // A record that replaces earlier evidence, such as a check that makes a claim of absence false, starts
      // with the records the earlier evidence made claims about, each claim left empty to write.
      const replaced = many('supersedes');
      if (replaced.length) {
        // Evidence that other new evidence at this commit already supersedes may be replaced again, so that each
        // check a change adds gets a record of its own.
        const evidence = map.records.filter((r) => r.kind === 'evidence').map((r) => r.data);
        for (const r of replaced) {
          if (!map.byId.has(r) || map.byId.get(r).kind !== 'evidence') throw new Stop(`No evidence record has the id "${r}".`);
          if (evidence.some((e) => [].concat(e.supersedes || []).includes(r) && e.commit !== head)) throw new Stop(`${r} is superseded by evidence at another commit. Name the evidence that replaced it.`);
        }
        // A record that another replacement of the same evidence already claims needs no second claim.
        const claimed = new Set(evidence.filter((e) => [].concat(e.supersedes || []).some((r) => replaced.includes(r))).flatMap((e) => arr(e.claims).map((c) => c.record)));
        const records = [...new Set(replaced.flatMap((r) => arr(map.byId.get(r).data.claims).map((c) => c.record)))].filter((r) => !claimed.has(r));
        Object.assign(data, { claims: records.length ? records.map((record) => ({ record, claim: '' })) : data.claims, supersedes: replaced.length === 1 ? replaced[0] : replaced });
      }
      if (type === 'executed_test') data.test = { name: '', command: '', result: '' };
      if (ran) data.runtime = { environment: '', conditions: '' };
      if (ran || type === 'executed_test') Object.assign(data, { observed: '', artifacts: [] });
      Object.assign(data, { observed_at: store.now(), limitations: [] });
    } else {
      data = {
        relationship: () => ({ ...base, type: '', from: '', to: '', summary: '', ...known }),
        action: () => ({ ...named, feature: '', entry: '', outcome: '', inputs: {}, navigate: `${id}/navigate.js`, check: `${id}/check.js`, ...live }),
        // Most domains are top-level, so the skeleton has no parent. Add one with fmap set for a sub-domain.
        domain: () => ({ ...named, aliases: [], ...live, ...known }),
        capability: () => ({ ...named, domain: '', aliases: [], ...live, ...known }),
        module: () => ({ ...named, aliases: [], ...live, ...known }),
        component: () => ({ ...base, type: '', name: named.name, summary: '', modules: [], uses: [], aliases: [], ...live, ...known }),
        feature: () => ({
          ...named, parent: '', aliases: [], ...live, classification: { domain: '', capability: '', modules: [] }, actors: [], preconditions: [], observations: [],
          entry_points: [{ id: 'entry.', type: '', description: '' }], workflows: [], rules: [], ...known, knowledge: { ...known.knowledge, assessment: 'discovered' },
        }),
        workflow: () => ({ ...named, aliases: [], ...live, triggers: [], actors: [], entry_steps: [], steps: [], transitions: [], rules: [], external_effects: [], ...known }),
        rule: () => {
          const { summary, ...rest } = named;
          return { ...rest, statement: '', aliases: [], ...live, preconditions: [], conditions: [], parameters: [], outcomes: [], exceptions: [], enforcement: 'unknown', intended: { status: 'unknown' }, ...known };
        },
        // An outcome that only ends a workflow is assessed through that workflow, so it carries no knowledge block.
        outcome: () => ({ ...named, ...live, provenance: known.provenance }),
      }[kind]();
    }
    const file = `.feature-map/${k.dir}/${id}.json`;
    // An empty field that takes one of a few values names them, so the record can be filled in without the schema.
    const choices = require('./lib/schema').validate(`${kind}.schema.json`, data).filter((m) => /: "" is not one of /.test(m)).map((m) => ` ${m.replace(/: "" is not one of /, ' takes one of: ')}.`).join('');
    // Printing by default lets the agent write the finished record in one step. Some agent hosts refuse to
    // overwrite a file they have not read, so a skeleton on disk would cost a read and a second write.
    if (opt.write) {
      store.put(map, kind, data);
      return say(`Wrote ${file}. Fill in each empty string, or remove its field when it does not apply.${choices} Empty lists may stay empty. Then run "fmap validate".`);
    }
    // Only the record goes to standard output, so it can be saved straight to its file.
    console.error(`Write this to ${file}, or run the command again with --write. Fill in each empty string, or remove its field when it does not apply.${choices} Empty lists may stay empty.`);
    say(JSON.stringify(data, null, 2));
  },

  schema() {
    const kind = pos[1];
    if (!store.KINDS[kind]) throw new Stop(`Usage: fmap schema <${Object.keys(store.KINDS).join('|')}>`);
    say(`${kind} (schemas/${kind}.schema.json). A * marks a required field.`);
    say(require('./lib/schema').fields(`${kind}.schema.json`).join('\n'));
  },

  find() {
    const map = openMap();
    // ponytail: suffix stripping, not real stemming. "approving" finds "approval"; "went" does not find "go".
    const stem = (w) => {
      const s = w.replace(/(ions?|ments?|ing|ed|es|al|ly|s)$/, '');
      return s.length >= 3 ? s : w;
    };
    const words = pos.slice(1).map((w) => stem(w.toLowerCase()));
    if (!words.length) throw new Stop('Give at least one word to search for.');
    const hits = new Map();
    const complete = new Set();
    const where = new Map();
    const bump = (id, n) => hits.set(id, (hits.get(id) || 0) + n);
    // The sentence that holds the words, so a reader sees why a record matched, such as a rule that restates
    // another rule's behaviour in its exceptions. Sentences holding every word come first.
    const SKIP = new Set(['id', 'name', 'aliases', 'kind', 'schema_version', 'provenance']);
    const isId = (v) => /^[a-z]+(\.[a-z0-9-]+)+$/.test(v);
    const sentences = (v, at, out) => {
      if (typeof v === 'string') { if (!isId(v)) for (const s of v.split(/(?<=[.!?])\s+/)) out.push([at, s]); }
      else if (Array.isArray(v)) v.forEach((x) => sentences(x, at, out));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SKIP.has(k)) sentences(x, at ? `${at}.${k}` : k, out);
      return out;
    };
    const quote = ([at, s]) => `${at}: "${s.length > 160 ? `${s.slice(0, 157)}...` : s}"`;
    const has = (s, test) => test.call(words, (w) => s.toLowerCase().includes(w));
    const pick = (list) => {
      const all = list.filter(([, s]) => has(s, words.every));
      return [...all, ...list.filter((x) => !all.includes(x) && has(x[1], words.some))].slice(0, 3);
    };
    for (const r of map.records) {
      if (!r.data) continue;
      const body = JSON.stringify(r.data).toLowerCase();
      const title = `${r.data.id} ${r.data.name || ''} ${arr(r.data.aliases).join(' ')}`.toLowerCase();
      const n = words.reduce((sum, w) => sum + (title.includes(w) ? 3 : body.includes(w) ? 1 : 0), 0);
      if (!n) continue;
      if (store.ENTITY_KINDS.includes(r.kind) || r.kind === 'action') {
        bump(r.data.id, n);
        if (words.every((w) => body.includes(w))) complete.add(r.data.id);
        if (!words.every((w) => title.includes(w))) {
          const s = pick(sentences(r.data, '', []));
          if (s.length) where.set(r.data.id, s.map(quote));
        }
      }
      // Evidence and relationships lead back to the records they are about.
      if (r.kind === 'evidence') {
        for (const c of arr(r.data.claims)) {
          const claim = c.claim.toLowerCase();
          if (words.some((w) => claim.includes(w))) bump(c.record, 1);
          if (words.every((w) => claim.includes(w))) complete.add(c.record);
          if (!where.has(c.record) && words.some((w) => claim.includes(w))) where.set(c.record, pick(sentences(c.claim, `${r.data.id} claim`, [])).map(quote));
        }
      }
      if (r.kind === 'relationship') {
        for (const id of [r.data.from, r.data.to]) {
          bump(id, 1);
          if (words.every((w) => body.includes(w))) complete.add(id);
        }
      }
    }
    let ranked = [...hits].filter(([id]) => map.byId.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (!ranked.length) return say('No record mentions those words. The map may not cover this yet.');
    // Records holding every word answer the search; the rest are shown only when none does.
    if (complete.size) ranked = ranked.filter(([id]) => complete.has(id));
    else say('No record mentions every word. Records that mention some of them:');
    const limit = int('limit') ?? ranked.length;
    if (ranked.length > limit) say(`Showing ${limit} of ${ranked.length}.`);
    for (const [id] of ranked.slice(0, limit)) {
      const r = map.byId.get(id);
      say(`${id}  [${r.kind}]  ${r.data.name || r.data.type}  (${standing(r.data)})`);
      for (const q of where.get(id) || []) say(`    ${q}`);
    }
  },

  // Changes one field of a record, so a correction needs no file edit. A dotted path reaches into objects, and
  // a number in it picks a list item, such as claims.0.claim.
  set() {
    const map = openMap();
    const [, id, ...rest] = pos;
    const got = pos.slice(1);
    const split = 'A value that holds spaces or a quote mark split into several. Quote it, or write it to a file and pass --json @<file>.';
    if (!id || rest.length < 2 || rest.length % 2) {
      throw new Stop(`Usage: fmap set <id> <field> <value> [<field> <value>]... [--json] [--add [--after <item>] | --remove]. It takes the id and pairs of a field and a value, and got ${got.length} argument(s)${got.length ? `: ${got.map((x) => JSON.stringify(x.length > 40 ? `${x.slice(0, 40)}...` : x)).join(' ')}` : ''}. ${got.length > 3 ? split : 'Give the record id, the field, and the value.'}`);
    }
    const rec = map.byId.get(id);
    if (!rec) throw new Stop(`No record has the id "${id}".`);
    const pairs = [];
    for (let i = 0; i < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]);
    if (pairs.length > 1 && (opt.add || opt.remove)) throw new Stop('--add and --remove change one field. Among other fields, end a list field with + to add an item, or with - to take out the item that the start of its text names, as in fmap set <id> outcomes- "<start of old text>" outcomes+ "<new text>".');
    for (const root of rec.kind === 'exploration-task' ? pairs.map(([field]) => field.replace(/[+-]$/, '').split('.')[0]) : []) {
      if (TASK_COMMANDS[root]) throw new Stop(`fmap set does not change the ${root} of a task. Use ${TASK_COMMANDS[root](id)}.`);
    }
    // Evidence from a complete task is a fixed observation. Only a claim may be added or reworded.
    const done = rec.kind === 'evidence' && map.records.find((t) => t.kind === 'exploration-task' && t.data.state === 'complete' && arr(t.data.evidence).includes(id));
    if (done) {
      for (const [field] of pairs) {
        const base = field.replace(/[+-]$/, '');
        const root = base.split('.')[0];
        if (root === 'commit' || root === 'sources' || (base === 'claims' && !field.endsWith('+') && !opt.add)) {
          throw new Stop(`${id} came from ${done.data.id}, which is complete, so its commit, sources, and existing claims stay as they are. You may add a claim drawn from the same sources at the same commit, or reword one. For a new source or a different result, write a successor that sets supersedes, such as with fmap reaffirm ${id} --draft. See verify.md.`);
        }
      }
    }
    const data = JSON.parse(JSON.stringify(rec.data));
    // "field+" appends the value to that list and "field-" takes the item it names out, so one command can
    // replace a list item and change other fields.
    const known = pairs.length > 1 ? new Set([...Object.keys(rec.data), ...Object.keys(require(`../schemas/${rec.kind}.schema.json`).properties || {})]) : null;
    for (const [field, value] of pairs) {
      const end = /[+-]$/.test(field) ? field.at(-1) : '';
      setField(data, end ? field.slice(0, -1) : field, value, known, end === '+' || !!opt.add, end === '-' || !!opt.remove);
    }
    store.put(map, rec.kind, data);
    const file = `/${id}.json:`;
    const mine = validateMap(load(map.root)).errors.filter((e) => String(e).includes(file));
    say(`Set ${pairs.map(([f]) => f).join(', ')} of ${id}.`);
    // An edit made in several steps, such as a workflow step before its transitions, is invalid between steps.
    // The change is written, so the command succeeds; "task done" and "validate" refuse what is still wrong.
    // The first few errors are enough to steer the next step, and "fmap validate" lists them all.
    if (mine.length) say(`${id} has ${mine.length} validation error(s) still to fix${mine.length > 3 ? '. The first 3, and "fmap validate" lists all of them' : ''}:`);
    for (const e of mine.slice(0, 3)) say(`  ERROR ${e}`);

  },

  diagram() {
    const map = openMap();
    const [, id] = pos;
    const rec = map.byId.get(id);
    const usage = 'fmap diagram <workflow id> [--kind <kind>] [--layout top_down|spine_and_exits] [--main-route <step>,<step>,...] [--stage <id>=<name>:<step>,<step>,...]...';
    if (!rec || rec.kind !== 'workflow') throw new Stop(`Usage: ${usage}. ${id ? `"${id}" is not a workflow.` : 'Name the workflow.'}`);
    const was = rec.data.diagram || {};
    const list = (text) => text.split(',').map((s) => s.trim());
    const route = one('main-route');
    const stage = (text) => {
      const m = /^([^=:]+)=(.+):([^:]*)$/.exec(text);
      if (!m) throw new Stop(`--stage takes <id>=<name>:<step>,<step>,..., such as --stage "checks=Check the order:check-supplier,check-lines". Usage: ${usage}`);
      return { id: m[1].trim(), name: m[2].trim(), steps: list(m[3]) };
    };
    const stages = many('stage').length ? many('stage').map(stage) : was.stages;
    const choice = { kind: one('kind', was.kind), layout: one('layout', was.layout), main_route: typeof route === 'string' ? list(route) : was.main_route };
    const missing = Object.keys(choice).filter((k) => typeof choice[k] !== 'string' && !Array.isArray(choice[k]));
    if (missing.length) throw new Stop(`${id}'s diagram choice has no ${missing.join(', ')}. Choose by references/diagrams.md, and run fmap diagram ${id} --kind <kind> --layout <layout> --main-route <step>,<step>,...`);
    if (stages) choice.stages = stages;
    store.put(map, 'workflow', { ...rec.data, diagram: { ...choice, fingerprint: require('./lib/diagram').fingerprint(rec.data, choice) } });
    const mine = validateMap(load(map.root)).errors.filter((e) => e.includes(`/${id}.json:`));
    for (const e of mine) say(`ERROR ${e}`);
    if (mine.length) process.exitCode = 1;
    else say(`${id} draws as a ${choice.kind.replace(/_/g, ' ')}, ${choice.layout.replace(/_/g, ' ')}, along ${choice.main_route.join(', ')}${stages ? `, in ${stages.length} stages: ${stages.map((s) => s.name).join(', ')}` : ''}.`);
  },

  'main-route'() {
    const map = openMap();
    const usage = 'fmap main-route <area or task>...';
    const was = map.manifest.main_route;
    if (pos.length < 2 && !was) throw new Stop(`No main route is chosen yet. Choose it by references/diagrams.md, and run ${usage}.`);
    const route = pos.length > 1 ? pos.slice(1) : was.order;
    const work = handovers.work(map);
    const named = (id) => [...work.areas.map((record) => ({ kind: 'area', record })), ...work.tasks.map((record) => ({ kind: 'task', record }))].find(({ record }) => record.id === id);
    const unknown = route.filter((id) => !named(id));
    if (unknown.length) throw new Stop(`${unknown.join(', ')}: not a live area or task. Choose by references/diagrams.md, and run ${usage}.`);
    const kinds = new Set(route.map((id) => named(id).kind));
    if (kinds.size > 1) throw new Stop(`Name only areas, or only tasks. Usage: ${usage}`);
    map.manifest.main_route = { order: route, level: mainRoute.level(work), fingerprint: mainRoute.fingerprint({ work, route }) };
    store.saveManifest(map);
    const [given] = kinds;
    const names = new Map([...work.areas, ...work.capabilities, ...work.tasks].map((r) => [r.id, r.name]));
    const { links, gaps } = mainRoute.routeHandovers({ work, route });
    say(`The main route runs through the ${LEVEL_PLURALS[given]} ${route.map((id) => names.get(id)).join(', then ')}.${links.length ? ' The front picture darkens the handovers along it:' : ''}`);
    for (const l of links) say(`  ${names.get(l.from)} to ${names.get(l.to)}`);
    for (const [from, to] of gaps) say(`No handover runs from ${names.get(from)} to ${names.get(to)}, so the front picture shows a gap there. If the product passes work on there, record the handover by "Find handovers" in protocols/explore.md, then run \`fmap main-route\` again. If it does not, choose a route through other areas or tasks.`);
  },

  // A file the repository keeps with the evidence gets its own copy in the map.
  attach() {
    const map = openMap();
    const [, id, ...files] = pos;
    const rec = map.byId.get(id || '');
    if (!rec || rec.kind !== 'evidence' || !files.length) throw new Stop('Usage: fmap attach <evidence id> <file or folder>...');
    const data = JSON.parse(JSON.stringify(rec.data));
    for (const f of files) {
      if (!fs.existsSync(f)) throw new Stop(`${f} does not exist.`);
      const rel = `.feature-map/artifacts/${id}/${path.basename(path.resolve(f))}`;
      const dest = path.join(map.root, rel);
      if (fs.existsSync(dest)) throw new Stop(`${rel} already exists. Rename the file, or delete the copy first.`);
      fs.cpSync(f, dest, { recursive: true });
      data.artifacts = [...arr(data.artifacts).filter((a) => a !== rel), rel];
      say(`Copied ${f} to ${rel}.`);
    }
    store.put(map, 'evidence', data);
  },

  summary() {
    const map = openMap();
    const text = pos.slice(1).join(' ').trim();
    if (!text) throw new Stop(`Usage: fmap summary "<text>". ${SUMMARY_ADVICE}.`);
    map.manifest.product.summary = text;
    store.saveManifest(map);
    say(`Set the summary of ${map.manifest.product.name}.`);
  },

  about() {
    const map = openMap();
    const product = map.manifest.product;
    if (opt['works-with']) throw new Stop('fmap about does not set what the product works with. Use fmap works-with "<name>" [--summary <text>] [--area <domain id>]...');
    const flags = { audience: 'audience', strengths: 'strength' };
    const bare = Object.values(flags).find((flag) => arr(opt[flag]).includes(true));
    if (bare) throw new Stop(`--${bare} takes a text, in quotes when it has spaces.`);
    const given = Object.keys(flags).filter((field) => opt[flags[field]]);
    const held = (field, v = product[field]) => (Array.isArray(v) && v.length ? [`${field}:`, ...v.map((x) => `  - ${x}`)].join('\n') : `${field}: ${typeof v === 'string' && v.trim() ? v : 'not set'}`);
    if (!given.length) return say([...Object.keys(flags).map((field) => held(field)), held('works_with', worksWith.systems(product).map(worksWith.line))].join('\n'));
    for (const field of given) product[field] = field === 'audience' ? one('audience') : many(flags[field]);
    store.saveManifest(map);
    say(`Set the ${andList(given)} of ${product.name}.`);
  },

  'works-with'() {
    const map = openMap();
    const product = map.manifest.product;
    const name = pos.slice(1).join(' ').trim();
    if (!name) return say(worksWith.systems(product).map(worksWith.line).join('\n') || `${product.name} works with nothing outside it yet. Usage: fmap works-with "<name>" [--summary <text>] [--area <domain id>]...`);
    if (opt.remove) {
      if (!worksWith.remove(product, name)) throw new Stop(`${product.name} works with nothing named "${name}". fmap works-with prints what it holds.`);
      store.saveManifest(map);
      return say(`Removed ${name} from what ${product.name} works with.`);
    }
    const bare = ['summary', 'area'].find((flag) => arr(opt[flag]).includes(true));
    if (bare) throw new Stop(`--${bare} takes a value.`);
    const live = of(map, 'domain').filter(store.live).map((d) => d.id).sort();
    const unknown = many('area').filter((id) => !live.includes(id));
    if (unknown.length) throw new Stop(`${unknown.join(', ')}: not a live business area. The areas are ${live.join(', ')}.`);
    worksWith.put(product, name, { summary: one('summary'), areas: many('area') });
    store.saveManifest(map);
    say(worksWith.line(worksWith.systems(product).find((s) => worksWith.same(s.name, name))));
  },

  ignore() {
    const map = openMap();
    const patterns = pos.slice(1);
    if (!patterns.length) throw new Stop('Usage: fmap ignore <pattern>... A pattern that ends in / names a folder, as in notes/. * matches within one folder, and ** matches across folders.');
    const list = arr(map.manifest.ignore);
    const added = patterns.filter((p) => !list.includes(p));
    map.manifest.ignore = [...list, ...added];
    store.saveManifest(map);
    say(added.length ? `Added ${added.join(', ')} to the manifest's ignore list.` : 'The ignore list already holds those patterns.');
    for (const t of frontier.closeIgnored(map)) say(`Closed ${t.id}: the manifest's ignore list covers ${t.scope}.`);
  },

  show() {
    const map = openMap();
    const rec = graph.resolve(map, pos[1] || '');
    if (!rec) throw new Stop(`No record has the id or alias "${pos[1] || ''}". Try "fmap find".`);
    const id = rec.data.id;
    say(JSON.stringify(rec.data, null, 2));
    const all = graph.edges(map);
    const label = (x) => `${x} (${(map.byId.get(x) || { data: {} }).data.name || '?'})`;
    say('\nEdges out:');
    for (const e of all.filter((e) => e.from === id)) say(`  ${e.type} -> ${label(e.to)}  [${e.via}]`);
    say('Edges in:');
    for (const e of all.filter((e) => e.to === id)) say(`  ${label(e.from)} ${e.type} -> this  [${e.via}]`);
    const head = map.head();
    const stale = new Set(head ? sync.stale(map, head).map((s) => s.evidence) : []);
    const evidence = (record) => {
      for (const e of graph.liveEvidence(map)) {
        const mine = arr(e.claims).filter((c) => c.record === record);
        for (const c of mine) {
          const where = arr(e.sources).map((s) => ` ${s.path}${s.lines ? `:${s.lines}` : ''}`).join(',');
          say(`  ${e.id} [${e.type}${c.aspect && c.aspect !== 'implemented' ? `, ${c.aspect}` : ''}]${where}${e.commit ? ` @${e.commit.slice(0, 7)}` : ''}${stale.has(e.id) ? ' STALE' : ''}: ${c.claim}`);
        }
        if (mine.length) for (const l of arr(e.limitations)) say(`    Limitation: ${l}`);
      }
    };
    if (rec.kind === 'action') say(`Trust: ${require('./lib/action').trust(map, id, stale)}`);
    say('Evidence:');
    evidence(id);
    // An outcome with no knowledge block is assessed through the workflows that end in it.
    if (rec.kind === 'outcome' && !rec.data.knowledge) {
      for (const w of [...new Set(all.filter((e) => e.to === id && e.type === 'produces' && (map.byId.get(e.from) || {}).kind === 'workflow').map((e) => e.from))]) {
        say(`Evidence of ${label(w)}, which ends in this outcome:`);
        evidence(w);
      }
    }
    say('Open tasks:');
    for (const t of frontier.tasks(map).filter((t) => t.state !== 'complete' && t.target === id)) say(`  ${t.id} ${t.state}: ${t.objective}`);
  },

  paths() {
    const map = openMap();
    const { kind, data } = graph.resolve(map, pos[1] || '') || {};
    const traced = kind === 'evidence' && graph.liveEvidence(map).includes(data) && data.type === 'source_trace';
    if (kind !== 'feature' && !traced) throw new Stop('Usage: fmap paths <feature id or evidence id> [--json]. The evidence is a source_trace that no later evidence supersedes.');
    if (!map.head()) throw new Stop(`fmap paths reads the cited code from Git, and ${map.source} is not a Git repository.`);
    const { paths, skipped, outside, partly } = survey(map, traced ? arr(data.claims).map((c) => c.record) : recordsOf(map, data.id));
    const mine = paths.filter((p) => !traced || p.evidence.includes(data.id));
    const left = mine.filter((p) => !p.entry);
    const warn = opt.json ? console.error : say;
    if (left.length) process.exitCode = 2;
    if (opt.json) {
      const byEvidence = {};
      for (const p of left) (byEvidence[traced ? data.id : p.evidence[0]] ||= []).push({ entry: { path: p.path, line: p.line }, text: p.text });
      say(JSON.stringify(byEvidence, null, 2));
    } else {
      let last = '';
      for (const p of mine) {
        const head = `${p.path} @${p.commit.slice(0, 7)}${p.repository ? ` of ${p.repository}` : ''}${p.procedure ? ` ${p.procedure.name} (lines ${p.procedure.from}-${p.procedure.to})` : ''}`;
        if (head !== last) say(`${last && '\n'}${head}`);
        last = head;
        const e = p.entry;
        const mark = e ? e.record || e.task || `technical (${e.technical})` : `NOT ACCOUNTED FOR${p.lapsed ? ` (${p.lapsed})` : ''}`;
        say(`  ${p.line}  ${mark}: ${cut(p.text)}${p.conditions > 1 ? ` (${p.conditions} conditions)` : ''}${p.call ? ` (calls ${p.call})` : ''}`);
      }
      if (mine.length) say('');
    }
    for (const s of skipped.filter((x) => !traced || x.evidence === data.id)) warn(`WARNING ${unchecked(s)}`);
    if (!opt.json) say(`${mine.length - left.length} of ${mine.length} paths accounted for`);
    for (const o of outside.filter((x) => !traced || x.evidence.includes(data.id))) warn(leftOut(o));
    for (const line of inPart(partly.filter((x) => !traced || x.evidence.includes(data.id)))) warn(line);
  },

  explore() {
    if (pos[1] !== 'start') throw new Stop('Usage: fmap explore start --runtime <how you can run the product, or "none: <why>"> [--scope <prefix>] [--budget <n>]');
    // Naming the way to run the product up front makes step 7 use it, instead of settling for reading the code.
    const runtime = one('runtime');
    if (!runtime) throw new Stop('Name how you can run the product with --runtime, such as "local build on a disposable database", or "none: <why>". Step 7 of explore.md must use it. See verify.md.');
    const map = checked(openMap());
    const note = [`Runtime: ${runtime}`, one('note')].filter(Boolean).join(' | ');
    const { cp, ended } = frontier.startRun(map, { scope: one('scope'), budget: int('budget'), note });
    if (ended) say(`Ended run ${ended.run}: ${ended.used}${ended.budget ? ` of ${ended.budget}` : ''} tasks claimed.`);
    say(`Started run ${cp.run} (${cp.id}): scope ${cp.scope || 'everything'}, budget ${cp.budget || 'none'}.`);
  },

  task() {
    const map = openMap();
    const sub = pos[1];
    if (one('no-paths') === true) throw new Stop('--no-paths says why the cited code decides nothing.');
    const evidenceIds = () => {
      const ids = many('evidence').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
      const unknown = ids.filter((e) => (map.byId.get(e) || {}).kind !== 'evidence');
      if (unknown.length) throw new Stop(`No evidence record has the id${unknown.length > 1 ? 's' : ''} ${unknown.map((e) => `"${e}"`).join(', ')}. Nothing changed. Find the id with "fmap find <words>", then run the command again.`);
      return ids;
    };
    if (sub === 'add' && opt.untraced) {
      say(`Queued ${plural(frontier.queueTraces(map, 'exploration'), 'trace task')}, one for each feature with an empty manual page that had none.`);
    } else if (sub === 'add') {
      const work = need('work');
      const { task, duplicate } = frontier.addTask(map, {
        target: need('target'),
        work,
        gaps: work === 'fill' ? gaps(map).filter((g) => g.record === one('target') && g.gap !== 'trace').map((g) => g.gap) : undefined,
        objective: need('objective'),
        origin: one('origin', 'exploration'),
        scope: one('scope'),
        importance: int('importance', 3),
        uncertainty: int('uncertainty', 3),
        cost: int('cost', 3),
        blocked_by: many('blocked-by'),
        mandatory: !!opt.mandatory,
      });
      if (duplicate) {
        // Exit 2 so that a chained command does not carry on as if a new task exists.
        say(`Nothing added. ${task.id} (${task.state}) already covers this target and work: ${task.objective}`);
        process.exitCode = 2;
      } else say(task.state === 'needs_review' ? `Added ${task.id}. It waits in needs_review for a person.` : `Queued ${task.id}`);
    } else if (sub === 'next') {
      for (const t of frontier.closeIgnored(map)) say(`Closed ${t.id}: the manifest's ignore list covers ${t.scope}.`);
      const { task, resumed } = frontier.nextTask(map);
      say(resumed ? `Resuming ${task.id} in state "${task.state}".` : `Claimed ${task.id}.`);
      say(JSON.stringify(task, null, 2));
    } else if (sub === 'set') {
      const task = frontier.setTask(map, pos[2] || '', {
        state: one('state'),
        stop_reason: one('stop-reason'),
        done: many('done'),
        remaining: opt['no-remaining'] ? [] : many('remaining').length ? many('remaining') : null,
        evidence: evidenceIds(),
        note: one('note'),
      });
      say(`${task.id} is ${task.state}.`);
    } else if (sub === 'done') {
      if (one('no-second-reader') === true) throw new Stop('--no-second-reader says why nobody else read the records.');
      const { warnings } = validateMap(checked(map));
      // Warnings on the records this task wrote, while they may still be corrected. Once the task is complete,
      // its evidence keeps its sources and claims.
      const prev = frontier.latest(map);
      const since = prev ? Date.parse(prev.created_at) : 0;
      const written = new Set(map.records.filter((r) => fs.statSync(r.file).mtimeMs >= since).map((r) => r.rel));
      const mine = warnings.filter((w) => written.has(w.split(': ')[0]));
      for (const w of mine) say(`WARNING ${w}`);
      // A claim carried word for word from the evidence it supersedes keeps the warning the old claim drew.
      // The task did not write that claim, so the warning does not hold the task open. So does a long range that
      // reaffirm carried, or widened, from a source of the old record.
      const byRel = new Map(map.records.map((r) => [r.rel, r.data]));
      const carried = (w) => {
        const [rel, at] = w.split(': ');
        const d = byRel.get(rel);
        const olds = d ? [].concat(d.supersedes || []).map((id) => (map.byId.get(id) || {}).data || {}) : [];
        const s = d && /^sources\[\d+\]$/.test(at) && / are \d+ lines, and back claims on /.test(w) && arr(d.sources)[at.match(/\d+/)[0]];
        if (s) return olds.some((o) => arr(o.sources).some((x) => x.path === s.path && x.symbol === s.symbol));
        const c = d && /^claims\[(\d+)\]/.test(at) && arr(d.claims)[at.match(/\d+/)[0]];
        return !!c && olds.some((o) => arr(o.claims).some((x) => x.record === c.record && x.claim === c.claim));
      };
      const kept = mine.filter(carried).length;
      const frozen = mine.filter((w) => w.startsWith('.feature-map/evidence/') && !carried(w));
      if (kept) say(`${kept} warning(s) on claims carried unchanged from the evidence they supersede. They do not stop the task; reword such a claim when the warning applies.`);
      if (frozen.length && !opt.force) throw new Stop(`${frozen.length} warning(s) on evidence this task wrote. Fix them now: once the task is complete, its evidence keeps its sources and claims. To complete the task with the warnings, run the command again with --force.`);
      // A high or critical concern is proved on the running product, or a blocked verify task says why it cannot be.
      const verifying = new Set(frontier.tasks(map).filter((t) => t.work === 'verify' && t.state === 'blocked' && t.stop_reason).map((t) => t.target));
      const links = graph.edges(map);
      const usedBy = (id) => links.filter((e) => ['governed_by', 'realized_by', 'produces'].includes(e.type) && e.to === id).map((e) => e.from);
      const target = ((map.byId.get(pos[2] || '') || {}).data || {}).target || '<the task\'s target>';
      const blockedVerify = (id) => verifying.has(id) || (verifying.has(target) && [...usedBy(id), ...usedBy(id).flatMap(usedBy)].includes(target));
      const serious = (s) => ['critical', 'high'].includes(s);
      const runStart = prev && frontier.checkpoints(map).find((c) => c.run === prev.run);
      const runtime = (((runStart && runStart.note) || '').match(/^Runtime: ([^|]*)/) || [])[1];
      const runnable = !!runtime && !/^none\b/i.test(runtime.trim());
      const limits = (d) => d.enforcement !== 'not_applicable';
      const ran = new Set(graph.liveEvidence(map).filter((e) => RUNTIME.includes(e.type)).flatMap((e) => arr(e.claims).map((c) => c.record)));
      const unproven = map.records.filter((r) => written.has(r.rel) && store.live(r.data)).filter((r) => {
        const d = r.data;
        if (r.kind === 'outcome') return runnable && d.result === 'failure' && !ran.has(d.id) && !blockedVerify(d.id);
        const concern = (r.kind === 'rule' && ((runnable && limits(d)) || serious(d.severity))) || (r.kind === 'feature' && arr(d.observations).some((o) => serious(o.severity)));
        return concern && (d.knowledge || {}).assessment !== 'runtime_verified' && !blockedVerify(d.id);
      }).map((r) => r.data.id);
      const why = runnable ? `This run can run the product with ${runtime.trim()}, so each rule that limits or refuses something, and each failure, needs evidence from it` : 'Each carries a high or critical concern';
      if (unproven.length) throw new Stop(`${unproven.join(', ')} ${unproven.length > 1 ? 'were' : 'was'} not observed on the running product. ${why}. Prove it with the runtime you named at "explore start". If the product cannot run now, or its data cannot reach them, run "fmap task add --work verify --target ${target} --objective '<the rules and outcomes to observe>'", then "fmap task set <new task id> --state blocked --stop-reason '<why the product cannot show them now>'".`);
      const { task, warnings: shown } = frontier.finishTask(map, pos[2] || '', { done: many('done'), evidence: evidenceIds(), remaining: opt['no-remaining'] ? [] : null, unseconded: one('no-second-reader'), noPaths: one('no-paths') });
      for (const w of shown) say(`WARNING ${w}`);
      const cp = frontier.checkpoint(map, { note: `Completed ${task.id}` });
      say(`${task.id} is complete. Wrote ${cp.id}.`);
    } else if (sub === 'verdict') {
      frontier.giveVerdict(map, pos[2] || '', pos[3] || '', pos[4], one('note'));
      say(`Recorded ${pos[4]} on ${pos[3]} in ${pos[2]}.`);
    } else if (sub === 'close') {
      const task = frontier.closeTask(map, pos[2] || '', { done: many('done'), evidence: evidenceIds(), noPaths: one('no-paths') });
      say(`${task.id} is complete.`);
    } else if (sub === 'list') {
      const state = one('state');
      const states = ['in_progress', ...frontier.ORDER, ...frontier.PAUSED];
      if (state && !states.includes(state)) throw new Stop(`"${state}" is not a task state. Use one of: ${states.join(', ')}.`);
      // in_progress is every state a claimed task passes through.
      const wanted = state === 'in_progress' ? frontier.IN_PROGRESS : [state];
      const cp = frontier.latest(map);
      const rows = frontier.tasks(map).filter((t) => (state ? wanted.includes(t.state) : opt.all || t.state !== 'complete'));
      rows.sort(frontier.rank(cp ? cp.run : 0));
      for (const t of rows) {
        say(`${t.id}  ${t.state}  score ${frontier.score(t, cp ? cp.run : 0)}${t.mandatory ? '  mandatory' : ''}  ${t.work} ${t.target}: ${t.objective}`);
        for (const n of arr(t.notes)) say(`  note ${store.day(n.added_at)}: ${n.text}`);
      }
      if (!rows.length) say('No tasks.');
    } else throw new Stop('Usage: fmap task add|next|set|verdict|done|close|list');
  },

  checkpoint() {
    const map = checked(openMap());
    const cp = frontier.checkpoint(map, { note: one('note'), limitations: many('limitation') });
    const open = Object.entries(cp.counts).filter(([s]) => s !== 'complete').map(([s, n]) => `${s} ${n}`).join(', ');
    say(`Wrote ${cp.id}: run ${cp.run}, ${cp.used}${cp.budget ? ` of ${cp.budget}` : ''} tasks claimed. Open: ${open || 'none'}.`);
  },

  sync() {
    if (pos[1] === 'finish') return syncFinish();
    const map = checked(openMap());
    if (pos[1] === 'classify') {
      // A file of judgements replaces one command per group. Running the file again gives the same result.
      let batch = [{ records: pos.slice(2, -1), classification: pos[pos.length - 1], note: one('note'), cause: many('cause'), corrected: !!opt.corrected }];
      if (opt.from) {
        try {
          batch = JSON.parse(fs.readFileSync(path.resolve(need('from')), 'utf8'));
        } catch (e) {
          throw new Stop(`--from ${one('from')} cannot be read as JSON: ${e.message}`);
        }
        if (!Array.isArray(batch)) throw new Stop('--from takes a JSON list of {"records": [...], "classification": "...", "note": "...", "cause": "..."}.');
        batch = batch.map((b) => ({ ...b, records: b.records || (b.record ? [b.record] : []) }));
      }
      let rev;
      batch.forEach((b, i) => {
        if (!arr(b.records).length) throw new Stop(opt.from ? `Item ${i + 1} of ${one('from')} names no records.` : `Usage: fmap sync classify <record>... <${sync.CLASSIFICATIONS.join('|')}> [--note <text>] [--cause <changed file>]... [--corrected]`);
        for (const r of b.records) rev = sync.classify(map, r, b.classification, b.note, b.cause, b.corrected);
        say(`${b.records.join(', ')}: ${b.classification} in ${rev.id}.`);
      });
      return say(`Unclassified: ${rev.changes.filter((c) => c.classification === 'unclassified').length}.`);
    }
    if (pos[1] === 'report') {
      const id = pos[2] || map.manifest.sync.open_revision;
      const advice = 'Run "fmap sync report <revision id>" with the id that "fmap sync complete" printed.';
      if (!id) throw new Stop(`No revision is open. ${advice}`);
      const rev = of(map, 'revision').find((r) => r.id === id);
      if (!rev) throw new Stop(`No revision has the id "${id}". ${advice}`);
      return say(impact(map, rev));
    }
    if (pos[1] === 'complete') {
      const rev = sync.complete(map);
      const unsure = rev.changes.filter((c) => c.classification === 'impact_uncertain').length;
      return say(`Completed ${rev.id}. The map is synchronized to ${rev.target_commit.slice(0, 7)}.${unsure ? ` ${unsure} record(s) remain impact_uncertain.` : ''}`);
    }
    const rev = sync.run(map, pos[1], pos[2]);
    if (!rev) return say('The map is already synchronized to that commit.');
    say(impact(map, rev));
    say(rev.status === 'complete' ? 'Nothing the map knows about changed. The map is synchronized.' : `Opened ${rev.id}. Work the re-investigation tasks, classify each record, then run "fmap sync complete".`);
  },

  reaffirm() {
    const map = openMap();
    const ids = pos.slice(1);
    if (!ids.length) throw new Stop('Usage: fmap reaffirm <evidence id>... [--target <commit>] [--drop <record>]... [--removed <record>]... [--add-source <source>]... [--drop-source <source>]... [--draft]');
    const plans = sync.reaffirm(map, ids, one('target'), { drop: many('drop'), removed: many('removed'), draft: !!opt.draft, addSources: many('add-source'), dropSources: many('drop-source') });
    for (const r of many('removed')) say(`Marked ${r} removed. When a new record replaces it, run fmap set ${r} lifecycle.superseded_by <new id>.`);
    for (const { record: e, dropped, notes } of plans) {
      say(`Wrote ${e.id}${opt.draft ? ' as a draft' : ''}, which supersedes ${e.supersedes}: ${arr(e.sources).map((s) => `${s.path}${s.lines ? `:${s.lines}` : ''}`).join(', ')}.`);
      if (opt.draft) {
        say(`In one command, correct each claim that holds only in part and replace the TODO: fmap set ${e.id} claims.<n>.claim "<what the code now does>" method "<what you re-read and found>". The claims:`);
        e.claims.forEach((c, n) => say(`  claims.${n} (${c.record}${c.absence ? ', absence' : ''}): ${c.claim}`));
      }
      if (dropped.length) say(`Dropped these claims of ${e.supersedes}. Write what each record now does in a new evidence record:\n${JSON.stringify(dropped, null, 2)}`);
      for (const n of notes) say(`NOTE ${n}`);
    }
    // Only errors in what reaffirm wrote, or in a record whose evidence it moved, are its own. Another record
    // that is still being written is someone else's work in progress.
    const { errors, warnings } = validateMap(load(map.root));
    const ours = new Set(plans.flatMap(({ record: e }) => [e.id, ...arr(map.byId.get(e.supersedes).data.claims).map((c) => c.record)]));
    const mine = errors.filter((e) => [...ours].some((id) => String(e).includes(`/${id}.json:`)));
    for (const e of mine) say(`ERROR ${e}`);
    // A claim carried forward keeps its wording, so a warning the old record drew now holds for the successor too.
    for (const w of warnings.filter((w) => plans.some(({ record: e }) => String(w).includes(`/${e.id}.json:`)))) say(`WARNING ${w}${/: claims\[\d+\]\.claim: /.test(w) ? ' Reword the claim with fmap set.' : ''}`);
    if (errors.length > mine.length) say(`${errors.length - mine.length} other validation error(s) are in records this command did not touch. Run "fmap validate" to see them.`);
    // A record whose claims --drop left out may lose its only evidence. That is the expected next step, not a
    // failure: the agent writes new evidence for it or marks it removed.
    const dropped = new Set(plans.flatMap((p) => p.dropped.map((c) => c.record)).filter((r) => !many('removed').includes(r)));
    const expected = mine.filter((e) => [...dropped].some((id) => String(e).includes(`/${id}.json:`)));
    if (expected.length) say(`The errors on ${[...dropped].join(', ')} follow from --drop. Write new evidence for each. For functionality the change took away, use --removed in place of --drop, which marks the record removed.`);
    // A draft's TODO is an error until the agent replaces it, so a draft does not fail the command.
    if (mine.length > expected.length && !opt.draft) process.exitCode = 1;
  },

  stale() {
    const map = openMap();
    const target = map.revParse(pos[1] || 'HEAD');
    if (!target) throw new Stop('Cannot resolve the target revision. Is this a Git repository?');
    const rows = sync.stale(map, target);
    for (const s of rows) say(`${s.evidence}  ${s.status}${s.similarity === undefined ? '' : s.similarity}  ${s.path}${s.newPath ? ` -> ${s.newPath}` : ''}  affects ${s.records.join(', ')}`);
    say(`${new Set(rows.map((s) => s.evidence)).size} stale evidence record(s) at ${target.slice(0, 7)}.`);
  },

  action() {
    if (pos[1] === 'applies') {
      if (!pos[2] || !pos[3]) throw new Stop('Usage: fmap action applies <id> <branch>');
      const applies = require('./lib/action').appliesTo(openMap(), pos[2], pos[3]);
      return say(applies === null ? `${pos[2]} has no since commit, so it applies to no branch. fmap action accept sets it.` : `${pos[2]} ${applies ? 'applies' : 'does not apply'} to ${pos[3]}.`);
    }
    if (!['run', 'accept'].includes(pos[1]) || !pos[2]) throw new Stop('Usage: fmap action run|accept <id> --env <environment> [--input <key>=<value>]... [--bad-input <key>=<value>]... [--commit <commit>] [--work <folder>], or fmap action applies <id> <branch>');
    // A run leaves the map as it was, and an acceptance replaces the one that names a run the map lacks.
    const map = checked(openMap(), unimportedRun);
    if (one('work') === true) throw new Stop('--work takes a folder.');
    const unsourced = (record) => {
      if (!record.sources.length) say(`No evidence cites the source ${pos[2]} drives, so sync cannot tell when the action goes out of date. Write a source_trace that claims it.`);
    };
    if (pos[1] === 'accept' && (opt['failed-run'] || opt['passed-run'])) {
      const failed = one('failed-run');
      const passed = one('passed-run');
      if (typeof failed !== 'string' || typeof passed !== 'string') throw new Stop('Accepting from runs takes both --failed-run <run folder> and --passed-run <run folder>.');
      require('./lib/action').acceptRuns(map, pos[2], { failed: path.resolve(failed), passed: path.resolve(passed), proves: one('proves') });
      return say(`${pos[2]} is accepted: its check failed in ${failed} and passed in ${passed}. The map is unchanged apart from the acceptance on ${pos[2]}. The acceptance names the passed run, so import it unless the map holds it: fmap import ${passed}`);
    }
    if (pos[1] === 'accept') {
      const { accept, STEP } = require('./lib/action');
      const { steps, ok } = accept(map, pos[2], { pairs: many('input'), badPairs: many('bad-input'), environment: need('env'), commit: one('commit'), work: one('work'), proves: one('proves') });
      for (const s of steps) {
        if (s.printed) say(s.printed);
        const how = s.held ? (s.ok ? 'passed' : 'failed, as it should') : s.landing ? `passed, but ${s.landing}` : s.ok ? (s.want ? 'passed' : 'passed, and it should fail') : s.crash && !s.want ? 'crashed, so it did not look for the outcome' : 'failed';
        say(`${s.name}: ${how}${s.ok ? '' : ` (${s.error})`}. Wrote the run to ${s.dir}.`);
      }
      const step = (kind) => steps.find((s) => s.kind === kind);
      if (step(STEP.alone).crash) say(`Without navigate, ${pos[2]}'s check gets no state. Make it throw an error of its own when the state it needs is missing, or look the outcome up in the product.`);
      unsourced(step(STEP.good).record);
      say(ok ? `${pos[2]} is accepted. The map is unchanged apart from the acceptance on ${pos[2]}. The acceptance names the good input run, so import it: fmap import ${step(STEP.good).dir}` :`${pos[2]} is not accepted. A check that passes without the action, or on the bad input, cannot tell a working action from a broken one. Make the check look for what this run made.`);
      if (!ok) process.exitCode = 1;
      return;
    }
    const { record, result, printed, dir } = require('./lib/action').run(map, pos[2], { pairs: many('input'), environment: need('env'), commit: one('commit'), work: one('work') });
    if (printed) say(printed);
    say(result.ok ? `${pos[2]} passed. Outputs:\n${JSON.stringify(result.outputs, null, 2)}` : `${pos[2]} failed in ${result.phase || 'its scripts'}: ${result.error}`);
    say(`Wrote the run to ${dir}. The map is unchanged.`);
    unsourced(record);
    if (!result.ok) process.exitCode = 1;
  },

  import() {
    if (!pos[1]) throw new Stop('Usage: fmap import <run folder>');
    // An acceptance that names a run the map does not hold yet is fixed by importing that run.
    const map = checked(openMap(), unimportedRun);
    const { record, task } = require('./lib/action').importRun(map, path.resolve(pos[1]));
    say(`Imported ${record.id}${record.supersedes ? `, which supersedes ${[].concat(record.supersedes).join(', ')}` : ''}. Its files stay in the run folder.`);
    if (!record.sources.length) say(`No evidence cites the source ${record.test.name} drives, so sync cannot tell when the action goes out of date. Write a source_trace that claims it.`);
    if (task) say(`The run failed. Queued ${task.id} to repair ${record.test.name}.`);
    // The import fails only on errors in the record and the task it wrote. Each error starts with the path of
    // the record it is in.
    const after = load(map.root);
    const { errors } = validateMap(after);
    const files = [record.id, task && task.id].filter(Boolean).map((id) => `${after.byId.get(id).rel}: `);
    const mine = errors.filter((e) => files.some((f) => e.startsWith(f)));
    for (const e of mine) say(`ERROR ${e}`);
    if (errors.length > mine.length) say(`${errors.length - mine.length} other validation error(s) are in records this command did not touch. Run "fmap validate" to see them.`);
    if (mine.length) process.exitCode = 1;
  },

  release() {
    const map = openMap();
    if (pos[1] === 'note') {
      if (!pos[2] || !pos[3]) throw new Stop('Usage: fmap release note <record> <note>');
      releases.note(map, pos[2], pos[3]);
      return say(`Wrote the note on ${pos[2]} in ${releases.DRAFT}.`);
    }
    const r = releases.freeze(checked(map), pos[1]);
    say(`Released ${r.label} at ${r.source_commit.slice(0, 7)}: ${r.entries.length} change(s) and ${r.corrections.length} correction(s) for readers. Commit the map.`);
  },

  compact() {
    const map = checked(openMap());
    const tracked = store.git(map.root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.feature-map');
    const changed = store.git(map.root, 'diff', '--name-only', '--relative', 'HEAD', '--', '.feature-map');
    if (tracked === null || changed === null) throw new Stop(`${map.root} is not in a Git repository with a commit, so nothing would keep the records compact removes. Commit the map with git, then run fmap compact again.`);
    const open = map.manifest.sync.open_revision;
    if (open) throw new Stop(`Revision ${open} is open. Finish the sync with "fmap sync complete", then run fmap compact again.`);
    const active = frontier.tasks(map).filter((t) => frontier.IN_PROGRESS.includes(t.state));
    if (active.length) throw new Stop(`${active.map((t) => `${t.id} is ${t.state}`).join('; ')}. Finish it with "fmap task done", or release it with "fmap task set <id> --state queued", then run fmap compact again.`);
    const edited = new Set(changed.split('\n'));
    const [start] = releases.lineReleases(map).releases;
    const plan = compaction.plan(map, { unchanged: new Set(tracked.split('\n').filter((f) => f && !edited.has(f))), released: releases.releasedCommits(map), release: start ? start.label : null });
    if (!plan.remove.length) return say('The working log holds nothing the map can do without. Nothing changed.');
    if (!opt['dry-run']) compaction.apply(map, plan);
    say(compaction.describe(map, plan, { dryRun: !!opt['dry-run'] }));
  },

  coverage() {
    say(coverage(checked(openMap())));
  },

  manual() {
    const map = openMap();
    const setups = require('./lib/setup');
    if (opt['setup-template']) {
      const file = path.resolve(need('setup-template'));
      const count = setups.writeTemplate(map, file);
      say(`Wrote a blank settings file for ${count} settings to ${file}. Fill it in as its "about" line says, then run fmap manual --setup ${file}.`);
      return;
    }
    const setup = opt.setup ? setups.readSetup(path.resolve(need('setup'))) : null;
    const out = opt.out ? path.resolve(need('out')) : path.join(map.dir, 'manual');
    if (opt.developer) migration.ignoreBuilt(map.dir);
    const { out: dir, files, zipFile, unread } = require('./lib/manual').buildManual(map, { out, zip: !!opt.zip, developer: !!opt.developer, setup });
    say(`Wrote ${files.length} file(s) to ${dir}. Open ${path.join(dir, 'index.html')}.`);
    if (zipFile) say(`Wrote ${zipFile}.`);
    if (unread.length) say(`Not yet described for ${setup.name}: ${unread.join(', ')}.`);
    const { doubt } = releases.lineReleases(map);
    if (doubt) say(`WARNING ${doubt}`);
  },

  'graph-diff'() {
    const map = openMap();
    if (!pos[1]) throw new Stop('Usage: fmap graph-diff <rev-a> [<rev-b>]. Without rev-b, compares rev-a with the working tree.');
    // ponytail: one "git show" per record file. Batch through "git cat-file --batch" if maps grow past a few thousand records.
    const at = (rev) => {
      const files = store.git(map.root, 'ls-tree', '-r', '--name-only', '--full-name', rev, '--', '.feature-map');
      if (files === null) throw new Stop(`Cannot read revision "${rev}".`);
      const out = new Map();
      for (const f of files.split('\n').filter((f) => f.endsWith('.json') && !f.includes('/exploration/') && !f.endsWith('manifest.json'))) {
        try {
          const d = JSON.parse(store.git(map.root, 'show', `${rev}:${f}`));
          out.set(d.id, d);
        } catch {
          out.set(f, { unreadable: true });
        }
      }
      return out;
    };
    const a = at(pos[1]);
    const b = pos[2] ? at(pos[2]) : new Map(map.records.filter((r) => r.data && !['exploration-task', 'checkpoint'].includes(r.kind)).map((r) => [r.data.id, r.data]));
    let n = 0;
    for (const id of [...new Set([...a.keys(), ...b.keys()])].sort()) {
      const x = a.get(id);
      const y = b.get(id);
      if (!x) say(`added    ${id}`);
      else if (!y) say(`removed  ${id}`);
      else {
        const fields = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
        if (!fields.length) continue;
        say(`changed  ${id}: ${fields.join(', ')}`);
      }
      n++;
    }
    say(`${n} record(s) differ.`);
  },
};

function syncFinish() {
  const shared = ['root', 'source'].flatMap((k) => (one(k) ? [`--${k}`, one(k)] : []));
  const open = openMap().manifest.sync.open_revision;
  const steps = [
    ...many('task').map((id) => ['task', 'done', id]),
    ...(opt.from ? [['sync', 'classify', '--from', path.resolve(need('from'))]] : []),
    ['sync', 'complete'],
    ['checkpoint'],
    ['sync', 'report', ...(open ? [open] : [])],
  ];
  const named = (step) => `fmap ${step.join(' ')}`;
  steps.forEach((step, i) => {
    say(`fmap sync finish: ${named(step)}`);
    const r = require('child_process').spawnSync(process.execPath, [__filename, ...step, ...shared], { encoding: 'utf8' });
    process.stdout.write(r.stdout || '');
    process.stdout.write(r.stderr || '');
    if (r.status === 0) return;
    const rest = steps.slice(i + 1).map(named);
    throw new Stop(`fmap sync finish stopped at "${named(step)}", step ${i + 1} of ${steps.length}, which exited with code ${r.status ?? r.signal}.${rest.length ? ` These steps did not run: ${rest.join(', ')}.` : ''} Clear what it printed, then run fmap sync finish again without the --task ids that completed. When an obstacle cannot be cleared in this session, leave the revision open and run fmap checkpoint, as synchronize.md says.`);
  });
}

// Commands and subcommands that take no lock for their whole run: those that only read the map; action run,
// which writes only to its run folder; and action accept, which takes the lock itself only to write the
// acceptance. new takes the lock only with --write.
const UNLOCKED = ['init', 'status', 'validate', 'schema', 'find', 'show', 'paths', 'stale', 'graph-diff', 'manual', 'coverage', 'task list', 'sync finish', 'sync report', 'action run', 'action accept', 'action applies'];
const writes = !UNLOCKED.includes(pos[0]) && !UNLOCKED.includes(`${pos[0]} ${pos[1]}`) && !(pos[0] === 'new' && !opt.write);
let release = () => {};
try {
  const run = commands[pos[0]];
  if (run && opt.help) {
    // An entry is a line indented two spaces, with the lines indented further below it.
    const entries = [];
    for (const line of USAGE.split('\n')) {
      if (/^ {2}\S/.test(line)) entries.push([line]);
      else if (/^ {3,}\S/.test(line) && entries.length) entries[entries.length - 1].push(line);
    }
    const match = (words) => entries.filter((e) => `${e[0].trim()} `.startsWith(`${words} `));
    const found = pos[1] && match(`${pos[0]} ${pos[1]}`).length ? match(`${pos[0]} ${pos[1]}`) : match(pos[0]);
    say(found.map(([first, ...rest]) => [`Usage: node fmap.js ${first.trim()}`, ...rest].join('\n')).join('\n'));
  } else if (!run) {
    say(USAGE);
    process.exitCode = pos[0] ? 1 : 0;
  } else {
    const root = store.findRoot(one('root', process.cwd()));
    const refused = root && migration.refusal(migration.manifestVersion(root), pos[0]);
    if (refused) throw new Stop(refused);
    if (root && writes) release = store.lock(root, Stop);
    run();
  }
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(e.message);
  process.exitCode = e.code;
} finally {
  release();
}
