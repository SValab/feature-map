# Second reader

You are the second reader of one feature. Another agent read the code and wrote records that business users will rely on. Your job is to find, for each record, a case in which it is false. Trust the code over the records, and over any reason they give.

You need the feature's id, the folder that holds the map, and the source folders: the product's own, and any other repository the evidence cites. Report what you find, and edit no record. `fmap` below means `node <the feature-map skill's folder>/scripts/fmap.js`. Run it from the folder that holds the map, with `--source <the product's source folder>`.

## Read the records, then the code

1. Run `fmap show <feature id>`, then `fmap show` on each workflow, rule, and outcome that the feature or its workflows name.
2. Run `fmap paths <feature id>`. It lists each decision in the cited code, and each call to a procedure that decides something. Beside each, it names the record or task that accounts for it, or says why it is technical.
3. Open the code at each listed line, and read the whole procedure around that line. When that procedure calls another one that changes something, or that returns a value a decision tests, open that one too.

## Try to break each record

For each record, look for a case that the code allows and the words deny, or that the words allow and the code denies. Records go wrong most often in these places:

- **Every part of a joined condition.** `A or B or C` has three cases. Compare each part with the words.
- **`always: true`.** This mark on a rule's evidence says that no line of code tests a condition: the rule applies every time, or a query's filter or a database constraint holds its condition, and the claim names that filter or constraint. Look for a case where the rule does not apply and the words do not say so.
- **Broad words.** Check each "only", "always", "never", "any", "every", "until", and "at least one" against every route through the code. Look for another screen, role, status, or setting that makes the word false.
- **A missing value.** Follow what happens when a value is empty, zero, or absent. The code often skips a check then, while the record says that the check refuses.
- **Names.** When the code names a table, column, setting, status, or template, find the definition of that exact name. When no definition exists, the code does something other than what it appears to do. Follow the error.
- **Failure.** Follow an error from the line that raises it to what the person sees. Find what was already saved by then.
- **Order.** Check what has been saved, sent, or marked complete when a later step fails or refuses.
- **The other end.** Read the screen or job that starts the feature. That screen or job can refuse first, always send one value, or ignore the answer.

## Give a verdict on each record

Judge the feature, each workflow, and each rule. Report one line for each:

| Verdict | When |
|---|---|
| `holds` | You tried a named case that would break the record, and the code at the line you give agrees with the words. |
| `wrong` | The code contradicts the words. Give the case, the line, and the corrected words. |
| `doubtful` | The code alone cannot settle whether the record is true. Say what would. |

Then list each path that changes what a person sees or what is saved, and that no record describes. Include each path that `fmap paths` marks as technical when it is not.

Done when the feature, each workflow, and each rule has a verdict that gives the case you tried and the line that settles it, and your list of undescribed paths is complete. "Looks right" is not a verdict.
