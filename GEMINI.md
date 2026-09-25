# CapeWise Urban Property Intelligence — Gemini AI Integration Guide (`GEMINI.md`)

This guide outlines developer directives and design patterns for implementing Generative AI capabilities on the CapeWise platform.

---

## 1. SDK Implementation Mandates

*   **Official SDK usage:**
    *   Canonical server SDK is the modern `@google/genai` TypeScript SDK (`server.ts` lazy-imports it per request; `functions/src/gisAgent.ts` uses the same package). Do **not** add new usages of the deprecated `@google/generative-ai` package or legacy REST endpoints.
    *   *Removal debt (verified 2026-09-04):* `@google/generative-ai@^0.24.1` is still listed in root `package.json` and `functions/package.json`. No source file under `src/` or `server.ts` imports it directly (verified by search), but the dependency is not yet removed — treat removal as tech debt, not as completed.
    *   *Dual-AI client path:* user-facing features may also use the Firebase AI Logic SDK (`firebase/ai`, `GoogleAIBackend`) via `src/lib/firebaseAi.ts` (PATH A: on-device Gemini Nano preferred with cloud fallback; PATH B: existing `/api/gemini` proxy preserved). `VITE_FIREBASE_AI_PROVIDER="Gemini Developer API"`, `VITE_FIREBASE_AI_INITIALIZATION_MODE="prefer_on_device"`, `VITE_FIREBASE_AI_DEFAULT_MODEL="gemini-2.5-flash"` (see `.env.example`). Never delete the proxy path — `src/services/geminiService.ts` and other callers depend on it.
    *   *Server-Side Proxy Requirement:* To protect credentials, direct Gemini API interactions with `GEMINI_API_KEY` **MUST** exist within full-stack route endpoints (e.g. `server.ts` or `/api/gemini/*` proxies). Never prefix API keys with `VITE_` or expose them to client viewports.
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

Choose the appropriate model tier based on the computational profile of the task.
Model strings below are the ones actually invoked in `server.ts` / `src/lib/firebaseAi.ts` (verified 2026-09-04):

1.  **`gemini-2.5-flash` (Default/Performance Tier):**
    *   *Recommended for:* Real-time geocoding extraction, street address parsing, metadata tokenization, and streaming comparable-sales commentary.
    *   *Verified usage:* default for `/api/spatial-analyze` and the Firebase AI Logic path (`firebaseAi.ts` default; `gemini-2.5-flash-lite` is the lite alternate).
2.  **`gemini-3-flash-preview` (Query-parsing Tier):**
    *   *Verified usage:* `server.ts` `parseQuery` action (natural-language spatial-filter parsing) and `src/agent-core/planner/` Dual-Mode Hybrid Planner (Decision D17) for dynamic JSON DAG execution plan formulation. Prefer this over `2.5-flash` for NL-to-JSON filter parsing and agent plan DAG generation.
3.  **`gemini-3.5-flash` (Search-Grounded Tier):**
    *   *Verified usage:* `server.ts` chat/insights with `enableSearch` (Google Search grounding via `tools: [{ googleSearch: {} }]`).
4.  **`gemini-2.5-pro` (Reasoning Tier, documented option):**
    *   *Recommended for:* Deep comparative municipality reports, municipal evaluation zoning conflict analysis, multi-criteria spatial feasibility reviews, and structured structural audits of multi-polygon boundaries.
    *   *Status:* documented tier; no `server.ts` call site references it as of 2026-09-04 (server uses `3.1-pro-preview` for thinking). Verify before claiming production use.
5.  **`gemini-3.1-pro-preview` (High Thinking Tier):**
    *   *Recommended for:* Ultra-complex spatial feasibility queries, multi-parcel statutory density optimization, and intricate urban planning risk matrices.
    *   *Configuration*: When invoking `gemini-3.1-pro-preview`, set `thinkingLevel` to `ThinkingLevel.HIGH` in the generation config (omit `maxOutputTokens`). `server.ts` uses `thinkingConfig: { thinkingBudgetTokens: 1024, thinkingLevel: "HIGH" }`.

---

## 3. Recommended Prompt Schemas & System Messages

### Market-chat / parcel-insight default (verified in `src/services/geminiService.ts`)

```typescript
const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";
```

Use this terse factual instruction for market chat and parcel insights. AI estimates must always carry the `AI-generated insight` label.

### Spatial-analysis variant (verified in `server.ts` `/api/spatial-analyze`)

