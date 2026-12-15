# Diagrams

The product manual draws each workflow as a diagram on its task page. You choose how the manual draws it: the kind of diagram, the layout, the main route, and, for a large workflow, its stages. `fmap` places every box and line itself.

## When to choose

When you write a workflow, choose how the manual draws it. When you change the workflow's steps, entry steps, transitions, or actors, check the choice again.

`fmap diagram` stores the choice with a fingerprint of the workflow's shape: its step ids, step types, step statuses, step layers, step days (`when`), actors, entry steps, transitions with their `if_status`, the setting conditions (`only_when`) on steps and transitions, and the steps in each stage. A reworded step, condition, name, or stage name leaves the fingerprint as it is. Any change to those parts of the shape puts the choice out of date, and `fmap sync complete` refuses until you renew it.

A workflow with no choice draws as a top-down flowchart, and the manual's coverage page lists it under "Diagram kind not chosen".

## Record the choice

Run `fmap diagram <workflow id> --kind <kind> --layout <layout> --main-route <step>,<step>,...`.

After a change to the workflow's shape, check whether the choice still fits. If it does, run `fmap diagram <workflow id>` with no options to renew the fingerprint. If it does not, run `fmap diagram <workflow id>` with the options you change. An option you leave out keeps its current value.

## The kind

Pick the kind from the question a reader brings to the task:

| The reader asks | Kind |
|---|---|
| What happens next, and where can it go wrong? | `flowchart` |
| Who does each step, as the work passes between people or teams? | `swimlane` |
| What do the people and systems send each other, and in what order? | `sequence` |
| What status is it in, and what moves it on? | `state_machine` |
| When does each thing happen, such as a reminder before a deadline? | `timeline` |
| What does the person see, and what work happens behind it? | `service_blueprint` |
| Who hands what to whom? | `process` |

Choose the kind that fits, even one that `fmap` still draws as a flowchart. The choice stays on the workflow, and the manual uses it once `fmap` draws that kind.

## The layout

A flowchart has two layouts:

- `top_down` lays every route out down the page, with each check drawn as a diamond. Use it when the routes are about as common as each other, or when a reader needs to compare them.
- `spine_and_exits` runs the main route straight down the left side, and each other route leaves it to the right. Use it when one route is the usual one, and the others are mostly refusals and early endings.

In both layouts, a transition that leads back to an earlier step draws as a dashed line along the left edge.

A state machine, a timeline, and a service blueprint ignore the layout. Give them `top_down`.

## A state machine

A state machine draws the statuses of one thing, such as a bid, in a row. Under each status, a card lists what moves the thing to each next status, and what leaves it in that status permanently. The manual works out the status changes from three fields:

- `subject` on the workflow names the thing that holds the status, such as "Bid".
- `status` on a step gives the status the subject holds once that step is done. Give it only on a step that changes the status.
- `if_status` on a transition names a status, and the transition is taken only while the subject holds that status. Name a status that some step sets, or `fmap validate` reports an error.

`fmap validate` reports an error for a state machine with no `subject`, or with no step `status`. Until a step has a `status`, the manual draws the workflow as a flowchart.

Add `if_status` wherever a check leads different ways for different statuses. Without it, the manual follows every route from every status, and can draw a change the product never makes. In a bid workflow, a check at the tender's closing time has two routes: a received bid goes on to evaluation, and a bid that was never submitted goes to an ending. With no `if_status` on those transitions, a bid that was never submitted seems to reach evaluation and the award, and the manual draws "Not submitted" moving to "Awarded".

The statuses run in the order the main route sets them, and then in the order the manual finds the others. The manual never splits a state machine into stages.

## A timeline

A timeline draws a line of days before and after a date the business knows, with a numbered mark for each step that happens on a set day. Each date that steps count from gets its own line, drawn even when settings pick all of its days. A step whose day a setting picks gets its numbered mark in a shaded band under the line, labelled "Day set by a setting". When the step repeats, a note such as "every 7 days" sits beside its mark. When the marks do not fit across the band, the band wraps onto more rows. Under the drawing, a list gives each numbered step and its day in words, such as "28 days before the document expiry date, then every 7 days until 7 days before", then the steps that follow that step. When the choice has stages, the list groups its steps under the stage names. A list or stage that starts with a step on no set day opens with "At any time:" in place of a day. The manual never splits a timeline.

Give `when` to each step that happens on a set day. `when` has these fields:

