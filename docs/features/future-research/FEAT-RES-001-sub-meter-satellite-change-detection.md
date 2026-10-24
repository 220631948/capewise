<!--
FILE: docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md
PURPOSE: Level C Idea & Research Card for Sub-Meter Satellite Change Detection.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Research Card)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-RES-001 — Sub-Meter Satellite Change Detection

## Document Control
- **Status:** `RESEARCH_REQUIRED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P4` | **Spec Level:** LEVEL C (Idea / Research Card)
- **Owner:** Principal Research Scientist / Geospatial Strategist
- **Product Domain:** Future Frontier & Advanced Research (`RES`)
- **Source Documents:** `SRC-026`, `SRC-027`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `research-only`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** DEFER; enterprise demand and licensed imagery first.
- **Required boundary:** Change detection identifies possible visual change, not unauthorized construction or insurance invalidity. Record ground-truth labels, resolution, cloud cover, acquisition dates and license.
- **Acceptance / adverse case:** Evaluate false positives and missed changes on a held-out local sample; clouds/shadows return insufficient evidence; no legal violation is inferred from image differences alone.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Problem Hypothesis
Municipal planning authorities and property insurers cannot detect unauthorized building alterations, informal roof expansions, or illegal tree felling on large rural and coastal plots without manual physical inspection. Automated computer vision running over periodic sub-meter commercial satellite imagery (Planet / Maxar 30cm–50cm) could identify footprint changes automatically.

---

## 2. Potential Business Value
- **Enterprise / Municipal Contracts:** High-value monitoring subscriptions for municipal building inspectors and estate management associations (HOAs).
- **Automated Underwriting:** Detects unapproved structures that invalidate building insurance policies.

---

## 3. Critical Unknowns & Research Gates
- **Prohibitive Imagery Licensing Cost:** Sub-meter commercial satellite tasking costs upwards of $15–$25 per km², making widespread monitoring commercially unfeasible without enterprise pre-commitments (`RES-009`).
- **False Positive Rates:** Cloud shadows, seasonal vegetation growth, and temporary gazebos trigger high false-alarm rates in standard change detection algorithms.

---

## 4. Exit Criteria Before Promotion to Level B
- Commercial agreement providing sub-meter imagery over Cape Town at < $1.50 per km².
- Proof of concept demonstrating < 5% false positive rate across 100 historical construction sites.

---
*End of Idea Card FEAT-RES-001*
