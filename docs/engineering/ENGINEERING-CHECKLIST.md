<!--
FILE: docs/engineering/ENGINEERING-CHECKLIST.md
PURPOSE: The single canonical home for engineering checklists (performance, databases,
  frontend, CDN, caching, pagination, security, GIS, review red flags, error handling,
  observability, dependencies, UX reliability, and deployment gates) tuned to this stack.
LAST-VERIFIED: 2026-10-27 (§N local gate block corrected: the `test:security` entry named a script that does not exist; replaced with the real suites, and `npm run gates` noted as the aggregate)
CHANGE NOTES:
  - 2026-10-02: expanded to 14 domain baselines (A–N) with stack-tuned rules, strict NO N+1,
    caching decision matrix, 10 UX reliability states, and anti-cult guardrails on every section
-->

# Engineering Checklist

AGENTS.md §9 (Engineering baselines) points here. This is the **ONLY** checklist home — adapters and rule files must link to a section below, never restate items. Every section ends with an explicit anti-cult note: when **NOT** to apply it.

---

## A. API & Server Performance (Express 5)

- [ ] **Bound every payload:** Explicitly select fields, cap result counts, and paginate.
- [ ] **CoCT FeatureServer compliance:** Respect `resultRecordCount` (≤200) and the `pageFull`/continuation pattern; never assume a single upstream request returns all records.
- [ ] **Upstream timeouts:** Enforce strict abort timeouts on **EVERY** upstream network fetch (CoCT ArcGIS REST, Overpass OSM, Nominatim, Gemini LLM).
- [ ] **Request deduplication:** Deduplicate concurrent geocoding and parcel lookups within the same request lifecycle (and via the client-side spatial cache — see Section E).
- [ ] **Measured hotspots only:** Cache only empirically measured hotspots; unmeasured caching introduces subtle latency and staleness defects.
- [ ] **Immutable asset caching:** Serve static assets and map vector tiles with immutable filenames and long-term `Cache-Control` (already configured for `/assets/*` in `firebase.json`).
- [ ] **Conditional range requests:** Support ETag and conditional HTTP Range requests (`Range` + `If-Range`) for large vector tile and PMTiles/COG chunk reads.

> [!NOTE]
> **Anti-Cult Guardrail (API Performance):** Do NOT introduce distributed caching (e.g. Redis), CDN reverse-proxy microservices, or custom streaming engines for one-off admin endpoints, local scripts, or cold diagnostic paths.

---

## B. Database Engineering (PostgreSQL via Drizzle & Firestore)

