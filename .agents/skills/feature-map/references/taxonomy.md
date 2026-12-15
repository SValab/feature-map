# Taxonomy

This file lists the record kinds of a feature map, their ids, where each fact is stored, the relationship types, and the quality scales. The schemas in `../schemas/` are the authority on field names and required fields. `fixture/app/.feature-map/` is a complete example.

## Contents

- Record kinds
- Ids
- Where each fact is stored
- Relationship records
- Workflows
- Rules
- Concerns
- Quality scales
- Lifecycle
- Bounded contexts

## Record kinds

| Kind | Id prefix | Folder | What it is |
|---|---|---|---|
| Product | `product.` | `manifest.json` | The product being mapped. One per map. |
| Domain | `domain.` | `domains/` | A business area or problem space, such as Supplier Management or Finance. May have a `parent` domain. |
| Capability | `cap.` | `capabilities/` | A business ability, such as Manage Supplier Lifecycle. Belongs to one primary `domain`. |
| Module | `module.` | `modules/` | A grouping through which the product delivers functionality to people, such as Supplier Desk or Background Processing. |
| Component | `component.` | `components/` | An app, service, job, or data store that the product is built from, or an outside system it works with. Only the developer copy of the manual shows it. |
| Feature | `feat.` | `features/` | A unit of functionality that means something on its own, such as Approve Supplier. |
| Workflow | `flow.` | `workflows/` | The steps, decisions, and outcomes of a process, as a directed graph. |
| Rule | `rule.` | `rules/` | A constraint, condition, calculation, eligibility requirement, permission, or decision. Stored once and used by many features. |
| Outcome | `outcome.` | `outcomes/` | A result someone outside the code can observe, such as Order submitted. |
| Relationship | `rel.` | `relationships/` | A typed, directed link that no record field states. |
| Action | `act.` | `actions/` | A record and two saved scripts for one feature on the running software. `navigate` performs the feature, and `check` proves its outcome. See [actions.md](actions.md). |
| Evidence | `ev.` | `evidence/` | One observation that supports claims. See [../protocols/verify.md](../protocols/verify.md). |
| Exploration task | `task.` | `exploration/tasks/` | One unit of investigation. Written by `fmap`. |
| Checkpoint | `checkpoint.` | `exploration/checkpoints/` | The state of a run at one moment. Written by `fmap`. |
| Revision | `rev.` | `history/` | The knowledge changes assessed for one range of commits. Written by `fmap`. |

### Telling the kinds apart

- **Domain or module?** A domain answers "which part of the business is this about?". A module answers "where does a person or system meet this functionality?". They are separate dimensions. One module exposes features of several domains, and one feature can be exposed in several modules.
- **Module or component?** A module answers "where do people meet this functionality?". A component answers "what runs, or keeps the data, behind it?". Create a module only for something a stakeholder would recognise as a place where functionality is offered. People can meet one component in several modules. They often meet a data store in none.
- **Component or library?** A component runs, is called, or keeps data on its own. A library, package, namespace, or DLL inside a component is neither a component nor a module. Name it in evidence, in a source's `path` and `symbol`.
- **Domain or folder?** A folder name suggests a domain. Business vocabulary, entities, and responsibilities decide the domain.
- **Feature or subfeature?** Give a feature a `parent` only when it means something on its own to a user. A step of a process belongs in a workflow.
- **Rule or workflow step?** A rule states a condition and its consequence, and holds wherever it is used. A step states what happens next in one process. A decision step usually applies a rule. Put that rule's id in the workflow's `rules`.

## Ids

An id is the kind's prefix followed by lower-case words joined by dots or hyphens: `feat.supplier.approve`, `rule.order.approval-threshold`. The file is named `<id>.json`.

- A feature's entry points and a workflow's steps have ids of their own inside the record: `entry.` followed by words for an entry point, and plain hyphenated words for a step. Describe an entry point as a stakeholder would name it, such as "Approve action in the Administration Portal".
- Name the id after the business concept. Leave out file names, class names, and technology names, so the id survives a rewrite of the code.
- Keep the id when code moves, a rule changes, or a classification is corrected.
- When an id must change, follow "Changing an id" in [reconciliation.md](reconciliation.md).

