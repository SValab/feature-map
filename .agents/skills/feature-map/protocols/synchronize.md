# Synchronize

When you have written the last task's records, run `fmap sync finish [--task <id>]... [--from <judgements file>]` to end the sync with one command.
`fmap sync finish` runs these in order: `fmap task done` for each `--task`, `fmap sync classify --from`, `fmap sync complete`, `fmap checkpoint`, and `fmap sync report` for the revision that was open. It stops at the first step that fails.

Synchronize brings the map up to date with a range of source commits. A diff shows where to look again. Only your re-investigation decides whether business behaviour changed.

## Contents

This file is long. Read the Checklist first. When you reach a step, read its section at the lines this list gives.

- Lines 23-41: Checklist
- Lines 42-51: Step 1: Establish the range
- Lines 52-63: Step 2: Read the impact report
- Lines 64-96: Step 3: Re-investigate
- Lines 97-102: Recheck handovers, part of step 3
- Lines 103-134: Write successor evidence, part of step 3
- Lines 135-172: Step 4: Classify each record
- Lines 173-181: When a stakeholder states the intended behaviour, part of step 4
- Lines 182-207: Step 5: Complete
- Lines 208-218: Branches and merges

## Checklist

Copy this checklist and tick each step as you finish it. Each step names a section of this file.

```
- [ ] Step 1: Establish the range. Check out the target commit, and run `fmap sync`.
- [ ] Step 2: Read the impact report.
- [ ] Step 3: Re-investigate. Run `fmap explore start`, and work each task through steps 4 to 10 of explore.md. Write successor evidence for each stale evidence record. When the change alters who the product serves, what sets it apart, or what it works with, update the manual's About page with `fmap about` and `fmap works-with`.
- [ ] Step 4: Classify each record with `fmap sync classify`.
- [ ] Step 5: Complete. Run `fmap sync complete`. If it lists obstacles, clear them and run it again. Then run `fmap checkpoint` and `fmap sync report <revision id>`, and report the numbers.
```

Four things have separate identities, and a change to one leaves the others alone:

- A feature's **id** stays the same through refactors, rule changes, and reclassification.
- A record's **knowledge revision** is its history in Git.
- The **synchronized commit** is the commit the map was last synchronized to, held in the manifest. `fmap status` prints it as "Last synchronized commit", next to the checked-out commit. When the two differ, `fmap status` says so, because `fmap` measures stale evidence, assessments, and the coverage report at the checked-out commit, the commit that `--source` names.
- Each evidence record names the commit of its own **observation**.

## Step 1: Establish the range

Run `fmap status`. If a revision is open, resume it at step 3.

Check out the target commit, so that the source you read is the source you assess. Run `fmap sync`. The baseline is the last synchronized commit and the target is `HEAD`. To name them yourself, run `fmap sync <baseline> <target>`.

`fmap sync` flags each evidence record whose cited lines changed. It lists the records that the flagged evidence supports, the records that use a flagged rule or workflow, and the changed files that no evidence cites. It queues mandatory tasks to check them, and opens a revision under `.feature-map/history/`. Each task names the changed lines and what else to check. For each listed workflow, or workflow of a listed feature, that may hide several tasks, or whose diagram runs past its budget with no stages, it also queues a `fill` task that names the warning. Judge a warning about several tasks by "One task per choice" in [explore.md](explore.md), step 5. Add stages by "Stages" in [diagrams.md](../references/diagrams.md).

`fmap sync` leaves out the map's own files, the files of this skill, and the paths that match a pattern in the `ignore` list of `.feature-map/manifest.json`. A pattern that ends in `/` names a folder, as in `"notes/"`. In a pattern, `*` matches within one folder and `**` matches across folders, as in `"**/*.log"`. When a `discover` task finds that its files are not part of the product, such as working notes, run `fmap ignore <folder>/`. `fmap ignore` adds the folder to the `ignore` list and closes each queued `discover` task for that folder. The next `fmap sync` leaves the folder out. `fmap sync` also does not check evidence read in another repository for changes. When that repository changes, re-read the evidence. When nothing the map knows about changed, `fmap sync` marks the map synchronized and you are done.

## Step 2: Read the impact report

