/**
 * ============================================================
 * FILE: docs/ai/gemini-integration.md
 * PURPOSE:
 *   Architecture specification for CapeWise / GeoVerity AI integrations,
 *   Gemini model routing, and agent core execution layer.
 *
 * RESPONSIBILITIES:
 *   - Document Gemini API integration patterns via Express server host.
 *   - Detail model selection strategy (Flash, Pro, thinking/grounding).
 *   - Define agent-core deterministic planner & SSE streaming architecture.
 *
 * ARCHITECTURE ROLE:
 *   AI Architecture Specification & System Design Reference.
 * ============================================================
 */

# CapeWise AI Integrations & Spatial Intelligence Architecture

## 1. Overview
The **AI Intelligence Layer** within CapeWise / GeoVerity augments traditional webGIS layers with generative reasoning, automated spatial data extraction, and multi-step agent execution. It translates municipal valuation rolls, zoning by-laws (DMS 2015), and spatial buffer intersections into structured evidence and spatial insights.

The platform executes all AI models and agent workflows on the **Express API backend** (running on Azure App Service in production, with dev server run via `npm run dev` / `tsx server.ts`).

---

## 2. Core Model Architecture & Routing Strategy

AI interactions utilize the `@google/genai` SDK on the backend:

### A. Gemini 2.5 / 3.0 Flash (Fast Reasoning & Search Grounding)
* **Model Strings:** `gemini-2.5-flash`, `gemini-3.0-flash`
* **Use Case:** High-frequency spatial query parsing, market sentiment synthesis, and search-grounded suburb intelligence.
* **Configuration:** Enforced JSON schema outputs and optional `googleSearch` grounding tools for temporal policy verification.

### B. Gemini 3.0 Pro & High Thinking Mode
* **Model Strings:** `gemini-3.0-pro`
* **Use Case:** Complex statutory zoning compliance checks, multi-parcel site assembly feasibility audits, and complex regulatory risk extraction.
* **Configuration:** Higher reasoning budget with structured JSON output schemas.

---

## 3. Strict Server-Side Execution & Security Policy

> **CRITICAL SECURITY MANDATE:** All AI API calls and `GEMINI_API_KEY` handling MUST take place exclusively inside the Express backend process (`server.ts` / `src/agent-core/`). The `GEMINI_API_KEY` is NEVER exposed to client browser bundles (`VITE_` prefix is strictly forbidden for AI credentials).

Clients interact with the AI layer through authenticated Express routes using Firebase ID Bearer Tokens (`Authorization: Bearer <token>`):
* `POST /api/gemini/chat`: General spatial AI assistance & parcel reasoning.
* `POST /api/agent/run`: Multi-step agent execution for spatial tool chains.
* `POST /api/agent/stream`: Server-Sent Events (SSE) live streaming for real-time agent execution trace.

---

## 4. Pure TypeScript Agent Engine (`src/agent-core/`)

CapeWise incorporates a rule-based spatial agent engine constructed in pure TypeScript:

* **Stateless Construction:** `createEngine({ fetch, now, newId, parcelLookup? })`
* **Execution Loop:** Up to 8 steps (`MAX_STEPS = 8`). Executes tool calls against CoCT ArcGIS REST services (`cct_parcels`, `cct_valuations`), OpenStreetMap Overpass (`osm_query`), Nominatim (`osm_geocoder`), and local Turf.js spatial operators (`spatial_buffer`, `spatial_intersection`).
* **Data Provenance Tiers:**
  * **Tier 0:** Computed locally (Turf buffer/intersection, `source: 'computed'`).
  * **Tier 1:** Open data / Municipal API (`source: 'cct-open-data'`, `source: 'osm'`).
  * **Tier 2:** Analytical intelligence.

---

## 5. Live Streaming API Contract (`POST /api/agent/stream`)

When client components like `UnifiedIntelligenceRail.tsx` trigger agent execution, SSE streams live step ticks to the browser:

```json
event: step
data: {"step":1,"toolName":"spatial_buffer","status":"running","content":"Computing 250m buffer around Erf 1029..."}

event: complete
data: {"converged":true,"answer":"Buffer analysis complete. 3 intersecting parcels found.","costs":{"totalCent":1.5}}
```

---

## 6. Development & Verification Commands

* **Run Express dev server with AI routes:** `npm run dev`
* **Run Agent Core Smoke Test:** `npx tsx scripts/poc6-demo.ts`
* **Run Regression Test Suite:** `npx tsx src/services/planning/capewise-quality.regression.test.ts`
