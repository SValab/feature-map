# Domain docs

This file tells the engineering skills how to use this repo's domain docs when they explore the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root: the project's domain terms.
- **`docs/adr/`**: the ADRs that touch the area you're about to work in.

If either is missing, proceed without mentioning it, and leave its creation to the `/domain-modeling` skill. That skill creates each file when a term or decision is resolved. The `/grill-with-docs` and `/improve-codebase-architecture` skills both lead to it.

## File structure

This repo has a single context. Its files follow this example layout:

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

## Use the glossary's vocabulary

When your output names a domain concept, use the term as `GLOSSARY.md` defines it. This applies to issue titles, refactor proposals, hypotheses, and test names, among other places. Where the glossary lists a synonym to avoid, use the glossary's term.

If the concept you need is missing from the glossary, one of two things is true. Either you are inventing language the project doesn't use, so reconsider the term, or the glossary has a real gap, so note the gap for `/domain-modeling`.

## Flag ADR conflicts

If your output contradicts an existing ADR, name the ADR and the conflict in your output rather than overriding the ADR without a word. For example:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
