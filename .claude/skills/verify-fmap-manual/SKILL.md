---
name: verify-fmap-manual
description: Drives the product manual that `fmap manual` builds, opened from disk in headless Chrome, and captures screenshots and a link crawl as evidence. Use to prove a change to the manual builder on the built pages, or to reproduce a manual bug before you fix it.
---

# Verify the fmap manual

This skill drives the folder of static pages that `fmap manual` writes, opened from `file://` the way a reader opens it from disk or from an emailed zip. The harness builds the manual from a fresh copy of the fixture map, starts a headless Chrome with its own profile, and drives that Chrome through the DevTools protocol over Node's built-in `WebSocket`. It adds no dependency.

Run every command from the repo root in Git Bash. So that action scripts and your own scripts can load the harness, set its path once per shell:

```
export VERIFY_FMAP_MANUAL_HARNESS="$(pwd)/.claude/skills/verify-fmap-manual/harness/index.js"
```

## Launch

```
node .claude/skills/verify-fmap-manual/harness/cli.js launch [--map <map dir>] [--keep-data] [-- <fmap manual args>]
```

Launch copies `.claude/skills/feature-map/fixture/app` into a new temp data dir and commits it as a Git repo. It adds the map with its placeholder commit replaced by the real one, as `repo()` in `scripts/testing/harness.js` does, and runs this checkout's `fmap manual` there. It then starts Chrome and waits for its DevTools port. The manual is ready when launch prints `ready: file:///…/index.html` with the Chrome PID and port. It finishes in a few seconds, so run it in the foreground.

- `--map <dir>` builds from another map folder, such as one you made for a ticket. The fixture app's source is copied either way.
- `--keep-data` reuses the data dir that `stop --keep-data` kept and builds the manual again in it. After you change and commit fmap code, run `stop --keep-data`, then `launch --keep-data`.
- Arguments after `--` go to `fmap manual`, such as `-- --developer` for the developer copy. The harness reads the manual from the folder that `fmap manual` says it wrote.

Launch refuses while an instance it started still runs. State lives in `.scratch/verify-fmap-manual/state.json`, so each worktree has its own instance, and instances in different worktrees run side by side.

## Doctor

```
node .claude/skills/verify-fmap-manual/harness/cli.js doctor [--allow-dirty]
```

Run it before the first drive, after any failed drive, and whenever something looks off. It checks that the Chrome that launch started still runs, that the DevTools port is the one its profile wrote, that Chrome answers, and that the built `index.html` exists. It also checks that the fmap code (`scripts/fmap.js` and `scripts/lib/`) has not changed since the build. It prints the fmap commit that built the manual, or exits 1 and names what failed.

Doctor refuses while `.claude/skills/feature-map/` has uncommitted changes. The build comes from the working tree, so no commit would name what you saw. Commit first, then verify. `--allow-dirty` lets you look at a dirty build, and nothing you see then counts as evidence.

## Drive

Drive the manual in one of two ways, both through the harness:

