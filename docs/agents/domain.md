<!--
FILE: docs/agents/domain.md
PURPOSE: How the mattpocock engineering skills consume this repo's domain documentation (glossary + ADRs) when exploring the codebase.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-29: created by /mattpocock-skills:setup-matt-pocock-skills. Single-context layout (no monorepo signals). ADR pointer adapted to this repo's actual location: docs/decisions/ (numbered ADR-NNNN files), not the template's docs/adr/.
-->

# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root — **does not exist yet** (verified 2026-11-29). Per the
  domain-docs convention: proceed silently, do not flag its absence, and do not create it
  upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and
  `/improve-codebase-architecture`) creates it lazily when terms actually get resolved.
- **`docs/decisions/`** — this repo's ADR directory (numbered `ADR-NNNN-<slug>.md`, plus
  `ADR/` and `ADR-000-template.md`). Read ADRs that touch the area you're about to work in.
  Product-level decisions may also live in `docs/product/decisions/`.
- **`docs/DOCUMENTATION_MAP.md`** — this repo's own canonical ownership matrix. When it and
  this file disagree about where a concern lives, the map wins (it is the repo's registered
  source of truth; this file is agent-tooling configuration).

This repo is **single-context**: one glossary at the root, one ADR directory. There is no
`GLOSSARY-MAP.md` and no per-context `docs/adr/` under `src/`.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis,
a test name), use the term as defined in `GLOSSARY.md` once it exists. Don't drift to synonyms
the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing
language the project doesn't use (reconsider) or there's a real gap (note it for
`/domain-modeling`).

Until the glossary exists, prefer the vocabulary already fixed by the ADRs and
`docs/DOCUMENTATION_MAP.md` — e.g. "cadastral parcel", "tenancy scope", "evidence provenance"
are ADR-defined terms, not free variables.

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently
overriding:

> _Contradicts ADR-002 (spatial coordinate contract), but worth reopening because…_

Cite the ADR by its number and slug as filed in `docs/decisions/`. Remember the repo's
source-of-truth hierarchy: an **approved** ADR is intended behavior; a **proposed** ADR is
PROPOSED and must never be cited as approved.