- `anchor` names the date the days count from, as it reads after "the" in a sentence, such as `document expiry date`.
- `offset_days` counts days from the anchor: negative before it, 0 on it, positive after it. When each setup chooses the number of days, give `setting` in place of `offset_days`, with the id of the setting that holds the number.
- `repeat_days` gives the number of days between repeats of the step. `repeat_until_days` gives the last day the step repeats on, counted from the anchor as `offset_days` is. When the step repeats with no end, leave out `repeat_until_days`.

For the day in the example above, run `fmap set <workflow id> steps.<step>.when '{"anchor": "document expiry date", "offset_days": -28, "repeat_days": 7, "repeat_until_days": -7}' --json`.

`fmap validate` reports an error for a timeline with no step on a set day. It also reports an error for a `repeat_until_days` without `repeat_days`, and for a `repeat_until_days` that is not after the step's first day. Until a step has a `when`, the manual draws the workflow as a flowchart.

## A service blueprint

A service blueprint draws a grid. Its columns are the stages, and its rows are the layers. The line of visibility runs under the row of what the person sees, and the person sees nothing below it. A check shows as a box marked "?", without its branches. The manual never splits a service blueprint.

Record three things for a service blueprint:

- Give the choice its stages, at most 6, in the order the person meets them. An ending sits in the column of the stage you list it in. An ending in no stage sits in the column of the step that leads to it.
- Give `layer` to every step: `person` for what the person does, `seen` for what they see, `behind` for work they do not see, and `support` for other systems.
- Give `actor` to every step, naming one of the workflow's `actors`. Each box names its actor.

`fmap validate` reports an error for a service blueprint with more than 6 stages, with a step that has no `layer`, or with a step whose `actor` is not one of the workflow's `actors`. Until every step has a `layer`, the manual draws the workflow as a flowchart.

## A swimlane or a process

A swimlane and a process both draw each actor as a lane, a column down the page, with each step in its actor's lane. A link that passes the work to another lane draws darker. A process also labels each link with what passes on. Both ignore the layout. Give them `top_down`.

Before you choose either kind, record who does each step. The manual draws the lanes and links from three fields:

- `actors` on the workflow lists the people, teams, and systems that do the steps. The lanes run left to right in that order, so list them in the order a reader meets them.
- `actor` on each step names one entry in `actors`. To set it, run `fmap set <workflow id> steps.<step>.actor "<actor>"`. Give each ending an actor too. Name the person the ending reaches, and the ending sits in that person's lane. `fmap validate` reports an error for a swimlane or a process when a step has no actor, or names an actor missing from `actors`.
- For a process, `carries` on a transition names what passes to the next actor, such as "Signed order". To set it, run `fmap set <workflow id> "transitions.<from>-><to>.carries" "<what passes on>"`. A rewording of `carries` leaves the fingerprint as it is.

## A sequence

A sequence draws each actor as a lifeline down the page, and the main route as rows from top to bottom. When a step's actor differs from the actor of the step before it, the step draws as a message from one lifeline to the other. When a step has the same actor as the step before it, the step draws as a loop on that actor's lifeline. Each other way the task can go is one line across the lifelines, under the step where it branches, such as "If No → The question is refused because questions have closed. The task ends here." The line keeps the record's words and case for the condition and the steps. A sequence ignores the layout. Give it `top_down`.

Record three things for a sequence:

- `actors` and `actor`, as for a swimlane. `fmap validate` reports an error for a sequence when a step has no actor, or names an actor missing from `actors`.
- `carries` on a transition names what the message passes on, such as "Question about a tender". The message prints the `carries` text above the step it starts.
- `async: true` on a step that sends a notice and waits for no reply, such as an email. The message out of that step draws dashed.

## The main route

The main route is the way most people go through the task, from an entry step to an ending, along the workflow's transitions. It usually ends in the success the person came for. It is not always the longest route: in a sign-in workflow, the main route signs in an existing user, and the longer route that registers a new account branches off the main route.

The manual numbers the steps along the main route, and lists each branch under the step it leaves. The spine of `spine_and_exits` follows the main route too. `fmap diagram` and `fmap validate` report an error for a main route that does not start at an entry step, or that goes from one step to the next with no transition between them.

## The product's main route

The manual's home page opens on the front picture, which shows the whole product. A reader zooms in from the product to a business area, then to a task, and from there to the task's page. `fmap` places every box and arrow itself. It draws every live business area, every task that has an area, each role or system that does a task, and each outside system that `fmap works-with` recorded. A solid arrow is a handover between tasks. A dashed arrow is an `enables` relationship: one task makes the other possible, and no work passes. Between two areas, one arrow stands for every link that runs that way. Its label gives the first thing that passes on and how many more links there are. A task's own box names what passes on to and from that task. The arrows along the product's main route draw darker.