## Where each fact is stored

Each fact has one home. `fmap` derives the reverse direction and the edge list. `fmap show <id>` prints both directions.

| Fact | Stored in | Derived edge |
|---|---|---|
| A feature's primary domain | feature `classification.domain` | `belongs_to_domain` |
| A capability's domain | capability `domain` | `belongs_to_domain` |
| A feature's capability | feature `classification.capability` | `supports_capability` |
| The modules that expose a feature | feature `classification.modules` | `exposed_in_module` |
| The modules where people meet a component | component `modules` | `delivers_module` |
| The other components a component uses, and what it uses each one for | component `uses` | `uses_component` |
| A subfeature or subdomain | the child's `parent` | `contains` |
| A feature's workflows | feature `workflows` | `realized_by` |
| The rules of a feature or workflow | its `rules` | `governed_by` |
| The outcomes of a workflow | the `outcome` of its outcome steps | `produces` |
| Two features under one rule | no field: `fmap` derives the edge from the `rules` of features and workflows | `shares_rule` |
| The evidence for a record | the evidence record's `claims` | listed by `fmap show` |
| The features a rule applies to | the features' and workflows' `rules` | `governed_by`, read backwards |

Records hold no list of their own evidence, and rules hold no list of their features.

## Relationship records

Write a relationship record for a link that the table above does not cover. The validator refuses a record that repeats a derived edge.

| Type | From | To | Meaning |
|---|---|---|---|
| `depends_on` | feature, capability, module, workflow | feature, capability, module, workflow, rule | The source cannot work without the target. |
| `enables` | feature, workflow, outcome | feature, workflow | The source makes the target possible. |
| `invokes` | feature, workflow | feature, workflow | The source runs the target as part of its own work. |
| `affects` | feature, workflow, rule, outcome | feature, workflow, rule, outcome, capability, domain | The source changes how the target behaves or what it sees. Use it for cross-domain effects. |
| `precedes` | feature, workflow | feature, workflow | The source normally happens before the target. |
| `triggers` | a success outcome | feature, workflow | A handover: the task that reaches the outcome passes work on to the target. It needs `carries` and `tests`. "Find handovers" in [../protocols/explore.md](../protocols/explore.md) says how to find one. |
| `produces` | feature, workflow | outcome | The source results in the outcome. Use it only where no workflow step states it. |
| `supersedes` | any knowledge kind except component | the same kind | The source replaces the target. |
| `related_to` | any knowledge kind except component | any knowledge kind except component | A link that fits no other type. Say what it is in `summary`. |

Direction reads as a sentence: `from` `type` `to`.

Put a component's links in its `uses` and `modules`. Write no relationship record from or to a component, because the manual shows relationships to readers, and only the developer copy shows components. When one component replaces another, name the new one in the old one's `lifecycle.superseded_by`.

A relationship's assessment follows the evidence that claims the relationship itself. If evidence backs both end records but no evidence claims the relationship, the relationship is `inferred`, because you concluded it from those two records.

## Workflows

A workflow is a graph. `steps` are the nodes and `transitions` are the edges.

