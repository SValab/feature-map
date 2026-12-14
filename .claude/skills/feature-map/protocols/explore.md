# Explore

Explore discovers functionality and writes it to the map. It works from the frontier: the set of exploration tasks stored under `.feature-map/exploration/tasks/`. The frontier and the checkpoints hold all progress, so a later session continues from the files alone. `fmap compact`, which runs after `fmap release` and at the end of a Synchronize, removes the complete tasks and checkpoints a later session no longer needs. Git keeps them.

A run is one session of exploration with a scope and a budget. Work through the steps in order. Steps 4 to 10 repeat once per task.

## Contents

- Checklist
- Step 1: Initialize
- Step 2: Discover functional entry points
- Step 3: Propose domains, capabilities, and modules
- Record components, part of step 3
- Step 4: Select a task
- Step 5: Establish the business boundary
- Step 6: Trace branches
- Follow both ends, part of step 6
- Account for every path, part of step 6
- Find handovers, part of step 6
- Step 7: Verify
- Check the risky claims on the product, part of step 7
- Step 8: Reconcile
- Get a second read, part of step 8
- Step 9: Expand the frontier
- Step 10: Complete the task
- When a task cannot proceed
- End of the run

## Checklist

Copy this checklist and tick each step as you finish it. Each line names a section of this file, in order.

```
- [ ] Step 1: Initialize. Run `fmap explore start --runtime "<how you can run the product>"`.
- [ ] Step 2: Discover functional entry points. When a queued task is in scope, skip to step 4. If the map holds no component, do "Record components" in step 3 before you skip.
- [ ] Step 3: Propose domains, capabilities, and modules. Fill in the manual's About page with `fmap about`. Record components. Run `fmap checkpoint`.
Repeat steps 4 to 10 for each task, until `fmap task next` exits with code 3 or 4:
- [ ] Step 4: Select a task with `fmap task next`.
- [ ] Step 5: Establish the business boundary.
- [ ] Step 6: Trace branches. Follow both ends, account for every path, then find handovers.
- [ ] Step 7: Verify. Write the evidence from the code, then check the risky claims on the product.
- [ ] Step 8: Reconcile. Fix errors and rerun `fmap validate` until it reports none. For a traced feature, get a second read.
- [ ] Step 9: Expand the frontier.
- [ ] Step 10: Complete the task with `fmap task done`. Fix errors and rerun `fmap task done` until it reports none. Then return to step 4.
- [ ] End of the run.
```

When something stops a task, follow "When a task cannot proceed".

## Step 1: Initialize

1. Run `fmap status`. Note the checked-out commit, the last checkpoint, and any interrupted task.
2. Set the scope. A scope is a prefix that `fmap` matches against each task's `scope` and `target`. Typical scopes are a domain id, a feature id, or a source path. A task added during a scoped run takes that run's scope, and `fmap migrate` gives each task it queues the domain of its record, so a domain id works as a scope even though feature ids do not start with it. To explore everything, leave the scope out.
3. Set the budget: the number of tasks this run may claim. Use 5 when the user gives none.
4. List the tools you have, and classify each as [verify.md](verify.md) describes. Name the way you can run the product: an isolated tool, or one the repository's `AGENTS.md` or `CLAUDE.md` names. If you have none, say why. When the skill that runs the product ships a harness, write the scripts of each action to load the harness. [The harness](../references/actions.md#the-harness) says what a harness provides.
5. Run `fmap explore start --runtime "<how you can run the product, or none: why>" [--scope <prefix>] [--budget <n>] --note "<the tools you have and their classes>"`. It writes the first checkpoint of the run. It refuses to start a run while a task is still in progress. In that case, either finish the task with steps 4 to 10, or return the task to the queue with `fmap task set <id> --state queued`.

Done when `fmap status` shows the new run.

## Step 2: Discover functional entry points

When the frontier holds no queued task in scope, do this step. Otherwise go to step 4. Before you go there, check the `Records` line of `fmap status`. If it lists no component, do "Record components" in step 3 first.

Make a broad inventory before any deep reading. Search the scope for each kind of entry point:

- pages, navigation items, buttons, and forms, including a form that posts to a server action, such as a Next.js `'use server'` function
- API endpoints, including route handlers, such as those in a Next.js `route.ts` file
- background processes and scheduled jobs
- message consumers and event handlers
- integrations with other systems, and file imports
- command-line functionality
- functionality limited to administrators or to a role
- functionality behind a feature flag

