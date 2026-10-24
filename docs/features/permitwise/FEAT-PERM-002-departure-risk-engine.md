<!--
FILE: docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md
PURPOSE: Expanded feature brief with source/legal/readiness gates for Planning Departure Risk Scoring Engine & Statutory Blocker Gates.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-PERM-002 — Planning Departure Risk Scoring Engine & Statutory Blocker Gates

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (Core Risk Management Anchor)
- **Spec Level:** LEVEL B (expanded brief; Level A promotion blocked on complete contracts and evidence)
- **Owner:** Risk Modeling Specialist / Lead Town Planning Engineer
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-034` (Risk Engine), DMS 2015 Section 42
- **Related ADRs:** `docs/decisions/ADR-0022-regulatory-change-and-report-validity.md`, `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Later PermitWise; RES-021/022 and scoring decision unresolved.
- **Required boundary:** Separate mathematical departure deltas from predicted approval risk and blocker disposition. Opportunity scores increase with opportunity; risk scores increase with risk. No empirical probability is asserted without validation.
- **Acceptance / adverse case:** A potential blocker cannot map to LOW risk through a score cap; zero/unknown baseline produces undefined delta with explanation; an overlay intersection prompts review rather than automatic statutory prohibition.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary

Separate mathematical departure deltas from predicted approval risk and blocker disposition. Opportunity scores increase with opportunity; risk scores increase with risk. No empirical probability is asserted without validation.

Later PermitWise; RES-021/022 and scoring decision unresolved. Current code is scenario support or partial plumbing, not official planning approval, legal clearance or validated approval probability. Timing/financial targets in inherited seed material are unvalidated hypotheses.

---

## 2. Customer Problem

Developers and planners need reproducible proposed-versus-baseline deltas with clear missing inputs and potential constraints. Approval probabilities, fee ranges, application timelines and the proportion of developments requiring departures are unverified market/legal hypotheses, not established facts. Overlay membership alone does not determine a prohibition or outcome.

---

## 3. Target Users & Personas
- **Acquisition Directors & Developers:** Quantifying approval timeline risk and departure likelihood before making unconditioned binding land offers.
- **Consulting Town Planners:** Establishing initial departure schedules and public participation risk matrices for client proposals.
- **Commercial Lenders & Underwriters:** Assessing development approval risk before issuing mezzanine or construction financing.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I test an aggressive development proposal (e.g. 5 storeys in a 3-storey zone), I want to see the exact percentage departure requested across height, bulk, and setbacks, so that I can quantify the variance.
- **JTBD 2:** When a candidate parcel has a fatal statutory impediment (e.g. inside a provincial floodline corridor or heritage conservation zone), I want an immediate unambiguous warning that caps the feasibility score, so that my team does not spend capital on unbuildable sites.
- **JTBD 3:** When I present an acquisition proposal, I want an explainable departure risk scorecard citing specific DMS 2015 sections and required application pathways.

---

## 5. Detailed Functional Requirements

### 5.1 Potential constraint disposition

FR-PERM-002.1/002.2 are narrowed: record a potential constraint, its source/date/geometry/accuracy, applicable legal text and review disposition separately from any numeric score. Caller-supplied flags stay unverified. Heritage grade, coastal/flood/road intersection alone does not establish non-relaxable prohibition. Missing evidence is REQUIRES REVIEW. Withdraw the contradictory rule that caps a risk score at 25 then labels 0–25 LOW risk; ADR-0025 remains Proposed and must resolve scoring semantics before release.

### 5.2 Mathematical deltas

FR-PERM-002.3/002.4 retain proposed inputs and reproducible relative change `(proposed - baseline) / baseline * 100` only where the baseline is positive, valid and source-qualified. Unknown/zero baseline gives undefined with reason, not infinity/zero. For setbacks show direction (reduction) as well as magnitude. No default SR1 limits; no parking delta without use-specific applicable row and verified PT area.

### 5.3 Scoring and application interpretation

FR-PERM-002.5/002.6/002.7 are conditional proposals: weights, tiers, calibration, missing-data treatment and blocker override require explicit acceptance, distinct opportunity-high/risk-high directions and local validation. Do not output empirical likelihood, tribunal forecast, consent/neighbor-notification requirement or approval-month range from an arithmetic delta. Qualified review and current source citations determine any application guidance.

---

## 6. Technical Architecture & Data Contracts

Observed route `POST /api/permitwise/parcels/:sg26/departure-eval` is authenticated after the scoped PBI-036 remediation. Historical `departure-risk` route/interface is a target proposal, not the mounted API. Current caller-supplied blocker/default-rule behavior is PARTIAL; a future contract needs source-qualified baselines, original/caller provenance, nullable deltas with reason, separate potential-constraint disposition and explicitly unvalidated scoring. Schema/route changes require their own approved plan.

---

## 7. Acceptance Criteria (Definition of Done)

1. Given a caller-reported/overlay potential constraint, show unverified/requires-review independently of score; never LOW risk because a numeric cap was applied.
2. Given positive fixture baseline 10m and proposed 15m, arithmetic delta is 50%, labelled scenario; no legal applicability or section citation is inferred.
3. Given missing/zero baseline, unsupported zone or absent applicable parking row, return explicit unavailable/undefined rather than fallback rights.
4. Wrong/missing auth and cross-tenant access fail under the relevant mounted contract; source truth remains a separate gate.
5. No application approval probability, mandatory neighbor consent or fixed approval window appears without reviewed source-specific authority. Scoring/threshold decisions remain unapproved.

---
