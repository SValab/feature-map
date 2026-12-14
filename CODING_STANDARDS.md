# Coding standards

These rules hold for all work on the feature-map skill in `.claude/skills/feature-map/`. Code review checks them.

## Dependencies

- `fmap` uses only the Node.js standard library and runs on Node.js 18 or later. Add no npm package to the skill or its tests.
- The browser tests are the one exception to Node.js 18: they use the global `WebSocket`, which needs Node.js 22.4 or later. When `WebSocket` or Chrome is missing, they fail with a message that says what to install or which environment variable points at Chrome.

## Records and messages

- Code and tests take a record's `schema_version` from `SCHEMA_VERSION` in `lib/store.js` and never write the version as a literal. `npm test` checks this rule first, with `testing/lint.js`. JSON data files, such as the schemas, the fixture maps, and the examples in docs, hold the literal because they cannot import it.
- A validation message starts with the record's path and field, and says how to fix the problem. A refusal names the command that clears it.

## Manual pages

- `fmap manual` writes a self-contained folder that opens from disk. Links are relative, and the folder holds every file a page loads. No page holds an `http:`, `https:`, `file:`, absolute-path, or `mailto:` link, apart from the SVG namespace.
- A page gets its data, such as the search index, from a script file. Browsers block `fetch` and XHR on `file://`, so a page loads no data file.
- Pages are plain template strings.
- Page text speaks to the business user in the product's own words. It never names code, screens, or record ids, except in the developer copy and the "Report a problem" text.
- The reader copy never shows `intended`, `discrepancy`, `knowledge.limitations`, testing notes, recommendations, or security defects. The developer copy shows them all, and no copy shows `screen`.

## Test plan

### Seams

| Behaviour | Seam | Size | Example |
|---|---|---|---|
| A command's result: exit code, output, files written, validator warnings, the suppression of validator errors, refusals, the built manual's pages read as text | spawn `fmap` against a temp copy of the fixture map (`copy()`), or a Git repository made from it (`repo()`, or `committedRepo()`, which also commits the map). To run `fmap` and check its exit code in one call, use `passes()` or `refuses()` | medium | `scripts/test/tasks.test.js` |
| A validator error | call `rejects(pattern, change)`, which changes a temp copy of the fixture map and calls `validateMap` in-process. For an error that needs a Git repository, spawn `fmap validate` | medium | `scripts/test/validate.test.js` |
| Which lines of source code decide something, which procedure holds each of those lines, and which calls reach such a procedure | call `decisions`, `procedures`, and `calls` from `lib/paths.js` in-process on source text | small | `scripts/test/paths.test.js` |
| What the edit guard decides | spawn `hooks/guard.js` with hook input | medium | `scripts/test/actions-run.test.js` |
| A diagram's layout: overlaps, budgets, splits, stage boxes, routes, the fingerprint | call `lib/diagram.js` in-process with synthetic workflow records. For the front picture, call `lib/zoom-picture.js`. For the main route's fingerprint, call `lib/main-route.js` | small | `scripts/test/diagram.test.js` |
| A journey listed below | headless Chrome on pages opened from `file://`, driven through the DevTools protocol | large | `scripts/test/browser.test.js` |

### Journeys

- Front picture: on the home page, a click zooms from the product to an area to a task, and Back and Esc zoom out again. With "Zoom movement" off, each step is there at once, scrolling moves the page instead of the picture, and the next visit remembers the choice. A device set to reduce motion starts with "Zoom movement" off. Failure path: a window too narrow for the picture shows only the words, at a level of detail the reader picks.
- Search: from the home page's search box, through quick find and Enter to the grouped search page, then on to a task page, where a message pasted with real values finds its entry. Failure path: with no Chrome found, the test fails and names how to point it at Chrome.
- Narrowing: on a task page with settings, one answer fades the steps it rules out, and a full answer swaps in the drawing of the one route left. An answer that rules out the whole task fades the task's whole drawing. Failure path: a question that another answer rules out greys out with its reason.
- Report a problem: the copied report carries the chosen part's record ids, the release, the commit, the build date, and which copy it came from (reader or developer). Failure path: with clipboard permission denied, the report text stays selected.
- Timeline on a narrow window: a task page timeline wider than a 375 px window opens scrolled so its anchor tick is in view. On a wide window it neither scrolls nor moves.
- Wide flowchart: at 1280 px a flowchart wider than the text column widens past it up to the window, and one wider than the window opens scrolled so its start is in view; at 375 px it opens with its start in view. A narrower flowchart and a timeline keep the column width. Only a browser lays out the page and scrolls the frame.
- Masthead on a narrow window: at 375 px the search box shows at least 12 characters, a long product name wraps inside the window, and the A to Z letters stay below the masthead as the list scrolls. On a wide window the box keeps its place beside the title, even after a long product name.

### Runs

- Affected: from `.claude/skills/feature-map/scripts`, run `node --test test/<area>.test.js` for each test file your change reaches. To run one test, add `--test-name-pattern "<name>"`.
- Full: `cd .claude/skills/feature-map/scripts && npm test --silent`, once per ticket. The pre-commit hook runs the same command. Budget: 10 minutes.
- Slow: none. The browser journeys run in the full run.

### Rules

- One behaviour, one test, at the seam above. A CLI test of a diagram proves only that the page embeds it. Layout cases stay at the diagram seam.
- Cases that differ only in input are rows of one table-driven test.
- A test checks what the code does: it never reads the product's source text, and never counts calls to a mock. A rule about how the source is written goes in `testing/lint.js`. A test may read a protocol or reference document when the ticket's criterion is about that document's text.
- Write each assertion so that it fails when the behaviour it names breaks. For a refusal, check both the exit code and the message, because a crash also exits 1. Pair an assertion that something never happens with a case where it does happen. After a new assertion passes, break the behaviour once, see the assertion fail, and restore the behaviour.
- A test's name says the behaviour, never a ticket or criterion number.
- A small test runs in one process. A medium test may start local processes, temp files, and Git. A large test drives a journey. Run alone, a small test takes under 100 ms for each row, and a medium test under 10 s. A medium test that walks a map through several syncs or releases may take up to 40 s. The harness stops an `fmap` command that runs for 2 minutes, so a command that hangs fails its test.
- To test a wait, replace the wait with a preload: a script in `testing/`, such as `lock-released-on-wait.js`, that Node.js loads with `--require` before `fmap` starts. Never assert on wall time. The preload fails the run when the product never reaches the wait. Two short real waits remain: the 2 seconds that a test holds a file open on Windows, and the 200 ms retries of a pending lock delete.
- Tests that only read a built manual share one build per input map, and a test whose input map differs may build its own.
- Each test file is independent: it makes its own temp folders and gives `fmap` its own work folder (`--work` or `FMAP_WORK`), so `node --test` can run the files in parallel.
