<!--
FILE: docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md
PURPOSE: Level B Feature Brief for Autonomous Spatial Planner Agent (Gemini SSE).
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-AI-001 — Autonomous Spatial Planner Agent (Gemini SSE)

## Document Control
- **Status:** `CURRENT` / `PARTIAL` (Active in `/api/agent/stream`; requires token metering & tenant quotas)
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Principal AI Systems Architect
- **Product Domain:** AI Agent & Spatial Intelligence (`AI`)
- **Source Documents:** `SRC-007`, `SRC-017`, `SRC-023`

---

## 1. Value Proposition & Customer Problem
Non-technical buyers, architects, and foreign investors struggle to interpret dense municipal town planning bylaws, setback tables, and statutory rates formulas. The Spatial Planner Agent acts as an interactive copilot that translates spatial parcel data into clear, conversational town planning summaries with tool-augmented accuracy.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** All Registered Users, Property Buyers, Analysts.
- **Commercial Packaging:**
  - Free Tier: 5 queries/day.
  - Professional: 100 queries/day.
  - Team / Developer: Unlimited queries.

---

## 3. Scope & Key Capabilities
- Real-time markdown streaming via Server-Sent Events (`POST /api/agent/stream`).
- Grounded tool execution: `SpatialComputationService.coctFY2025()`, DMS 2015 zoning lookup, STAC Sentinel NDVI.
- Automated PII scrubbing: Natural person owner names masked via `scrubParcelData()` before serialization to Gemini.
- Mandatory advisory disclaimer badge appended to all AI generated insights.

---

## 4. Architectural & Data Dependencies
- **LLM Engine:** Google Gemini Flash (`gemini-2.5-flash` / `gemini-3.5-flash`).
- **Technical Enablers:** `ENAB-001` (Auth), `ENAB-005` (Quota Guard), `src/agent-core/`.

---

## 5. Critical Unknowns & Research Gates
- Serverless LLM token cost runaway on free tier accounts (`RISK-008`).

---
*End of Feature Brief FEAT-AI-001*
