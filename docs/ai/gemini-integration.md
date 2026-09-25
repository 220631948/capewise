# AI Integrations & Intelligence Layer

## 1. Overview
The **AI Intelligence Layer** within the CapeWise platform augments traditional GIS data with deep generative reasoning. It translates complex municipal valuation data, zoning by-laws, and comparable sales matrices into actionable human-readable insights.

The platform utilizes direct integration with `@google/genai` via an Express TypeScript server proxy (`server.ts`) and React frontend components (such as `GisAgentPanel`, `MarketChatPanel`, and `UnifiedIntelligenceRail`).

## 2. Core Model Architecture

### A. Gemini 2.5 / 3.1 Pro (High Reasoning Mode)
*   **Model Strings:** `gemini-2.5-pro` / `models/gemini-3.1-pro-preview`
*   **Use Case:** Highly complex zoning analyses, urban planning compliance reports, structural audits of spatial conflicts, and valuation appeal strategy generation.
*   **Configuration:** Configured with system instructions and JSON structured output schemas for domain-safe spatial reasoning.

### B. Gemini 2.5 Flash (Search Grounded & Fast Streaming)
*   **Model Strings:** `gemini-2.5-flash` / `gemini-2.0-flash`
*   **Use Case:** Rapid property chat, real-time spatial query interpretation, market trend analysis, and interactive GIS agent execution via Server-Sent Events (SSE).
*   **Configuration:** Utilizes `googleSearch` grounding tool for temporal accuracy and real-time news/market context.

## 3. Strict Backend Execution Policy
> **CRITICAL SECURITY MANDATE:** AI API interactions MUST occur purely on the server via Express proxy (`server.ts` or serverless endpoints). The `GEMINI_API_KEY` is loaded in server environment variables and is never exposed to the client bundle.

The Vite/React SPA frontend passes spatial context (e.g., selected parcel attributes, GeoJSON intersection results) to Express backend endpoints (`/api/ai/*`), which construct prompts, inject system instructions, query `@google/genai`, and return structured JSON or SSE streams.

## 4. Implementation Specifications (Node / Express TypeScript)

### A. Express AI Proxy (`server.ts`)

```typescript
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.post('/api/ai/zoning-analysis', async (req, res) => {
  try {
    const { parcel, zoningOverlays } = req.body;
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: `Evaluate feasibility for parcel ${JSON.stringify(parcel)} with overlays ${JSON.stringify(zoningOverlays)}`,
      config: {
        systemInstruction: 'You are CapeWise-AI, an expert Cape Town urban planner...',
        responseMimeType: 'application/json',
      },
    });
    res.json(JSON.parse(response.text));
  } catch (err) {
    res.status(500).json({ error: 'AI processing failed' });
  }
});
```

### B. Frontend Integration (`src/services/geminiService.ts`)

Frontend services call the Express server endpoints or proxy layer securely without holding raw API keys in browser storage.

## 5. Next Actions
*   Maintain model routing and fallback handling in `src/services/geminiService.ts` and Express routes.
*   Ensure all AI endpoints enforce Firebase ID token auth verification (`verifyIdToken`).
