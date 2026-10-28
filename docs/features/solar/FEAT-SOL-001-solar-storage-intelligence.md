<!--
FILE: docs/features/solar/FEAT-SOL-001-solar-storage-intelligence.md
PURPOSE: Level C (Idea / Research Card) for Solar & Storage Intelligence — the canonical
         engineering owner for rooftop PV yield, battery dispatch, tariff comparison and the
         evidence-backed screening report.
LAST-VERIFIED: 2026-10-27 (pack read in full; PVGIS release notes fetched live; repo and docs
               governance inspected read-only)
AUTHORITY: Research Card
CHANGE NOTES:
  - 2026-10-27: Created from the CapeWise_Solar_OSINT v0.1 pack and a 10-round owner interview.
    Level C by deliberate choice: the pack is unverified reference material and cannot support a
    Level A specification until the licence gate and model oracles exist.
-->

# FEAT-SOL-001 — Solar & Storage Intelligence

## Document Control

- **Status:** `PROPOSED` — plan recorded, no implementation authority.
- **Spec Level:** LEVEL C (Idea / Research Card). Promotion to Level A is gated on §5.
- **Priority:** `P1` (owner-selected), delivery wave unassigned.
- **Owner:** unassigned; interim owner is the repository owner.
- **Product Domain:** Solar & Storage (`SOL`) — new domain, 15th canonical feature family.
- **Product definition:** [`CW-ENV-006`](../../product/features/CW-ENV-006-solar-storage-intelligence.md)
- **Implementation plan:** [`docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md`](../../plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md)
- **Seed material:** [`docs/archive/seed-materials/solar-storage-intelligence/`](../../archive/seed-materials/solar-storage-intelligence/README.md) (`SRC-064`)

---

## 1. Problem hypothesis

A Cape Town property owner, landlord or small business cannot cheaply establish three things at
once: how much a rooftop could generate, what it would save against *their* distributor's tariff, and
which permissions apply to their specific property. The information exists but is scattered across
an EU research API, a municipal tariff annexure, a heritage overlay viewer and a utility registration
page. The pack's thesis is that a single evidence-backed screening report has value precisely because
it keeps those sources distinguishable rather than blending them into one confident number.

## 2. Portfolio disposition

- **Evidence classification:** `research-only`. The pack is a 2026-10-20 planning artefact authored
  without repository access; its own README states no repository was available for inspection.
- **Buyer outcome:** free screening surface; paid **sealed** report. On-screen figures are free by
  owner decision.
- **Required boundary:** no structural suitability, grid spare capacity, compliance, installed-system
  performance or guaranteed return may be inferred from remote sensing. Regulatory output is
  `PROPOSED` rules plus official links, never an automated determination.

## 3. Why this is not an extension of `CW-ENV-004`

`CW-ENV-004` is a display capability: one panel, one provider, `PARTIAL`. This feature spans
environmental data, valuation-adjacent economics, report provenance and planning permissions, and it
requires its own tariff engine, dispatch engine and provenance vocabulary. Keeping them separate
prevents a P2 audit stub from silently becoming a multi-phase programme.

## 4. Critical unknowns and research gates

| # | Unknown | Why it blocks | Research gate |
|---|---|---|---|
| R1 | Independent licence verification for every dataset the pack declares | The pack is the only source for the licence claims, and the repo has no machine-enforced gate today | Per-layer `DATA-*` review with licence proof URL and reviewer |
| R2 | PVGIS response for a real Cape Town coordinate, and its stability | The adapter contract is unproven; the API broke twice in three months | Pinned-schema contract test plus a live smoke call |
| R3 | Google Solar API coverage over Cape Town | The existing heuristic exists because coverage is doubtful; if it is absent the panel is decorative | Probe three coordinates |
| R4 | City 2026/27 approved annexure vs published tariff page | Published figures are internally inconsistent at 15% VAT | Owner decision on authoritative artefact |
| R5 | Entitlement implementation status (`FEAT-COMM-001`) | Determines whether the paid sealed report can be gated in S5 | Inspect billing ports and stores |
| R6 | Simulation runtime on the deployed process | 72 cells × multi-year series against a single event loop | Measured benchmark before S3 |

## 5. Promotion gate to Level A

All of the following must hold before this card becomes a 37-section Level A specification:

1. `SRC-064` datasets each carry a `DATA-*` row with a resolved commercial-rights status.
2. The licence gate is live in CI and has been observed failing on an unlicensed dataset.
3. `solarSimulationService` passes NOAA SPA fixtures and the solstice check (plan D-16).
4. The PVGIS golden fixtures exist and reproduce within the stated tolerance (plan D-17).
5. The compute benchmark in R6 has a measured number rather than an estimate.

## 6. Traceability

- Product backlog: `PBI-041`..`PBI-050` (041–045 prerequisites, 046–050 delivery phases)
- Queue: `docs/planning/15-NEXT-WORK-QUEUE.md` — `NEXT`, not `NOW READY`
- Risk register: `RISK-` entries raised with the plan, not by this card
- Specification register: `SPEC-UPDATE-046`
- Architecture decision: `docs/decisions/ADR-0027-solar-storage-architecture.md` (Proposed)