- **The reader walk**, the standing proof of the built manual: `node .claude/skills/verify-fmap-manual/observe/reader-walk.js [--area <domain id>] [--task <feature id>] [--allow-dirty]`. The defaults are `domain.procurement` and `feat.order.submit`. It clicks with the mouse on the area in the home page's front picture, then on "The full page" beside the picture (`.levels a`), which opens the area page. There it clicks the task card (`a.card[href="../tasks/<task>.html"]`), which opens the task chapter. It checks the numbered steps (`ol.steps > li`) and the rules under "Rules this task follows" (`#rules ~ dl.qa:not(#messages ~ dl.qa) dt`). Then it follows the first message link under "Messages you may see" (`#messages ~ dl.qa dt a`) to the "Messages and problems" page and checks that the linked heading exists. From there it clicks "About this product" in the side list and checks that the About page shows its five sections, in this order: "Who it is for", "What sets it apart", "Where people use it", "What it works with", and "Settings you can change". On every page it checks the footer stamp (`footer .stamp`) for "Unreleased, no release yet", `Source commit <first 7 of the fixture commit>`, and `Built <build date>`, and checks that the page shows no developer copy warning (`.warning`). Last, it crawls every page reachable from the home page. Each link and `src` must stay on `file:`. A link to an `.html` page must open in Chrome, and any other target must exist on disk. A link with an `#id` must name an id that exists on its page. It exits 0 when everything passes and 1 with each problem listed.
- **Your own script** for a ticket's journey. `require(path.resolve(process.env.VERIFY_FMAP_MANUAL_HARNESS))` gives `page()`, a Chrome tab (`page({ viewport: { width, height } })` sizes its window) with `goto(url)`, `click(selector)` (a real mouse click at the centre of the element's first line, so a link that wraps still takes it, which waits for the next page to load), `follow(selector)` (the same click on a link to a place on the same page, which waits for the jump), `viewport({ width, height })` (resizes the window), `evaluate(fn, ...args)`, `url()`, `shot(file)` (add `{ wholePage: false }` for the window alone), and `close()`. `openTask(page, area, task)` opens a task's page by clicks from the home page. `manualUrl('tasks/feat.order.submit.html')` gives a page's `file://` URL, `state()` gives the build's `fixtureCommit`, `builtOn`, and `manual` folder, and `opt(name, fallback)` gives the value after a command-line option such as `--task`. `click` suits links that open a page. To press a key or type, such as in quick find, add a method to the page that sends `Input.dispatchKeyEvent` or `Input.insertText`.

Commit each new proof script in `observe/`, so a later agent can run it again when the code it covers changes. Extend `reader-walk.js` when a ticket adds something every reader meets, such as the search box. For a journey of its own, such as the report panel, write a new script and add a row for it to the table below.

### The observe scripts

Run each script as `node .claude/skills/verify-fmap-manual/observe/<script> [options]`. Each script takes `--allow-dirty` and exits 1 on a problem. It writes its run folder, with a `summary.md` and screenshots, under `.scratch/verify-fmap-manual/observe/`. The **Map** column names the build that each script needs with its default options:

- **fixture**: the build from a plain `launch`.
- **sample**: run `node .claude/skills/verify-fmap-manual/harness/sample-map.js`, then `launch --map .scratch/verify-fmap-manual/sample-map`. `sample-map.js` copies the fixture map and gives three supplier tasks the workflows from `scripts/testing/samples.js`: two timelines on `feat.supplier.suspend`, a swimlane with settings on `feat.supplier.register`, and a flowchart with settings on `feat.supplier.approve`. It also gives `feat.order.expire-stale` a swimlane and a flowchart, each in stages. The fixture tasks still build, so the fixture scripts run on the sample map too.

