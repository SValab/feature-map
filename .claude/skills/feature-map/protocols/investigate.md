# Investigate

Investigate answers one question about the product. Before you answer, record in the map whatever you learned that the map did not hold.

When you get a reader report from the manual instead of a question, follow [Reader report](#reader-report) in place of the checklist below.

Copy this checklist and tick each step as you finish it:

```
- [ ] Step 1: Find what the map knows.
- [ ] Step 2: Judge whether that is enough. If the map is enough, go to step 4.
- [ ] Step 3: Investigate the gaps. If `fmap validate` reports errors, fix them and run it again.
- [ ] Step 4: Answer.
```

## Step 1: Find what the map knows

1. Turn the question into business words, and run `fmap find <words>`. Try the user's terms, then synonyms, then the names of the entities involved. `find` drops common endings, such as -ing, -ed, -s, and -al, from each search word, so `approving` also finds "approval". It matches the rest of the search word literally and ranks a record higher for each search word the record holds. Search one or two words at a time.
2. Run `fmap show <id>` for each record that bears on the question. Follow its edges to the rules, workflows, and features around it. For a question of the form "what else is affected", the edges that point into a rule or a workflow name every feature that uses that rule or workflow.

Done when you have opened every record `find` returned that bears on the question, and every record one edge away from those.

## Step 2: Judge whether that is enough

List the claims your answer needs. Each party, condition, and consequence that the question names is a claim of its own. For example, "does the order go to the supplier without my approval" holds two claims: the order goes to the supplier, and no approval comes first. A claim that no record makes is a gap, even when the related records are well supported. For each claim, check three things on the record that makes the claim:

- Its evidence, as printed by `fmap show`. A line marked `STALE` means the source file changed after the evidence was recorded. The lines that start with `Limitation:` under an evidence record say what that evidence record does not show. When other live evidence that `fmap show` prints for the same record covers what a limitation names, the limitation is answered.
- Its `knowledge.assessment`. `discovered`, `inferred`, and `unknown` are not grounds for a firm answer.
- Its `knowledge.limitations`.

An outcome with no `knowledge` block takes its evidence from the workflow that ends in it. `fmap show` lists that workflow under "Edges in". Judge each statement in the outcome's name and summary by the claims of that workflow's evidence. A statement that none of those claims makes is not grounds for a firm answer.

The map is enough when every claim has live evidence that is not stale, and the record that makes the claim has an assessment of `code_supported` or stronger. When the map is enough, go to step 4. Otherwise, do step 3.

## Step 3: Investigate the gaps

For each claim the map cannot support:

1. Read the source the question points to. Start from the paths in nearby evidence records.
2. When a safe method exists, verify the claim as [verify.md](verify.md) describes.
3. Write the evidence, then create or update the records, following [../references/reconciliation.md](../references/reconciliation.md). The table in step 5 of [explore.md](explore.md) says where each finding goes. Step 8 of [explore.md](explore.md) lists the fields to bring up to date on the records you changed and on their domain, capability, and modules.
4. Run `fmap task list`. Close each open task that this work has finished: `fmap task close <id> --done "<what was established>" --evidence <id>`.
5. Queue what you leave unfinished: `fmap task add --origin investigation --target <t> --work <w> --objective "<text>"`. Step 9 of [explore.md](explore.md) explains the priority options.

When the code disagrees with an intended statement that has `intended.status` `approved`, record a discrepancy on the rule. Leave the intended statement as it is.

Done when each claim has either evidence, or both a queued task and a limitation that you state in the answer. Then run `fmap validate`. If it reports errors, fix them and run it again before step 4.

Investigate does not claim a task, so no command locks the evidence you write here. Before step 4, fix each warning that `fmap validate` prints on that evidence. Once you have answered, follow the rules that [verify.md](verify.md) gives for the evidence of a complete task.

## Step 4: Answer

Write the answer for a reader who has not seen the code. Use these five parts in this order, and leave out any part that has nothing in it:

1. **The answer**, in business terms: who, what happens, under which conditions, with which outcomes and exceptions.
2. **How sure this is.** Say which parts were observed running, which are read from code, and which are inferred. When intended and implemented behaviour differ, state both.
3. **References.** The ids of the records and evidence behind each part.
4. **Limits.** What the map does not cover, and the tasks queued for it.
5. **What you added to the map**, when step 3 ran.

## Reader report

A reader report is the text a reader copies from the manual's "Report a problem" panel. It starts with the reader's words, on the line that begins `What is wrong:`. Below the line "For the team: please leave this as it is", the report gives the page, the part the reader picked, that part's record ids, the release, the source commit, the build date, and the copy, which is `reader` or `developer`.

1. Run `fmap show <id>` for each id on the report's `Record ids` line. When that line says `none`, find the records with `fmap find` on the words of the page and part.
2. For each record, list the changes made after the report's `Source commit`, called C here. A commit comes after C when it is not C and `git merge-base --is-ancestor C <commit>` exits 0. Each of these is a change after C:
   - a revision in `.feature-map/history/` whose `target_commit` comes after C and whose `changes` list the record. `fmap compact` removes the revisions a release holds. The next case reads their changes from the release, and `git log --diff-filter=D --name-only -- .feature-map/history` lists the removed revision files.
   - a release in `.feature-map/releases/` whose `source_commit` comes after C and whose `entries` or `corrections` list the record.
   - a commit that `git log --format=%h C..HEAD -- '.feature-map/*/<id>.json'` lists. Skip the commit that sets `last_synchronized_commit` to C in `.feature-map/manifest.json`, because that commit made the text the reader saw.

   When the source commit is `not known`, the map has no Git history to check. Reply "Not settled" as step 3 says.
3. Reply as the first case that matches says:
   - When a change after C changed the record the way the reader asks, and a release holds that change, name the first release that holds it. Give the release's `label` and the `note` on the record's entry in that release. A release holds a revision's change when the release's `source_commit` is the revision's `target_commit` or comes after it. A release holds a commit's change when the release's `map_commit` is that commit or comes after it.
   - When a change after C changed the record the way the reader asks, and no release holds that change yet, say the change comes with the next release.
   - When the record's evidence shows the record matches the code, and the reader wants the product to work differently, say this is a change request for the product team's own tracker. Leave the map as it is.
   - When you cannot tell which case holds, reply "Not settled", say what is missing, and queue the record as the next case says.
   - Otherwise, queue the record for another look: `fmap task add --origin human --work reinvestigate --target <id> --objective "<reader's words>" --importance 4`. When the command exits with code 2, a reinvestigate task for that record is already open, and the command prints its id. Add the reader's words to that task as a note with `fmap task set <task id> --note "<reader's words>"`, and name the task in the reply. The note keeps the date it was added and leaves the task's objective as it is.

Put only the reader's words about the product in `--objective` and `--note`. Leave out names, email addresses, and phone numbers, so the map stores no one's personal details.