For viewport-grounded spatial synthesis, the server uses a South African Spatial Analyst
system instruction (ERF/DMS/base-zone vocabulary, advisory-only boundaries — never emit
"Approved", "Compliant", "Safe to proceed", "No permit required", "Legally allowed",
"Guaranteed"). Keep new spatial prompts in lockstep with that server instruction.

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

## 4. Action Protocol, PII Guard & Quota Handling (verified in `server.ts` + `geminiService.ts`)

*   **Action protocol:** client and server share an `action` field on `POST /api/gemini` — `parseQuery` (NL-to-filter JSON), `chat`, `insights`. Add new actions in lockstep on both sides; the server returns `400` for unknown actions.
*   **PII scrub mandate:** always run `geminiService.scrubParcelData` (strips owner name/type/category/id) before any parcel payload reaches the proxy or the Firebase AI path. Never send raw owner fields to an LLM.
*   **Missing-key behavior:** without `GEMINI_API_KEY` the proxy returns HTTP 200 with `{ fallback: true }` (not an error) so the client deterministic fallback engine engages. Do not treat `fallback: true` as a crash.
*   **Quota/unavailability:** `429` (quota) and `503` (model overloaded) are surfaced with `isQuotaExceeded` / `isUnavailable` flags; the parser treats them as silent/null, chat surfaces a user-facing retry-later warning. Never retry in a hot loop.
*   **Advisory boundaries:** spatial outputs are advisory only and must state missing-data checks (zoning certificate, CCT portal confirmation). See the server spatial system instruction; do not weaken it in client prompts.

---

## 5. Troubleshooting Gemini Integrations
*   **Initialization Errors**: If `@google/genai` throws initialization errors, ensure `process.env.GEMINI_API_KEY` is not empty inside the proxy route (`server.ts`).
*   **Latency**: If Gemini responses are slow, check network throttling in the proxy route and ensure `gemini-2.5-flash` or `gemini-2.5-flash-lite` is selected, as they offer the lowest TTFT (Time-To-First-Token). (`gemini-flash-lite` / `gemini-flash` without a version prefix are not valid model strings in this repo.)
*   **Permissions**: This repo uses the Gemini Developer API (`GEMINI_API_KEY`), not Vertex AI — proxy `403`s come from missing keys, rate limits, or the `/api/proxy` allowlist, not Cloud Console Vertex permissions.
*   **Non-authoritative doc:** `docs/ai/gemini-integration.md` describes a FastAPI/Python + Next.js + Ollama stack that does not exist in this repo (actual: Express `server.ts` + React/Vite). Do not follow its implementation specs; it is retained for reference only.

---

## 6. Documentation Freshness

*   **Last Verified:** `2026-09-20` — GA4 consent flow (`src/services/analytics/**`, AGENTS.md §15) and agent-harness docs (AGENTS.md/CLAUDE.md/GEMINI.md/copilot-instructions + §8 MCP/skills reference); no changes to §1–§5 (Gemini/AI) domains.
*   **No-Overlap Note (2026-09-20):** GA4 consent analytics are client-side gtag only — no coupling with Gemini/AI services; nothing in §1–§5 changes.
*   **Verification Scope:** `package.json`, `functions/package.json`, `server.ts` (`/api/gemini`, `/api/spatial-analyze`), `src/services/geminiService.ts`, `src/lib/firebaseAi.ts`, `functions/src/gisAgent.ts`, `.env.example`, `.github/workflows/ci.yml`.
*   **Repository State:** Dual-AI (proxy + Firebase AI Logic); server models `gemini-3-flash-preview` / `gemini-3.5-flash` / `gemini-2.5-flash` / `gemini-3.1-pro-preview`; client default `gemini-2.5-flash` (+lite alternate).
*   **Known Documentation Gaps:** `gemini-2.5-pro` has no `server.ts` call site (documented tier only); `docs/ai/gemini-integration.md` is non-authoritative (FastAPI/Next.js/Ollama).

---

## 7. Interactive Task Grilling & Git Branching Invariants

*   **Tiered Interactive Task Grilling (`/grill-me`) Protocol**:
    - For all tasks involving architectural decisions, multi-file refactors, features, schema changes, or git operations, the agent MUST initialize an explicit interactive interview step before modifying code.
    - Break down the task into a Markdown checklist and present clear strategic options (Option A vs Option B).
    - Call `ask_question` to pause and obtain user confirmation before executing file edits or side-effect commands.
    - Purely diagnostic reads or trivial single-line syntax fixes may proceed directly.