A product may have no web interface. Search for every kind. In a feature's `entry_points`, give a server action the type `ui`, because a person reaches it through a form. Give a route handler the type `api`. In a `ui` entry point's `screen`, write how to reach and drive it, such as the menu path, the form, and the button. Only agents read `screen`, and the manual never shows it.

Some paths are not part of the product, such as working notes, generated files, or vendored code. To leave such a path out of the map, run `fmap ignore <pattern>...`, for example `fmap ignore notes/ "**/*.generated.ts"`. The command adds each pattern to the `ignore` list in `.feature-map/manifest.json`. `fmap sync` then skips matching paths when it looks for changed files that no evidence cites.

For each entry point you find, do one of these and move on:

- When its business purpose is plain from its name and location, write a feature record with `knowledge.coverage` `unexplored` and `knowledge.assessment` `discovered`, and queue a task with `--work trace --target <feature id>`.
- Otherwise queue a task with `--work discover --target <path or name>`.

`fmap task add --untraced` queues the `trace` task for every empty feature that has none. `fmap task done` refuses any task while such a feature remains, because its manual page is empty and nothing plans to fill it.

When one file serves several actions and a parameter picks the action, name each action's target `<path>#<action>`, for example `src/orders/actions.js#approve`.

Done when you have searched for every kind in the list and each entry point found is a feature record or a task.

## Step 3: Propose domains, capabilities, and modules

Group what step 2 found into candidate domains, the capabilities within each domain, and product modules. Use business vocabulary, the entities the code handles, navigation structure, and permissions. A folder or namespace name is supporting evidence only.

Write each candidate as a record with `knowledge.coverage` `unexplored` and `knowledge.assessment` `inferred`. Queue a `--work classify` task for each grouping you doubt.

Once you have proposed the domains, fill in the manual's About page from what the code shows, in the words of the product's users. Run `fmap about` with these options:

- `--audience "<text>"`: who uses the product and what for. Read it from the roles, permissions, and entry points that step 2 found.
- `--strength "<text>"`, once for each item: what the product does that others in its field may not. Read it from the rules and the checks that the code enforces.

`fmap about` with no options prints what is set. Each `fmap about` command that gives `--strength` replaces the whole list, so give every strength in one command.

Then record each outside system that the code calls, or that calls the code, such as a payment provider or a job scheduler. For each system, run `fmap works-with "<name>" --summary "<what the product uses it for>" --area <domain id>` once, with one `--area` for each business area whose tasks use it. Keep the name to a few words, because the manual's front picture prints it in a small box. When the code does not name the system, name it by what it is, such as "Job scheduler". To change a system's summary or areas, run the command again with the same name. The areas you give replace the areas the system had, so give every area. To take a system off the list, run `fmap works-with "<name>" --remove`. To print the list, run `fmap works-with` with no name.

Then record the product's components, as "Record components" below says.

Done when every feature record from step 2 has a domain, or a classify task that names it, when `fmap validate` gives no warning on `product.audience`, `product.strengths`, or `product.works_with`, and when "Record components" is done. Then run `fmap checkpoint`, with one `--limitation` for each kind of entry point you could not search for, or with no `--limitation` when you searched every kind.

### Record components

A component is a part the product is built from, or an outside system it works with. The developer copy of the manual draws the components and their links on the page "How the product is built". Until the map holds a component, that page says "Not yet described".

Search the code in scope, its configuration, and its database schema for each type:

| Type | What it is | Where the code shows it, for example |
|---|---|---|
| `app` | A part people open | a web site's start file, a Next.js project, a desktop client, a command-line tool |
| `service` | A part that answers other parts | an API project, a WCF service, a container with its own start command |
| `job` | A part that starts by itself, on a schedule or an event | a cron entry, a SQL Server Agent job, a Windows service with a timer, a queue consumer |
| `store` | A part that keeps data | the name of a connection string, a migrations folder, a storage bucket, a shared folder the code writes to |
| `external` | A system that another organisation or product runs | a payment provider's client library, a base address in the settings, a handler for calls from outside |

A library, a package, or a folder of shared code that runs inside a component is not a component. Cite it in evidence. Several copies of one part, such as two servers that run the same service, are one component.

For each component:

