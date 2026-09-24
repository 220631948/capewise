/**
 * ============================================================
 * FILE: docs/ai/gemini-integration.md
 * PURPOSE:
 *   System architecture and API specification for AI intelligence integration
 *   in CapeWise (Gemini 2.5 / 3.0 Pro & Flash models via Express proxy).
 *
 * RESPONSIBILITIES:
 *   - Detail the Express TypeScript proxy backend (`server.ts`) security model.
 *   - Document Gemini model selection, SSE streaming (`POST /api/agent/stream`),
 *     and search grounding implementations.
 *   - Provide code examples for server-side `@google/genai` SDK usage.
 * ============================================================
 */

# CapeWise AI Intelligence Layer & Gemini Integration

## 1. Executive Summary

The CapeWise AI Intelligence Layer provides urban property intelligence, statutory zoning evaluation, valuation roll appeal analysis, and automated spatial planning insights.

The platform executes all AI model requests through a secure **Express TypeScript API Gateway (`server.ts`)** deployed on Azure App Service, consuming Google's official **`@google/genai` SDK** (`^2.23.0`).

---

## 2. Core Architecture & Security Boundary

> **CRITICAL SECURITY INVARIANT:**
> The `GEMINI_API_KEY` is maintained strictly as a server-side environment variable. It is NEVER exposed to the Vite client SPA bundle. All browser AI requests pass through authenticated Express endpoints (`/api/ai/*` and `/api/agent/*`).

```
┌───────────────────────────┐      Firebase Bearer ID Token      ┌────────────────────────────────┐
│                           │ ─────────────────────────────────> │                                │
│   React / Vite Client     │                                    │   Express Proxy (`server.ts`)  │
│   (Unified Intelligence   │ <───────────────────────────────── │   Azure App Service Runtime    │
│    Rail / GisAgentPanel)  │    Server-Sent Events / JSON      │                                │
└───────────────────────────┘                                    └───────────────┬────────────────┘
                                                                                 │
                                                                                 │ Server-Side
                                                                                 │ GEMINI_API_KEY
                                                                                 ▼
                                                                  ┌──────────────────────────────┐
                                                                  │  Google Gemini API Gateway   │
                                                                  │  (`gemini-2.5-flash`, etc.)  │
                                                                  └──────────────────────────────┘
```

---

## 3. Gemini Model Routing Strategy

CapeWise routes requests across Gemini models depending on latency requirements, reasoning complexity, and grounding needs:

| Model ID | Target Workflow | Capabilities & Configuration |
| :--- | :--- | :--- |
| **`gemini-2.5-flash`** | High-frequency spatial planning, quick chat summaries, zoning lookups | Low latency (<500ms), search grounding (`googleSearch` tool), cost-efficient. |
| **`gemini-2.5-pro`** | Deep valuation appeal reasoning, complex site assembly yield modeling | High reasoning depth (`thinkingBudget`), structured JSON schema outputs. |
| **`gemini-3-flash-preview`** | Agent Core execution loop DAG planner fallback | Complex multi-criteria spatial reasoning, JSON tool calling plan generation. |

---

## 4. Implementation Specifications

### A. Express Server AI Endpoint (`server.ts`)

```typescript
import { GoogleGenAI } from '@google/genai';
import express from 'express';

const router = express.Router();
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Express endpoint for structured zoning feasibility analysis
router.post('/api/ai/zoning-analysis', async (req, res) => {
  try {
    const { erfNumber, zoningCode, extentM2, coordinates } = req.body;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Perform urban planning feasibility analysis for ERF ${erfNumber} in Cape Town. Zoning: ${zoningCode}, Extent: ${extentM2} m², Coordinates: [${coordinates.join(', ')}].`,
      config: {
        systemInstruction: 'You are CapeWise-AI, a Senior Urban Planner specializing in City of Cape Town Development Management Scheme (DMS) regulations.',
        temperature: 0.2,
      },
    });

    res.json({ success: true, text: response.text });
  } catch (error) {
    res.status(500).json({ error: 'AI generation failed', details: (error as Error).message });
  }
});
```

### B. Live SSE Agent Execution Streaming (`/api/agent/stream`)

The Agent Core streams step-by-step reasoning tokens, spatial tool execution events, and final evidence citations directly to the `UnifiedIntelligenceRail.tsx` frontend component via Server-Sent Events (SSE):

```typescript
router.post('/api/agent/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const { query, context } = req.body;
  const engine = createEngine({ fetch, now: Date.now, newId: () => crypto.randomUUID() });

  res.write(`data: ${JSON.stringify({ type: 'init', status: 'Planning spatial steps...' })}\n\n`);

  const result = await engine.run(query, context);

  for (const step of result.steps) {
    res.write(`data: ${JSON.stringify({ type: 'step', step })}\n\n`);
  }

  res.write(`data: ${JSON.stringify({ type: 'complete', answer: result.answer, evidence: result.evidence })}\n\n`);
  res.end();
});
```

---

## 5. Environment & Local Development Configuration

Define `GEMINI_API_KEY` in `.env` (gitignored). Example configuration in `.env.example`:

```env
# Server-side Gemini AI Key (NEVER prefix with VITE_)
GEMINI_API_KEY=AIzaSy...

# API Proxy Base URL (Client-Side)
VITE_API_BASE_URL=http://localhost:3001
```
