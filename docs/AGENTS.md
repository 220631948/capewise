<!--
FILE: docs/AGENTS.md
PURPOSE: Documentation subsystem scoped instructions. Complements root AGENTS.md §19.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-28: Refreshed for current state; confirmed alignment with root AGENTS.md §19 and docs/DOCUMENTATION_MAP.md.
  - 2026-10-09: created as part of §20 nested instruction system.
-->

# docs/ — Subsystem Instructions

Compressed adapter. Root `AGENTS.md` decides on conflict. Full documentation policy lives in
`AGENTS.md` §19 and `docs/AGENT_DOCUMENTATION_RULES.md`.

## Scope

These instructions apply when reading or modifying any file under `docs/`.

## Navigation entry point

Before searching for a document, check [`docs/DOCUMENTATION_MAP.md`](DOCUMENTATION_MAP.md) §3
for canonical ownership and §4 for contested boundaries. Check
[`docs/README.md`](README.md) for the standard reading-path table.

## Source-of-truth hierarchy (§19.4 compressed)

1. Inspected working-tree source / executable schemas / current audits → **FACT**
2. Approved ADRs + product-owner decisions → **intended behavior**
3. Proposed ADRs / planning docs → **PROPOSED** (never cite as approved)
4. Historical docs → label clearly; preserve in `docs/archive/`

## Key invariants

- Every file you create or edit under `docs/` needs a slim HTML-comment header
  (`FILE:` / `PURPOSE:` / `LAST-VERIFIED:` / `CHANGE NOTES:`) — see AGENTS.md §8.
- Validate links after any move: `node scripts/qa/verify-doc-links.mjs`
- Update `docs/planning/13-TRACEABILITY-MATRIX.md` when a feature spec changes.
- After changes, register the edit in `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md`
  if a specification was relocated or substantially altered.
- Archive rather than delete: move superseded docs to `docs/archive/<date>-<reason>/`
  with a provenance README.

## Planning system (docs/planning/)

`00-PLANNING-INDEX.md` is the entry point. `15-NEXT-WORK-QUEUE.md` is the only
authoritative source for dispatchable work. Do not invent work items; do not
promote `LATER`/`DEFERRED` items to `NOW READY` without explicit unblocking.

## Forbidden

- Delete approved ADRs.
- Rewrite PROPOSED documents as if they were APPROVED.
- Fabricate implementation evidence (cite `file:line` or say ASSUMPTION).
- Create a competing document when an owner exists — extend the owner.
