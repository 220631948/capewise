# AI Integrations & Intelligence Layer

## 1. Overview
The **AI Intelligence Layer** within the CapeWise platform augments traditional GIS data with deep generative reasoning. It translates complex municipal valuation data, zoning by-laws, and comparable sales matrices into actionable human-readable insights. 

The integration relies on the **Gemini @google/genai SDK** via the Express (`server.ts`) TypeScript backend proxy, utilizing advanced models tailored to distinct cognitive loads and domain workflows.

## 2. Core Model Architecture

### A. Gemini 3.1 Pro (High Thinking Mode)
*   **Model String:** `models/gemini-3.1-pro-preview`
*   **Use Case:** Highly complex zoning analyses, urban planning compliance reports, and intricate structural audits of multi-polygon spatial conflicts.
*   **Configuration:** `thinkingLevel` set to `ThinkingLevel.HIGH` to ensure maximum reasoning depth for regulatory and financial queries. *No `maxOutputTokens` restriction.*

### B. Gemini 3.5 Flash (Search Grounded)
*   **Model String:** `models/gemini-3.5-flash`
*   **Use Case:** Rapid extraction, live web data synthesis, up-to-date market trends, and real-time municipal policy verification.
*   **Configuration:** Enforced use of the `googleSearch` tool integration to guarantee temporal accuracy (preventing hallucinations on fluctuating interest rates or zoning law amendments).

## 3. Strict Backend Execution Policy
> **CRITICAL SECURITY MANDATE:** AI API interactions MUST occur purely on the server in `server.ts` (Express Node.js / TypeScript). The `GEMINI_API_KEY` must never be exposed to the browser bundle (`VITE_` or `NEXT_PUBLIC_` prefixes are strictly forbidden).

The React 19 + Vite SPA client passes a spatial payload (e.g., a GeoJSON intersection result or site assembly parameters) to the Express backend (`POST /api/gemini` or `POST /api/agent/stream`), which verifies Firebase ID tokens, constructs system instructions, queries `@google/genai`, and returns validated JSON or Server-Sent Events (SSE) streams to the client.

## 4. Implementation Specifications (Express / TypeScript)

### A. High Reasoning Prompting (`@google/genai`)

For deep regulatory compliance checks and site assembly feasibility reports, Express uses `@google/genai`:

```typescript
// server.ts / src/services/geminiService.ts
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function generateZoningFeasibilityReport(parcelData: object, zoningCode: string) {
  const systemInstruction = `
    You are CapeWise AI, a Principal GIS Architect and Urban Planner for the City of Cape Town.
    Analyze the provided ERF property data against statutory CoCT Development Management Scheme (DMS) 2015 zoning rights.
  `;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-pro',
    contents: JSON.stringify({ parcelData, zoningCode }),
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
    },
  });

  return JSON.parse(response.text);
}
```

### B. Search Grounding & Agent Streaming

For interactive spatial intelligence and chat agent workflows, Express endpoints stream Server-Sent Events (SSE) back to `GisAgentPanel.tsx`:

```typescript
// POST /api/agent/stream
app.post('/api/agent/stream', verifyIdToken, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  // Stream reasoning steps, tool calls, and spatial findings
});
```

## 5. Offline & Deterministic Fallback Strategy
In adherence to the **offline-resilient** architecture, when `GEMINI_API_KEY` is not present or upstream network calls fail, services (e.g., `siteAssemblyService.ts`, `CommunityMappingService.ts`) execute deterministic local heuristics conforming strictly to the City of Cape Town Municipal Planning By-Law (2015/2019) and SARS Section 13quad guidelines.