1. Start the record with `fmap new component <id> --name "<name>"`. Use the name the team would use for the component. Set `type` to its type from the table. In `summary`, say in plain words what the component does for the product. Leave out conditions and limits, such as a number of days, because rule records hold them.
2. In `modules`, list each module where people meet the component.
3. In `uses`, add one entry for each component that this one calls, reads, writes, or starts. Put the entry on the component that makes the call, not on the one it calls. In `how`, say in a short phrase what the component uses the other one for, such as "Submits an order". An arrow in the picture fits about 60 characters of `how`, and the list below the picture prints it whole. When one component uses another for two things, put both in one `how`.
4. Write evidence as [verify.md](verify.md) describes, with a claim on the component. Cite the code that makes each link. For a data store or an outside system, cite the name of the setting that points to it. Never cite the setting's value, because the value can hold a password. When one evidence record claims several components, give each claim its own `rests_on`, so that Synchronize flags only the component whose code changed.
5. In `knowledge.limitations`, write what the code does not show, such as where the product keeps its orders. When the code depends on a part it never names, such as whatever starts a job, record that part as a component with the assessment `inferred`. In the claim's `assumption`, say what you worked it out from.

Done when each entry point from step 2, in this run or an earlier one, belongs to a component, each link you found in the code is in a `uses`, and each component has evidence or a limitation that says why it has none.

## Step 4: Select a task

Run `fmap task next`. It returns the interrupted task of this scope if there is one. Otherwise it claims the queued task with the highest score. The score rises with importance and uncertainty, falls with cost, and rises by one for each run the task has waited.

- Exit code 3 means the budget is spent. Stop, and go to "End of the run".
- Exit code 4 means the frontier holds no ready task in scope. Stop, and go to "End of the run".

When a task is resumed, read its `completed_steps` and `remaining`, and continue from the step its `state` names.

A task's state records where you are, for the session that resumes it. When you finish a task without stopping, step 10 completes it in one command, and you set no state. When you must stop mid-task, first run `fmap task set <id> --state <the state of the step you reached> --done "<what you established>" --remaining "<what is left>"`. Each step's heading names its state. `fmap task set` moves a task forward only one state at a time.

The task's `work` says what steps 5 to 9 are for:

| Work | Aim | In steps 5 to 9 |
|---|---|---|
| `trace` | Understand one feature. | Every step applies as written. Fill each gap that validation names on the traced feature too, since `fmap task done` refuses while one remains. |
| `discover` | Decide whether the target holds business functionality. | Step 5 answers that. If it does, then for each feature you find, write a feature record with the assessment `discovered` and queue a `trace` task. Then go to step 9. Leave the tracing to those tasks. If it does not, go to step 10 and say in `--done` what you searched and found. When the missing functionality bears on a record the map holds, also write an evidence record for the search, with a claim of absence whose `record` is that record, as [verify.md](verify.md) describes for a search that finds nothing. |
| `verify` | Get stronger evidence for claims the map already makes. | Steps 5 and 6 only re-read the records. The work is step 7. |
| `classify` | Settle a domain, capability, or module. | Steps 5 and 6 gather the business vocabulary and responsibilities. Step 8 changes the classification. |
| `reinvestigate` | Re-assess records after a source change. | See [synchronize.md](synchronize.md), step 3. Fill each gap that validation names on those records too, since `fmap task done` refuses while one remains. |
| `fill` | Fill the gaps of one record that the task's `gaps` lists, such as a failure's `message` and `next_step`. | See "A `fill` task" below. |

**A `fill` task** works on the listed gaps of one record:

- For a `workflows` gap, which asks for the feature's whole workflow, run steps 5 and 6 in full for that feature. For any other gap, steps 5 and 6 only re-read the record.
- For every gap, step 7 finds each missing part with evidence, as for any claim: read a message on the running product, or in the code when the product cannot run. Step 8 then sets `not_seen_working` on each record the task wrote. That includes the outcome that holds the message, even when the task's record is a feature. `fmap task done` refuses while a listed gap remains.
- When the product does not say what the person does next, such as a failure that shows its message and stops, write the `next_step` from what the code does. In the evidence, cite the code the step rests on. Set `assumption` on the evidence claim about the `next_step` to say that the step is inferred from the code, not stated by the product.
- For a listed warning, such as `hidden_tasks`, judge the warning by "One task per choice" in step 5. `fmap task done` completes the task while the warning remains, and `fmap validate` stops reporting the warning once the task is complete.
- When evidence contradicts a record, correct that record by "Updating a record" in [../references/reconciliation.md](../references/reconciliation.md). Evidence the record already has can contradict it too, unless that evidence is stale. For example, a run shows a part working while a limitation says nobody has seen that part. When new evidence contradicts older evidence, follow "Conflicting evidence" there.
- For work you find outside the listed gaps, such as a branch the record does not cover, queue a task as step 9 describes.

