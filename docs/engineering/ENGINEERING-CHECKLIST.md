<!--
FILE: docs/engineering/ENGINEERING-CHECKLIST.md
PURPOSE: The single home for engineering checklists (performance, security, errors,
  observability, dependencies, scope, review, deployment gates) tuned to this stack.
LAST-VERIFIED: 2026-10-02
CHANGE NOTES:
  - 2026-10-02: created in instruction-system refactor
-->

# Engineering Checklist

AGENTS.md §9 (Engineering baselines) points here. This is the ONLY checklist home —
adapters and rule files must link to a section below, never restate items. Every section
ends with an explicit anti-cult note: when NOT to apply it.

## A. Performance

### A1. API / server (`server.ts`, Express 5)

- [ ] Bound every payload: select fields, cap result counts, paginate.
- [ ] CoCT FeatureServer: respect `resultRecordCount` (≤200) and the
      `pageFull`/continuation pattern; never assume one request returns everything.
- [ ] Timeout on EVERY upstream fetch (CoCT ArcGIS, Overpass, Nominatim, Gemini).
- [ ] Dedupe repeated geocoding / parcel lookups within a request (and via the existing
      client cache — see A4).
- [ ] Cache only measured hot spots; a cache without a measurement is a bug with latency.
- [ ] HTTP caching for PMTiles / COG / static assets via immutable filenames +
      `Cache-Control` — already configured for `/assets/*` in `firebase.json`; extend the
      same pattern, don't reinvent it.
- [ ] ETag / conditional requests (`Range` + `If-Range`) for tile range reads.

### A2. Database (Firestore + Postgres via Drizzle)

