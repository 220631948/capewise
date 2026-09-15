# AI Integrations & Intelligence Layer

## 1. Overview
The **AI Intelligence Layer** within the CapeWise platform augments traditional GIS data with deep generative reasoning and rule-based spatial agent execution. It translates complex municipal valuation data, zoning by-laws, comparable sales matrices, and multi-criteria spatial overlays into actionable human-readable insights.

In the current production architecture, AI execution and streaming are natively hosted within the Express API server on Azure App Service using the official **`@google/genai` SDK**, with frontend consumption handled by React 19 / Vite 8 components.

## 2. Core Architecture & Server-Side Security

> **CRITICAL SECURITY MANDATE:** All AI API interactions occur purely on the Express server side (`server.ts` / `src/agent-core/`). The `GEMINI_API_KEY` is kept private in server environment variables and is NEVER exposed to the Vite browser bundle.

*   **API Gateway & Proxy Endpoints:** Express exposes `/api/gemini/generate`, `/api/agent/run`, `/api/agent/stream`, and MCP endpoints.
*   **Browser Interception:** The SPA browser client issues queries via server endpoints using the `src/utils/apiConfig.ts` interceptor and `src/services/geminiService.ts`.
*   **Dual-Mode Hybrid Planner:** Sub-5ms deterministic slot/regex planner for standard spatial queries, with `gemini-2.5-flash` / `gemini-2.5-pro` structured JSON DAG planning for complex multi-criteria workflows.

## 3. Gemini SDK Integration Model

The Express backend utilizes the official `@google/genai` SDK (`GoogleGenAI` class) to interface with Gemini models:

```typescript
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
```

### Supported Models & Roles
*   **`gemini-2.5-flash`**: Default high-speed reasoning model for real-time chat, market insights, and standard agent DAG planning.
*   **`gemini-2.5-pro`**: In-depth analytical model for complex urban planning compliance, zoning appeals, and detailed statutory property reports.

## 4. Real-time SSE Agent Execution
Spatial Agent execution streams plan steps, tool execution events, cost increments, and reasoning tokens in real time over Server-Sent Events (`POST /api/agent/stream`) directly to the **Unified Intelligence Rail** (`src/components/agent/UnifiedIntelligenceRail.tsx`).

## 5. Pure TypeScript Agent Core & Local Execution
In addition to Gemini models, the platform runs a pure TypeScript rule-based spatial reasoning engine under `src/agent-core/` (POC 6).
*   **Zero Framework Dependencies:** Runs in Node (Express) or CLI environment (`scripts/poc6-demo.ts`).
*   **Tiered Evidence Pipeline:** Merges local Turf.js spatial computations (Tier 0), City of Cape Town ArcGIS FeatureServer queries (Tier 1), and OpenStreetMap / Overpass / Nominatim integrations (Tier 1).

## 6. Document History
*   **Updated:** 2026-09-15
*   **Status:** Reflects production Express + React 19 + `@google/genai` on Azure App Service architecture. Replaced legacy FastAPI / Next.js / Ollama draft.