The product's main route is the way most work goes through the product, from the area where it starts to the area where it ends. Once the map holds handovers, choose the route. Run `fmap main-route <area>...` with the areas in the order most work passes through them, such as `fmap main-route domain.requisitions domain.purchasing domain.receiving`. To darken only some of the handovers between those areas, name tasks instead of areas. The command's output names the areas or tasks it recorded, and each handover the front picture darkens along them, by its two ends. The output also names each pair of neighbours on the route with no handover between them, where the front picture shows a gap. For each gap: if the product passes work on there, record the handover by "Find handovers" in [../protocols/explore.md](../protocols/explore.md), then run `fmap main-route` again. If it does not, choose a route through other areas or tasks.

`fmap main-route` stores the route with a fingerprint of the links into, out of, and between the route's areas or tasks. A reworded `carries` and a new task with no handover leave the fingerprint as it is. For a route of areas, so do a handover inside one area and a handover between two areas off the route, as long as the fingerprint is still taken at the same level. The level is tasks when the tasks that hand work on fit 9 boxes and 12 links. If they do not and the capabilities fit, the level is capabilities. If neither fits, it is areas. A handover that adds or removes a link to the route puts the route out of date, and so does a change of level. `fmap sync complete` then refuses to close the revision until you check the route. If the route still fits, run `fmap main-route` with no ids to renew the fingerprint. If it does not, run `fmap main-route <area>...` with the new route.

## Stages

A diagram stays readable up to 9 boxes and 12 links. Each step is a box, and each transition is a link. When the whole diagram of a flowchart, a swimlane, or a process would go over that budget, split it into stages. If only its endings push it over, leave it whole. `fmap validate` warns with `stages` about a diagram past its budget with no stages. The manual never splits a timeline or a service blueprint into stage diagrams. A timeline groups its list under the stage names, and a service blueprint draws its stages as columns.

Name each stage for what the person gets done in it, in the business's words, such as "Check the order" or "Approve the supplier". Fill each stage with steps that follow on from each other. Put every step except the endings in exactly one stage. An ending belongs to no stage, and it appears in each stage diagram that leads to it. `fmap diagram` and `fmap validate` report an error for a step in no stage or in two.

To record the stages, run `fmap diagram <workflow id> --stage <id>=<name>:<step>,<step>,...`. Give one `--stage` for each stage, in the order a person meets them, such as `--stage "checks=Check the order:check-supplier,check-lines"`. The `--stage` options replace every stage the choice had. To draw the workflow whole again, run `fmap set <workflow id> diagram.stages null --json`, then `fmap diagram <workflow id>` to renew the fingerprint.

The manual then draws an overview. It has one box for each stage and one for each ending that is not a refusal, and its links show no conditions. One diagram for each stage follows, drawn top down whatever the layout. Each stage diagram shows its own steps and the endings they lead to. A dashed box names the stage that a link comes from, continues in, or goes back to. Count the dashed boxes too, and keep each stage diagram within 9 boxes and 12 links. The task page lists its numbered steps under the stage names.

A swimlane or a process splits differently. Its overview keeps the lanes across the top. Each stage draws as a band across the lanes its own stage diagram uses, with a dot in each lane where the stage has steps. Where a lane between two of those lanes takes no part in the stage, the band breaks around it. A link between stages runs from the lane that hands the work over to the lane that takes it over. Each stage diagram keeps only the lanes that hold its boxes. A dashed box sits in the lane of whoever does the next step, so a stage that hands work to a new actor shows that actor's lane with only the dashed box in it.

A sequence has its own budget: 5 lifelines and 12 messages. Each actor with a step is a lifeline, and each message between two lifelines along the main route counts once. Leave the endings out of both counts: a message into an ending, and an actor whose only step is an ending. If only its endings push a sequence over, leave it whole. Within that budget, the manual draws the sequence whole, with a heading over the rows of each stage. Past either limit, give the sequence stages. It then splits as a swimlane does: an overview with the lifelines as its lanes, then one sequence for each stage with only that stage's lifelines. A dashed band across the lifelines names the stage that a stage diagram comes from or continues in. A sequence past its budget with no stages draws whole.

## Settings that change a route

Configuration can make a task run differently from one setup to the next. When the route, the words of a step, or a list printed in a step changes with configuration, record a setting on the workflow. Then give `only_when` to each step, transition, and trigger that the setting changes. When configuration turns the whole task off, follow "A setting that turns a task off" below instead. Keep the task whole: a setting is not a choice a person makes, so it never splits the feature under "One task per choice" in [explore.md](../protocols/explore.md), step 5. Describe a setting by who sets it and what each value changes. A value you saw on a test copy is one setup's value, not the product's behaviour.