- [ ] **Connection pooling:** Drizzle must access the database exclusively via the connection pool initialized from `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, and `SQL_PASSWORD`; never spawn ad-hoc database connections outside the pool.
- [ ] **Index before query:** Inspect existing indexes before adding new ones; every new index must have an explicit query pattern justification.
- [ ] **Spatial GiST indexing:** All PostgreSQL geometry/geography columns must carry GiST indexes to optimize spatial containment and bounding box predicates (`ST_Intersects`, `ST_DWithin`).
- [ ] **Strict NO N+1 rule:** Prohibit looping round-trips to the database or external FeatureServers; batch parcel lookups using array parameters or composite `IN` clauses.
- [ ] **Mandatory query limits:** Bounded result sets on every query; `LIMIT` is an architectural correctness property, not an optional optimization.
- [ ] **Minimal transaction lifecycles:** Keep database transaction scope minimal; **NEVER execute external network I/O inside a transaction block**.
- [ ] **Never `SELECT *` on spatial tables:** Geometry binary blobs dominate memory and payload size; explicitly select required scalar columns and use `ST_AsGeoJSON` with coordinate precision reduction where geometries are required.
- [ ] **Query plan profiling:** Analyze query plans (`EXPLAIN ANALYZE`) only when profiling a genuinely slow query — never as a ritual check.

> [!NOTE]
> **Anti-Cult Guardrail (Database):** Do NOT add indexes without evidence of slow table scans, and do not wrap simple single-row reads in heavy multi-table transactions.

---

## C. Frontend Performance (React 19, Vite, MapLibre GL)

- [ ] **Route-level lazy loading:** Maintain the existing pattern of route-level code splitting using `React.lazy()` and `Suspense`; new view routes must follow this convention.
- [ ] **MapLibre layer hygiene:** Always mount raster tile layers underneath vector overlay definitions; avoid relative `beforeId` positioning during rapid tile-state resets; gate high-density parcel layers to zoom levels ≥ 14.
- [ ] **Profile-driven memoization:** Employ `useMemo`, `useCallback`, and `React.memo` only when profiling provides concrete evidence of an expensive, avoidable re-render.
- [ ] **Bundle size discipline:** Analyze bundle output with Vite visualizers only when a regression is suspected — avoid premature manual chunk fragmentation.
- [ ] **Geospatial & search debouncing:** Debounce spatial search and geocoding inputs (≥300ms); maintain the viewport persistence debounce target (≥2000ms per AGENTS.md §4).
- [ ] **Instant-feedback controls:** **NEVER debounce immediate feedback interactions** (drawing tools, canvas panning, map zoom, or boundary sliders).
- [ ] **Zero layout shift:** Employ skeleton loaders and reserve aspect-ratio bounding boxes during asynchronous data fetching to eliminate visual layout shift.

> [!NOTE]
> **Anti-Cult Guardrail (Frontend Performance):** Do NOT wrap every trivial primitive calculation in `useMemo`, and do NOT prematurely split components that render quickly without re-render cascades.

---

## D. CDN & Asset Delivery

- [ ] **Immutable asset hashing:** Maintain Vite's content-hashed filenames for all bundled assets in `/assets/*` with `Cache-Control: public, max-age=31536000, immutable`.
- [ ] **Compression headers:** Ensure production hosting serves Brotli (`br`) and Gzip compressed representations for JS, CSS, and GeoJSON payloads.
- [ ] **HTTP/2 & HTTP/3 multiplexing:** Keep asset dependencies parallelized over single origin connections.

> [!NOTE]
> **Anti-Cult Guardrail (CDN):** Do NOT inject third-party CDN proxies in front of Firebase Hosting or Azure App Service unless global egress costs or regional edge caching requirements justify the operational overhead.

---

## E. Caching Decision Framework

Before adding **ANY** cache layer, answer the 9-point evaluation matrix:

1. **What data is being cached?** (State, query result, GeoJSON tile).
2. **Who owns data freshness?** (Municipal update cycle, user action, session lifecycle).
3. **What is the acceptable staleness duration?** (Seconds, minutes, days, fiscal cycle).
4. **What is the invalidation trigger?** (Mutation event, TTL expiry, user logout).
5. **Is the data user-specific or tenant-specific?**
6. **Isolation invariant:** User-specific or tenant-specific data must **NEVER** be placed into a shared or domain-global cache.
7. **Client pattern reuse:** Reuse the existing IndexedDB spatial cache with time-decay eviction rather than introducing parallel client storage stores.
8. **Storage location:** In-memory, IndexedDB, or HTTP browser cache.
9. **Failure mode:** When the cache fails, gracefully bypass it and fetch upstream.

> [!NOTE]
> **Anti-Cult Guardrail (Caching):** Caching is **never** a valid substitute for fixing an inefficient database query or an N+1 loop; optimize the source query first. Skip caching entirely for cold paths, local scripts, and administrative tools.

---

## F. Pagination Discipline

- [ ] **Cursor vs offset pagination:** Employ cursor-based pagination (e.g. `createdAt`, `id`) for high-churn or real-time event streams; use offset pagination (`LIMIT`, `OFFSET`) for bounded, sortable municipal tables.
- [ ] **Strict query limits:** Every paginated endpoint must enforce a default and maximum page size (e.g. default 20, max 100).
- [ ] **DOM virtualization:** Employ list virtualization (`@tanstack/react-virtual` or windowing) whenever rendering tabular data or parcel search results exceeding 100 DOM nodes.

> [!NOTE]
> **Anti-Cult Guardrail (Pagination):** Do NOT paginate small, bounded static lists (e.g. the 12 right-drawer tab descriptors, navigation items, or fixed dropdown options).

---

## G. API Security Baseline

- [ ] **Authentication ≠ Authorization:** Knowing _who_ makes the request does not determine _what_ they may do; every access check must evaluate permissions against tenant boundaries (AGENTS.md §6).
- [ ] **Three-role tenancy:** Enforce role boundaries (`super_admin`, `tenant_admin`, `standard_user`); write-escalation of a user's own role is strictly prohibited in both Firestore security rules and server route handlers.
- [ ] **Server-side input validation:** Validate all incoming payloads against strict schemas (type, shape, length, numeric range, allowed enum values); enforce coordinate boundaries `[-180, 180]` / `[-90, 90]` and reject Null-Island `[0, 0]`.
- [ ] **SQL injection prevention:** Execute SQL exclusively via parameterized Drizzle queries; ArcGIS ESRI `where` clauses must be composed server-side from validated parameters, never concatenated from raw user strings.
- [ ] **Egress boundaries:** Browser-gateway hosts must be registered in both `tool.egress` in `src/agent-core` and the `allowedDomains` list in `server.ts` `/api/proxy`. Direct server-side hosts must be registered in `tool.egress` and the inventory in `docs/engineering/domains/agent-core.md` § Egress enforcement — never added to the proxy allowlist.
- [ ] **Rate limiting:** Enforce server-side rate limits per user/IP on expensive operations (agent runs, Gemini LLM proxy, document exports).
- [ ] **CORS policy:** Restrict allowed CORS origins strictly to authorized production domains and localhost development ports.
- [ ] **Secrets management:** Never prefix server-only keys with `VITE_`; prevent credential leaks via Gitleaks pre-commit hooks (`npm run security:scan`); never log credentials or session tokens.
- [ ] **Least privilege:** Firebase rules scoped per collection; GitHub Actions permissions set to `contents: read`; Azure Blob SAS tokens confined to the `users/{uid}/` prefix with short TTLs.
- [ ] **Tenant isolation triangle:** Verify every read and write at: (1) authenticated token, (2) database query filter (`tenantId`), and (3) storage path prefix. Two of three is a security hole.
- [ ] **PII scrubbing:** Run `scrubParcelData` before any parcel payload is passed to an LLM endpoint.

> [!NOTE]
> **Anti-Cult Guardrail (Security):** Do NOT bolt CSRF tokens onto stateless bearer-token APIs; do NOT introduce complex OAuth2 token exchange servers for internal CLI scripts. Match the defense strictly to the threat model.

---

## H. GIS & Spatial Data Standards

- [ ] **EPSG:4326 interchange boundary:** All coordinates stored in Firestore, PostgreSQL, or passed through API payloads must be WGS84 `[longitude, latitude]`.
- [ ] **Null-Island guardrail:** Structured rejection of `[0, 0]` coordinates with descriptive error handling.
- [ ] **Visual viewport rendering (EPSG:3857):** MapLibre GL renders in Spherical Mercator; reproject GeoJSON on ingestion.
- [ ] **Topology integrity:** Verify polygon ring closure, reject self-intersecting geometries, and sanitize multi-polygons before parcel geometry updates.
- [ ] **Statutory rate canonical delegation:** All municipal rate calculations must delegate to `coctFY2025()`; never hardcode rate factors (`0.0063`, `0.0126`) in UI, export templates, or ad-hoc service wrappers.

> [!NOTE]
> **Anti-Cult Guardrail (GIS):** Do NOT perform expensive client-side coordinate reprojections in memory when the map rendering engine natively handles Spherical Mercator tile rendering.

---

## I. Code Review Red Flags

When reviewing code, scan for these critical antipatterns (do not apply as a reflex):

- **Maintainability:** Magic numbers/strings where design tokens or named constants belong; functions exceeding 60 lines; god components; circular imports.
- **Reliability:** Swallowed errors; empty `catch {}` blocks; unhandled promise rejections; race conditions in `useEffect` (missing abort controller or stale closure).
- **Database:** N+1 query loops; unbounded `SELECT *` queries; missing GiST spatial indexes.
- **Architecture:** Business logic living directly inside UI components; duplicate diverging calculation logic.
- **Security:** Missing role authorization or tenant-isolation checks; client-exposed secret keys.
- **Testing:** Type assertions (`as`, `!`) masking underlying domain type mismatches; claims of test coverage that are unverified.

> [!NOTE]
> **Anti-Cult Guardrail (Code Review):** A red flag is an invitation to inspect and evaluate context, NOT an automatic mandate to rewrite working, well-tested code.

---

## J. Error Handling & Contracts

- [ ] **Structured error contracts:** API errors must return structured JSON (`{ error: { code, message, details? } }`); bare string throws are prohibited.
- [ ] **Never swallow errors:** Catch blocks must log contextual diagnostic data or rethrow; silent empty catches are forbidden.
- [ ] **Safe client messaging:** Surface sanitized, user-friendly messages to the UI; raw stack traces stay strictly server-side.
- [ ] **Repo error conventions:**
  - Missing `GEMINI_API_KEY` returns HTTP 200 `{ fallback: true }` to engage the client-side fallback engine without crashing.
  - Upstream `429` (Quota) or `503` (Unavailable) must set `isQuotaExceeded` / `isUnavailable` flags and must **NEVER** be hot-looped.
  - Agent loops must fail fast on missing `$step` references rather than fabricating input.
- [ ] **Error boundaries:** Mount React error boundaries at lazy-route boundaries; use component-level boundaries only for isolated dynamic subtrees.

> [!NOTE]
> **Anti-Cult Guardrail (Error Handling):** One-off scripts, tests, and CLI utilities should crash loudly with exit code 1; do NOT wrap simple script utilities in complex monadic Result objects.

---

## K. Observability & Tracing

- [ ] **Trace propagation:** Propagate request-scoped `traceId` across all asynchronous agent steps and API calls (`ctx.traceId`).
- [ ] **Dependency-free health probe:** `/api/health` must remain 200-guaranteed without external database or network dependencies.
- [ ] **Deployment smoke testing:** Run `npm run smoke` immediately following production releases to verify core endpoints.
- [ ] **Targeted metrics:** Add structured logging and latency metrics when introducing new API routes, background workers, external third-party integrations, or expensive queries — not on every internal line of code.

> [!NOTE]
> **Anti-Cult Guardrail (Observability):** Do NOT install complex distributed tracing agents or migrate simple CLI logging to enterprise telemetry systems for code paths with no production traffic.

---

## L. Dependency Management

Before adding any new dependency to `package.json`:

- [ ] **Check existing tree:** Is there already an equivalent utility in the codebase? (Turf.js for spatial, Drizzle for SQL, `motion` for UI animation).
- [ ] **Cost evaluation:** Evaluate client bundle impact and server runtime overhead.
- [ ] **Security & maintenance:** Verify `npm audit` posture, active maintenance status, and permissive licensing (MIT, Apache-2.0, BSD).
- [ ] **Single package manager:** npm + `package-lock.json` only; never introduce pnpm or yarn.
- [ ] **Removal discipline:** Grep the entire repository to confirm 0 imports, document deprecation, and remove from both root and `functions/` manifests in a single atomic commit.

> [!NOTE]
> **Anti-Cult Guardrail (Dependencies):** Do NOT execute speculative "dependency hygiene" updates that churn the lockfile without a specific security vulnerability or required feature.

---

## M. UX Reliability & Interactive States

Interactive components must explicitly account for the **10 core UI states**:

1. **Loading:** Display skeleton or non-blocking spinner; preserve existing layout geometry.
2. **Success:** Render data cleanly with proper design tokens (`surface-*`, `primary-*`).
3. **Empty:** Display clear contextual empty state with a recommended action.
4. **Error:** Surface actionable, user-friendly error message with retry capability.
5. **Unauthorized:** Prompt authentication without breaking view layout.
6. **Forbidden:** Explain role restriction clearly without leaking sensitive metadata.
7. **Offline:** Notify user of connectivity disruption while preserving cached data.
8. **Slow network:** Display subtle progress indicators for long-running operations (>1.5s).
9. **Retry:** Provide safe, idempotent retry mechanisms for transient failures.
10. **Partial failure:** Render available components gracefully when one section fails.

- [ ] **Accessibility standards:** Form inputs labeled; accessible focus rings (`focus-ring`); full keyboard navigability; semantic HTML.

> [!NOTE]
> **Anti-Cult Guardrail (UX States):** Do NOT build complex offline synchronization engines or state machines for simple static read-only cards.

---

## N. Deployment & CI Quality Gates

Local gates must be executed and confirmed before any commit or push:

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality      # GATE-11 suite; also test:authz / test:domain / test:unit via test:all
npm run build
npm run security:scan
```

The `test:security` script does not exist and must never be cited as a gate — see
`docs/engineering/domains/git-and-ci.md` §Testing reality. `npm run gates` runs the whole
local set in one command; CI cannot substitute for it while no runner is allocated.

- [ ] **Evidence rule:** Paste command output tails into session notes and PR descriptions; never make unsupported claims.
- [ ] **Dynamic trunk resolution:** Resolve trunk dynamically using `git rev-parse --abbrev-ref origin/HEAD` (currently `master`).
- [ ] **Production build environment:** Production builds must specify `VITE_STORAGE_PROVIDER=azure` because Firebase Storage is unprovisioned.
- [ ] **Completion protocol (AGENTS.md §11):**
  - [ ] **Docs sync pass:** Dispatch the repo-registered `docs-writer` subagent (or perform equivalent inline checks) to synchronize `FILE:` headers, domain docs, and roadmaps.
  - [ ] **Session record:** Write a timestamped `.ai-memory/` completion note containing task, branch, progress, changed files, and the verified gate command output tail.

> [!NOTE]
> **Anti-Cult Guardrail (Quality Gates):** Pure documentation or markdown changes do not require Playwright tests or production bundle builds; match the gate execution strictly to the modified file types.