`fmap task next` never claims a `review` task. Review work waits for a person.

Write records as you learn, from step 5 on. `fmap new <kind> <id> --name "<name>"` prints a skeleton with the commit and time fields filled in. Write the finished record from the skeleton in a single write, with each empty field filled in. Before you create a record, follow "Before you create a record" in [../references/reconciliation.md](../references/reconciliation.md). One `fmap find` per concept is enough. Give a new record the assessment `inferred` until its evidence exists, or `discovered` when you know only that the thing it describes exists. The map must validate at step 10, and may show errors before then.

## Step 5: Establish the business boundary (state `scoped`)

Answer each question from the source and from the map:

- Who starts the behaviour, and why does it exist?
- What must be true beforehand?
- What does the user or system do?
- What decisions does the product make?
- What state changes, and what are the outcomes?
- What goes wrong, and what happens then?
- Which other features does it touch?

Leave out incidental technical operations such as logging, caching, and data mapping.

Each answer has a home:

| Answer | Goes in |
|---|---|
| Who, and why | the feature's `actors` and `summary` |
| What must be true beforehand | the feature's `preconditions`, or a rule when it is a condition the product checks |
| Actions, decisions, state changes | workflow steps and transitions |
| Outcomes and failures | outcome records, reached by outcome steps |
| Conditions and thresholds | rules, with `enforcement` saying whether the product refuses a request that breaks the rule or only hides the control |
| How much it matters when a rule gives a wrong result or is enforced only on screen | the rule's `severity`, `impact`, and `recommendation`. See "Concerns" in [../references/taxonomy.md](../references/taxonomy.md) |
| Other features it touches | relationships |
| Behaviour a stakeholder should know that fits none of these | the feature's `observations`. When an observation describes a wrong or confusing result, write it as an object with `statement`, `severity`, and `impact` |
| What you could not establish | `knowledge.limitations` |

A feature with a `ui` entry point needs a workflow with steps, because its manual page numbers them for the reader. A one-action task gets a linear workflow of one action plus its outcomes. When a screen that a person uses calls a feature's `api` entry point, that feature needs a workflow too, starting at what the person does on that screen. A feature started only by another system, a job, or a schedule needs none.

**One task per choice.** Record one feature for each task a person chooses, because readers look for "Add a user", not for one branch of "Manage users". When a person makes a choice whose routes never meet again and each end in a different success, each route is a feature of its own. The workflow of each such feature repeats the steps before the choice, including any refusal among them. A check the product makes, such as whether an order needs approval, stays a branch inside one task and never splits it. A start that no person chooses, such as a nightly job that does the same work, becomes a second workflow on the feature of the task it does. To split a feature the map already holds, set the old feature's `lifecycle.status` to `removed`, and add a `supersedes` relationship from each new feature to it. The manual then lists the split among its corrections. `fmap validate` warns with `hidden_tasks` or `separate_starts` about a workflow that may hide several tasks. Two routes from a choice meet only when both can reach the same success, and two starts meet only when they share a step that is not an ending, so routes that join only where the work can only fail, and starts that share only an ending, never meet. Judge each such warning by this rule.

Done when each question has an answer in its home, or a limitation.

## Step 6: Trace branches (state `tracing`)

Follow each execution path that changes a business result: conditions, permission checks, configuration values, state transitions, error handling, calls to other systems, and work that happens later.

- When a value is set in one place and read in another, such as a session value or a hidden form field, trace back to where it is set.
- When a control is hidden or disabled, check whether the page or service that handles the request repeats the condition that hides or disables the control. Set the rule's `enforcement` from what you find.
- A shared file that holds business rules, such as an include that every page uses, is part of the trace.
- When the code uses an app, service, job, data store, or outside system, check that the map holds that component and that a `uses` entry states the use. If either is missing, bring the components up to date as "Record components" in step 3 says.
- When a configuration value changes the route, the words of a step, or a list a step prints, from one setup, organisation, or tender to the next, or turns the whole task off, record it as a workflow setting, as "Settings that change a route" in [diagrams.md](../references/diagrams.md) says.