- Step `type` is `action`, `decision`, `wait`, `external` (another system acts), or `outcome` (the workflow ends here). In a workflow that a person drives, each thing the person does on one screen or form is one `action` step, and a choice the person makes between routes is a `decision`. Put each action step before the step where the product checks it. With several actors, apply both rules to each actor.
- `entry_steps` lists every step where the workflow can start.
- A decision has at least two transitions out, each with a `condition`.
- An outcome step names an outcome record and has no transition out. Failure paths end in outcome steps too.
- Every outcome needs a `result`, which answers "Did the person do what they set out to do in this workflow?": `success`, `failure`, or `neutral`. Judge it by the person's goal, not by whether the product recovered. When the product recovers but the person's work is not done, the ending is a `failure` with its own `message`, or `shown: false` when nothing on screen says so. A save that finds its data was restored from a backup, and so writes nothing, is one such ending. After a decision, the `hidden_tasks` check warns when two branches each reach a different `success`. So a recovery marked `success` beside the real success makes one task look like two.
- When an ending is a success in one workflow and a failure in another, split its outcome into two outcomes, one for each result.
- A failure needs a `message`, the exact words the person sees with each variable part in braces in domain words, or `shown: false` when nothing on screen tells them. It also needs a `next_step`, what the person does next.
- A failure outcome stands for one message. A brace part names a value the product fills in, such as a name, a number, a reason, or the word that says which kind of thing the message is about. In "{document type} has been submitted", "Invoice" and "Credit Note" fill one brace part, so the message stays one outcome. A part that varies that way goes in braces, not into a new outcome. When the product lists several lines under one heading, such as a line for each check that failed, the lines become one brace part, such as "{each check that failed}", even when only one line shows. When a case shows its own message in place of the heading, split it into its own outcome. When whole wordings differ, such as "Closing date has passed." and "Closing time has passed.", give each wording its own outcome, and add a decision before them, as the next bullet says.
- When one outcome step's result or message differs by case, add a decision before it. The decision tells the cases apart, such as by what the person was doing or by which route they took. A brace part from the bullet above needs no decision. Give each branch its own outcome step.
- After you split an outcome, keep the old id for the outcome whose message or result stays, if one does. Otherwise follow "Changing an id" in [reconciliation.md](reconciliation.md). Repoint each place that names the old outcome to the new outcome whose message or result fits it: a workflow step, an action's `outcome`, or a rule's `outcomes`. `fmap find <old id>` lists the records that hold them.
- An outcome that only ends a workflow takes no `knowledge` block. The workflow's evidence covers it, and `fmap coverage` leaves it out. So in the outcome's name and summary, state only what a claim in the workflow's evidence says, such as who receives what. Give an outcome its own `knowledge` block only when evidence about the outcome exists apart from the workflow.
- A workflow starts when someone acts. A condition that only decides whether the screen offers a control is a `display` rule. Name the rule in the feature's `rules`, and put the condition in the rule's `preconditions`. The rule needs no workflow step and no outcome for a control the screen does not offer.
- A loop is a transition back to an earlier step.
- Mark a step that happens later, outside the triggering request, with `async: true`.
- Every step is reachable from an entry step.

While a workflow's coverage is `unexplored` or `partial`, the validator allows a step with no way out and a decision with one branch, and warns about each. Queue a task for each warning.

Write every description for a stakeholder, and leave the comparison operator to the evidence. For example: "Is the total above the approval threshold?"

## Rules

`statement` says what the software does, in business language. Structure the detail in `preconditions`, `conditions`, `parameters`, `outcomes`, and `exceptions`. For example, `fixture/app/src/orders/order-service.js` holds this code:

```js
const APPROVAL_THRESHOLD = 10000;
order.status = total > APPROVAL_THRESHOLD ? 'pending_approval' : 'submitted';
```

The rule `rule.order.approval-threshold` states it as "An order whose total is above the approval threshold waits for approval instead of being submitted", with the parameter "Approval threshold" set to 10 000 currency units. The variable names and the comparison stay in the evidence.

A parameter has a `name`, and a `value` with its `unit`. When the value is configured outside the source, such as in a database setting, set `setting` to the name of that setting in place of `value`. The validator refuses a placeholder `value`, such as "unknown" or "see setting".

`enforcement` says where the product applies the rule:

| Value | Meaning |
|---|---|
| `display` | The product only hides or disables a control. It does not refuse a request sent directly, such as from a bookmarked or crafted URL. |
| `server` | The page or service that handles the request refuses one that breaks the rule. |
| `both` | The product does both. |
| `not_applicable` | The rule is a calculation or an effect, such as "a new question resets the tender's status", or it only sorts or filters what a page lists, such as which tab shows a tender. It limits no request. |
| `unknown` | Not yet established. The default. |

