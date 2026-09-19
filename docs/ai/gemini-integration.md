<!--
============================================================
FILE: docs/ai/gemini-integration.md
PURPOSE:
  Technical documentation for AI integrations, Gemini model architecture,
  server-side Express proxy execution, and SSE agent streaming in CapeWise.

RESPONSIBILITIES:
  - Document Gemini model routing strategies (3.1 Pro High Thinking vs 3.5 Flash Search Grounding).
  - Define server-side proxy security boundary (`server.ts` & `@google/genai` SDK).
  - Explain Server-Sent Events (SSE) live streaming to UnifiedIntelligenceRail.

ARCHITECTURE ROLE:
  Strategic AI architecture reference consumed by developers and AI agents.

KEY ELEMENTS:
  - Model Selection Matrix (`gemini-2.5-flash`, `gemini-3.1-pro-preview`)
  - Express proxy endpoints (`/api/ai/*`, `/api/agent/stream`)
  - Grounding and Structured Schema JSON contracts

DEPENDENCIES:
  - Express.js (`server.ts`)
  - `@google/genai` SDK

DATA FLOW:
  Input: Spatial feature payloads, NL prompt queries from React UI.
  Output: Structured JSON feasibility reports, grounded synthesis, SSE streaming tokens.

CHANGE NOTES:
  - Updated from legacy FastAPI/Next.js claims to reflect Node 22 + Express + Vite + React runtime.

AI AGENT NOTES:
  - Never expose `GEMINI_API_KEY` on the frontend or Vite bundle.
  - All Gemini calls must originate from server routes (`server.ts` or agent-core engine).
============================================================
-->

# AI Integrations & Intelligence Layer Architecture

## 1. Overview
The **AI Intelligence Layer** within the CapeWise platform augments traditional WebGIS spatial data with deep generative reasoning and real-time municipal research. It translates complex municipal valuation rolls, zoning scheme parameters, and comparable sales matrices into actionable, human-readable property intelligence.

The platform utilizes the official **Gemini `@google/genai` TypeScript SDK** hosted on a Node 22 + Express runtime (`server.ts`), proxied securely to the React 19 + Vite frontend.

---

## 2. Model Routing & Cognitive Loads

### A. Gemini 3.1 Pro Preview (High Thinking Mode)
*   **Model String:** `gemini-3.1-pro-preview` / `gemini-2.5-pro`
*   **Use Case:** Multi-polygon zoning overlays, complex floor-factor (FAR) regulatory calculations, development yield modeling, and structural risk assessments.
*   **Configuration:** Enforces `thinkingBudget` reasoning depth and structured JSON output schema validation for deterministic parsing.

### B. Gemini 3.5 Flash / 2.5 Flash (Search Grounding & Fast Execution)
*   **Model String:** `gemini-2.5-flash`
*   **Use Case:** Live web data synthesis, real-time market news extraction, rapid municipal policy verification, and fast multi-criteria agent execution loops.
*   **Configuration:** Utilizes `googleSearch` grounding tool integration to guarantee temporal accuracy against fluctuating interest rates or zoning amendments.

---

## 3. Strict Server-Side Execution Boundary

> **SECURITY MANDATE:** API key interaction with Google GenAI MUST occur strictly on the server (`server.ts` or Express route handlers). The `GEMINI_API_KEY` is kept in server environment variables and MUST NEVER be exposed to Vite browser bundles or client-side JavaScript.

### Request Flow Protocol
1. **Client Request:** React UI (`src/pages/app/MapPage.tsx` or `UnifiedIntelligenceRail.tsx`) initiates a POST request to `/api/ai/zoning-report` or `/api/agent/stream`.
2. **Server Handshake & Auth:** Express middleware verifies the Firebase Bearer ID token (`verifyIdToken`) and checks tenant boundary permissions.
3. **SDK Invocation:** Server invokes `@google/genai` `GoogleGenAI` client using `process.env.GEMINI_API_KEY`.
4. **Response Delivery:** Result is validated against structured JSON schemas or streamed to the client via Server-Sent Events (SSE).

---

## 4. Implementation Patterns (Express / TypeScript)

### A. High Reasoning Spatial Report (`server.ts`)

```typescript
import { GoogleGenAI, Type } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function generateZoningFeasibilityReport(parcelData: object, zoningRules: object) {
  const systemInstruction = `
    You are CapeWise-AI, a Principal GIS Architect and Urban Planner for the City of Cape Town.
    Analyze the ERF property record against municipal zoning overlay schemes.
    Evaluate maximum permissible bulk yield (Floor Factor), setback restrictions, and statutory compliance risks.
  `;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-pro',
    contents: `Analyze parcel feasibility:\nParcel: ${JSON.stringify(parcelData)}\nRules: ${JSON.stringify(zoningRules)}`,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          feasibilityScore: { type: Type.INTEGER },
          regulatoryRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
          maxBulkSquareMeters: { type: Type.NUMBER },
          executiveSummary: { type: Type.STRING }
        },
        required: ['feasibilityScore', 'regulatoryRisks', 'executiveSummary']
      }
    }
  });

  return JSON.parse(response.text ?? '{}');
}
```

### B. Agent Execution & Live SSE Streaming (`/api/agent/stream`)

The platform's rule-based and hybrid agent loops stream real-time reasoning steps, tool invocation events, and evidence citations directly to the UI using SSE (`text/event-stream`).

```typescript
app.post('/api/agent/stream', verifyAuthToken, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const { query, viewportBBox } = req.body;
  const engine = createEngine({ fetch, now: Date.now, newId: crypto.randomUUID });

  // Stream execution events
  await engine.runStream(query, { bbox: viewportBBox }, (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  res.write('data: [DONE]\n\n');
  res.end();
});
```

---

## 5. Offline & Development Strategy

When `GEMINI_API_KEY` is not present in local development environments:
* Express AI endpoints gracefully fallback to deterministic rule-based engines (e.g., `src/agent-core/planner.ts` and `SpatialComputationService.ts`).
* Zero network failures occur; mock structured responses are returned with warning metadata attached.