*   **Trunk Protection Invariant (Zero Direct Commits to `main`)**:
    - Never work or commit directly on `main` (or `master`).
    - Always create a dedicated, short-lived branch (`feat/<name>`, `fix/<name>`, `chore/<name>`).
    - Rebase the feature branch against the latest trunk: `git fetch origin && git rebase origin/main`.
    - Fast-forward or merge cleanly into `main`, then push.
*   **Pre-Push CI & Security Validation**:
    - Pre-commit secret scan: Ensure zero passwords, API keys, private tokens, or credentials exist in the diff.
    - Run `npx eslint --quiet "src/"` and `npx tsc --noEmit` before merging or pushing.
    - Trigger and verify GitHub Actions workflows (`CI & Security Checks`, CodeQL) via `gh` CLI.

---

## 8. MCP Tools & Skills Usage (Agent Extensions)

*   **Load-Skill-Before-Acting Rule:** when a task matches a skill's description, load the skill via the skill tool before acting (design, code, CLI, or research work); do not skip when a matching skill exists.
*   **Curated skills (partial, repo-relevant):** `frontend-design`, `ui-ux-pro-max`, `maplibre-vector-tiles`, `gdal-geojson-processing` / `gdal-pipeline`, `spatial-analysis`, `postgis-spatial-sql` / `postgis-optimizer`, `firebase-basics` / `firebase-firestore` / `firebase-security-rules-architect` / `firebase-hosting-basics` / `firebase-auth-basics`, `drizzle-orm`, `nodejs-backend-patterns` / `nodejs-best-practices` / `nodejs-express-server`, `accessibility` / `frontend-a11y`, `seo`, `react-patterns` / `react-performance`, `tailwind-css-patterns` / `tailwind-v4-shadcn`, `typescript-advanced-types`, `git-workflow-and-versioning` / `git-pushing`, `verification-before-completion`, `deployment-patterns`, `security-analysis` / `security-review`.
*   **Extension layers:** Skills, Plugins, and Connectors are THREE separate surfaces (`https://claude.ai/directory/skills`, `/plugins`, `/connectors`); never blend them into one list. Plugin-provided MCP servers run ALONGSIDE manually configured servers; track MCP by provenance.
*   **Inbound MCP server reference (configured):**
    *   `context7` — current library/framework docs (`resolve-library-id` → `query-docs`, ≤3 calls/question; scoped, single-concept queries).
    *   `chrome-devtools` — real-browser testing/debugging (snapshots, console/network inspection, Lighthouse).
    *   `github` — issues/PRs/releases/code search; `gh` CLI for workflow/check verification; pending-review workflow for line comments.
    *   `firecrawl` — web search/scrape/map/research agents; `developer` / `research` / `pdf` / `github` categories.
    *   `engraphis` — durable memory: proactive recall at session start, remember durable facts, start/end sessions for multi-step tasks.
    *   `supermemory` — persistent memory search/store (`search` / `add` / `list` with user|project scope).
    *   `cloudflare` — Cloudflare docs + API execution (`cloudflare_docs`, `cloudflare_search`, `cloudflare_execute`).
    *   `terraform` — registry lookups (resource argument details, module search, provider guides).
    *   `supabase` — Postgres projects/migrations/edge functions; `apply_migration` touches remote — explicit consent only.
    *   `postgres` / `sqlite` — read-only verification queries; destructive DDL requires explicit consent.
    *   `sentry` — issue/event search; Seer root-cause analysis (`analyze_issue_with_seer`); issue updates only when requested.
    *   `sonarqube` — quality gates, issues, hotspots, measures.
    *   `playwright` — browser automation; prefer a11y snapshots over screenshots for actions.
    *   `desktop-commander` — local file/terminal/process work; REPL processes (`python3 -i` / `node -i`) for local file analysis.
    *   `browser-use` — direct CDP browser control for automation/scraping/testing.
    *   Web search/fetch — `brave-search`, `exa`, `websearch`, `webfetch`, `fetch` (current events/general research; library docs go to context7 / cloudflare docs first).
*   **Tool discipline:** skills before tools; Read/Grep/Glob for reads, Edit/Write for writes; REPL processes for local data analysis; docs tools before web search for library/vendor questions; engraphis for durable facts only; AGENTS.md §16 wins on any conflict.