| Section | Meaning |
|---|---|
| Records whose evidence changed | A change touched the lines this record's evidence cites, or a cited file moved or was deleted. Each needs a classification. |
| Records that may be affected through a shared rule or workflow | These records use a rule or workflow from the first section. Check them while you re-investigate that rule or workflow, and classify each one you find changed. The report leaves out the outcomes of a workflow in the first section, because you check them when you re-assess the workflow. The report names, for each record, the file whose change flagged the rule or workflow. When that file is unrelated to the rule or workflow, such as a shared include file, the flag says little about whether the record changed. |
| New files the map has never examined | Possible new functionality. One `discover` task for each batch of up to eight new files in one folder. |
| Cited files with changes outside the cited lines | A change outside the cited lines can still make a claim false. A check added above a cited range is one such change. The report lists a file when a change to it touches no line that any evidence record cites, even when another change to the same file flagged a record. The report never lists a file that some evidence cites whole, because any change to the file flags that evidence. One `reinvestigate` task covers all these changes. For each change, the task gives the changed lines at the target commit. The task names the records whose cited lines sit nearest above the change and nearest below it, when those lines are within 20 lines of the change. For a change further from every cited line, such as a comment at the top of a long file, the task names no record and says how far away the nearest cited line is. Like the task for a file whose cited lines changed, this task also names the records whose cited symbols appear on the changed lines. Read each change, and classify each record whose claim it alters. When a change adds or alters a procedure, find where the procedure is called. Check the records whose evidence cites those calls, because they may have changed too. |
| Changed files that no evidence refers to | Source the map has not covered. One `discover` task for each batch of up to eight files. |
| Changed binary files | Binary files that changed and that no evidence refers to, such as a compiled library. The report shows this section only when it lists a file. Check that each was rebuilt from the changed source, as the build-step item in step 3 says. |
| Records found during re-investigation, and New records | These two sections appear when you classify a record that `fmap sync` did not flag or list. |

## Step 3: Re-investigate

Run `fmap explore start --runtime <how you can run the product, or "none: <why>"> --budget <number of tasks in the report>`. If you cannot run the product, as in a headless Build, pass `--runtime "none: <why>"`. Run `fmap task next` as its own command, and only after `fmap explore start` succeeds. `fmap task next` claims a task even when `fmap explore start` failed. Work each task through steps 4 to 10 of [explore.md](explore.md). `fmap explore start` also ends any earlier run. `fmap task next` hands out mandatory tasks before any other. If the budget runs out while tasks of the revision are still open, start another run for them. Once every task of the revision is complete, `fmap task next` hands out no other task and tells you to classify the records.

A `reinvestigate` task covers one changed file and names the records its evidence supports. Read the change itself with `git diff <evidence commit> <target> -- <path>`. Compare what the code did with what it does now, as business behaviour, for each of those records. A cited range can hold the code for more than one thing, such as two buttons. Check whether the changed lines are the lines the claim rests on. Run the existing tests when [verify.md](verify.md) allows. Steps 5 and 6 of [explore.md](explore.md) are this comparison. When you re-assess a workflow, check each of its outcomes too. Step 7 writes the fresh evidence. Step 8 updates the records, for example the rule's statement, the workflow's steps, or a new outcome. Before you run `fmap task done` for a task, make that task's record changes and write its successor evidence. Each task ends with `fmap task done`, which validates the map and prints the warnings on the records the task wrote. It refuses to finish the task while evidence the task wrote has a warning, because that evidence cannot change once the task is complete. `fmap task done` still finishes the task when a warning is on a claim that a successor carries word for word from the record it supersedes, because the task did not write that claim. It prints the count of those warnings. Fix each warning that applies. When the warnings left do not apply, run `fmap task done` again with `--force`. Step 4 below only classifies.

Start from the diff of the task's files. A change can alter business behaviour through code outside those files, so follow it to each of these:

