<!--
FILE: docs/archive/2026-10-31-untracked-plan-salvage/README.md
PURPOSE: Provenance and disposition record for three TDD plan drafts salvaged from untracked state in a disposable git worktree, so their bytes and their owner-decision content survive cleanup.
LAST-VERIFIED: 2026-10-31 (copies verified byte-identical by sha256 against the still-present source files)
CHANGE NOTES:
  - 2026-10-31: Created by the PRAR-X RESUME unit (`SPEC-UPDATE-072`). Copied, never moved or deleted; the originals remain in place and unowned. Salvaged because this repository has already lost planning artifacts exactly this way.
-->

# Untracked Plan Drafts — Salvage Archive (2026-10-31)

## Why these files were copied here

The three plans in this directory existed **only as untracked files** in another git worktree:

- Worktree: `/home/mr/Desktop/capewise/.worktrees/perf-map-viewport-code-splitting`
- Its branch: `master` at `75b7509`, **four commits behind `origin/master`**, otherwise clean
- Created: 2026-10-31 06:58–06:59 SAST, by an automation session other than this one
- Contained in **no commit reachable from any branch**

That means a `git worktree prune`, a cleanup pass, a `git clean`, or simply cloning the repository elsewhere destroys all three with **no recoverable object**. This is not theoretical: commit `19cd853` had to restore five `PLAN_DRAFT` TDD plans byte-identically from the dangling commit `1a2a764`, because no branch contained them.

This archive is a **copy**. The originals were left exactly where they are and remain owned by the session that wrote them. Nothing here deletes, moves, or reverts another agent's work.

## What was salvaged, with verification

| Archived file | sha256 | Canonical owner that already exists at HEAD | Relationship |
|---|---|---|---|
| `2026-10-30-pbi-013-heritage-overlay-screener-tdd-plan.md` | `a2901bdc42883fa111703a0b65f458f52f98bd3f62afa555952eefd97f3a94a6` | [`docs/plans/2026-10-30-feat-plan-002-heritage-overlay-screener-tdd-plan.md`](../../plans/2026-10-30-feat-plan-002-heritage-overlay-screener-tdd-plan.md) | **Superseded candidate.** Unique content **not yet assessed** — recorded as unknown, not as absent. |
| `2026-10-30-pbi-015-sectional-title-ingestion-tdd-plan.md` | `ca9e3eb10f6ad09c91eb3c16c599b90a400a9855f2f8363dbccd7e56d5241d52` | [`docs/plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md`](../../plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md) | **Superseded candidate.** Unique content **not yet assessed**. |
| `2026-10-30-pbi-016-flood-coastal-screener-tdd-plan.md` | `0e737dbf7dc1ba86316d6ae4a42839e277128662409aebac69a683518eb4fab0` | [`docs/plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md`](../../plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md) | **Held the only copy of owner decisions** — see below. |

Each copied file retains its own `FILE:` header, so the header path now points at its original location. Treat the header path as historical; the archived location is this directory.

## The `PBI-016` case — why this was worth doing

The `PBI-016` draft carries a `## 2. User Interview Decisions (Recorded 2026-10-30)` table. The tracked canonical plan for the same feature was authored later (commit `23f2b7d`) and restructured into Task 0 gates and a 7-phase TDD sequence — **dropping the decision table**.

Verified against the repository: a search of all tracked `docs/` content for "percentage affected", "separate layers", and "User Interview Decisions" returns **zero hits**. Only the return-period values survived. The four owner decisions were therefore recorded in exactly one place: an untracked file inside a disposable worktree.

They are preserved in two locations now — this archive holds the original table, and [`15-NEXT-WORK-QUEUE.md` §7.2](../../planning/15-NEXT-WORK-QUEUE.md) transcribes them into a tracked planning record:

| Decision | Owner decision |
|---|---|
| Layer separation | Separate flood-line and coastal-setback layers, each with its own provenance |
| `DATA-007` format | GeoJSON / PMTiles, parcel-accurate |
| Return period | Show multiple return periods |
| Partial coverage | **Percentage affected, with thresholds** |

## Disposition — this is an owner decision, not a completed one

Nothing in this archive is adopted, approved, or integrated. For each file the owner chooses one of:

1. **Compare and merge** any unique section into the canonical owner plan, then keep this archive as the provenance trail.
2. **Confirm fully superseded** and leave it archived (never delete — archive-not-delete, `AGENTS.md` §17).
3. **Reassign ownership** if it turns out to be an in-flight deliverable of another session rather than an abandoned draft.

## Governance constraints these drafts do not lift

- `PBI-016` remains §1.D `BLOCKED` on `DATA-007` and was **explicitly preserved outside the approved batch** by QDR-077 (`DECISION-RECORDS.md:897`). Archiving its plan grants it no dispatch and no authorization.
- `PBI-013` and `PBI-015` owner plans remain `PLAN_DRAFT` behind `RES-007`/`DATA-006` and `RES-004` respectively.
- A `NO_MAPPED_INTERSECTION`-style verdict is **not** clearance; Pattern 2 of [`2026-10-31-prar-x-shared-corrections-registry.md`](../../planning/2026-10-31-prar-x-shared-corrections-registry.md) forbids "clear", "flood-proof", or "climate safe" badges.
- If any of these is later merged, its `FILE:` header must be repointed and `docs:links` re-run.
