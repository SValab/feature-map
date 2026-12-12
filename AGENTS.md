## Agent skills

### Issue tracker

Issues are local Markdown files in `../feature-map-scratch/`, outside this repo. See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

This repo has a single context, so one `GLOSSARY.md` and one `docs/adr/` directory belong at the repo root. `docs/adr/` does not exist yet. See [docs/agents/domain.md](docs/agents/domain.md).

### Pre-commit hook

`.githooks/pre-commit` runs the feature-map skill's tests (`npm test` in `.claude/skills/feature-map/scripts`) and blocks the commit when they fail. To turn on the hook in a fresh clone, run `git config core.hooksPath .githooks`.
