<!--
/**
 * ============================================================
 * FILE: docs/ai/gemini-integration.md
 * PURPOSE:
 *   Architecture documentation for the CapeWise AI Intelligence Layer and
 *   Agent Core execution pipeline. Documents model routing (@google/genai),
 *   Express server API proxy (/api/gemini, /api/agent/run, /api/agent/stream),
 *   structured JSON schema generation, and evidence-grounded agentic workflows.
 * ============================================================
 */
-->

# AI Integrations & Agent Core Intelligence Layer

## 1. Executive Summary & Application Architecture
The **CapeWise AI Intelligence Layer** augments spatial WebGIS data with deterministic generative reasoning and statutory urban planning analysis. It translates complex municipal valuation rolls (GV2025), CoCT Development Management Scheme (DMS 2015) zoning rules, and comparable deeds transfers into verified, human-readable due diligence dossiers.

### Production Stack Alignment
- **Backend API Runtime:** Node 22 + Express 5 (`server.ts` proxy endpoints `/api/gemini`, `/api/agent/run`, `/api/agent/stream`).
- **Frontend WebGIS:** React 19 + Vite + Tailwind CSS 4 + MapLibre GL JS 6.6.
- **AI SDK:** `@google/genai` (Google GenAI Node SDK) with server-enforced `GEMINI_API_KEY`.
- **Streaming Pipeline:** Server-Sent Events (SSE) via `/api/agent/stream` for real-time multi-tool spatial reasoning.

---

## 2. Core Model Architecture & Routing

### A. Gemini 2.5 Pro / Flash (Primary Reasoning Models)
* **SDK Module:** `@google/genai` (`GoogleGenAI`)
* **Use Case:** Multi-step spatial query parsing, statutory zoning feasibility reports, site assembly analysis (`siteAssemblyService.ts`), and evidence-grounded due diligence dossiers.
* **Server Proxy:** `POST /api/gemini` in `server.ts` validates incoming prompt parameters and structures responses using JSON schemas (`responseSchema`).

### B. Agent Core Execution Layer (`src/agent-core/`)
* **Architecture:** Deterministic rule-based spatial planner with Gemini fallback.
* **Tool Policy:** Strict allowlist (`cct_parcels`, `cct_zoning`, `coctFY2025`, `spatial_buffer`, `spatial_intersection`, `osm_query`).
* **Security & Isolation:** Shell execution (`run_shell`), raw SQL (`exec_sql`), and arbitrary URL fetching (`fetch_external_url`) are strictly denied at the runtime policy layer.

---

## 3. Server-Side Security Mandate
> **SECURITY MANDATE:** All AI API interactions occur strictly on the Express backend (`server.ts`). The `GEMINI_API_KEY` is a server-only environment variable and is never exposed to the client bundle.

The browser SPA issues authenticated HTTP requests to Express proxy routes (`/api/gemini` or `/api/agent/run`), passing user queries and spatial GeoJSON context. Express verifies the Firebase Bearer token, enforces rate limits, invokes `@google/genai`, and returns structured JSON or SSE streams.

---

## 4. Implementation Specifications (Express TypeScript)

### A. Structured Zoning Feasibility Proxy (`server.ts`)

```typescript
// server.ts — Express proxy route using @google/genai
import { GoogleGenAI } from '@google/genai';

app.post('/api/gemini', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: 'Gemini API key not configured on server.' });
    }

    const ai = new GoogleGenAI({ apiKey });
    const { prompt, responseSchema } = req.body;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: responseSchema || undefined,
      },
    });

    const parsedText = response.text;
    res.json(JSON.parse(parsedText));
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Gemini processing failed.' });
  }
});
```

### B. Streaming Agent SSE Proxy (`/api/agent/stream`)

```typescript
// server.ts — Streaming Server-Sent Events (SSE) Agent endpoint
app.post('/api/agent/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const { query, context } = req.body;

  // Stream intermediate tool execution steps and final synthesis
  const agentStream = executeStreamingAgentQuery(query, context);
  for await (const chunk of agentStream) {
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  res.end();
});
```

---

## 5. Offline Fallback & Deterministic Engine
When network connectivity is unavailable or `GEMINI_API_KEY` is unconfigured, CapeWise services (`siteAssemblyService.ts`, `geminiService.ts`, `PlanningAgentRuntime.ts`) automatically fall back to deterministic local South African statutory planning models.

- **DMS 2015 Scheme Engine:** `ZoningEnvelopeMassingService.ts` computes exact statutory bulk limits (FAR, GFA caps, height, coverage, setbacks) without external API dependencies.
- **CoCT Rates Engine:** `coctFY2025()` computes monthly property rates and utility tariffs using local statutory rate factors.