Stop tracing at code that another feature owns, and at shared technical plumbing such as database access, logging, and layout. Queue a task for what lies beyond. This rule keeps one task from growing into the whole product. Before you stop at plumbing, open each shared helper this feature calls, and read whether it answers a failure by returning a value, hiding the error, or raising the error again. A helper that logs an error can still raise it, and the work then stops. Write that an error is ignored only after you have read every handler between the line that fails and what the person sees. When this feature calls a procedure that changes the same thing the feature changes, such as one that recalculates the total of the order being saved, that procedure is part of this feature. Open it.

Then do the three parts below in order.

Done when both ends are followed, `fmap paths <feature id>` accounts for every path, and every handover you found is a `triggers` record, a `review` task, or a `trace` task for B.

### Follow both ends

The code you start from is rarely where the person starts, and the names it uses are rarely defined beside it.

- **The caller.** Find each screen, job, or service that calls the entry point. Search this repository, and then every other repository you can read, such as the folders next to this one. A library's callers are usually in another repository. Read which values each caller sends, what it checks or refuses before the call, and what it does with the answer. Those checks are steps and rules of this feature. When the caller is a screen, also read which choices it offers, who sees each choice, which fields it requires, and which limits it sets on each value. The screen decides what a person can do before any of the entry point's code runs. In the entry point's `called_by`, write what calls the entry point. When you find no caller, write in `called_by` where you searched. `fmap task done` refuses an `api` entry point without `called_by`.
- **The names.** For each table, column, setting, status, and template the code names, find the definition of that exact name, as "When code loads or reads something by name" in [verify.md](verify.md) says. When no definition exists, follow the error the code then raises or hides, and record what really happens.

### Account for every path

Run `fmap paths <feature id>` once the evidence exists. It reads the whole of each procedure your evidence cites. It lists every line where the code decides something, and every call to another procedure in the same file when that procedure decides something. In a page or script whose code sits outside any procedure, it reads only the lines you cited, and then says how many more decisions sit outside any procedure in that file. Cite each part of such a file that this feature passes through, including the lines that set a value tested further down. When you leave decisions in such a file uncited, queue a task whose target is the file's path, with no symbol. `fmap task done` refuses while such a file holds uncited decisions outside any procedure and no task targets the file.

For each line in the list, add one entry to the evidence's `paths`, in one of three ways:

| Entry | When |
|---|---|
| `record` and `means` | The decision changes what a person sees, what is saved, or who is told. Name the rule, outcome, workflow, or feature that describes it. In `means`, say what happens on each side, in plain words, after the record says it. |
| `task` | The decision matters, and the task you are on will not follow it. Queue another task for the decision first, and name that task's id. Say in the `knowledge.limitations` of the feature or workflow what is left out, in the words of the business. The entry counts only while the queued task is open. The agent that finishes that task replaces the entry with one that names the record it wrote. |
| `technical` | Neither side changes anything a person could notice. Say why in a few words. |

`fmap paths <feature id> --json` prints, under each evidence id, an unfinished `entry` for each line that nothing accounts for. Complete each `entry`, and add it with `fmap set <evidence id> paths+ '<entry>' --json`, or write all the entries into the evidence file together.

The manual never shows `means`. Write what happens on a path into the record first, as part of its statement, an exception, a step, or an outcome, and then name that record in the entry. A path is described when someone who reads only the record learns what happens on it. `fmap task done` refuses when the records hold fewer than one sentence for every two paths that name them. Passing that count does not prove that each path is described.

Follow most of the paths in this task. `fmap task done` also refuses when other tasks hold more than half of them.

Most lines that swallow an error, skip a step when a value is missing, or leave early are not technical, because the person is told the work succeeded when part of it did not happen. Record what those lines do.

When the list shows a line with several conditions, read each condition by itself. "The customer is new" and "the customer has no address" are two conditions, and a rule that states one in place of the other is wrong. Also read each branch that the line sits inside. A line inside a branch for one type, role, or setting decides only for that one, so name that type, role, or setting in the rule.

The list comes from the words and symbols that mark a decision, so it misses a decision made in a query's filter, a database trigger, or a lookup table. Add those decisions to the workflow or rules yourself.

When `fmap paths` says that it finds only some of the decisions in a kind of code, its count proves little. Read each whole procedure this feature passes through, from its first line to its last, and cite all of it. Record each decision you find there, whether or not the list shows it. Tell the second reader which files these are.