- A procedure the change adds or newly calls, in any file. Read it, and check each rule whose condition it now decides.
- A value the changed code newly reads, such as a session value, a setting, or an environment variable. Find the rules whose evidence cites where that value is set, and check them. When the value changes a route from one setup to the next, or turns the whole task off, record it as a workflow setting, as "Settings that change a route" in [diagrams.md](../references/diagrams.md) says.
- A page the changed code now sends a person to, through a redirect, an error status, the web server's error mapping, or an error page that the framework finds by its file name, such as `error.tsx` in Next.js. Check each outcome that ends on that page.
- The code that loads a changed file, such as a frame, a form, a link, a fetch, an include, an import, a layout that wraps a page, or middleware that runs before a request reaches a page. To find that code, search the repository for the file's name, configuration files included. Search also for the end of the file's path without the extension, such as `auth/sign-up` for `src/components/auth/sign-up.tsx`. An import can leave the extension out and start the path with an alias such as `@/`. How that code loads the file can decide what a person sees. For example, a change that sends a PDF to open in place shows nothing when all the code that loads the page puts the page into a hidden frame and the response forbids framing.
- Another record that states the same behaviour as a rule you find changed. A neighbouring rule can state the same behaviour in its exceptions, such as "a crafted follow of an open tender is also accepted". To find such a record, run `fmap find` with one or two words at a time from what the changed rule decides. Under each record, `fmap find` prints the sentences that hold the words. Correct each record whose printed sentence states what the changed rule used to decide.
- A build step between the source and what ships, such as a compiler, a bundler, or a generator of style sheets. Check what the step now makes from the changed source. When the repository holds a compiled binary, check that the binary was rebuilt from the changed source, and cite the binary in the successor evidence. When the repository holds no build output, as with an app that the deployment builds, cite the source alone.

In step 4, classify each record you find changed this way, whether or not `fmap sync` flagged it.

For each action the report lists, check whether [verify.md](verify.md) lets you run it in an environment that runs the target commit. If it does, run the action again with `fmap action run`. When the run passes, import its run folder with `fmap import <run folder>`. When the run fails, repair the action as "When the source changes" in [../references/actions.md](../references/actions.md) says. In step 4, classify the action `implementation_only` when the action passes with no change to its scripts, and `behaviour_changed` when you had to repair it. When you cannot run the action, classify it `evidence_stale`.

The report lists an action only when the change touched lines its evidence cites. A change to code that many screens share can break an action without touching those lines, for example a renamed button or a moved label. Such code includes a layout, a shared component, navigation, or the harness or driver that runs the actions. When the range changes such code, run every action of the map again, not only the listed ones. Import each run and classify each action the same way. Otherwise, run only the listed actions.

Read every case that the changed lines handle. A code comment or a commit message names the case the author meant, and the code can cover more. For example, the comment says an error page now shows a message for a refused download, and the code shows a message for every error code.

Each behaviour change you find goes into a record: a rule's statement, a workflow's steps, an outcome, or a limitation. A note on a task is not part of the map.

Sync writes each record's reader list of parts not seen working, `not_seen_working`. Write the list by step 8, item 2, of [explore.md](explore.md), which says which parts go on it and when it takes `[]`. The manual marks each part on the list.

To change a workflow's steps and transitions, make every change in one `fmap set` command. End each list field name with `+` to add an item, or with `-` to take one out, as in `fmap set <workflow id> steps+ '<step>' transitions- 'a->b' transitions+ '<transition>' --json`. The validator then checks the workflow once, after all the changes. When you make the changes one command at a time, each command can print errors, such as a step that leads nowhere, that go away once you make the rest. To take a field out of a record, such as a `discrepancy`, set it to `null` with `--json`.

For new and unmapped files, look for entry points and rules as in step 2 of [explore.md](explore.md). Step 4 classifies each record by what the change did to it. So when a `discover` task of the revision finds functionality that the change altered, read far enough to tell what the change did. Write evidence of that reading, and set the record's `knowledge.assessment` to what that evidence supports, rather than `discovered`.

When the change alters who the product serves, what sets it apart, or what it works with, update the manual's About page with `fmap about` and `fmap works-with`, as step 3 of [explore.md](explore.md) says. For example, the change adds a role, removes a check that set the product apart, or calls a new outside system. `fmap about` with no options prints what is set. Each `fmap about` command that gives `--strength` replaces the whole list, so give every strength again. Each `fmap works-with` command changes only the system it names. When the change adds an app, service, job, data store, or outside system, or a link between two of them, record it as "Record components" in [explore.md](explore.md) says.

### Recheck handovers

For each feature whose records the change touches, follow "Find handovers" in [explore.md](explore.md) in both directions: from the feature's success outcomes to the features they start, and from other features into this one. Also recheck each handover the map stores that starts or ends at the feature. A handover meets at least one of the tests `leads_to`, `queues_for`, and `requires`. Rate each find `sure`, `likely`, or `doubtful`. A `sure` or `likely` find that the map lacks becomes a `triggers` record. In step 4, classify it `feature_added` when the change brought it, and `map_corrected` when it was there at the baseline. A doubtful find becomes a `review` task, never a record.

