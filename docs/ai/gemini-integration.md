<!--
============================================================
FILE: docs/ai/gemini-integration.md
PURPOSE:
  Authoritative Gemini/AI integration contract for CapeWise: SDK,
  model tiers with verified call sites, /api/gemini action protocol,
  Firebase AI Logic path, PII guard, quota handling, prompt system.

CANONICAL-FOR: AI integration

SUPERSEDES:
  The pre-2026-10-02 FastAPI/Next.js/Ollama version of this file,
  which described a stack that never existed in this repository.
  Archived verbatim at ../engineering/archive/2026-10-02-instruction-refactor/gemini-integration.fastapi-stack.pre-refactor.md

LAST-VERIFIED: 2026-12-17

CHANGE NOTES:
  - 2026-12-17 (BL-01): corrected a false claim and a real gap. The text said the
    `scrubLlmPayload` middleware "is mounted on the route" — it never was, and it
    only ever scrubbed a `res.locals.body` carrier, so it could not touch `req.body`.
    The middleware is deleted; the in-handler `scrubObject(payload)` call is the sole
    enforcement point and is now present on the live `/api/gemini` route in
    `server.ts` (it was missing there and present only in the unwired extracted
    handler). Free-text `payload.prompt` is now length-bounded (<=8000) like
    `payload.message` (<=4000). Details: docs/engineering/SECURITY_AND_GIT_GATES.md
    "Verified findings summary".
  - 2026-10-02: Replaced non-authoritative FastAPI-stack content
    (the doc agents were warned away from in GEMINI.md §5). Absorbed
    GEMINI.md §1-6 as corrected, file:line-verified content. GEMINI.md
    itself becomes a thin adapter pointing here.
============================================================
-->

# CapeWise Urban Property Intelligence — Gemini / AI Integration Contract

Actual repository stack (verified 2026-10-02): **Express `server.ts` + React/Vite SPA**.
No FastAPI, no Python backend, no Next.js app, no Ollama exist in this repo; any claim
elsewhere that AI runs through those is stale or wrong.

---

## 1. SDK Implementation Mandates

*   **Canonical SDK:** the modern `@google/genai` TypeScript SDK. `server.ts` lazy-imports
    it per request (`await import("@google/genai")`, `server.ts:1298`);
    `functions/src/gisAgent.ts` uses the same package. Do **not** add new usages of the
    deprecated `@google/generative-ai` package or legacy REST endpoints.
*   **Removal debt (re-verified 2026-10-02):** `@google/generative-ai@^0.24.1` is still
    declared in root `package.json:32` and `functions/package.json:12` with **zero imports**
    anywhere in `src/`, `server.ts`, or `functions/src/`. Unused, but not yet removed —
    tech debt, not completed. *Check before removal:* grep all imports of
    `@google/generative-ai` first; only remove once the grep returns empty.
*   **Dual-AI paths (both are live and intentional):**
    1.  **Server proxy (key-protected):** `POST /api/gemini` (`server.ts:1273`, `requireAuth()`)
        and `POST /api/spatial-analyze` (`server.ts:1769`). `GEMINI_API_KEY` stays server-side.
    2.  **Firebase AI Logic (client path):** `firebase/ai` `GoogleAIBackend` via
        `src/lib/firebaseAi.ts` — PATH A: on-device Gemini Nano preferred
        (`prefer_on_device`) with cloud fallback; PATH B: the `/api/gemini` proxy is preserved.
        Env flags in `.env.example:50-53`:
        `VITE_FIREBASE_AI_PROVIDER="Gemini Developer API"`,
        `VITE_FIREBASE_AI_INITIALIZATION_MODE="prefer_on_device"`,
        `VITE_FIREBASE_AI_DEFAULT_MODEL="gemini-2.5-flash"`.
    **Never delete the proxy path** — `src/services/geminiService.ts` and other callers
    depend on it.
*   **Server-side key rule:** direct Gemini interactions with `GEMINI_API_KEY` **MUST** stay
    inside full-stack route endpoints (`server.ts` `/api/gemini`, `/api/spatial-analyze`);
    never prefix the key with `VITE_` or expose it to client viewports. Verify the variable
    on module load and instantiate the client lazily per invocation to prevent cold-start
    container crashes.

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

