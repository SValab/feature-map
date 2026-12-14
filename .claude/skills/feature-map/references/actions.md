# Actions

An action is a saved recipe that makes one feature's change happen on the running software, such as submitting an order through the API or approving a supplier in the portal. The action drives the change through a page, a job, a procedure call, or an import. An agent that got a feature working records the steps as an action, and later agents run the action instead of exploring the same path again. The map tells them when an action may be out of date.

A run never changes the map. Each run writes its record and everything the scripts captured to its own run folder, which sits outside the repository by default. The map learns of a run only when an agent imports it with `fmap import`.

## Contents

- The action record
- The two scripts
- The harness
- Write an action
- Run an action
- Run folders
- Accept an action
- Import a run
- Trust
- When the source changes

## The action record

An action lives at `.feature-map/actions/<id>.json`. Its id starts with `act.`, as in `act.order.submit`. `schemas/action.schema.json` lists its fields.

| Field | What it holds |
|---|---|
| `name` | What the action does, in business language, such as "Submit a purchase order". |
| `feature` | The feature the action performs. |
| `entry` | The id of the entry point, among the feature's `entry_points`, that the action drives. |
| `outcome` | The outcome that the check proves, such as `outcome.order.pending-approval`. |
| `inputs` | Each input by name, with its type: `string`, `number`, `boolean`, or `role`. An action that makes its own user with a role takes a `role` input, such as `admin`. A role is one word or name with no spaces. The run record keeps its value under `roles`. To give an input a default, write ` = ` and the default after the type, as in `"quantity": "number = 1"`. When you run the action, you may leave out an input that has a default. |
| `trigger` | For an action with no page: `key`, the job or procedure that performs the feature, such as `job:expire-orders`, and `sentence`, which says in business words what runs, such as "the nightly expiry of stale orders runs". The run record keeps the key, and `fmap` passes it to the scripts in the `FMAP_TRIGGER` environment variable. |
| `facts` | The business words for each fact key the scripts record. Give a sentence per value, as in `"user.agreement": { "0": "had never accepted the user agreement", "1": "had already accepted the user agreement" }`. For a free value, such as an amount or a date, give one sentence that holds `{value}`. |
| `watched` | A business word for each watched value, by column name, as in `"WithdrawalReason": "reason for withdrawing"`. |
| `watched_rows` | For an action with no page: how a page that shows the watched rows, such as a review page, names each row. `name` is the column that holds the row's name, such as `SupplierName`. `about` is optional: the column whose value says what kind of row it is. Such a value reads like "withdrew, then responded again". `plural` is the word for many such rows, such as `suppliers`. Give `watched` a word for the `name` column. Such a page uses that word to head the `name` column, and shows every other column's value before and after the action runs. |
| `codes` | A business word for each code value, by column name and then by code, as in `"Status": { "W": "withdrawn" }`. |
| `new_rows` | A business sentence for each new row the action names as an outcome, by table. A `{column}` in the sentence stands for that column's value. |
| `forbid` | For an outcome that says a user cannot do something. `target` names the forbidden thing: the path of a page, such as `/admin/suppliers`, or the name of a procedure or a table. `kind` says whether the target is a `page`, a `procedure`, or a `table`. Each of the three routes, `typed_url`, `direct_post`, and `direct_proc`, holds either `node` or `na`. `node` names what the check tries: the path it types, the path it posts to, or the procedure it calls. `na` is the reason the route does not apply: `no-form` when no form posts to the target, `page-gate` when the target page refuses before any of its code runs, or `no-page` when no page reaches the target. Each route also holds `query`, the search or command that shows the route, such as a code search for the route's handler. A page target needs `typed_url`. The page routes are `typed_url` and `direct_post`, and each needs a `lands_on`: the page a user ends on when the product refuses that route. `typed_url` always needs one, and `direct_post` needs one when it holds a `node`. Write `lands_on` as a path that starts with `/`, such as `/sign-in`, or as a grapher node ID, such as `web/app/agreement.asp`. A `lands_on` on the block is the default for both page routes. To send one route to another page, give that route its own `lands_on`, as in `"direct_post": { "node": ..., "query": ..., "lands_on": ... }`. `direct_proc` takes no `lands_on`, because a procedure call ends on no page. The check tries each route that holds a `node`, and records each try with the harness's `forbid(ctx, slot, { target, refused, landed })`. For a page route, `landed` names the page the route ended on. |
| `boundary_inputs` | Optional. How the action sets each value that a source line converts or tests for null, keyed by the value as the line writes it, such as `req.body.qty`. Each entry holds either `input` or `cannot`, not both. `input` is the string input that makes the value blank, null, or not a number. `cannot` says why the action cannot set the value. |
| `expected_errors` | Optional. The errors a run is expected to write to the logs, each as text that its log line holds, such as `ORDER_LIMIT`. A log check that fails a run on an error leaves out the log lines that hold this text. |
| `generated_columns` | Optional. The columns whose values each run makes anew, such as the current date or a new id, by database and then by table, as in `{ "app": { "orders": ["created_at"] } }`. A check that compares the rows two runs changed leaves these columns out. |
| `navigate`, `check` | The paths of the two scripts, under `.feature-map/actions/`. |
| `version` | Optional. The path of a script, under `.feature-map/actions/`, that returns the commit the environment runs, for example by reading the product's version endpoint. |
| `since` | The commit where the feature first worked. When the action has no `since`, `fmap action accept` sets it to the commit of the action's runs. The action applies to a branch only when `since` is an ancestor of the branch tip. `fmap action applies <id> <branch>` reports whether the action applies. |