When the recheck no longer supports a stored handover, remove it with `fmap set <relationship id> lifecycle.status removed`, whatever the cause. In step 4, classify it `map_corrected`, with a note that says what no longer passes on. The manual drops the handover, and the draft lists it among the corrections.

### Write successor evidence

Within each task, give each stale evidence record of that task a successor at the target commit. Skip a successor only when you cannot re-assess the record in this session, cannot tell whether its behaviour changed, or find the functionality gone. Step 4 classifies those records as `evidence_stale`, `impact_uncertain`, or `feature_removed`.

- When you re-read the change and every claim of the old record still holds, run `fmap reaffirm <evidence id>...`. It writes the successor with the same claims, moves each path and line range to where it stands at the target commit, and validates the map. It fails only on errors in the successors it wrote and in the records they support. It counts the errors in other records and leaves them to `fmap validate`. It moves each `paths` entry along with its line. It drops and names each entry whose line the change touched, or whose file no source cites any more. Account for those lines again, as "Account for every path" in [explore.md](explore.md) says. It handles `source_trace` and `existing_test` evidence. Replace stale `documentation` evidence with evidence of the code or of a stakeholder, as `fmap validate` says. For an executed test or a run, repeat the test or the run, and write the successor yourself. For a run of an action, run the action again with `fmap action run`, and import its run folder with `fmap import <run folder>`. For an observation made by a script, run the script that the old record's `method` names.
- When some claims still hold and the rest no longer apply, run `fmap reaffirm <evidence id> --drop <record>`, with one `--drop` for each record whose claims no longer apply. `fmap reaffirm` prints the claims it dropped. Write what each of those records now does in a new evidence record. A record whose only evidence you dropped fails validation until you write its new evidence record. `fmap reaffirm` reports that failure and still exits without an error. When the change took away a record's functionality, use `--removed <record>` in place of `--drop <record>`. `--removed` drops the record's claims and sets its `lifecycle.status` to `removed`. In step 4, classify the record as `feature_removed`. When a new record replaces it, set `lifecycle.superseded_by` on the removed record with `fmap set`.
- When a claim holds only in part, run `fmap reaffirm <evidence id> --draft`. It writes the successor with the line ranges carried to the target commit, and prints each claim with its number. The successor's `method` starts with `TODO`, and the validator refuses the successor until you replace that `method`. With one `fmap set` command, correct each claim that holds only in part and replace the `method`. The command takes a field and a value for each claim you correct, and a field and a value for `method`: `fmap set <successor id> claims.<number>.claim "<what the code now does>" method "<what you re-read and what you found>"`.
- When the claims now rest on other parts of the code, such as a new procedure, add `--add-source <source>` or `--drop-source <source>` to `fmap reaffirm`, once for each source. A source is `path`, `path:symbol`, or `path:symbol:lines`, at the target commit. A symbol can hold colons and spaces, such as a JSX condition. Put the whole source in single quotes, so the shell passes characters such as `&&` unchanged. With these options, `fmap reaffirm` takes one evidence id. When a claim also holds only in part, add `--draft` too. In the successor, a claim with `rests_on` keeps only the symbols of the sources still cited. `fmap reaffirm` refuses to leave a claim that rests on no source. It also prints a `NOTE` for each added source with a symbol, because a claim with `rests_on` does not rest on the added source until you add the symbol. To add it, run `fmap set <successor id> claims.<number>.rests_on+ "<symbol>"`. For each added source whose `lines` span more than one line, `fmap reaffirm` prints a `NOTE` with the first and the last line of the range. Check that the range covers all the code the claim rests on, such as a whole procedure from its first line to its last. When the range falls short, run the `fmap set` command that the `NOTE` gives, with all the lines that the claim rests on. `fmap reaffirm` prints no such `NOTE` for a range whose first line holds the source's symbol, such as a procedure's declaration. To make every correction that the `NOTE`s ask for, run one `fmap set` command with a field and a value for each correction, such as `fmap set <successor id> sources.1.lines "40-72" claims.0.rests_on+ "<symbol>"`.
- Otherwise, write the successor yourself, with the claims as they now stand. Set `supersedes` to the id of the old record, or to a list of ids when one new record replaces several. Give the successor the old id with `.at-` and the short target commit added, such as `ev.order-service.submit.at-624c365`.