| Script | What it proves | Options and defaults | Map |
|---|---|---|---|
| `reader-walk.js` | The walk under "Drive" above. | `--area domain.procurement`, `--task feat.order.submit` | fixture |
| `search-walk.js` | Search from the home box opens the search page with groups. Quick find on an area page lists hits and the first hit opens its page. A pasted message finds its message page. `/` focuses the search box. The A to Z list links tasks. | `--query bid`, `--message "bid declined"`, `--area domain.procurement` (the area page that quick find runs on), `--width <px>`. When quick find shows no hit for `--query` within 3 s, the script stops at once and names `--query`. | a map whose records hold the word "bid". On the fixture, pass `--query order --message "cannot be submitted"`. |
| `message-parts.js` | From the area page, the "Messages and problems" link opens that page. No message on it shows a brace, each part that changes shows in italics, and the page explains the italics once when a message has such a part. | `--area domain.procurement` | fixture, or any map with messages |
| `report-panel.js` | Every page has a "Report a problem" panel and no `mailto:` link. On the task, the filled report holds the reader's words, the record ids, the release, the commit, and the build date. When the copy is blocked, the report text stays selected. | `--task feat.order.submit` | fixture |
| `task-diagram.js` | Each drawing on the task page, reached by clicks from the home page, has a valid `viewBox` and a height above 0. | `--area domain.procurement`, `--task feat.order.submit` | fixture |
| `front-picture.js` | On the home page, clicks zoom the front picture in from the product to the area, to the task, and to a linked task. Back returns to the task before, and Esc and scrolling zoom out again. Picking a person draws the threads that join that person to business areas. With "Zoom movement" off, each step is there at once, scrolling moves the page, and the next visit remembers the choice. In the "Words" view, each stop of the "How much detail" control adds words. A window 390 px wide shows only the words. "Zoom out" on the task page returns to the task's place in the picture. The script fails when words in the picture are cut off, and the summary gives the smallest text size at each level. | `--area domain.procurement`, `--task feat.order.submit`, `--width 1440` (760 or more), `--height 900`, `--manual <folder>` to look at a manual built elsewhere | fixture, or any map |
| `technical-page.js` | On the developer copy, the home page's link opens "How the product is built". In each picture there, no box overlaps another, no label lies on a box, and no words run outside their box. Each box leads to an entry in the parts list, and a module link leads to that module on the About page. On a reader copy, the folder holds no `technical.html`, and no file names it. | none | fixture. Run the script twice: once after `launch`, and once after `launch -- --developer`. |
| `flowchart-labels.js` | No condition label on any drawing of the task covers a box, and at least one drawing has a label. | `--task feat.supplier.approve` | sample |
| `settings-panels.js` | The task page shows a "Settings that change this task" panel. Each panel comes after its own workflow's steps. With two or more workflows, it is an h3 under that workflow's "How it goes" heading. With one, it is the h2 right after the "How it goes" section. No heading skips a level. | `--area domain.supplier-management`, `--task feat.supplier.suspend` | sample |
| `narrowing.js` | The task asks setting questions, and each `--answer` has an open choice to click. After the page opens and after each answer, the summary records the drawing shown and the tags. It also records which steps, statuses, and moves are faded, and each question with its answer or the reason it is greyed out. Judge the fading from the summary and screenshots. | `--task feat.supplier.register`, `--answer <setting>=<value>`, repeatable and applied in order. `--scroll-to <status>` scrolls the full drawing to that status card before each screenshot. | sample. `--scroll-to` needs a task drawn as a state machine. |
| `timeline-band.js` | Each timeline's axis has an anchor mark, in view when the page loads. With no `--width`, it fits its figure without scrolling sideways. Each band is labelled "Day set by a setting", its marks sit below the axis and clear of the label, and they match the days in the list that a setting picks. | `--area domain.supplier-management`, `--task feat.supplier.suspend`, `--width <px>` | sample |
| `stage-links.js` | Each workflow in stages on the task names one kind on all its drawings. A mouse click goes from the overview to the last stage's drawing, then from that drawing's first box for another stage to that stage's drawing, then through "All stages" back to the overview. Each click lands with the drawing just below the masthead. | `--area domain.procurement`, `--task feat.order.expire-stale` | sample |
| `wide-flowchart.js` | Every flowchart on the task, reached by clicks from the home page, opens with its start step in view. A flowchart wider than the column widens up to the window and scrolls only when the window is too narrow. A narrower flowchart and a timeline keep the column width, and the page never scrolls sideways. | `--area domain.procurement`, `--task feat.order.submit`, `--width 1280`, `--manual <folder>` to look at a manual built elsewhere | fixture, or any map |
| `setup-build.js` | On a build for one setup, every page's stamp holds "Built for <setup>, settings read on <date>". The home page has "Not part of this setup", each value and list row from the file prints on some page, and the task's report names the setup and its read date but none of the file's values. | `--setup <file>`, required, `--task feat.order.submit` | a map with settings, built with `launch --map <map> -- --setup <file>` with the same file |
| `versions-line.js` | The Versions page lists only 1.0. The draft's entry links "Also in 1.0.1", and that link opens 1.0.1. | `--prepare` | fixture, prepared: `launch`, `stop --keep-data`, `versions-line.js --prepare`, `launch --keep-data`, then run it |
| `handover-rewording.js` | After only a handover's `carries` is reworded, the "Changes since 1.0" page lists the handover with its note. With `--old`, the release is stored without what handovers pass on, and the page must not list it. | `--prepare`, `--old` | fixture, prepared as for `versions-line.js`. Give `--old` to both `--prepare` and the run. |