## 2. Model Tiers and Verified Call Sites

All model strings below were re-verified against `server.ts` on 2026-10-02. Cite the line,
not vibes, when claiming a model is in use.

1.  **`gemini-2.5-flash` (Default / Performance Tier):**
    *   Default model for chat/insights when the client sends no `payload.model`
        (`server.ts:1333`); used by `/api/spatial-analyze` for viewport synthesis
        (`server.ts:1845`). On the client path it is the Firebase AI Logic default
        (`src/lib/firebaseAi.ts`; `gemini-2.5-flash-lite` is the lite alternate).
    *   Recommended for: real-time geocoding extraction, address parsing, metadata
        tokenization, streaming comparable-sales commentary.
2.  **`gemini-3-flash-preview` (Query-parsing Tier):**
    *   `parseQuery` action — NL-to-JSON spatial-filter parsing (`server.ts:1310`).
    *   Agent-core Dual-Mode Hybrid Planner (Decision D17) DAG formulation
        (`server.ts:1663`, `server.ts:1735`; plan under `src/agent-core/planner/`).
    *   Prefer this over `2.5-flash` for NL-to-JSON parsing and agent plan DAGs.
3.  **`gemini-3.5-flash` (Search-Grounded Tier):**
    *   chat/insights when `enableSearch` is set — Google Search grounding via
        `config.tools = [{ googleSearch: {} }]` (`server.ts:1336-1337`).
4.  **`gemini-3.1-pro-preview` (High-Thinking Tier):**
    *   Invoked for high-reasoning requests at `server.ts:1341-1342` with
        `thinkingConfig: { thinkingBudgetTokens: 1024, thinkingLevel: "HIGH" }` and
        `maxOutputTokens` **omitted** (`server.ts:1344`).
    *   Recommended for: ultra-complex spatial feasibility, multi-parcel statutory density
        optimization, intricate planning risk matrices.
5.  **`gemini-2.5-pro` (DOCUMENTED TIER ONLY — no call site):**
    *   As of 2026-10-02 **no `server.ts` call site references it** (verified by grep; the
        server uses `3.1-pro-preview` for thinking). Do **not** claim production use without
        new file:line evidence. Documented fit: deep comparative municipality reports,
        zoning conflict analysis, multi-criteria feasibility reviews.

Note: `gemini-flash-lite` / `gemini-flash` without a version prefix are not valid model
strings in this repo.

---

## 3. Action Protocol (`POST /api/gemini`)

Client and server share a single endpoint and an `action` field (`server.ts:1273`):

| Action | Purpose | Server site |
| :--- | :--- | :--- |
| `parseQuery` | NL → filter JSON | `server.ts:1308` |
| `chat` | Market chat text | `server.ts:1328` |
| `insights` | Parcel insight text | `server.ts:1328` |
| `areaSummary` | Evidence-pack area synthesis | `server.ts:1278`, `server.ts:1354` |

*   Unknown actions must return **400** (`server.ts:1740`). Add new actions **in lockstep on
    both sides** (client dispatcher in `src/services/geminiService.ts` and the server switch).
*   The route is auth-gated (`requireAuth()`); spatial payloads follow the EPSG:4326
    `[lng, lat]` interchange invariant (AGENTS.md → "GIS & Projection Mandates").
    **Server-side PII scrub:** the handler calls `scrubObject(payload)` before any value reaches
    the Gemini SDK (VQ-001). That in-handler call is the **sole** enforcement point and it runs
    for every action, including the public `parseQuery`. `src/server/middleware/llmPayloadScrubber.ts`
    now exports only the scrubber (`scrubObject` + `SCRUB_KEYS`); it is a helper module, not a
    middleware, and nothing is mounted from it. A new LLM-bound route must call `scrubObject()`
    itself — there is no middleware to rely on.

---

## 4. PII Guard, Missing-Key Behavior, Quota Handling

