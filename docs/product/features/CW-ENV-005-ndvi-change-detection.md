<!--
FILE: docs/product/features/CW-ENV-005-ndvi-change-detection.md
PURPOSE: Product definition for CW-ENV-005 (satellite imagery NDVI change detection). Resolves an
         ID that was already claimed by a backlog experiment but never registered.
LAST-VERIFIED: 2026-10-27
CHANGE NOTES:
  - 2026-10-27: Created solely to close the dangling CW-ENV-005 reference at
    docs/product/feature-backlog.md:116-117 and docs/specifications/evidence/10-docs-history.md:152.
    No implementation is proposed or authorized. Status is PROPOSED, not PLANNED.
-->
---
id: CW-ENV-005
title: Satellite imagery NDVI change detection
status: PROPOSED
delivery: UNASSIGNED
priority: P4
recommendation: DEFER
owner: Environmental Intelligence Lead
confidence: LOW
last_verified: 2026-10-27
---

# CW-ENV-005: Satellite Imagery NDVI Change Detection

## Summary

`PROPOSED`/P4 capability for detecting vegetation change over time from repeated Sentinel-2
observations. Distinct from `CW-ENV-002`, which presents a current NDVI risk panel rather than a
temporal change series.

## Registration purpose

This file exists to resolve an identifier conflict. `docs/product/feature-backlog.md:116-117` assigns
`CW-ENV-005` to an experiment it labels `CW-EXP-001`, and
`docs/specifications/evidence/10-docs-history.md:152` records the reference as dangling. Registering
the ID honestly is cheaper than renumbering a reference other documents may already cite.

## Status rationale

- **`PROPOSED`, not `PLANNED`:** no demand evidence, no acceptance criteria and no implementation
  intent exist. `PLANNED` would misrepresent an unregistered experiment as a committed capability.
- **`P4` / `DEFER`:** temporal change detection requires licensed multi-date imagery and
  ground-truth validation. Neither is available.

## Requirements (if it is ever promoted)

- Change detection identifies possible vegetation change, never unauthorized clearing or a legal
  violation.
- Acquisition dates, cloud cover, resolution and licence accompany every result.
- Clouds and shadows return insufficient evidence rather than a guessed classification.

## Acceptance criteria

None until promoted. This card carries no engineering owner beyond `FEAT-SPAT-002` as owner-of-record (see `13-TRACEABILITY-MATRIX.md` §9.1) and no backlog item.