### Find handovers

A handover is work that one feature finishes and another feature takes up, such as an approved requisition that becomes a purchase order. The manual shows it on the task pages of both features, as "What comes next" and "Before this", and on the area pages when it passes between areas.

Below, A is the feature that passes work on, and B is the feature that takes it up. Look in both directions: from each success outcome of this feature to the features it starts, with this feature as A, and from other features into this one, with this feature as B. Count a link as a handover only when the code meets at least one of these tests. The tests decide, whoever does the work: B may fall to the same person as A, such as a customer who places an order and then changes it. Cite the code on both sides.

| Test | What the code shows |
|---|---|
| `leads_to` | A's result leads the person to B: a redirect, a next or continue link on the result, or a page of B that opens with A's result loaded. |
| `queues_for` | A queues its result where B takes work: a status that B's list or inbox filters on, a queue, or a notice to the person who does B. |
| `requires` | B refuses to start without A's result. Cite B's check. |

These are not handovers, even though the code joins the two features:

- B only reads what A wrote, such as a list, a report, a search, or an audit trail.
- A and B share setup, configuration, a lookup table, or sign-in.
- B is on a menu that every page shows, and nothing on A's result points to it.
- A only enables B in general, and nothing passes on. Record an `enables` relationship instead.
- A failure sends the person to fix something. That is the failure's `next_step`.
- A link leads back to the same task, such as "Next section".
- A redirect or link returns the person to the page they started the task from, such as a workspace that every action returns to. The return alone is not a handover. It is one only when B then works on A's result, and another test, `queues_for` or `requires`, shows it. List only that test in its `tests`: the return does not meet `leads_to`.
- A redirect sends the person to fill in missing setup.
- B undoes A, and B's result passes nothing on to any task, such as deleting a draft. A step that sets A's result aside but keeps it for a later task, such as a withdrawal that a new response starts from, is not an undo: the tests decide.
- The next step happens outside the product. That is the outcome's `next_step`.

One case adds a condition to the tests: a link to a setup feature that every user must complete, such as accepting the terms at first sign-in, counts only when the work passes to a different person.

Rate each find, and write what its rating calls for:

| Rating | When | Write |
|---|---|---|
| `sure` | The code on both sides meets a test, and you cite both. | A `triggers` relationship record. |
| `likely` | The code on both sides points to the handover, and one side rests on a reading you could not confirm, such as a status that B's list filters on in code you did not trace. | A `triggers` relationship record, with what you could not confirm in its `knowledge.limitations`. |
| `doubtful` | Only names, menus, or a guess join the two features. | A review task for a person, never a record: `fmap task add --work review --target <A's outcome id> --objective "<does A pass X on to B? what you found>"`. |

A `triggers` record goes from A's success outcome to B's feature. A must reach that outcome through a step of its workflow or a `produces` relationship. Set its `carries` to what passes on, in the business's words, and its `tests` to every test the handover meets. Write an evidence record with a claim on the relationship, citing the code on A's side and on B's side. `fmap validate` refuses a `triggers` record that does not start at a success outcome, or that lacks `carries` or `tests`.

When B has no feature record, queue a `trace` task for it, and write the handover once the record exists.

## Step 7: Verify (state `verifying`)

Follow [verify.md](verify.md). Write one evidence record for each observation, citing every part of the source the observation rests on.

### Check the risky claims on the product

Start this part once steps 5 and 6 are done and the records are written from the code, because the code shows every path and a run shows only the one it takes. Run the product the way you named at `fmap explore start`. When the repository's `AGENTS.md` or `CLAUDE.md` names a skill or an environment for running the product, use that one.

1. List the claims to check. Take each claim of these kinds that the task wrote, or that a `verify` task names:
   - **A refusal, a limit, or a failure**, including a control the product only hides or disables. Check the exact words the person sees, what is already saved by then, and what happens when the person tries again.
   - **An answer to a question the product asks.** Give each answer, including "No".
   - **The main path of each workflow.** Run it once, and compare what is saved with what the records say.
   - **A claim the code left in doubt.** Examples are a claim that rests on a default the database sets, on an error that a helper may hide or raise again, or on a name whose definition you could not find.
   - **A high or critical concern.**
2. Before you run anything, write beside each claim what the records say will happen.
3. Check each claim on the running product, several in one session where you can. After each one, read the screen, the saved data, and the product's log.
4. When the product does something else, find the code that explains it. Then correct every record that says otherwise.