The validator refuses an action whose feature or outcome does not exist, or whose `entry` is not an entry point of that feature. It also refuses a `facts` key that gives one sentence, for a free value, when that sentence holds no `{value}`. It refuses a `forbid` route that holds either both `node` and `na` or neither of them. It also refuses a `forbid` whose `kind` is `page` and that has no `typed_url`. It refuses a page target when a page route that needs a `lands_on` has none and the block has none either. It refuses a `lands_on` on `direct_proc`.

## The two scripts

Each action has two scripts, so that a change to the screens breaks only `navigate`, and the definition of success stays the same:

- `navigate` performs the feature. It exports a function that takes the inputs and returns what `check` needs, such as the order it created or the page it ended on. The function may be `async`. It is the part that changes when the screens or routes change. When the recipe has several steps, test the result of each step, setup steps included, and throw as soon as a step does not end the way the recipe needs. Otherwise a later step can pass because of what a failed step left behind. Return the result of the step that the outcome rests on, and leave the judgement of it to `check`, so that the bad input run of an acceptance reaches `check`.
- `check` proves the outcome. It exports a function that takes the inputs and what `navigate` returned. It throws unless the outcome holds for this run, and otherwise returns the outputs as an object. Check the business result, such as the order's status, rather than text on a screen, and look for the record this run made, such as an order with this run's reference. A check that something exists somewhere passes on data from earlier runs. When `check` gets no state from `navigate`, it must throw an error of its own, such as "no order to check", rather than crash on reading a field of nothing.

Both scripts are CommonJS modules, because the process that runs them loads each one with `require` and calls the function it exports. Write `module.exports = fn`, not a named export. In a repository whose `package.json` sets `"type": "module"`, name the scripts with the `.cjs` extension. `fmap action run` runs them in a separate process, with the repository root as the working directory. `fmap` never reads them. They may drive anything the product needs: a browser through the product's own test tooling, an HTTP call with `fetch`, the product's command line, or a direct call into the code. The example map in `fixture/app/` holds no action. `actionRepo` in `scripts/testing/harness.js` builds `act.order.submit` for that app.

## The harness

The repository's `AGENTS.md` or `CLAUDE.md` can name a skill or tool that runs the product. That skill can ship a harness: one Node.js module that the scripts of every action load. The harness holds what every run needs, so each action holds only what its feature needs. `fmap` never loads the harness. It reads only what the harness writes to the run folder.

The skill that ships the harness sets an environment variable to the harness's path, and each script loads the harness from it, as in `require(require('path').resolve(process.env.APP_HARNESS))`. `resolve` reads the path against the working directory, which is the repository root. Without `resolve`, `require` reads a relative path against the script's own folder, and reads a path such as `.claude/...` as the name of a package. A harness provides these parts:

