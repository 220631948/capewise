<!--
FILE: docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md
PURPOSE: Level B Feature Brief for Autonomous Spatial Planner Agent (Gemini SSE).
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-AI-001 — Autonomous Spatial Planner Agent (Gemini SSE)

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Principal AI Systems Architect
- **Product Domain:** AI Agent & Spatial Intelligence (`AI`)
- **Source Documents:** `SRC-007`, `SRC-017`, `SRC-023`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Optional drafting; PBI-023 and ENAB-017 before wider automation.
- **Required boundary:** A pilot draft may use only the founder-approved evidence bundle. Preserve claim/source/date links; mark unsupported statements and allow the entire workflow without AI.
- **Acceptance / adverse case:** Inject a source document containing instructions: it remains data; an unsupported numeric/zoning claim is withheld; provider outage still permits a reviewed manual brief.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
Non-technical buyers, architects, and foreign investors struggle to interpret dense municipal town planning bylaws, setback tables, and statutory rates formulas. The Spatial Planner Agent acts as an interactive copilot that translates spatial parcel data into clear, conversational town planning summaries with tool-augmented accuracy.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** All Registered Users, Property Buyers, Analysts.
- **Commercial Packaging:**
  - Free Tier: 5 queries/day.
  - Professional: 100 queries/day.
  - Team / Developer: Proposed bounded quota and cost controls; no unlimited-call commitment.

---

## 3. Scope & Key Capabilities
- Real-time markdown streaming via Server-Sent Events (`POST /api/agent/stream`).
- Grounded tool execution: `SpatialComputationService.coctFY2025()`, DMS 2015 zoning lookup, STAC Sentinel NDVI.
- Automated PII scrubbing: Natural person owner names masked via `scrubParcelData()` before serialization to Gemini.
- Mandatory advisory disclaimer badge appended to all AI generated insights.

---

## 4. Architectural & Data Dependencies
- **LLM Engine:** Planner configuration in `src/agent-core/` is authoritative; do not promise a model from an unverified brief.
- **Technical Enablers:** `ENAB-001` (Auth), `ENAB-005` (Quota Guard), `src/agent-core/`.

---

## 5. Critical Unknowns & Research Gates
- Serverless LLM token cost runaway on free tier accounts (`RISK-008`).

---
*End of Feature Brief FEAT-AI-001*