Leave the rest without a run, such as a rule that only calculates, sorts, or fills in a value. Set the `enforcement` of such a rule to `not_applicable`.

`fmap task done` refuses a high or critical concern that has not been observed on the running product. When you named a way to run the product, `fmap task done` also refuses two kinds of record until a run has shown them: each failure outcome the task wrote, and each rule the task wrote, unless the rule's `enforcement` is `not_applicable`. A run has shown an outcome when the run's evidence holds a claim on that outcome. A run has shown a rule, or a feature with a high or critical concern, when step 8 has raised that record to `runtime_verified`.

When you cannot run the product now, or its data cannot reach a claim on your list, add one `verify` task on the task's target, such as the feature a `trace` task traces or the record a `fill` task fills. Run `fmap task add --work verify --target <the task's target> --objective "<the rules and outcomes to observe>"`. Then run `fmap task set <new task id> --state blocked --stop-reason "<why the product cannot show them now>"`. For `fmap task done`, that one `verify` task covers each rule the target uses and each outcome it reaches, directly or through its workflows. So check every claim you can reach before you add the task. A blocked `verify` task on another feature covers none of them.

When you performed a feature on the running software and it worked, write what you did as an action. If an action for the feature exists, extend that action. "Write an action" in [../references/actions.md](../references/actions.md) says how.

Done when each claim from steps 5 and 6 has evidence, or a limitation that says why it has none, and each claim on your list was seen on the product or is named in the blocked `verify` task.

## Step 8: Reconcile (state `reconciled`)

Bring every record the task touched into its final form, following [../references/reconciliation.md](../references/reconciliation.md):

1. Set each record's `knowledge.assessment` to what its evidence now supports. When a run of the product showed the main path of a workflow or a rule, raise that workflow or rule to `runtime_verified`, whether or not the feature reaches that level. The manual tells readers that nobody has seen a `code_supported` record work. Set each record's `knowledge.coverage` to what was examined. Use `scoped_complete` only with a `knowledge.scope` statement that names what was examined.
2. Set `not_seen_working`, the reader list of parts nobody has seen working, on each domain, capability, feature, workflow, rule, and outcome the task wrote. A part is **seen working** when a run of the product or a passing test has shown it, and that evidence is not stale. A part that only the code or stale evidence shows is not seen working. `fmap show <record id>` marks stale evidence `STALE`. A run at an older commit counts while its evidence is not stale. To cite that run, add this task's claim to its evidence record with `claims+`, as the last section of [verify.md](verify.md) describes.
   - A record with an assessment other than `runtime_verified` or `test_supported` takes `[]`, because the manual's mark on it already says it is not seen working.
   - Any other record lists each part that its limitations name and that its evidence does not show seen working. That includes a record with no assessment, such as an outcome, which the manual does not mark. An outcome also lists its message when that message is not seen working.

   Add each part with `fmap set <record id> not_seen_working+ "<part>"`. Write the part as a short phrase that reads on from the label "Not seen working", such as "The message shown when an order is refused", with no closing full stop. A record with no such part takes `[]`. To give a record `[]`, run `fmap set <record id> not_seen_working [] --json`.
3. Raise the coverage of the domain, capability, and modules of a traced feature from `unexplored` to `partial`.
4. Check each new rule, outcome, and relationship once more against the records that already existed, and merge duplicates.
5. Check each name, summary, statement, and step you wrote against "Business language in records, technical detail in evidence" in [../SKILL.md](../SKILL.md). Rewrite any that names a file, a symbol, or a technology, except a component's name. Cut each summary of a feature, workflow, or outcome, and each rule statement, to 2 sentences and 60 words at most. `fmap validate` ends a sentence at `.`, `!`, or `?` followed by a space and a capital letter, and counts as a word each run of characters between spaces. Cut a summary to its purpose in the business's words. Move each edge case to its rule or failure. Put what a person sees or does along the way in the workflow step where it happens. Drop detail a business reader does not need. Never truncate one. Where a record counts things that have names, or gives a code or a flag, such as "two order types" or "status 4", write the names that the screen shows instead, or the business's own names when there is no screen.
6. For each workflow the task wrote, choose how the manual draws it, and record the choice with `fmap diagram`. [../references/diagrams.md](../references/diagrams.md) says how. For each workflow whose steps, entry steps, transitions, or actors the task changed, check the choice again.
7. When the task wrote or removed a handover, check the product's main route, and record it with `fmap main-route`. "The product's main route" in [../references/diagrams.md](../references/diagrams.md) says how.

Fix every error `fmap validate` reports, and run it again until it reports none.

### Get a second read

An agent that checks its own rule reads the code the way it did the first time. So for a `trace` task, give the feature to a fresh subagent that has not seen your reasoning. Its brief is the path of [second-reader.md](second-reader.md), the feature id, the folder that holds the map, and the source folders. Leave out what you concluded and what you doubt.

For each record the subagent calls `wrong` or `doubtful`, read the code at the line it gives, and decide for yourself. Correct a wrong record, and give it the verdict `corrected`. Queue a task for a doubt before you give the verdict `doubtful`. For each path the subagent lists as undescribed, write the record or queue a task. A verdict stops counting when the words it judged change, so wait until the records are final. Then record the verdict on the feature, each workflow, and each rule:

`fmap task verdict <task id> <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>"`

