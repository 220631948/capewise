<!--
============================================================
FILE: docs/ai/gemini-integration.md
PURPOSE:
  Architectural specification and execution layer guide for Gemini model routing,
  Server-Sent Events (SSE) agent streaming, and Express AI proxy integration in CapeWise.

RESPONSIBILITIES:
  - Document the production Express TypeScript proxy & @google/genai integration.
  - Detail Gemini 3.1 Pro thinking mode and Gemini Flash search grounding patterns.
  - Map SSE agent streaming contracts between server.ts and UnifiedIntelligenceRail.
  - Enforce server-only API key security boundaries.

DEPENDENCIES:
  - @google/genai SDK (server-side)
  - Express proxy routes (/api/agent/run, /api/agent/stream, /api/ai/*)
  - React 19 + Vite SPA frontend (UnifiedIntelligenceRail.tsx, geminiService.ts)

DOCUMENTATION FRESHNESS:
  - Last Updated: 2026-09-17
  - Verified against server.ts and src/agent-core/
============================================================
-->

# CapeWise AI Architecture & Gemini Integration Specification

## 1. Executive System Overview

The **CapeWise AI Intelligence Layer** augments multi-tenant enterprise GIS analysis with deep spatial reasoning and generative intelligence. It translates complex City of Cape Town (CoCT) municipal valuation rolls, zoning by-laws (DMS 2015), topological boundary intersections, and comparable sales matrices into actionable urban planning insights.

### Platform Stack Alignment
* **Backend Runtime:** Express (`server.ts`) in TypeScript running on Azure App Service (`https://capewise-fd-dev-api.azurewebsites.net`).
* **Frontend Application:** React 19 + Vite 8 SPA hosted on Firebase Hosting (`https://capewise-fd-dev.web.app`).
* **SDK & Integration:** Official `@google/genai` SDK executed within server-side Express proxy endpoints, protecting API credentials and preventing browser key leaks.
* **Agent Engine:** Pure TypeScript rule-based & LLM-assisted execution engine (`src/agent-core/`) supporting both synchronous REST (`POST /api/agent/run`) and real-time Server-Sent Events (`POST /api/agent/stream`).

---

## 2. Core Gemini Model Routing & Allocation

CapeWise routes spatial and financial queries across Gemini models based on computational complexity, thinking depth, and grounding requirements:

| Model Identity | Model API String | Primary Purpose & Usage | Configuration & Parameters |
| :--- | :--- | :--- | :--- |
| **Gemini 3.1 Pro (High Reasoning)** | `gemini-3.1-pro-preview` | Complex zoning compliance audits, multi-polygon spatial conflict resolution, statutory appeal drafting, and site assembly feasibility reports. | Enforces `thinkingLevel: ThinkingLevel.HIGH` or token budget configuration for regulatory validation. Returns structured JSON schemas. |
| **Gemini 3.5 Flash (Search Grounded)** | `gemini-3.5-flash` | Live web market trends, recent infrastructure announcements, suburb crime/service statistics, and real-time municipal policy checks. | Configured with `tools: [{ googleSearch: {} }]` for dynamic web grounding with chunk citations. |
| **Gemini Flash Light / Fast Router** | `gemini-2.5-flash` / `gemini-flash` | Fast sub-5ms intent parsing, spatial query classification, and dynamic tool parameter extraction in the dual-mode agent planner. | Optimized for ultra-low latency streaming response cycles. |

---

## 3. Strict Backend Execution & Security Boundary

> **CRITICAL SECURITY INVARIANT:** All `@google/genai` API invocations MUST occur exclusively within server-side Express middleware or Azure App Service workers.

### Security Directives
1. **Zero Client Exposure:** `GEMINI_API_KEY` is strictly a server-side environment variable. It is NEVER prefixed with `VITE_` or embedded into client bundles.
2. **Authenticated Proxying:** Client components (`UnifiedIntelligenceRail.tsx`, `GisAgentPanel.tsx`) submit GeoJSON payloads or natural language queries to Express proxy routes (`/api/agent/*` or `/api/ai/*`).
3. **Identity & Tenant Gating:** Server endpoints verify Firebase Bearer ID Tokens (`verifyIdToken`), enforce `tenantId` boundary isolation, and check user role permissions prior to dispatching queries to Gemini.

```
+---------------------------+       HTTPS REST / SSE       +-------------------------------+       @google/genai SDK      +-----------------------+
|  React 19 / Vite Client   |  --------------------------> |    Express API (server.ts)    |  --------------------------> |   Google Gemini API   |
| (UnifiedIntelligenceRail) |  <-------------------------- |  Azure App Service / Node 22  |  <-------------------------- | (3.1 Pro / 3.5 Flash) |
+---------------------------+       JSON / SSE Stream      +-------------------------------+       Direct TLS Gateway     +-----------------------+
```

---

## 4. Agent Architecture & Server-Sent Events (SSE) Streaming

The CapeWise Agent Core (`src/agent-core/`) provides full execution transparency during multi-step spatial workflows.

### SSE Stream Endpoint (`POST /api/agent/stream`)
When the user submits a query (e.g., *"Find all GB1 zoned parcels within 500m of Cafda Village and evaluate flood risk"*), `server.ts` establishes an SSE stream using `text/event-stream`.

#### Stream Event Taxonomy
* `event: plan` — Emits the structured multi-step execution plan generated by the dual-mode planner.
* `event: step_start` — Indicates activation of a specific tool step (e.g., `spatial_buffer`, `cct_parcels`, `spatial_intersection`).
* `event: step_complete` — Transmits tool output, computed GeoJSON features, and Tier-1/Tier-2 evidence items.
* `event: token` — Streams live reasoning tokens and answer text chunks.
* `event: cost` — Transmits incremental execution costs (cents) and remaining session budget.
* `event: done` — Signals completion, final convergence state, and citations.

---

## 5. Implementation Reference (Express Proxy in `server.ts`)

```typescript
// Express server route for search-grounded Gemini query
import { GoogleGenAI } from '@google/genai';

const aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.post('/api/ai/market-context', async (req, res) => {
  try {
    const { suburbName } = req.body;
    if (!suburbName) {
      return res.status(400).json({ error: 'suburbName is required' });
    }

    const response = await aiClient.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: `Provide recent real estate developments, infrastructure investments, and municipal projects in ${suburbName}, Cape Town.`,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
      },
    });

    const sources = response.candidates?.[0]?.groundingMetadata?.groundingChunks?.map(
      (chunk) => chunk.web?.uri
    ).filter(Boolean);

    res.json({
      summary: response.text,
      sources: sources || [],
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Gemini market context failed', details: err.message });
  }
});
```

---

## 6. Local Development & Fallback Architecture

* **Development Mode:** In local development (`npm run dev`), `server.ts` handles `/api/*` routes directly via `tsx server.ts`.
* **Azure App Service Host:** Production SPA builds route `/api/*` requests to `https://capewise-fd-dev-api.azurewebsites.net/` via the browser interceptor in `src/utils/apiConfig.ts`.
* **Graceful Degradation:** If `GEMINI_API_KEY` is unconfigured, the agent core seamlessly falls back to sub-5ms deterministic spatial rule evaluations for standard buffer and intersection operations.
