# Install

The skill is one folder. It holds no reference to the repository it sits in or to an agent host. Every command works on every stack, and only the path check, `fmap paths`, depends on the language of the code. [Stack support](#stack-support) says what `fmap` reads and what it leaves to the agent.

## Requirements

- **Node.js 18 or later** for `scripts/fmap.js`. The script uses the standard library only, so there is nothing to install.
- **Git** for Synchronize, `fmap stale`, and `fmap graph-diff`. Explore and Investigate run without Git. Evidence read from source needs a commit, so without Git no record can be assessed above `inferred`.
- An agent that can read and write files.

Without Node.js, an agent can still read the map and write records by following `schemas/`. Nothing validates those records. The frontier, checkpoints, synchronization, the coverage report, and the manual are unavailable.

## Where to put the folder

Copy the `feature-map` folder to the place your agent host reads skills from:

| Host | Location in the repository |
|---|---|
| Claude Code | `.claude/skills/feature-map/` |
| Hosts that follow the Agent Skills convention | `.agents/skills/feature-map/` |
| Any other agent | Anywhere. Point the agent at `SKILL.md` from its instructions file, for example `AGENTS.md`. |

To serve several hosts from one copy, keep the folder in one location, and link or point to that folder from each other host's location.

`fmap validate` compares the running copy with `<mapped repo>/../feature-map/.claude/skills/feature-map/`, ignoring `fixture/` and `node_modules`. If a file differs, `fmap validate` prints a warning, not an error. The warning names one or two of the differing files and tells you to copy the skill again. `fmap validate` skips this check when that folder does not exist or is the running copy itself.

In Claude Code, the two `hooks` in the frontmatter of `SKILL.md` run `.claude/skills/feature-map/scripts/hooks/guard.js` from the root of the git repository that holds `$CLAUDE_PROJECT_DIR`. `$CLAUDE_PROJECT_DIR` is the folder the session started in, and it can be a subfolder such as `<maps repo>/<repo>/`. Each hook command finds the root with `git -C "$CLAUDE_PROJECT_DIR" rev-parse --show-toplevel`. The path to `guard.js` is fixed because a hook command gets no variable for the skill's own folder. If you put the folder anywhere else, change the path to `guard.js` in both hook commands. The hooks enforce three rules of the skill every time:

- When the agent stops, the map must pass `fmap validate`.
- Only `fmap` writes under `.feature-map/exploration/`, `history/`, and `manual/`.
- The person is asked before the agent edits evidence observed at a commit other than `HEAD`.

Other hosts ignore the hooks. On those hosts, the agent follows the same rules from the protocols.

The map itself is always `.feature-map/` at the root of the repository being mapped. It stays there whichever host wrote it, so agents on different hosts share one map.

Claude Code lists the skill only in a session that starts in the mapped repository after the folder is in place. After you copy the folder in, start a new session in that repository.

## Fit the skill into the repository

- **Linter.** The files in `scripts/` are CommonJS. So are the action scripts, as [actions.md](actions.md#the-two-scripts) says. A linter that forbids `require` reports errors in both. Add the skill's folder and `.feature-map/` to the linter's ignore list, such as `globalIgnores` in an ESLint flat config.
- **Other agent files.** `fmap sync` lists each changed file that no evidence cites. It skips `.feature-map/` and the skill's own folder, but it lists the files of other agent tools, such as `.claude/`, `AGENTS.md`, or the folder of a skill that runs the product. Before the first sync, run `fmap ignore` on those paths.

## Check the installation

To check the installation, run this command from the skill's `scripts` folder:

```bash
node --test
```

The tests copy the fixture application in `fixture/app/` to a temporary folder, build a Git history there, and run every command against it. They need Git.

## Stack support

Apart from the path check, `fmap` works only with file paths, line ranges, `git diff`, and the map's records. Synchronize flags a record when a `git diff` hunk falls inside the lines its evidence cites, and lists every other changed file for the agent to read. The agent decides what each change means, whatever the product's language, framework, or web server. Step 3 of [`protocols/synchronize.md`](../protocols/synchronize.md#step-3-re-investigate) describes how.

The path check looks for the words and symbols that mark a decision. In VB and classic ASP, JavaScript, TypeScript, C#, Java, PHP, Python, and SQL, it also finds where each procedure starts and ends, so it reads the whole procedure around a cited line. In any other language it finds only some of the decisions, and only in the cited lines. `fmap paths`, `fmap task done`, and `fmap coverage` then say so.

## Version 0.1 limits

- One writer per working tree. `fmap` commands lock the map while they write, but the records an agent writes with file tools are not locked. Use a branch or worktree for each concurrent agent, and merge through Git.
- The schema checker in `scripts/lib/schema.js` handles the JSON Schema keywords these schemas use and refuses to load a schema with any other keyword. The schema files are standard JSON Schema 2020-12, so any full validator can read them.
- Records are JSON so that the script needs no parser beyond the standard library.
- `bounded_contexts` in the manifest is reserved, and nothing reads it.
- The tests check verification through a browser, an API, or a database only against their example records, not on a running product.