`fmap task done` refuses while a verdict is missing. When you cannot start a subagent, follow second-reader.md yourself after you finish everything else. Record the verdicts from that second read, and say in your report that no one else read the records. When you can do neither, pass `--no-second-reader "<why>"` to `fmap task done`.

Done when `fmap validate` reports no errors and, for a `trace` task, the feature, each workflow, and each rule has a verdict, or you have the reason to pass with `--no-second-reader`.

## Step 9: Expand the frontier

Queue a task with `fmap task add` for each of these that the work exposed:

- a branch you did not follow
- a related feature with no record, or with coverage `unexplored`
- a variant for another role, condition, or configuration
- a claim with no verification
- a dependency you did not resolve
- a classification you doubt
- a suspected discrepancy that a test, a run of the product, or a stakeholder could settle

Rate each task from 1 to 5: `--importance` is how much the business depends on the answer, `--uncertainty` is how little the map knows, and `--cost` is how much work you expect. A task added during a scoped run takes the run's scope unless you pass `--scope`. For a question only a person can answer, use `--work review`. The task goes straight to `needs_review`. For a record the evidence contradicts, use `--work reinvestigate`; a `fill` task works only on the gaps `fmap validate` names.

When an open task has the same target and work, `fmap task add` adds nothing, prints that task's id, and exits with code 2.

Done when every item in the task's `remaining` list is a queued task.

## Step 10: Complete the task

Run `fmap task done <id> --done "<what the task established>" --no-remaining`. `fmap task done` validates the map, completes the task from whatever state it is in, and writes a checkpoint. You may add `--evidence <id>` for each evidence record the task wrote, as a note for the session that reads the task. When `fmap task done` reports validation errors, run `fmap validate`, fix the errors, and run `fmap task done` again. Then return to step 4.

For a `trace` task, `fmap task done` also refuses in each of these cases:

- Nothing was written since the task was claimed.
- A path is not accounted for.
- The records hold too few words for the paths that name them, or other tasks hold most of the paths.
- A cited file holds decisions outside any procedure that the evidence does not reach, and no task targets that file.
- The evidence cites no code that decides anything. When the feature really decides nothing, pass `--no-paths "<why>"`.
- A rule cites no line that decides it.
- An `api` entry point has no `called_by`.
- A verdict is missing.

Claim a task before you work on it, and trace one feature at a time. Wrong rules reach readers when an agent writes records in bulk and closes the tasks afterwards.

A complete task means that one investigation is finished. The feature is as well understood as its `knowledge` fields say.

## When a task cannot proceed

When something outside your control stops the work, run `fmap task set <id> --state blocked --stop-reason "<why>"`. When a person must decide, run the same command with `--state needs_review`. A paused task resumes into the state it left.

When a waiting question has been answered, or the product has changed so that it no longer applies, run `fmap task close <id> --done "<the answer, or why it no longer applies>"`. To change a question, close the old task first, then add the new one.

## End of the run

Follow "End of every session" in [../SKILL.md](../SKILL.md). Step 10 already wrote the checkpoint, so write another only when records changed after it. The report names the scope, the tasks completed, and the open work that `fmap coverage` lists, including each task still queued in the scope.

When the budget is spent, start another run at step 1 only when the person or protocol that started the run asks for all the work in the scope. Otherwise end here, and leave the queued tasks to the next run. Synchronize asks for all the work, so in a sync, follow its step 3.