- `navigate(fn)` and `check(fn)`. Each wraps the script's function and returns the function the script exports. The wrapper passes a run context, `ctx`, as the last argument: `fn(input, ctx)` for `navigate`, and `fn(input, state, ctx)` for `check`. When the check wrapper gets no state, it throws an error of its own, such as `no state from navigate`. The check-alone run of an acceptance then fails the way [Accept an action](#accept-an-action) requires.
- `ctx.runDir`, the run folder from `FMAP_RUN_DIR`. The harness writes every file it captures there.
- `ctx.record(field, entry)`. It adds the entry to the list `field` in `record.json` in the run folder. `fmap` copies `facts`, `signins`, `shots`, and `forbids` from that file into the run record.
- `ctx.fact(key, value)`. It records one fact the scripts read, with `ctx.record('facts', { key, value })`. The action's `facts` field gives each key its business words.
- A `version` function for the action's `version` script. It returns the commit the environment runs. It reads the commit from the same place as the skill's health check, so a run and a health check never disagree about the commit.
- `forbid(ctx, slot, { target, refused, landed })`, for an action with a `forbid` block. It records the try with `ctx.record('forbids', ...)` and throws unless the route was refused.
- Cleanup. When a script ends, the harness closes what the run opened, such as a browser or a database session. The cleanup leaves the run folder alone, because `fmap` deletes old run folders itself, as [Run folders](#run-folders) says.

An action's scripts run in Node.js, so they cannot use an agent's own browser tools. For a page, the harness drives a browser library, such as Playwright. An agent can still look at the page with its own browser tools, and write a `browser_observation` evidence record by hand, as the [verify protocol](../protocols/verify.md) says.

Without a harness, each action's scripts do these things themselves.

## Write an action

Write an action the first time you get a feature working on the running software, before you move on. Leave one-off exploration as it is.

A feature that changes nothing, such as a list page or a report, has no change for an action to make. Prove such a feature with an observation instead, as the [verify protocol](../protocols/verify.md) says. Its entry points stay under "Entry points with no action" in `fmap coverage`, and that is expected. An entry point there that does make a change, such as a form that also works with JavaScript off, is a gap: write an action for it.

1. Run `fmap find` with words that describe the feature. If an action for it exists, extend that action rather than write a second one.
2. Run `fmap new action <id>`, and fill in the record. Write the two scripts at the paths in `navigate` and `check`. When the skill that runs the product ships a harness, write the scripts to use the harness, as [The harness](#the-harness) says.
3. Write a `source_trace` evidence record that claims the action. Cite the code the action drives: the route or handler it calls, the page that holds what it clicks, the job it starts. `fmap sync` flags the action when that code changes. Without that evidence, nothing flags the action.
4. Accept the action, as [Accept an action](#accept-an-action) says.

## Run an action

```
fmap action run <id> --env "<where it runs>" --input <key>=<value> ... [--work <folder>]
```

Pass one `--input` for each input in the record. You may leave out an input that has a default, and the run uses the default. `--env` says where the action ran, such as "local build on a disposable database". When that environment runs a build of another commit, such as a staging site, pass that commit with `--commit`. To read that commit from the environment itself, give the action a `version` script. The script exports a function, which may be `async`, that returns the commit, for example by reading a version endpoint. When you leave out `--commit`, `fmap action run` runs the `version` script before the action. The run stops when the script fails or returns a commit that this repository does not hold. Without `--commit` or a `version` script, the run records the checked-out commit.

An action changes data, so classify it by the [verify protocol](../protocols/verify.md) before you run it. On a local instance with disposable data, run it freely. The [verify protocol](../protocols/verify.md) says when an environment counts as disposable. On a shared environment, ask the user first.

Each run writes a run record to a new run folder, as [Run folders](#run-folders) says. The run record is an evidence record that claims the action, in the format of any other evidence. It holds the inputs, the result in `test.result`, and what the check returned or why it failed. Its type follows the entry point: `browser_observation` for a `ui` entry point, `api_response` for `api`, and `runtime_execution` for any other. The run cites the same source as the evidence that already claims the action. `artifacts` lists the files the scripts wrote in the run folder.

The run record also says what the run started from:

- `trigger`: the key in the action's `trigger`.
- `roles`: the value of each `role` input, by input name.
- `check_hash`: the hash of the check that ran, in the same form as the hash in `accepted.check`.
- `facts`, `signins`, `shots`, and `forbids`: copied from `record.json`, when the scripts wrote that file in the run folder. `facts` lists each fact the scripts read, with its key and value. `signins` lists each sign-in, with the site or app the user signed in to, the user, and the role. `shots` lists each screenshot, with its file and caption. `forbids` lists each `forbid` route the check tried, with its slot, its target, whether the route was refused, and, for a page route, the page it landed on.

These fields stay in the run folder. `fmap import` leaves them out of the map.

`fmap action run` prints the path of the run folder. When the run fails, it says which script failed and exits with code 1. A failed run changes nothing in the map, so a broken environment queues no task. When `navigate` fails, the path it drives has likely changed, or the environment is down. When `check` fails after `navigate` finishes, either `navigate` now ends somewhere else or the product no longer reaches the outcome. Read `summary.md` in the run folder first, and open only the files it points you to.

## Run folders

The work folder holds the run folders. Name it with `--work <folder>` on `fmap action run` or `fmap action accept`, or with the `FMAP_WORK` environment variable. `--work` wins. With neither, the work folder is `fmap-work` in the operating system's temp directory, so a run never writes into a repository by default. Pick the work folder by where the work happens. An agent that works in this repository can name a folder beside its issue. A tool that drives several repositories can name its own folder. One work folder holds the runs of many maps, because each run goes under `<work folder>/<product id>/`, with the product id from the map's manifest.

Each run folder is named for the action and the time `fmap` made the folder, such as `act.order.submit-20261026t101500123z`. The id of the run record carries the time the run ended, so the two times differ. `fmap action accept` makes the folders for all three of its runs before the first run starts. Each run folder holds:

- `run.json`, the run record
- every file the scripts wrote there. `fmap` passes the run folder's path to `navigate`, `check`, and the `version` script in the `FMAP_RUN_DIR` environment variable, so a script that captures a trace, a screenshot, a log, or query output writes it there.
- `summary.md`, which `fmap` writes after the scripts finish. It names the action and its inputs, says whether the outcome was reached and, when it was not, which script failed and its error. It gives the commit, the environment, and the outputs, and lists every file in the run folder with its size. It marks each file the scripts wrote. In the run folders of an acceptance's first two runs, the list also holds the `accept-probe` file.

The files in a run folder are temporary. They prove one task, or show the user what happened, and are never committed. Before each run, `fmap` deletes the run folders under `<work folder>/<product id>/` whose run record is older than the keep period. The keep period is 5 days. Set `FMAP_KEEP_DAYS` to a number of days to change it. The cleanup deletes a folder only when the folder's name starts with an action id and its `run.json` is a run record of that action with an `observed_at` time. The cleanup leaves every other folder alone. A later agent can read an earlier run's files during the keep period, rather than run the action again.

## Accept an action

A check that passes no matter what, such as one that finds some order in a database that earlier runs filled, cannot tell a working action from a broken one. Acceptance shows that the check can fail:

```
fmap action accept <id> --env "<where it runs>" --input <key>=<value> ... --bad-input <key>=<value> ... --proves "<sentence>" [--work <folder>]
```

`--proves` is one business sentence that says what the check proves, such as "A supplier who has never accepted the agreement cannot open the dashboard." A person compares it with the outcome they expect, so write what the check looks for, not what you hoped it would cover. `fmap action accept` refuses to run without `--proves`, with one exception. When the last acceptance holds a `proves` sentence and the check has not changed since, you may leave out `--proves`, and that sentence stays. A changed check voids the old sentence, so pass `--proves` again. The acceptance keeps the sentence in `proves.sentence` and the hash of the check that the sentence describes in `proves.check`. When `proves.check` differs from the current hash of the check, the sentence no longer holds. `fmap validate` warns about an accepted action with no `proves`, such as one accepted before `--proves` existed.

`--bad-input` replaces the named inputs with values on which the outcome must not happen. Take them from a rule the feature applies, such as an order total exactly at the approval threshold. When you leave out `--bad-input`, `fmap action accept` lists the values set in the rules of the feature and of its workflows, such as `rule.order.approval-threshold: Approval threshold = 10000`. `fmap action accept` makes three runs:

1. `check` alone, without `navigate`. It must fail with an error of its own. A crash on the missing state, such as on reading a field of nothing, does not count, because a check that crashes never looked for the outcome.
2. `navigate` and `check`, with the bad input. They must fail.
3. `navigate` and `check`, with the good input. They must pass. This run is the good input run.

Each of the three runs goes to its own run folder, as a run of `fmap action run` does, and `--work` and `FMAP_WORK` pick the work folder the same way. The run folders of the first two runs also hold an `accept-probe` file, because those runs must fail. When all three runs end as they must, the action's `accepted` field records a hash of the check script, the id of the good input run's record, and the `proves` sentence. When the check changes, the hash no longer matches, and the action shows as `unaccepted` until you accept it again. When any of the three runs ends the other way, `fmap action accept` takes the acceptance away and exits with code 1. To fix the check, make it look for what this run made, such as an order with this run's reference.

The acceptance on the action is the only change `fmap action accept` makes to the map. Whether a check can fail belongs to the check script, so commit the acceptance with the action. The acceptance names the good input run in `accepted.evidence`, and `fmap validate` fails until the map holds that run. Import the good input run's folder, as [Import a run](#import-a-run) says, and commit its record with the acceptance. `fmap action accept` prints the import command. Until you import the run, `fmap explore`, `task`, `checkpoint`, `sync`, and `coverage` refuse to run, as they do on any validation error. `fmap action run` and `fmap action accept` still run.

Acceptance makes three runs that can change data, so classify it by the verify protocol, as you would a run.

The bad input run shows only that the check fails when the outcome does not happen. It cannot show what the check does on an error page. Take an outcome that forbids something. A check that asserts only that the user is not on the forbidden page also passes when that page fails with an HTTP 500, or when it sends the user to the sign-in page. So a `forbid` block with a page target names `lands_on`, the page a user ends on when the product refuses a route. For each page route it tries, the check passes the page the route landed on to `forbid()` as `landed`. The good input run passes only when each page route that holds a `node` landed on its `lands_on`. A route's `lands_on` is its own, or the block's when the route has none.

### Accept from two runs

When a run of the code before a fix failed in its check, and a run of the fixed code passed, those two runs already show that the check can fail and can pass. Accept the action from them, with no new run:

```
fmap action accept <id> --failed-run <run folder> --passed-run <run folder> --proves "<sentence>" [--source <repo>]
```

Both runs must have run the current check. Each run record holds the hash of the check that ran, in `check_hash`. The failed run must fail in its check, with the check's own error. A failure in `navigate` shows nothing about the check. The passed run must pass. When the action has a `forbid` block with a page target, the passed run must also show each page route that holds a `node` landing on its `lands_on`. When the action has no `since`, `fmap action accept` sets `since` to the commit of the passed run. In that case, pass `--source` with the repository that holds that commit. The acceptance names the passed run. If the map does not hold the passed run yet, import it.

## Import a run

```
fmap import <run folder>
```

Import a run when it shows what the product does, such as the passing run that proves your change works, or the good input run of an acceptance. `fmap import` writes the run record to `.feature-map/evidence/` and leaves out `artifacts`, so the map never points at files that the cleanup deletes. It also leaves out `trigger`, `roles`, `check_hash`, `facts`, `signins`, `shots`, and `forbids`, because only a tool that reads the run folder compares them with what the run should have started from. The files stay in the run folder. Commit only the record that the import writes.

The import recomputes two fields from the map as it stands, rather than copying them from the run folder:

- `supersedes` names the action's live runs in the map that were observed before this run, so the newest run is the one that counts.
- `sources` are the sources of the evidence that claims the action, carried to the run's commit.

A passing run also shows the action's outcome at the run's commit, so the import updates the outcome record's `provenance`. `last_assessed_commit` moves forward to the run's commit, and `first_observed_commit` moves back to it. Neither field moves the other way, so a run older than `last_assessed_commit` leaves that field as it was. To mark the outcome as assessed at a commit, import the newest passing run at that commit.

`fmap import` refuses a run folder:

- that holds no `run.json`. `fmap` did not make that folder.
- that holds an `accept-probe` file. That run had to fail, to show that the check can fail, so it says nothing about the action.
- whose run belongs to an action the map does not have.
- whose run the map already holds. A run is imported once.
- whose run is at a commit that this repository does not hold. Commit or fetch the code the run ran on, then import the run.

Importing a failed run queues a `reinvestigate` task for the action. The task names the inputs, the error, and where to start the repair. Repair the action, run it again, import the passing run, and close the task with the imported run as its evidence.

After the import, `fmap` validates the map. It prints each error in what the import wrote, and exits with code 1 when there is one.

## Trust

`fmap show <action id>` prints one of five states. Each state comes only from the runs imported into the map, so it means the same in every checkout. A run that sits only in a run folder changes no state.

| State | Meaning | What to do |
|---|---|---|
| `trusted` | The newest imported run passed, the check is accepted, and no evidence of the action is stale. | Run the action. |
| `suspect` | The newest imported run passed, and the source the action rests on has changed since. | Run the action, and import the passing run. That makes it `trusted` again. |
| `unaccepted` | The newest imported run passed, and the check was either never accepted or changed after acceptance. | Accept the action. |
| `broken` | The newest imported run failed. | Repair the action, run it again, and import the passing run. Then close the `reinvestigate` task that the failed run's import queued. |
| `untested` | The map holds no imported run. | Accept the action, and import the good input run. |

`fmap coverage` lists every action and its state, in this order: `broken`, `unaccepted`, `suspect`, `untested`, then `trusted`. It also lists each entry point that no action drives yet.

## When the source changes

`fmap sync` lists an action under "Records whose evidence changed" when the code it rests on changes. Run the action again, and import a passing run. Import a failed run only when the product caused the failure, not the environment. When the run fails, repair `navigate` and leave `check` as it is. When the repair needs a new input, such as a reason the product now asks for, give the new input a default, so agents that run the action without that input still succeed. A repaired path counts only when the unchanged check passes. When the check itself no longer fits, the outcome has changed. Correct the outcome record and the feature first, then correct the check, and then accept the action again. Write successor evidence for the action's `source_trace`, as for any other record.