### No feature map in this repo

This repo has no `.feature-map/` of its own, so `fmap find` and `fmap action run` have nothing to run here, and the walk writes its own run folder in place of an fmap run. The harness still provides the action parts that `.claude/skills/feature-map/references/actions.md` ("The harness") lists: `navigate(fn)`, `check(fn)` with `ctx.runDir`, `ctx.record()`, `ctx.fact()`, and `ctx.page()`, plus `version()` and `forbid()`. Action scripts can use them once a map exists.

## Evidence

The walk writes `.scratch/verify-fmap-manual/observe/reader-walk-<time>/`:

- `summary.md`: passed or FAILED, the fmap commit, the fixture commit, the build date, the path walked, the crawl's page and link counts, and each problem. Read it first.
- `walk.json`: the same data, plus what each step saw (titles, area names, step texts, rule names, the message anchor, the About page's sections).
- `1-home.png`, `2-area.png`, `3-task.png`, `4-messages.png`, `5-about.png`: full-page screenshots of each step.

Every observe script writes its run folder under `.scratch/verify-fmap-manual/observe/`, whatever `FMAP_WORK` is set to. `FMAP_WORK` chooses only where `fmap action run` writes its run folders. To keep those beside the observe scripts' folders, set `FMAP_WORK` to `.scratch/verify-fmap-manual/`. Git ignores `.scratch/`.

Hold every proof to these standards:

- Open pages from `file://` and move between them by clicking, as a reader does. Reading the HTML files proves the builder wrote text, not that a browser shows the pages and follows the links.
- Capture each page you reach and what it showed, not only the last screen.
- Show that a check can fail. For the walk, delete one built page from the data dir (`state().manual`) and run it again: it must fail with a line such as `areas/domain.procurement.html -> rules/domain.procurement.html: opens no page: net::ERR_FILE_NOT_FOUND`. Then rebuild with `stop --keep-data` and `launch --keep-data`.
- A pass counts only on a build of committed code, so a run with `--allow-dirty` proves nothing.

## Cleanup

```
node .claude/skills/verify-fmap-manual/harness/cli.js stop [--keep-data]
```

Stop kills only the Chrome that launch started, by its PID (`taskkill /PID <pid> /T /F` on Windows), never by process name. On Windows it first checks that the process with that PID names the run's profile dir on its command line, so a reused PID is left alone. It then waits up to 30 s until no process names the profile dir. If one still does, stop names its PIDs and deletes nothing; run stop again. It deletes the data dir (the fixture copy, the built manual, and the Chrome profile) and the state file. With `--keep-data` it keeps both for `launch --keep-data`. It leaves every run folder under `.scratch/verify-fmap-manual/` in place. After every failed attempt, run `stop` too, so no Chrome stays behind.

## Gotchas

- **Chrome location.** The harness uses `CHROME_PATH` when set, then Chrome or Edge in their usual Windows install folders. On another system, set `CHROME_PATH`. With none found, launch fails and names `CHROME_PATH`.
- **Short Windows paths.** Chrome given an 8.3 path such as `C:\Users\JANEDO~2\...` as `--user-data-dir` relaunches itself under a new PID, and `stop` could not kill the relaunched Chrome. The harness builds the data dir from the long path of the temp folder. If you move the data dir, keep building it from a long path.
- **Stranded Chrome.** If a Chrome outlives `stop`, such as one that relaunched under a new PID, find it by its profile path with `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*verify-fmap-manual-*' }` in PowerShell. Then kill that PID and its tree with `taskkill /PID <pid> /T /F`.
- **Two commits on the page.** The footer's source commit is the fixture copy's commit, which is new on every fresh launch. The fmap commit that built the manual is what `doctor` prints. Compare the footer with `fixtureCommit` in `state.json`, not with this repo's HEAD.
- **Build date.** fmap stamps the build date in UTC, and the harness records it the same way. A build just after local midnight can show yesterday's date. That is expected.
- **The fixture map has two areas and five tasks.** A ticket that needs more, such as a multi-area search or a release, needs its own map passed with `--map`.
