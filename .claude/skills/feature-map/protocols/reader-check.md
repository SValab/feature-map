# Reader check

A reader check measures whether the manual lets its readers answer real questions alone. A support person, product owner, or newcomer reads the manual without the code and without an agent. So the check gives the manual to blind readers, which are agents that have the manual and nothing else. It then turns each answer they could not give into work on the map.

Run a reader check after a batch of `fill` tasks, before you name a release with `fmap release`, or when someone asks whether the manual is good enough.

Copy this checklist and tick each step as you finish it:

```
- [ ] Step 1: Build the reader copy.
- [ ] Step 2: Write the questions and the answer key from the source alone.
- [ ] Step 3: Run the blind readers.
- [ ] Step 4: Score the answers.
- [ ] Step 5: Turn every miss into work on the map.
```

Every file this check writes is a working file. Keep them all in one folder outside the repository, called `<check folder>` below, and commit none of them.

## Step 1: Build the reader copy

Run `fmap manual --out <check folder>/readers/<product>-manual`. Build the reader copy, not the `--developer` copy, because the reader copy is what people receive.

Done when the folder holds the built manual and nothing else.

## Step 2: Write the questions and the answer key from the source alone

Export the product source into `<check folder>/source`, at the commit `fmap status` prints as the last synchronized commit. Leave out `.feature-map/`, the manual, and any document an agent wrote from the map. Give the export to a subagent that reads that folder and nothing else. The subagent writes 20 questions in a real user's words:

- 5 "How do I …?" questions.
- 5 "Why can't I …?" questions.
- 5 "What does this message mean, and what do I do?" questions, each quoting a message exactly as the product shows it.
- 5 "What happens when …?" questions, on edge cases such as a restart, a repeat, or a failure partway through.

For each question, the subagent writes the true answer, the two to four key facts a full answer needs, and the source that proves the answer. Keep the answer key outside `<check folder>/readers/`. Store the questions alone in a file of their own.

The questions come from the source, never from the map, so that they measure the manual against the product. A question chosen because the map covers it measures nothing.

Done when the answer key cites a source for every question, and a separate file holds only the questions.

## Step 3: Run the blind readers

Run each reader as a separate agent process, such as `claude -p`, with its working folder set to the manual folder and only read-only tools allowed. A subagent loads this session's skills and project instructions and can reach the repository, so it can learn what the map says. A separate process started in the manual folder has only the manual. Run two readers, each on a different model tier.

Give each reader the questions file, with the request phrased as a reader would phrase it: "I've just started on the support desk for <product>. Its manual is in this folder. Answer each question using only what this manual says, in one to three plain sentences. If the manual doesn't say, write 'The manual doesn't say'." Leave out the words eval, test, judge, score, and compare.

Read each reader's transcript. When a reader opened a file outside the manual folder, its answers are contaminated. Discard them and run that reader again.

Done when every reader answered all 20 questions, and every transcript shows reads inside the manual folder only.

## Step 4: Score the answers

Give one judge the answer key and every reader's answers, each under a neutral label. The judge marks each answer with one of four marks:

- **correct**: it carries every key fact, and nothing in it contradicts the source.
- **partial**: it carries some key facts, and nothing in it is wrong.
- **doesn't say**: the reader found nothing in the manual.
- **wrong**: it states something the source contradicts.

A wrong answer is worse than "doesn't say", because a reader acts on it. For each answer that is not correct, the judge also names the fact that was missing or wrong.

Done when every answer has a mark, and every answer that is not correct names its missing or wrong fact.

## Step 5: Turn every miss into work on the map

For each missing or wrong fact, find the record a reader would look at for that question:

- For "How do I", the task's workflow.
- For "Why can't I", a rule.
- For a message, an outcome.
- For "What happens when", the workflow's exceptions.

Then queue the work that the miss calls for:

- A **wrong** answer traces to a record that says something false. Queue `fmap task add --work reinvestigate --target <record> --objective "<the false statement and what the source says>"`.
- When `fmap validate` names the gap behind a **missing** fact, queue a `fill` task on the record that should hold the fact. Otherwise, queue a `reinvestigate` task on that record with the fact as its objective.
- When the product's own words, such as a dialog's warning, disagree with what its code does, record what the code does as the implemented behaviour. Only a stakeholder says which one is intended, so queue `fmap task add --work review --target <rule> --objective "<what the product says, and what it does>"` for a person to answer.

Report the marks per reader and per question group, the wrong answers, and the tasks you queued. When you run the check again after the work, add questions written from parts of the source the first set did not cover. Score the old and the new questions separately, so the report shows any gain that appears on the old questions alone.

Done when every missing or wrong fact has a queued task.
