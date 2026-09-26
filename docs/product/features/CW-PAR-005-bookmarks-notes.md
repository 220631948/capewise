<!--
 * ============================================================
 * FILE: docs/product/features/CW-PAR-005-bookmarks-notes.md
 * PURPOSE: Spec for parcel bookmarks and notes (PARTIAL, P2).
 * CHANGE NOTES: 2026-09-21 created from audit.
 * AI AGENT NOTES: Retention/quotas undefined (OQ-009) — do not over-promise.
 * ============================================================
 -->

---
id: CW-PAR-005
title: Parcel bookmarks and notes
status: PARTIAL
delivery: PRODUCTION
priority: P2
recommendation: DEFER
owner: UNKNOWN
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-PAR-005: Parcel bookmarks and notes

## Summary

Save parcels with notes for revisit; surfaced in bookmarks page + map menu.

## User and problem

- Target user: analyst. Job: shortlist across sessions.
- Problem: re-finding parcels costs search cycles.
- Workaround: projects (heavier) or browser bookmarks (no context).

## Decision-chain alignment

PARCEL persistence feeding ANALYSIS and DECISION.

## Current implementation

- Entry: `/app/bookmarks`, MapPage context menu. `BookmarksPage.tsx`,
  `AddBookmarkDialog.tsx`.

## Evidence

Page + dialog paths (static trace; depth of note editing unverified).

## Current behavior

Create/list/revisit verified at entry level; rich editing, tags, and sharing
depth unverified.

## Gap assessment

- Missing: tag/filter depth; retention contract (OQ-009).
- Impact: LOW (projects cover heavy use).

## Scope

- Minimum (done): save + revisit.
- Future: tags, shared bookmark sets.
- Non-goals: public link sharing (tenancy risk).

## Requirements

- SEC-1: tenant-scoped reads/writes (rules backstop).

## Dependencies

Firestore persistence; auth context.

## Risks and edge cases

Quota exhaustion without messaging (OQ-009).

## Success metrics

Bookmark reuse rate.

## Acceptance criteria

CRUD works tenant-isolated; quota errors surfaced honestly.

## Test strategy

Integration: rules + CRUD round-trip per tenant.

## Delivery plan

DEFER (P2). Revisit after OQ-009.

## Change log

- 2026-09-21: created.