When the screen offers a control that the server then refuses, set `server`, and record the mismatch in the feature's `observations`.

`fmap coverage` lists every `display` rule under "Concerns", because a user who sends a request directly can break a rule that is enforced only on screen.

`intended` holds what the business says should happen. Its `status` is `unknown`, `stated` (a person says so), or `approved` (an authorized person confirmed it). Any status but `unknown` needs an `intended.statement` and evidence with a claim of aspect `intended`.

`discrepancy` records a disagreement between `statement` and `intended`. See [reconciliation.md](reconciliation.md).

## Concerns

A concern is something a stakeholder should act on: a security hole, a wrong result, or an oddity. Three optional fields say how much a concern matters and why. A rule takes them at the top level. A feature's `observations` item takes them when you write the item as an object with a `statement` instead of a plain sentence.

| Field | What it holds |
|---|---|
| `severity` | One value from the scale below. You set it from what the evidence shows. A person may change it. |
| `impact` | Who is affected and the consequence for the business, in business language. Required with `severity`. |
| `recommendation` | What the business should do about it, such as "Refuse the order on the server when the supplier is not active". |

A defect also takes `security`, set to true or false. Set it true when the defect exposes accounts, passwords, or another organisation's data. The defects are each observation with a severity, which takes `observations.<n>.security`, and each rule with a `suspected` or `confirmed` discrepancy, which takes `discrepancy.security`. The reader copy of the manual leaves out a security defect, and also leaves out a defect with no mark, so that it never shows a security hole to readers outside the team. `fmap validate` asks for the mark on each defect.

| Severity | Meaning |
|---|---|
| `critical` | A user can do or see what they must not, such as act for another supplier, read another party's data, or skip a check that protects money or a legal duty. |
| `high` | The product gets a business result wrong, and the affected users have no workaround. |
| `medium` | The result is wrong or confusing, and a workaround exists or few users meet it. |
| `low` | Cosmetic. Wording, layout, or a screen that offers what the server then refuses, with no wrong result. |

Give a severity to each rule with `display` enforcement, each rule with a `suspected` or `confirmed` discrepancy, and each observation that describes a wrong or confusing result. Leave it out when nothing is wrong.

`fmap coverage` lists these items under "Concerns", most severe first:

- each rule or observation with a severity
- each rule with `display` enforcement
- each rule with a `suspected` or `confirmed` discrepancy
- each task in `needs_review`

The section lists an item with no severity last, marked "not rated".

## Quality scales

The map uses three scales. Keep them separate, and leave any percentage out.

**`knowledge.coverage`**: how much of the record's scope has been examined.

| Value | Meaning |
|---|---|
| `unexplored` | Known to exist, not examined. |
| `partial` | Some paths examined. |
| `substantial` | The main paths and the known exceptions examined. |
| `scoped_complete` | Everything inside a stated scope examined. Needs `knowledge.scope`, which names that scope, and an assessment of `code_supported` or stronger. |

**`knowledge.assessment`**: what evidence supports the record's claims about implemented behaviour. The values and what each needs are in [../protocols/verify.md](../protocols/verify.md).

Domains, capabilities, and modules group behaviour and perform none of it, so their assessment may stay `inferred`. `fmap coverage` leaves all three kinds out of "Verification gaps".

`knowledge.limitations` lists what is known to be missing or unconfirmed. A record that sets neither `knowledge.coverage` nor `knowledge.assessment` counts as `unexplored` and `unknown`.

## Lifecycle

`lifecycle.status` says whether the thing exists in the product. `lifecycle.status` is separate from the quality scales, which say how sure the map is.

| Value | Meaning |
|---|---|
| `active` | Present in the product. The default. |
| `proposed` | Intended by a stakeholder, and not found in the product. Back it with evidence whose claim has the aspect `intended`. |
| `deprecated` | Present, and marked for removal. |
| `removed` | Was present and is gone. The record and its id stay. `lifecycle.superseded_by` names a replacement. |

## Bounded contexts

Version 0.1 reserves `bounded_contexts` in the manifest and gives it no behaviour.