`fmap reaffirm` writes the successor first and then prints any `NOTE`. It prints a `NOTE` when a cited symbol is no longer inside the line range carried to the target commit. That `NOTE` gives two `fmap set` commands. One cites the lines where the symbol now is. The other takes the source out. When the claim still rests on the symbol, run the command that cites its lines. Otherwise, run the command that takes the source out. `fmap reaffirm` also prints a `NOTE` when lines were added inside a cited range, because the carried range then holds them too. The `NOTE` names the lines that the change added or rewrote and the rest of the range, both as line numbers at the target commit. When the added lines hold code that the claim does not rest on, such as a new procedure, run the `fmap set` command that this `NOTE` gives, with only the lines that the claim rests on. When the claim rests on lines on both sides of the added lines, either keep the whole range or cite the lines on each side as a source of its own.

To add a claim to a successor, such as a claim on a record that the change now affects, run `fmap set <successor id> claims+ '{"record": "<record id>", "claim": "<what the code now does>"}' --json`.

A later task can read a file that a successor you wrote earlier in this run does not cite, and find that the successor is wrong. That successor is already at the target commit, so `fmap reaffirm` refuses it. Correct the successor in place with one `fmap set` command, and say in its `method` what you re-read: `fmap set <successor id> claims.<number>.claim "<what the code now does>" method "<what you re-read and what you found>"`.

The validator also warns about an evidence record with a cited range longer than 60 lines, when the range backs claims on more than one record and a claim has no `rests_on`. A change anywhere in such a range, even a change to how a page looks, flags every one of those records. In the successor, cite the lines that each claim rests on as a source of its own, with a symbol. Then list those symbols in each claim's `rests_on`, as "Cite every part the behaviour rests on" in [verify.md](verify.md) describes.

An absence claim becomes false when the change adds the check. The validator refuses an evidence record with an absence claim that cites the lines of a single check. To carry forward the absence claims that still hold, run `fmap reaffirm <evidence id> --drop <record>`, with one `--drop` for each record whose absence claim the new check made false. Record the new check in a separate evidence record that cites the check's lines. To start that record, run `fmap new evidence <id> --supersedes <old evidence id>`. The command fills in `supersedes`, and leaves an empty claim for each record that the old evidence made claims about. It leaves out each record that other evidence superseding the old evidence already makes a claim about. Name the new record after the check, such as `ev.tender.save-question.deadline-check`. Leave `.at-` out of its id, because the record holds a new observation, rather than the old one re-read. When no absence claim in the old record still holds, set `supersedes` in the new check's record to the id of the old record. When several new checks together make the old record's claims false, write one record for each check, and set `supersedes` in each of them to the id of the old record. `fmap new evidence --supersedes` accepts an old record that other evidence at the checked-out commit already supersedes.

An absence claim can name two missing checks, such as "does not check the status or the closing date". When the change adds one of them, the claim holds only in part. Run `fmap reaffirm <evidence id> --draft`. In the successor, rewrite the claim to name only the check that is still missing. Record the added check in its own evidence record. To start that record, run `fmap new evidence <id> --supersedes <old evidence id>`.

Leave the old evidence file as it is. It is the history.

If you find an outdated record that the report did not list, classify it too. `fmap sync classify` adds the record to the revision, and the impact report says that no evidence change flagged it.

Re-investigation can also show that a claim of live evidence is wrong, even when `fmap sync` did not flag that evidence. Replace that evidence the way you replace stale evidence. Run `fmap reaffirm <evidence id> --draft`. Then correct the wrong claims and the `method` with `fmap set`. When the old observation was right at its own commit and a new observation disagrees with it, write a new evidence record in place of the successor, and list the old record in its `contradicts`, as [../references/reconciliation.md](../references/reconciliation.md) describes.

A claim can be true of the code and still mislead a reader about what a person sees. For example, the claim says the code writes "Access denied", but the web server's configuration maps the response's status code to an error page, and the server shows that page in place of the response. Replace that evidence the same way. In the successor, say what the person sees, and why. Then correct the records that the claim supports. When the change did not alter what the person sees, classify those records as `map_corrected`.