- [ ] Drizzle uses the `SQL_*` connection pool (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`,
      `SQL_PASSWORD`); don't open per-request connections outside the pool.
- [ ] Check existing indexes BEFORE adding one; every new index needs a stated reason.
      Geometry columns need a spatial (GiST) index for spatial predicates.
- [ ] No N+1: batch parcel lookups; never loop per-feature round-trips to the CoCT
      FeatureServer or per-row SQL queries.
- [ ] Bounded result sets on every query; `LIMIT` is a correctness property, not
      optional.
- [ ] Keep transaction scope minimal; no network calls inside a transaction.
- [ ] Never `SELECT *` on spatial tables (geometry blobs dominate payload).
- [ ] Read query plans only for a genuinely slow query — never as ritual.

### A3. Frontend (React 19 + Vite + MapLibre)

- [ ] Route-level lazy loading is already the pattern; new pages follow it.
- [ ] Map hygiene: raster tiles mounted UNDER vector overlays; no relative `beforeId`
      positioning during rapid tile-state resets; dense layers gated to zoom ≥ 14.
- [ ] Memoize (`useMemo`/`memo`) only with profiling evidence of a real re-render cost.
- [ ] Bundle: analyze only when a size regression is suspected — no premature splitting.
- [ ] Debounce geospatial/search handlers, but NEVER instant-feedback inputs (draw,
      pan, slider). Viewport sync keeps the existing ≥2000ms policy (AGENTS.md §4).
- [ ] Loading skeletons for async UI; no layout shift while awaiting.

### A4. Caching decision framework

Before adding ANY cache, answer: what is cached? who owns freshness? acceptable
staleness? invalidation trigger? is the data user- or tenant-specific?

- User/tenant-specific data must NEVER go into a shared cache.
- Existing client pattern: IndexedDB spatial cache with time-decay eviction — reuse it
  rather than adding a parallel store.
- Anti-cult: caching is not a fix for an inefficient query; fix the query first. Skip
  this whole section for one-shot scripts, dev tooling, and cold paths.

## B. Security baseline

- [ ] Authn ≠ authz: knowing WHO is asking does not decide WHAT they may do; every
      access check is an authorization decision (roles in AGENTS.md §6).
- [ ] Three roles (`super_admin`, `tenant_admin`, `standard_user`); write-escalation of
      one's own role forbidden — enforcement in Firestore rules AND server handlers;
      check both when changing either.
- [ ] Validate ALL server-side input: type, shape, length, numeric range, allowed
      values. Repo examples: coordinate range `[-180,180]`/`[-90,90]` and the
      Null-Island `[0,0]` rejection.
- [ ] Injection classes: SQL only via parameterized Drizzle; the esri `where` clause is
      composed server-side, NEVER from raw user strings; no direct fetch to hosts
      outside the `/api/proxy` allowlist — egress hosts are dual-written
      (`tool.egress` in agent-core AND the proxy allowlist; keep in sync).
- [ ] Rate limiting: server-side, per user/IP, on expensive endpoints (agent runs,
      Gemini proxy, exports). Not on every endpoint.
- [ ] CORS: explicit origins only. Precedent: Azure account CORS allows `PUT` from the
      two production origins + localhost dev ports only.
- [ ] Secrets: never `VITE_` prefix for server keys; `.githooks` + gitleaks
      (`npm run security:scan` / `security:protect`); no credentials in logs, error
      messages, or bundles.
- [ ] Least privilege: Firebase rules scoped per collection; GH Actions `contents: read`;
      Azure SAS confined to `users/{uid}/` prefix with short expiry.
- [ ] Tenant isolation triangle: every read/write is checked at (1) auth token,
      (2) query scope (`tenantId` filter), (3) storage path prefix. Two of three is a
      hole.
- [ ] PII: run `scrubParcelData` before ANY parcel payload reaches an LLM (proxy or
      Firebase AI Logic). Owner fields never leave the tenant boundary.
- [ ] Audit: security-sensitive operations logged WITHOUT secrets or PII payloads.
- Anti-cult: do NOT bolt CSRF tokens onto bearer-token APIs; do NOT add Redis, a CDN,
  WAF rules or "hardening" layers "because the checklist says so" — match the actual
  threat model (Express on Azure App Service, Firebase Hosting SPA, SAS uploads).

## C. Error handling

- [ ] Structured errors with a code/message contract; no bare string throws on API
      paths.
- [ ] Never swallow: no empty `catch {}`; log or rethrow with context.
- [ ] User-safe messages client-side; stack traces stay server-side only.
- [ ] Repo conventions (do not "fix" these into generic errors):
  - Missing `GEMINI_API_KEY` → HTTP 200 `{ fallback: true }` (client fallback engine
    engages; it is NOT a crash).
  - `429`/`503` surfaced via `isQuotaExceeded` / `isUnavailable` flags; never retried
    in a hot loop.
  - Agent loop fails fast on a missing `$step` reference — no fabricated input.
- [ ] Error boundaries at lazy-route level where the pattern exists; component-level
  boundaries only for genuinely isolated subtrees.
- Anti-cult: scripts, tests, and dev tooling may crash loudly — don't wrap one-off
  utilities in result objects.

## D. Observability

- [ ] `traceId` propagation is the existing contract (agent `ctx.traceId`); carry new
      request-scoped identifiers end-to-end, never mint parallel ids per hop.
- [ ] Health probe `/api/health` must stay 200-guaranteed without external deps.
- [ ] Deployment smoke after each prod deploy: `npm run smoke`.
- [ ] Lighthouse CI baseline: compare against the existing baseline; regressions get
      investigated, not rebaselined away.
- [ ] Add logging/metrics when introducing: a new API endpoint, a background job, an
      external integration, or an expensive query. NOT every line of code.
- Anti-cult: no structured-logging framework migration for console-level scripts; no
  metrics for code paths with no operators and no users yet.

## E. Dependencies

Before installing anything:

- [ ] Is there already an equivalent in the tree? (Turf.js for geo, Drizzle for SQL,
      `motion` for animation — check before adding.)
- [ ] Bundle cost (client) and runtime cost (server) acceptable?
- [ ] Maintenance + security posture: `npm audit` / OSV check before adopting.
- [ ] License compatible with the product?

Removal process (standing example: `@google/generative-ai` is declared in BOTH
package manifests with zero imports — removal debt):

- [ ] `grep` for all imports; confirm zero usage.
- [ ] Deprecate in writing (CHANGE NOTES / disclosed-debt note) if any adapter claims
      it is live.
- [ ] Remove from root `package.json` AND `functions/package.json` in ONE change, then
      regenerate `package-lock.json`.

Policy: Dependabot patch/minor auto-merge only after green CI. Package manager is
npm + `package-lock.json` only — never pnpm or yarn.
Anti-cult: no "dependency hygiene" sweeps that touch lockfiles unrelated to the task.

## F. Change scope classes

Every change item falls into exactly one class:

| Class | Meaning | Action |
| :--- | :--- | :--- |
| **Required** | Needed to complete the task | Implement now |
| **Recommended** | Improves the result; task completes without it | Note it; propose separately |
| **Opportunistic** | Unrelated improvement noticed in passing | Do NOT implement without asking |

- Worked example: fixing the disclosed CoCT rate-hardcoding debt (`server.ts` and
  `LiveMvpGisCard.tsx` line refs, tracked as disclosed debt in AGENTS.md §5) during an
  unrelated UI edit is OPPORTUNISTIC — note it, don't do it.
- This table exists to prevent the 5-line-fix-becomes-4000-line-modernization failure
  mode. If the diff grows past the task's declared scope, stop and re-scope.

## G. Review red flags (scan for these; don't ritual-apply)

- Magic numbers/strings where a named constant or token belongs.
- Deep nesting; swallowed errors; unhandled promise rejections.
- Race conditions in effects/async (missing abort, stale closure over state).
- N+1 query patterns (per-feature CoCT calls, per-row SQL).
- Unbounded queries, lists, or loops.
- Huge diffs; unrelated changes sharing one commit.
- Business logic living inside UI components.
- Duplicate logic diverging — canonical case study: valuation math appearing outside
  `coctFY2025()`/`SpatialComputationService` (the disclosed hardcoding debt).
- Missing authorization / tenant-isolation tests on any cross-tenant code path.
- Type assertions (`as`, `!`) hiding a real modeling problem.
- Tests claiming coverage that isn't measured.

Anti-cult: a flag is a prompt to LOOK, not a mandate to refactor. Small, focused,
working code with two flags beats a rewrite with zero.

## H. Deployment & CI gates

Gate block (run before push/merge; CI re-runs it — see `.github/workflows/ci.yml`):

```bash
npx eslint --quiet "src/"
npx tsc --noEmit
npm run test:security
npm run build
npm run security:scan
```

- **Evidence rule:** paste command tails, never bare claims ("lint passed" without
  output is a governance violation — AI-AGENT-GOVERNANCE.md §A).
- CI additionally runs the capewise-quality regression and CodeQL; green local gates do
  not substitute for watching the workflow run.
- **Trunk resolution:** never hardcode a trunk branch name. Resolve with
  `git rev-parse --abbrev-ref origin/HEAD` (currently resolves to `master`; `main` also
  exists locally — trust the command, not memory).
- Hosting: static SPA → `firebase deploy --only hosting`; Cloud Functions deploy
  separately (`--only functions`, nodejs24). The Express API lives on Azure App Service
  (bundled `dist/server.cjs`) — Firebase deploys never touch it.
- Production builds MUST carry `VITE_STORAGE_PROVIDER=azure` (from `.env`; the Firebase
  Storage bucket is unprovisioned, so azure is the only working upload path).
- Anti-cult: docs/markdown-only changes don't need `npm run build`; don't gate a typo
  fix with Playwright runs. Match the gate set to the change class.
- **Completion protocol (AGENTS.md §11, entry format in AI-AGENT-GOVERNANCE.md §G):**
  after any code change — [ ] docs pass done (dispatch the repo-registered `docs-writer`
  agent; inline on hosts that do not load it: `FILE:` headers, affected docs, freshness
  entries); [ ] `.ai-memory/` completion note written (timestamp + AI tool + branch +
  progress + changed-files summary + verification tail). Both artifacts before the
  change may be reported complete.
