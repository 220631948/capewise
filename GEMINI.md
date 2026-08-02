# CapeWise Urban Property Intelligence — Gemini AI Integration Guide (`GEMINI.md`)

This guide outlines developer directives and design patterns for implementing Generative AI capabilities on the CapeWise platform.

---

## 1. SDK Implementation Mandates

*   **Official SDK usage Only:**
    *   Initialize and interact with Gemini models using exclusively the modern `@google/genai` TypeScript SDK. Do **not** use deprecated packages like `@google/generative-ai` or legacy REST endpoints.
    *   *Server-Side Proxy Requirement:* To protect credentials, Gemini API interactions **MUST** exist within full-stack route endpoints (e.g. `server.ts` or `/api/gemini/*` proxies). Never prefix API keys with `VITE_` or expose them to client viewports.
    *   *Lazy Initialization:* Always verify the availability of the `GEMINI_API_KEY` environment variable on module load and only instantiate the client dynamically when invoked to prevent cold-start container crashes.

```typescript
import { GoogleGenAI } from "@google/genai";

let aiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not defined in the container environment.");
    }
    aiClient = new GoogleGenAI({ apiKey });
  }
  return aiClient;
}
```

---

## 2. Model Selection Guidelines

Choose the appropriate model tier based on the computational profile of the task:

1.  **`gemini-2.5-flash` (Default/Performance Tier):**
    *   *Recommended for:* Real-time geocoding extraction, street address parsing, metadata tokenization, and streaming comparable-sales commentary.
2.  **`gemini-2.5-pro` (Reasoning Tier):**
    *   *Recommended for:* Deep comparative municipality reports, municipal evaluation zoning conflict analysis, multi-criteria spatial feasibility reviews, and structured structural audits of multi-polygon boundaries.
3.  **`gemini-3.1-pro-preview` (High Thinking Tier):**
    *   *Recommended for:* Ultra-complex spatial feasibility queries, multi-parcel statutory density optimization, and intricate urban planning risk matrices.
    *   *Configuration*: When invoking `gemini-3.1-pro-preview`, set `thinkingLevel` to `ThinkingLevel.HIGH` in the generation config (omit `maxOutputTokens`).

---

## 3. Recommended Prompt Schemas & System Messages

### Spatial Amenity Walkability Summarization

When prompting Gemini to generate natural-language walkability or property intelligence analyses, style input context utilizing structured structural markers:

```typescript
const systemInstruction = `
You are Capewise-GPT, an elite South African GIS urban specialist and property valuation analyst.
Analyze property surroundings only within the strict boundaries of the verified neighborhood data provided. 
Expose municipal property insights clearly, using local South African rand (ZAR) symbols and regional planning vocabulary 
(e.g., Erf numbers, suburbs, zoning codes, rates, and services slabs). Avoid vague generalizations.
`;
```

### JSON Schema Guarantees

Always invoke the `responseSchema` and `responseMimeType: "application/json"` parameters to ensure typing consistency when converting unstructured regional reports into machine-readable database records:

```typescript
const responseSchema = {
  type: "OBJECT",
  properties: {
    suitabilityScore: { type: "INTEGER", description: "Zoning suitability rank from 0-100" },
    keyOpportunities: { 
      type: "ARRAY", 
      items: { type: "STRING" }, 
      description: "Development opportunities under local scheme rules" 
    },
    regulatoryZoningRisk: { type: "STRING", description: "Potential density or layout compliance warnings" }
  },
  required: ["suitabilityScore", "keyOpportunities", "regulatoryZoningRisk"]
};
```

---

## 5. Troubleshooting Gemini Integrations
*   **Initialization Errors**: If `@google/genai` throws initialization errors, ensure `process.env.GEMINI_API_KEY` is not empty inside the proxy route (`server.ts`).
*   **Latency**: If Gemini responses are slow, check network throttling in the proxy route and ensure the `gemini-flash-lite` or `gemini-flash` models are selected, as they offer the lowest TTFT (Time-To-First-Token).
*   **Permissions**: If proxy routes fail with 403s, ensure the environment-level project has the required Vertex AI API permissions enabled within the Cloud Console.