*   **PII scrub mandate:** always run `geminiService.scrubParcelData`
    (`src/services/geminiService.ts:99`; strips owner name/type/category/id) before **any**
    parcel payload reaches the proxy or the Firebase AI path. **Never send raw owner fields
    to an LLM.** This applies to chat, insights, areaSummary, and any new action. In addition,
    the `/api/gemini` handler runs `scrubObject(payload)` server-side before the Gemini SDK
    (VQ-001), so a direct API call cannot bypass the scrub. If that scrub throws, the request
    is rejected (500) rather than forwarded.
    **Known limitation:** `SCRUB_KEYS` is a denylist and the client/server field lists
    diverge (4 fields client vs 10 server). Free-text fields (`payload.prompt`, `userPrompt`)
    cannot be denylist-scrubbed at all; they are bounded by length caps instead. A shared
    allowlist serialiser is tracked, not yet shipped.
*   **Missing `GEMINI_API_KEY`:** the proxy returns **HTTP 200** with `{ fallback: true }`
    (`server.ts:1277-1296`) — not an error, not a crash — so the client deterministic
    fallback engine engages (`areaSummary` returns a template-derived packet there).
    Do not treat `fallback: true` as a failure to retry.
*   **Quota / unavailability:** `429` (quota) and `503` (model overloaded) are surfaced with
    `isQuotaExceeded` / `isUnavailable` flags (`server.ts:1743-1763`). The parser treats them
    as silent/null; chat surfaces a user-facing retry-later warning. **Never retry in a hot
    loop.**

## 5. System Instructions and Prompt Schemas

*   **Market-chat / parcel-insight default** (verified in `src/services/geminiService.ts`):

```typescript
const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";
```

    The `AI-generated insight` label on AI estimates is **mandatory**, not optional styling.

*   **Spatial-analysis variant** (verified in `server.ts` `/api/spatial-analyze`): a South
    African Spatial Analyst system instruction (ERF/DMS/base-zone vocabulary) with
    **advisory-only boundaries** — never emit "Approved", "Compliant", "Safe to proceed",
    "No permit required", "Legally allowed", "Guaranteed". Keep new spatial prompts in
    lockstep; outputs must state missing-data checks (zoning certificate, CCT portal).

*   **Capewise-GPT amenity variant** (walkability / property-intelligence summarization):

```typescript
const systemInstruction = `
You are Capewise-GPT, an elite South African GIS urban specialist and property valuation analyst.
Analyze property surroundings only within the strict boundaries of the verified neighborhood data provided. 
Expose municipal property insights clearly, using local South African rand (ZAR) symbols and regional planning vocabulary 
(e.g., Erf numbers, suburbs, zoning codes, rates, and services slabs). Avoid vague generalizations.
`;
```

*   **JSON discipline:** always use `responseSchema` + `responseMimeType: "application/json"`
    when converting unstructured reports into machine-readable records:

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

## 6. Troubleshooting

*   **Initialization errors:** ensure `process.env.GEMINI_API_KEY` is non-empty inside the
    proxy route (`server.ts:1275`).
*   **Latency:** prefer `gemini-2.5-flash` / `gemini-2.5-flash-lite` — lowest TTFT.
*   **`403` from the proxy:** missing keys, rate limits, or the `/api/proxy` allowlist — this
    repo uses the Gemini Developer API, **not Vertex AI**; Vertex permissions don't apply.
*   **Agent streaming / planner work:** see AGENTS.md §12–§13 (agent-core contracts,
    Decision D17). This document owns the Gemini wiring, not the loop.

## 7. Verification Protocol (replaces the old freshness log)

*   Every dated claim in this document needs **file:line evidence** re-checked at verification
    time. Do not copy a model string or line number forward without grepping it.
*   Re-verification procedure: `grep -n "gemini-" server.ts`, check `package.json` /
    `functions/package.json` dependency lines, confirm `.env.example` flags, then update
    `LAST-VERIFIED` in the header.
*   **Known gaps (as of 2026-10-02):**
    1.  `gemini-2.5-pro` — documented tier only, no call site; do not represent it as live.
    2.  `@google/generative-ai@^0.24.1` — declared-but-unimported removal debt
        (`package.json:32`, `functions/package.json:12`).
    3.  `VITE_FIREBASE_AI_*` trio — present in `.env.example:50-53` but absent from the
        README environment table.
*   Historical note: the pre-refactor version of this file described FastAPI/Ollama and was
    flagged as a trap doc (old GEMINI.md §5); it is preserved unmodified in the archive.