Run `fmap task list --state needs_review`. With `fmap task close`, close each listed task whose question the change answered or made irrelevant.

## Step 4: Classify each record

Classify only after every task of the revision is done, because several tasks may touch one record. Give one classification to each record under "Records whose evidence changed", and to each other record that you found changed. A record that the report lists as possibly affected, and that did not change, needs no classification. Classify with `fmap sync classify <record>... <classification> --note "<what you found>"`. One command takes several records that share a classification and a note. To classify every record in one command, write the judgements as a JSON list to a file outside `.feature-map/`, and run `fmap sync classify --from <file>`. A list with one judgement looks like `[{"records": ["rule.order.approval-threshold"], "classification": "rule_changed", "note": "The threshold is now 5,000", "cause": "src/orders/order-service.js"}]`. `note` and `cause` are optional. Running the command again with the same file gives the same result.

The note appears under the record in the impact report. Write it in business language, about that record. Group records in one command only when the note reads true for each of them.

The report names, for each flagged or listed record, the changed file that flagged it. A different file can be the real cause of a record's change. For example, the report lists an outcome through a shared banner, and the outcome changed because the error page changed. When a different file caused the change, add `--cause <changed file>` to the command, with the file that caused it. The impact report then counts the record as found by re-investigation, rather than by the flag. When a file that flagged the record caused the change, `--cause` is optional. With or without `--cause`, the impact report counts the record as found by the flag. When changes to several files together caused the record's change, give `--cause` once for each file. In a file of judgements, give `cause` as a list. The impact report counts the record as found by the flag when any of those files flagged it. Add `--cause` only for a record whose behaviour changed. Leave `--cause` out for a record that you classify as `implementation_only`, `map_corrected`, `evidence_stale`, or `impact_uncertain`. For a `feature_added` record, `--cause` can name the file that brought the new behaviour. That `--cause` changes no count in the impact report.

Classify a record by what the change did to the behaviour that record describes:

- A feature or workflow whose behaviour changed because a rule it uses changed is `rule_changed`, even when its summary needs rewording. Name the rule in the note. When the rule changed only in a part that the feature or workflow does not use, the feature or workflow is `implementation_only`.
- A feature whose workflow changed is `workflow_changed`, even when a rule it uses changed too. Name the rule in the note.
- A workflow is `workflow_changed` when steps, branches, or outcomes were added or removed. When only the test at a decision changed, and the decision applies a rule, the workflow is `rule_changed`.
- A rule is `rule_changed` when a condition, threshold, calculation, permission, or consequence changed. A rule whose `enforcement` changed, such as a check moved from the screen to the server, is one case. A rule that gained a consequence, such as closing time now also stopping questions, is another.
- A rule can state the behaviour of a changed rule, such as in its own exceptions. That rule is `rule_changed` too, because the behaviour it states changed. Correct that statement in step 3. Name the changed rule in the note. Give `--cause` the file whose change altered the changed rule.
- A change only to a sample settings file, such as `web.config.example` or `.env.example`, changes no installed behaviour. Classify as `implementation_only` each record whose evidence cites that file. When the code's own default changed as well, classify by the change to the default. When the change also altered a rule that the record uses, classify the record as `rule_changed`. A flag tells you where to look, not what changed. A flag that came through a claim with no `rests_on` tells you least, because such a claim rests on every source of its evidence. [verify.md](verify.md) says how to cite a sample settings file.
- Judge an outcome or relationship by what it means and what a person sees on reaching it, not by which cases reach it. When more or fewer cases now reach an outcome, the rule or workflow that decides which cases reach it carries the change, and the outcome is `implementation_only`. An outcome whose meaning changed is `behaviour_changed`. So is an outcome that now shows a person something different on reaching it, such as a message that now appears.
- A workflow or rule whose steps, branches, and conditions did not change, but whose end now shows a person something different, is `behaviour_changed`. An error page that now shows a message where it showed nothing is one case. Classify the outcome that the person sees as `behaviour_changed` too, and name that outcome in the note.
- A new way to reach a failure is not `implementation_only`. Suppose a new lookup can fail after the work is saved. The person sees the same error as before, but the work is already saved, so a retry saves it twice. The failure outcome now means something else, so it is `behaviour_changed`. The workflow gained a branch, so it is `workflow_changed`. The new way counts even when only some data reaches it, such as data with a missing setting. Name that data in a limitation.
- A record for functionality that the change brought is `feature_added`, for example a new feature or a new outcome inside a changed workflow. The impact report then lists it under "New records".
- A record that was wrong at the baseline is `map_corrected` when the change did not alter its behaviour. So is a record you create for functionality that existed at the baseline and that the map lacked. When the change did alter the record's behaviour, give the record the classification of the change, such as `behaviour_changed`, and add `--corrected`. A record for functionality that the map lacked is never `feature_added`, because the functionality is not new. For example, a feature that the map lacked, and that uses a rule that the change altered, is `rule_changed` with `--corrected`. One `fmap sync classify` command with `--corrected` takes several records that share a classification and a note. In a file of judgements, set `"corrected": true`. Say in the note what was wrong or missing. The impact report counts the record among those that re-investigation corrected, and not among the new records.

