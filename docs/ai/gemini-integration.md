<!--
============================================================
FILE: docs/ai/gemini-integration.md
PURPOSE:
  Canonical specification for the CapeWise Gemini AI integration
  and spatial intelligence streaming architecture.
RESPONSIBILITIES:
  - Document the Node 22 + Express (server.ts) proxy endpoints.
  - Detail the @google/genai TypeScript SDK model routing (gemini-2.5-flash / gemini-2.5-pro).
  - Specify server-side security, rate-limiting, and Bearer token auth.
  - Detail client React 19 / Vite SPA integration and SSE streaming.
============================================================
-->

# CapeWise Gemini AI Spatial Intelligence Architecture

**Last Updated:** 2026-09-22
**Platform Architecture:** Node 22 + Express (`server.ts`) + React 19 + Vite 6
**SDK Target:** `@google/genai` (Canonical TypeScript SDK)

---

## 1. Executive Architecture Overview

The **CapeWise AI Spatial Intelligence Layer** pairs geospatial property records with generative multi-modal reasoning. It translates complex municipal valuation data, statutory zoning by-laws, environmental flood lines, and comparable sales matrices into actionable property insights.

Unlike legacy Python or Next.js proposals, CapeWise executes AI operations exclusively through an **Express.js (`server.ts`) API proxy layer** running in Node 22, serving a **Vite + React 19 Single Page Application (SPA)** frontend.

```
┌─────────────────────────┐          ┌──────────────────────────┐          ┌─────────────────────────┐
│  React 19 / Vite SPA    │  HTTPS   │ Express API (server.ts)  │   HTTPS  │ Google Gemini API       │
│  (Client Browser)       │ ────────>│  - Bearer Token Auth     │ ────────>│ (@google/genai SDK)     │
│  - OmniSearchPalette    │  Bearer  │  - Rate Limiter          │  Secret  │ - gemini-2.5-flash      │
│  - MapRightRail / Agent │  IDToken │  - Spatial Context Inject│  Key     │ - gemini-2.5-pro        │
└─────────────────────────┘          └──────────────────────────┘          └─────────────────────────┘
```

---

## 2. Model Allocation Strategy

| Model Canonical Name | Role & Application Scope | Configuration & Capabilities |
| :--- | :--- | :--- |
| **`gemini-2.5-flash`** | High-throughput spatial queries, OmniSearch AI fallback, instant property summaries, and real-time comparable sales analysis. | Fast responses (<800ms), low cost, structured JSON output via `responseSchema`. |
| **`gemini-2.5-pro`** | Deep regulatory zoning compliance, complex multi-parcel land assembly feasibility, and formal valuation appeal report drafting. | High reasoning budget, multi-turn conversation context, complex spatial constraint evaluation. |

---

## 3. Server Security & API Boundaries

### A. API Key Isolation
The `GEMINI_API_KEY` is loaded purely into Node process environment variables (`process.env.GEMINI_API_KEY`) on Azure App Service or Firebase Cloud Functions.
*   **Rule:** The API key is **NEVER** exposed to client Vite environment variables (`VITE_` prefix forbidden).
*   **Authentication:** All Express endpoints require a valid Firebase ID Token passed in the `Authorization: Bearer <idToken>` header (`verifyIdToken` middleware).

### B. Rate-Limiting & Quota Guards
To prevent AI quota exhaustion and API abuse, AI endpoints in `server.ts` use dedicated `express-rate-limit` middleware:
*   `/api/spatial-analyze`: 30 requests per minute per authenticated user/IP.
*   `/api/chat`: 20 requests per minute per user session.
*   `/api/ai/agent-stream`: 15 streaming connections per minute.

---

## 4. Production API Endpoints (`server.ts`)

### A. Spatial Parcel Analysis (`POST /api/spatial-analyze`)
Receives property spatial context (ERF number, suburb, zoning, extent, valuation, flood hazard tier) and returns structured JSON analysis.

**Server Implementation Snippet:**
```typescript
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.post('/api/spatial-analyze', verifyIdToken, geminiLimiter, async (req, res) => {
  const { erfNumber, suburb, zoningCode, areaSqm, valuationZar, floodTier } = req.body;

  const prompt = `
    Analyze ERF ${erfNumber} in ${suburb}, Cape Town.
    Zoning: ${zoningCode}, Extent: ${areaSqm} sqm, Valuation: R${valuationZar}.
    Flood Risk Tier: ${floodTier}.
    Provide a concise urban planning analysis covering:
    1. Statutory development potential (FAR & height).
    2. Environmental or stormwater constraints.
    3. Investment & valuation risk rating.
  `;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
    config: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  res.json({ analysis: response.text });
});
```

### B. Server-Sent Events (SSE) Agent Streaming (`GET /api/ai/agent-stream`)
Streams real-time GIS agent responses directly to the client's `MapRightRail` or `GisAgentPanel` UI components.

---

## 5. Client Integration Patterns

### React Hook Example (`useSpatialAnalysis`)
```typescript
import { useState } from 'react';
import { auth } from '@/lib/firebase';

export function useSpatialAnalysis() {
  const [loading, setLoading] = useState(false);

  const analyzeParcel = async (parcelData: Record<string, unknown>) => {
    setLoading(true);
    const token = await auth.currentUser?.getIdToken();

    const res = await fetch('/api/spatial-analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(parcelData),
    });

    const data = await res.json();
    setLoading(false);
    return data.analysis;
  };

  return { analyzeParcel, loading };
}
```

---

## 6. Summary of Architectural Alignment
- **Runtime:** Express (`server.ts`) in Node 22 (No FastAPI, No Python, No Next.js).
- **SDK:** Canonical `@google/genai` TypeScript package.
- **Security:** Strict Bearer token auth & server-only key storage.
- **Frontend:** React 19 + Vite 6 SPA with lazy-loaded spatial UI cards.