The manual draws every route in one drawing, and tags each step that only some setups take. A "Settings that change this task" panel names each setting, who sets it, and what each value changes. The manual asks one question for each setting, and each question starts at "Not sure". As the reader answers, the drawing fades the steps and links the answers rule out. Once the answers fix one route, the manual swaps in that route's own drawing. `fmap manual --setup <file>` builds a manual for one setup, with its settings stated as facts.

### The fields

Add a setting with `fmap set <workflow id> settings+ '<setting>' --json`. `fmap schema workflow` lists every field. Decide these:

- `kind`: `choice`, the default, picks a route. `value` prints in the text of a step, such as a number of days. `list` prints rows inside a step, such as the documents a supplier must upload. Name each value or list setting in `shows` on each step that prints it. A list setting that no step names prints under the drawing, such as a committee chain.
- `set_by`: `setup` when one value serves the whole system, `organisation` when each organisation keeps its own value in an installation that serves several, and `tender` when it follows from the type of tender. Choose by where the code keeps the value, or by what the value follows from. When the code does not show whether the value is kept for each organisation or once for the system, record `setup`. In `read_from`, keep where the value sits if you found it, and add that the code does not show who sets it. Then run `fmap task add --work review --target <workflow id> --objective "Who sets <setting name>: once for the whole system, or each organisation?"`.
- `question`: what the manual asks a reader who is not sure.
- `values`: each value has an `id`, a `name`, the reader's `answer` to the question, a short `tag` for the drawing, and its `effect` in the reader's words.
- `applies_when`: the values of other settings under which this setting matters at all. Under other answers, the manual greys the question out with a one-line reason.
- `when_empty`: for a value or list setting, the words a reader sees when a setup leaves it empty.
- `read_from`: where the live value sits, such as a table and its column. `fmap manual --setup-template <file>` copies it into the settings file, so whoever fills the file knows where to look.

`only_when` takes one set of setting ids and value ids that must all hold, such as `{"answer-approval": "required"}`, or a list of such sets, of which any one must hold. Set it with `fmap set <workflow id> steps.<step>.only_when '{"<setting>": "<value>"}' --json`.

When the words of a step differ under a setting, write one step for each value, each with its own `only_when`.

For example, in a task where a supplier asks a question about a tender, each organisation decides whether an approver must approve the answers before suppliers see them. Record a setting `answer-approval`, set by `organisation`, with the question "Must an approver approve answers before suppliers see them?". Give it the values `required`, with the answer "Yes" and the tag "Approval on", and `not-required`, with the answer "No" and the tag "Approval off". The steps where the buyer asks for approval and the approver decides take `only_when` `{"answer-approval": "required"}`, and the step where the buyer publishes the answers takes `{"answer-approval": "not-required"}`. Whether the tender has an approval committee is a second setting, set by `tender`, with `applies_when` `{"answer-approval": "required"}`.

`fmap validate` reports an error for an `only_when` or `applies_when` that names a setting or value the workflow does not list. It also reports an error for a choice setting with no `values` or no `question`, for a value with no `answer`, for a value or list setting with no `when_empty`, and for a `shows` that names a choice setting. It warns about a setting with no `read_from`.

### A setting that turns a task off

Some settings turn a whole task off. For example, an organisation can choose not to take questions. Record such a setting on the workflow as a choice setting. Give `only_when` to the entry steps only, with the values under which the task is on. Leave the triggers and the later steps without it, because they run only when the task does.

When the code that turns a task off reads like a rule, still record a setting. A rule says what the product allows within a task, so the manual cannot tell from a rule which setups have the task. When a rule says only that the task is off under the setting, the setting replaces it: set the rule's `lifecycle.status` to `removed`. Keep a rule that says what the product allows within the task.

Under "Settings that change this task", the task page then says which setups have the task, for example: "Only setups that answer “Yes” to “Does your organisation take questions from suppliers?” have this task." When the reader's answers rule out every entry step, the whole drawing fades, because the task does not run under those answers. A `fmap manual --setup` build whose settings rule out every entry step gives the task no page and lists it on the home page under "Not part of this setup".

### Settings in a state machine

A status card fades when the reader's answers rule out every step that sets its status. An arrow fades when the answers rule out every step that makes its move, or when the status it leaves has faded. A card drawn from several steps stays as it is while the answers keep any one of them. So does an arrow, unless the status it leaves has faded.

A move can never happen when the `only_when` of its step contradicts every condition under which the subject holds the status the move leaves. `fmap validate` reports such a move as an error that names the settings that "cannot be both". The error gives the command to fix the step's `only_when`, and names the steps that set the status the move leaves, in case their `only_when` is the wrong one.
