# Reconciliation

Use these rules to merge a finding into the records the map already holds.

## Before you create a record

1. Run `fmap find` with the business words for the concept, and with likely synonyms.
2. Open each candidate with `fmap show`. Compare meaning. A candidate matches when it has the same actor, the same business purpose, and the same condition and consequence.
3. If a record already holds the concept, update that record. When the name you would have used differs from the record's name, add your name to the record's `aliases`.
4. Create a record only when no candidate matches.

A business rule found in a second feature is the common case. When the condition and consequence match an existing rule, add the rule's id to the second feature's `rules`. The map then shows that the two features share the rule. When the two rules differ in a threshold or an exception, keep them as two rules. Name each rule for its difference.

The validator refuses two records of one kind with the same name.

## Updating a record

- Change what the new evidence shows, and leave the rest.
- Raise `knowledge.coverage` and `knowledge.assessment` only as far as the evidence reaches. Lower them when evidence is withdrawn or contradicted.
- Keep `knowledge.limitations` current. Remove each limitation you resolved, and add each new one.
- Set `provenance.last_assessed_commit` to the commit you assessed. Set `provenance.first_observed_commit` once, when you create the record.

## Conflicting evidence

When a new observation disagrees with existing evidence:

1. Write the new evidence record, and list the evidence it disagrees with in `contradicts`.
2. Keep the old evidence file. `fmap compact` removes it only after no kept evidence lists it in `contradicts`, and Git keeps it.
3. Decide which observation describes the current source. When the old evidence describes an older commit and the code has since changed, the new evidence supersedes the old evidence. Set `supersedes` on the new record.
4. When both observations describe the same commit and you cannot tell which is right, set the record's `knowledge.assessment` to `contradicted`. Describe the conflict in `knowledge.limitations`, and queue a `review` task.

## Implemented against intended

A rule's `statement` is what the software does. Its `intended.statement` is what the business says it should do.

- Evidence from source, tests, and runtime changes `statement`.
- Only evidence from a stakeholder changes `intended`.
- When the two statements differ, set `discrepancy.status` to `suspected`. Once a stakeholder agrees that they differ, set `discrepancy.status` to `confirmed`. Describe the difference in `discrepancy.description`, and keep both statements. Give the rule a `severity` and an `impact`, as "Concerns" in [taxonomy.md](taxonomy.md) describes. `fmap coverage` lists each rule with a `suspected` or `confirmed` discrepancy under "Concerns".
- When the code later changes to match, or the stakeholder revises the intent, set `discrepancy.status` to `resolved`.

An intended statement with status `approved` changes only on new stakeholder evidence. Code that disagrees with it produces a discrepancy.

## Changing a classification

Domains, capabilities, and modules start as inferred classifications. When evidence shows that a feature belongs elsewhere, change its `classification`, and keep its id, even when the id contains the old domain's name.

## Changing an id

Change an id only when it names the wrong concept and would mislead.

1. Create the record under the new id.
2. Put the old id in the new record's `aliases`. `fmap show <old id>` then finds the new record.
3. Change every reference to the old id. `fmap validate` lists each reference you miss.
4. Delete the old record file.

When one feature splits into two, or two features merge, keep the old records. On each old record, set `lifecycle.status` to `removed` and set `lifecycle.superseded_by`. Add a `supersedes` relationship from each new record.

## Removed functionality

Set `lifecycle.status` to `removed` and keep the record, its id, and its evidence. The validator warns about each active record that still points at the removed record. For each warning, update the active record it names.
