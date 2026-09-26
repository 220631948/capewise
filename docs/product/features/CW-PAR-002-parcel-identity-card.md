<!--
 * ============================================================
 * FILE: docs/product/features/CW-PAR-002-parcel-identity-card.md
 * PURPOSE: Spec for parcel identity card (ERF/SG26/address/area).
 * CHANGE NOTES: 2026-09-21 created from audit.
 * AI AGENT NOTES: Honest-UNKNOWN rendering is a trust invariant; keep.
 * ============================================================
 -->

---
id: CW-PAR-002
title: Parcel identity card (ERF, SG26, address, suburb, ward, area)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: UNKNOWN
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PAR-002: Parcel identity card

## Summary

Drawer Property tab showing canonical parcel identifiers plus confidence tier.

## User and problem

- Target user: analyst, valuer. Job: confirm "which parcel am I looking at".
- Problem: conflicting identifiers across CCT/Algolia/offline sources.
- Workaround: none needed; card is the disambiguator.

## Decision-chain alignment

PARCEL step: identity certainty gates zoning/valuation/risk reads.

## Current implementation

- Entry: `RightDetailDrawer` → Property tab. Components: `PropertyTab.tsx`,
  `PropertyOverviewCard.tsx`; types via `ParcelRecord` domain seam.
- Unknown fields render `UNKNOWN`, never fabricated.

## Evidence

`src/components/map/drawer/PropertyTab.tsx`,
`src/components/property/PropertyOverviewCard.tsx`.

## Current behavior

ERF/SG26/address/suburb/ward/area + VERIFIED/ESTIMATED badge with provenance;
loading and honest-empty states present.

## Gap assessment

- Missing: ownership/tenure (correctly absent — legal boundary), boundary
  change history.
- Impact: LOW for analyst flow; legal users need external deeds lookup.

## Scope

- Minimum (done): identity + confidence.
- Future: boundary-history timeline (needs versioned cadastre source).
- Non-goals: ownership data without licence.

## Requirements

- FR-1: SG26 + erf + suburb always visible when known.
- SEC-1: no owner PII rendered or fetched.
- A11Y-1: drawer focus trap + labelled fields.

## Dependencies

Data: cadastre/Algolia/CCT (shared with CW-PAR-001).

## Risks and edge cases

Source conflicts (prefer offline-verified); sectional parent/child ambiguity.

## Success metrics

Drawer-open rate post-search; identity-correction events ≈ 0.

## Acceptance criteria

All known identifiers shown; unknowns labelled; confidence badge present.

## Test strategy

Unit: record normalisation. E2E: select→drawer identity match.

## Delivery plan

KEEP. No work queued except history timeline (P2).

## Change log

- 2026-09-21: created.