| Classification | Use when | What step 3 changed |
|---|---|---|
| `implementation_only` | The code changed and the business behaviour did not. A file that only moved is the plain case. | Fresh evidence, and any limitation the change made untrue. |
| `map_corrected` | The business behaviour did not change, and re-investigation showed that the record was already wrong or missing before the change. | The record, corrected, with fresh evidence. |
| `rule_changed` | A rule's condition, threshold, calculation, permission, consequence, or enforcement changed. A feature or workflow whose behaviour changed because a rule it uses changed is also `rule_changed`. | The rule's statement and parameters. The rule keeps its id, and so do its features. |
| `workflow_changed` | Steps, branches, or outcomes changed. | The workflow's steps and transitions. |
| `behaviour_changed` | What a feature does for its user changed in another way, or what a person sees at the end of a workflow or rule changed while its steps, branches, and conditions did not. | The feature record, or the outcome the person sees. |
| `feature_added` | The change brought new functionality, such as a new feature, rule, outcome, or step. Create the record first, then classify it. | New records. |
| `feature_removed` | The functionality is gone. | Set `lifecycle.status` to `removed`. Keep the record. The validator requires no live evidence for a removed record. |
| `evidence_stale` | You could not re-assess the record in this session. | Nothing. The old evidence stays flagged as stale. |
| `impact_uncertain` | You re-assessed it and cannot tell whether behaviour changed. | Add a limitation, and queue a `review` task. |

`fmap sync classify` sets `provenance.last_assessed_commit` in each classified record to the target commit, and leaves the rest of that record as it was.

When the code now disagrees with an intended statement, follow "Implemented against intended" in [../references/reconciliation.md](../references/reconciliation.md).

### When a stakeholder states the intended behaviour

A change can come with a change request or a ticket that says what the product should do. That text is documentation. It can point you to code to read, and the map takes no intended behaviour from it. Only a person with authority over the business states what the product should do, such as when they answer a `review` task. For each rule whose behaviour that person states, record what they said as the rule's `intended` value:

1. Write a `stakeholder_confirmation` evidence record that claims the rule with aspect `intended`. Run `fmap new evidence <id> --type stakeholder_confirmation --write`, then `fmap set <id> claims '[{"record": "<rule id>", "claim": "<what the person said>", "aspect": "intended"}]' method "<who said it, and what you asked>" --json`.
2. Set the rule's intended value. Run `fmap set <rule id> intended.status stated intended.statement "<what the person said>"`.

Set `intended.status` to `approved` only when an authorized person confirmed the statement.

## Step 5: Complete

Run `fmap sync complete`. It refuses while any record is unclassified, any task of the revision is open, any stale evidence lacks a successor, an entry in the draft lacks a note written for the record's current text, any workflow's diagram choice was made for an older shape of the workflow, or the product's main route was chosen before a change to the handovers on it. To clear a diagram choice, follow "Record the choice" in [../references/diagrams.md](../references/diagrams.md). To clear the main route, follow "The product's main route" there. It lists each obstacle. Clear the obstacles and run `fmap sync complete` again.

