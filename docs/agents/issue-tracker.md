# Issue tracker: local markdown

Issues and specs for this repo live as markdown files in `../feature-map-scratch/`, a sibling directory of this repo. Paths to spec, issue, and map files below are relative to that directory.

## Conventions

- One feature per directory: `<feature-slug>/`.
- The spec is `<feature-slug>/spec.md`.
- Write each implementation issue as its own file at `<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`. Keep one ticket per file, never a single combined tickets file.
- Each issue file records its triage state in a `Status:` line near the top. [`triage-labels.md`](triage-labels.md) lists the role strings.
- Append comments and conversation history to the bottom of the file under a `## Comments` heading.

## When a skill says "publish to the issue tracker"

Create a new file under `<feature-slug>/` in `../feature-map-scratch/`. If the directory does not exist, create it first.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user usually passes the path or the issue number directly.

## Wayfinding operations

`/wayfinder` uses these operations. The **map** is a file with one **child** file per ticket.

- **Map**: `<effort>/map.md`, with a body of Notes, Decisions-so-far, and Fog sections.
- **Child ticket**: `<effort>/issues/<NN>-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type: `research`, `prototype`, `grilling`, or `task`. A `Status:` line records either `claimed` or `resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every ticket it lists has `Status: resolved`.
- **Frontier**: scan `<effort>/issues/` for tickets that are open, unblocked, and unclaimed. The lowest-numbered ticket wins.
- **Claim**: set `Status: claimed` and save the file before any work.
- **Resolve**: append the answer under an `## Answer` heading and set `Status: resolved`. Then append a context pointer, a one-line gist and a link, to the Decisions-so-far section of `map.md`.
