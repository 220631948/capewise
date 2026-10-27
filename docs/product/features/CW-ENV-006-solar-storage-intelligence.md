<!--
FILE: docs/product/features/CW-ENV-006-solar-storage-intelligence.md
PURPOSE: Product definition for CW-ENV-006 (Solar & Storage Intelligence). Part of the ENV family
         by user-facing surface, owned by FEAT-SOL-001 for engineering.
LAST-VERIFIED: 2026-10-27
CHANGE NOTES:
  - 2026-10-27: Created. Taken as CW-ENV-006 because CW-ENV-005 is already claimed by the
    unregistered NDVI experiment recorded at docs/product/feature-backlog.md:116-117.
-->
---
id: CW-ENV-006
title: Solar & storage intelligence
status: PLANNED
delivery: BETA
priority: P1
recommendation: BUILD
owner: Environmental Intelligence Lead
confidence: MEDIUM
last_verified: 2026-10-27
---

# CW-ENV-006: Solar & Storage Intelligence

## Summary

PLANNED/P1 capability delivering rooftop PV yield, battery dispatch scenarios, a two-distributor
tariff comparison and an evidence-backed screening report. Distinct from `CW-ENV-004`, which remains
the thin solar display surface in the Environment tab.

## Difference from CW-ENV-004

`CW-ENV-004` shows a single provider-derived number in a drawer. This capability owns its own route
(`/app/solar`), its own persistence, its own tariff engine and its own provenance vocabulary. The two
may share a display surface, never an economic model.

## Requirements

- Every displayed figure carries one of `Verified` / `Modelled` / `Assumed` / `Unavailable`.
- Where the electricity distributor is unconfirmed, both City and Eskom branches render; neither is
  presented as applicable.
- Export revenue is zero unless export is affirmatively approved.
- The heuristic figures in `SolarPotentialPanel` never reach a report artifact.

## Acceptance Criteria

- AC-1: `/app/solar` completes a screening for a Cape Town property with a user-drawn roof.
- AC-2: Both distributor branches render for an unconfirmed distributor, with no silent default.
- AC-3: A report regenerated from stored inputs and versions is bit-identical.
- AC-4: Cross-tenant retrieval of a site, consumption series or assessment fails by UUID.
- AC-5: `npx tsc --noEmit` and `npx eslint "src/" --quiet` pass for the changed paths.

## Engineering owner

[`FEAT-SOL-001`](../../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) — Level C.