`fmap sync complete` also updates the draft in `.feature-map/drafts/draft.next.json`. The draft lists what changed for readers since the last release on this branch. A record gets one entry when a revision since that release classified it `feature_added`, `feature_removed`, `behaviour_changed`, `rule_changed`, or `workflow_changed`, and its text for readers differs from its text at the release. The entry holds both texts. A record classified `map_corrected` or with `--corrected`, and never as one of those five without `--corrected`, goes to the draft's `corrections` list instead. A feature split since the last release goes to `corrections` too, however you classified it. That means each feature at either end of a new `supersedes` relationship, and the workflows of those features. Each entry needs a note for readers: one or two plain sentences, in the product's own words, about what a person now finds. The `--note` you gave when you classified the record in this revision becomes the entry's note. When an entry has no note, or the record's text changed after the note was written, run `fmap release note <record> "<what changed, in the reader's words>"`.

When an obstacle needs evidence that only a later run on an Agent Client can give, such as a browser Run, queue that work and complete the revision. Run `fmap task add --target <record id> --work verify --objective "<what the run must show>" --source <code repo worktree>`. Then run `fmap task set <task id> --state blocked --stop-reason "<why this session cannot run it, and which stage will>"`. Then run `fmap sync complete` again.

When you cannot clear the other obstacles in this session, leave the revision open and run `fmap checkpoint`. Report that the map is not synchronized, and list the obstacles.

After `fmap sync complete` succeeds, run `fmap checkpoint`. Then run `fmap sync report <revision id>`, with the id that `fmap sync complete` printed. `fmap sync report` prints the feature-impact report for stakeholders. Its section "How well the change detection did" gives four numbers, and a fifth when you classified a record as `map_corrected`:

1. How many of the records that `fmap sync` flagged changed in business terms.
2. How many of the records that `fmap sync` listed as possibly affected changed in business terms.
3. How many existing records changed for a reason that `fmap sync` did not flag. Re-investigation found these records. They include each record whose `--cause` names only files other than the ones that flagged it.
4. How many new records were added.
5. How many records were missing from the map or wrong before the change, and re-investigation corrected them.

The section also says how many records remain `impact_uncertain`. The numbers above leave those records out.

Report each number the section gives.

Commit the records together with the checkpoints and tasks that the sync wrote under `.feature-map/exploration/`. Include each task that closed with nothing to change. The revision under `.feature-map/history/` names its tasks, so the validator fails when one is missing. The next agent ranks waiting tasks by the runs that the checkpoints count, and `fmap status` reports the latest checkpoint.

Once the map is committed, run `fmap compact`, and commit the map again. Run it after `fmap release` too. It removes the records the map no longer needs: superseded evidence, complete tasks of earlier runs, older checkpoints, and revisions a release holds. Git keeps each file it removes, and the manual stays the same.

## Branches and merges

The map is ordinary files in Git, so each branch carries its own knowledge changes, and worktrees isolate concurrent work. An `fmap` command that writes the map holds `.feature-map/.lock` while it runs, so two agents in one working tree never claim the same task. The records that agents write with file tools are not locked, and one agent's half-written record fails the other agent's validation. Give each concurrent agent its own worktree.

- Keep each record's id the same on every branch.
- `fmap graph-diff <other branch>` lists the records that differ between that branch and the working tree. When one side ran `fmap compact`, `fmap graph-diff` also lists the evidence and revisions that `fmap compact` removed.
- After a merge, resolve conflicts in record files by hand, then run `fmap validate`. It reports leftover conflict markers, duplicate ids, and duplicate open tasks.
- `fmap compact` keeps a task while another task waits on it. A task that a branch adds can still wait on a task that `fmap compact` removed on the other branch. After the merge, `fmap validate` fails on the added task's `blocked_by`. Restore the removed task with `git checkout <commit>^ -- .feature-map/exploration/tasks/<id>.json`, where `git log --diff-filter=D --format=%h -- .feature-map/exploration/tasks/<id>.json` gives the commit that removed it.
- When two branches make different business claims about one record, treat the two claims as conflicting evidence under [../references/reconciliation.md](../references/reconciliation.md). Keep both claims until evidence at the merged commit settles which one holds.
- Synchronize after the merge, with the merge commit as the target.
- Each branch is a release line, with its own draft and its own chain of releases. `fmap release <label>` names a release at the commit the map is synchronized to. The draft compares against the newest release on the branch's own first-parent history. A release merged in from another branch stays that branch's, and a draft entry with the same record and reader text as one of its entries is marked "Also in" that release. When a merge conflicts in `.feature-map/drafts/draft.next.json`, keep the copy from the branch you merge into. The next `fmap sync complete` updates the draft.
