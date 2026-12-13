# Feature map

Feature map is a skill for AI coding agents. The agent reads your product's code and records what the product does for its business. From that record, the skill builds a product manual that people can read without knowing the code.

![The front page of a manual built from the example app. Two business areas sit in the middle, those who take part are on the left, and an outside system is on the right.](docs/images/front-page.png)

## What you get

- **A map of the product.** The agent writes down the product's business areas, tasks, rules, and outcomes, and links them to evidence, such as lines of code. The map is a folder of JSON files named `.feature-map/`, kept in Git beside the code.
- **A manual for the people who use the product.** The front page is one picture of the whole product. Click a business area to see its tasks, then a task to see how it starts and ends. Each task also has a full page with its steps, rules, and messages. The manual is a folder of web pages that opens from disk, with no server.
- **Answers about the product.** Ask the agent what the product does in some case, and the agent searches the map before it reads the code.
- **A way to keep up with the code.** After the code changes, the skill lists the records whose evidence changed, and the agent checks those records again.

The skill works with any programming language, because the agent reads the code. The skill's script works with file paths, line numbers, Git changes, and the map's records. One check also reads the code, to list the paths it can take, and says so when it reads a language only in part.

The map covers only what the agent has explored. The manual marks what nobody has yet seen working in the product.

## Try the example

You need [Node.js](https://nodejs.org) 18 or later and Git. There is nothing to install with `npm`.

```bash
git clone https://github.com/SValab/feature-map.git
cd feature-map/.claude/skills/feature-map/fixture/app
node ../../scripts/fmap.js manual
```

The last command prints where it wrote the manual. Open `index.html` from that folder in your browser.

## Use it on your own product

1. Copy the folder `.claude/skills/feature-map` into your repository. For Claude Code, keep the same path. For other agents, see [the install guide](.claude/skills/feature-map/references/install.md).
2. Start a new agent session in your repository.
3. Ask for what you want, for example:
   - "Use the feature-map skill to map this product."
   - "What happens when an order is over the approval limit?"
   - "Bring the feature map up to date with the latest code."
   - "Build the product manual."

The skill writes the manual to `.feature-map/manual/`.

## Find out more

- [SKILL.md](.claude/skills/feature-map/SKILL.md) holds the instructions the agent follows.
- [The install guide](.claude/skills/feature-map/references/install.md) covers requirements, other agents, and current limits.
- [The taxonomy](.claude/skills/feature-map/references/taxonomy.md) explains each kind of record in a map.

## Work on the skill

Run the tests from `.claude/skills/feature-map/scripts`:

```bash
npm test
```

The browser tests also need Node.js 22.4 or later, and Chrome. To use Edge or Chromium, set `FMAP_CHROME` to its path. [CODING_STANDARDS.md](CODING_STANDARDS.md) has the rules for changes.

## Licence

[MIT](LICENSE)
