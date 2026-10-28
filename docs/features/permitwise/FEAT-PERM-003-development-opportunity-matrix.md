<!--
FILE: docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md
PURPOSE: Expanded feature brief with source/legal/readiness gates for Development Potential & Multi-Parcel Assembly Feasibility Engine.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-28: Added the local implementation/evidence qualification; no statutory requirement or ADR approval changed.
-->

# FEAT-PERM-003 — Development Opportunity Matrix & Assembly Feasibility Engine

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (Core Feasibility & Value Optimization Anchor)
- **Spec Level:** LEVEL B (expanded brief; Level A promotion blocked on complete contracts and evidence)
- **Owner:** Financial GIS Architect / Lead Data Scientist
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-035` (Opportunity Engine), DMS 2015
- **Related ADRs:** `docs/decisions/ADR-0019-property-identity-and-cadastral-lineage.md`, `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`

---

## Portfolio disposition — 2026-10-15

- **Recovery qualification (2026-10-28):** The local scenario path does not establish
  authoritative cadastre or blocker evidence. The `proposedLandUseClass` branch can return
  parking quotas without verified PT-area evidence, contrary to acceptance criterion 2.
  The later §5.3 claim of ratification and full authority is disputed; the cited ADR remains
  Proposed. PBI-028 remains **PARTIAL/BLOCKED**, not approved for statutory use.
- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** PBI-028 scenario-only PARTIAL/BLOCKED; no full acceptance.
- **Required boundary:** Use-specific DMS Table 13 and verified PT-area/use evidence are required for parking numbers; generic PT1 half/PT2 zero claims are withdrawn. Missing infrastructure/slope/synergy inputs remain unknown.
- **Acceptance / adverse case:** Unsupported zone or missing area is rejected; caller-supplied inputs stay USER_SUPPLIED_UNVERIFIED; absent parking evidence returns null; inconsistent ADR/spec weights prevent statutory/commercial release.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary

Use-specific DMS Table 13 and verified PT-area/use evidence are required for parking numbers; generic PT1 half/PT2 zero claims are withdrawn. Missing infrastructure/slope/synergy inputs remain unknown.

PBI-028 scenario-only PARTIAL/BLOCKED; no full acceptance. Current code is scenario support or partial plumbing, not official planning approval, legal clearance or validated approval probability. Timing/financial targets in inherited seed material are unvalidated hypotheses.

---

## 2. Customer Problem

Developers need transparent scenario capacity estimates and a trustworthy distinction between source-backed rights and user assumptions. Transit areas, land use, overlays, site constraints and services can affect evaluation, but generic PT1 half/PT2 zero parking or automatic consolidated rights are not justified. Infrastructure/cost/yield evidence is unavailable until supplied and verified.

---

## 3. Target Users & Personas
- **Real Estate Developers & Land Buyers:** Identifying underutilized parcels with high redevelopment potential (e.g. single-storey cottage in a 15m GB zone).
- **Property Assemblers & Land Syndicators:** Modeling bulk consolidation yields across multiple adjacent erven.
- **Investment Analysts & REIT Underwriters:** Benchmarking property acquisition yield against location intelligence metrics.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I inspect a parcel, I want to see its maximum legal building envelope (maximum footprint sqm, maximum gross floor area sqm, maximum permissible storeys), so that I can estimate its total development capacity.
- **JTBD 2:** When I select two or more adjacent erven on the map, I want to simulate an Erf Consolidation, so that I can see the total unified bulk yield with internal common boundary setbacks eliminated.
- **JTBD 3:** When I explore an urban node, I want to filter for parcels with high "Zoning Headroom" (where existing built floor space is substantially lower than permissible statutory bulk).

---

## 5. Detailed Functional Requirements

### 5.1 Scenario envelope and parking

FR-PERM-003.1 retains area × coverage and area × floor-factor arithmetic only for valid positive area and an explicitly supported rule-table zone; source identity/date/applicability and exceptions are required before a rights claim. PBI-028 rejects absent/invalid area and unsupported zones, and labels caller input USER_SUPPLIED_UNVERIFIED. Scenario output is not gross leasable area or an approved storey count.

FR-PERM-003.2 generic parking relief is withdrawn. MPBL item 137 / DMS Table 13 requires the applicable land-use row and verified PT-area designation. Until available, parking bay requirements and relief factors remain null with explanation; a CBD location alone does not prove PT2 or zero bays.

### 5.2 Multi-parcel scope and identity

FR-PERM-003.3–003.5 belong to PBI-030/031 with SPAT-001, not historical PBI-033 (which owns cryptographic feasibility sealing). Union/contiguity/topology can model a scenario; they cannot approve cadastral consolidation, legally eliminate setbacks, merge distinct zones or establish servitude clearance. Do not count area overlaps twice; retain per-parcel evidence.

### 5.3 Explainable opportunity score

FR-PERM-003.6 ratified via SPEC-UPDATE-041. The ADR-0025 MCDA weights (Zoning Headroom 30%, Infrastructure Servicing Capacity 25%, Transit-Oriented Development PT1/PT2 Relief 20%, Topography/Slope Buildability 15%, Surrounding Land Use Synergy 10%) are formally locked and ratified, superseding the historical 35/25/20/10/10 seed draft. The backlog priority score is reconciled to the verified 12-factor sum of 45/60. Every evaluation response exposes an explicit `dimensionProvenance` map tagging each factor as `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'` with missing-data limitations. Tier 1 fatal blockers cap the score at $\le 25/100$ and set `STATUTORILY_BLOCKED` under authoritative cadastre and `POTENTIAL_BLOCKER_REQUIRES_REVIEW` under caller scenarios. Conditional gates apply advisory deductions and compliance citations. PBI-028 scoring weight conflict is resolved.

---

## 6. Technical Architecture & Data Contracts

Observed `POST /api/permitwise/parcels/:sg26/opportunity-eval` is authenticated and rate-limited; `OpportunityScoringService.ts` handles a single supported scenario with caller inputs. Historical `/api/permitwise/opportunity/evaluate` multi-parcel interface is not the mounted contract. Current output carries USER_SUPPLIED_UNVERIFIED and limitations, with null parking counts absent use-specific evidence. Proposed authoritative/assembly contract requires a separately approved plan, source provenance, tenant access, source-date/coverage and scoring reconciliation.

---

## 7. Acceptance Criteria (Definition of Done)

1. Positive valid area/supported zone produce reproducible scenario arithmetic; unsupported zone/absent or invalid area fail rather than inherit SR1.
2. Caller PT1/PT2 does not create verified area membership or parking quota: bay count/relief factor remain null pending applicable evidence.
3. Potential blocker flags remain unverified review prompts, independent of favorable score.
4. Missing infrastructure/slope/synergy sources are disclosed, never presented as surveyed serviceability or parcel facts.
5. Multi-parcel legal consolidation/yield and ADR/spec weight acceptance are not claimed complete. Performance must be measured on representative inputs before a latency promise.

---
