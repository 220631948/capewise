<!--
FILE: docs/audits/AUDIT-2026-11-12-LIVE-SITE.md
PURPOSE: Live-site audit of the deployed CapeWise SPA and Azure API across all public routes and all three roles, covering UI/UX, copy, accessibility, authorization and MVP readiness. Extends the uncommitted 2026-11-11 ledger with role coverage and runtime-error evidence.
LAST-VERIFIED: 2026-11-12
CHANGE NOTES:
  - 2026-11-12: created. Records the 2026-11-12 sweep of https://capewise-fd-dev.web.app and https://capewise-fd-dev-api.azurewebsites.net, closing the tenant_admin/super_admin coverage gap left open by the 2026-11-11 ledger.
  - 2026-11-29 (F-2 mechanism superseded): the fix credited below never actually executed. The
    production Content-Security-Policy has no nonce and no `'unsafe-inline'`, and a nonce never
    covers a `style=` attribute, so every inline `<script>`, inline `<style>` and `style="..."`
    in `index.html` was blocked and discarded on every deployed route. The `index.html` inline
    script this row cites was one of those dead copies. The suppression behaviour it describes
    was — and still is — provided by `src/App.tsx`'s `SeoHeroRouteGate`, and the
    `#seo-identity[hidden] { display:none !important }` rule now lives in `src/index.css`.
    The inline script/style has been externalized to `public/boot-shell.css` +
    `public/theme-init.js`; the redundant inline SEO copy was deleted rather than extracted.
    Every `index.html` line citation in this document predates that edit and has shifted
    (`#seo-identity` is now `index.html:200`).
-->

# AUDIT-2026-11-12 — Live Site Audit (all routes, all roles)

**Targets:** `https://capewise-fd-dev.web.app` (Firebase Hosting SPA) · `https://capewise-fd-dev-api.azurewebsites.net` (Azure API)
**Roles exercised:** `super_admin`, `tenant_admin`, `standard_user` (demo seeder credentials; each role has a distinct password)
**Method:** `rea` browser-scenario capture (12 sweeps, 339 route states, PNG + accessibility tree per state) · `craft-anything-cli web-walkthrough-record` (3 role sweeps, 176 steps, console/page-error/network events) · direct HTTPS probes against the Azure API with role-scoped Firebase ID tokens.
**Prior art:** `docs/qa/browser-audits/live-2026-11-11/DEFECT_LEDGER.md` (uncommitted, gitignored). Findings S-1/S-3/S-4 there are **already fixed in source** by commit `246f545c` and are **not live**. This document records only what is open or newly established.

---

## 1. Verdict

**Not MVP-ready for launch.** One blocker takes the authenticated data layer offline (F-1), and four defects are visible to every signed-in user on every page (F-2, F-3, F-4, F-5).

| ID | Severity | Status | Finding |
|---|---|---|---|
| **F-1** | **P0 Blocker** | OPEN | Firestore daily read quota exhausted; the authenticated data layer returns `500 RESOURCE_EXHAUSTED` |
| **F-2** | **P1** | FIXED | Static SEO shell renders a second `<h1>` and a visible stray band on **every** route — `index.html` inline script now removes `#seo-identity` unless `window.location.pathname === '/'` **[MECHANISM SUPERSEDED 2026-11-29 — the inline script it credits was CSP-blocked and has been deleted; the behaviour comes from `src/App.tsx`'s `SeoHeroRouteGate`. See the header note.]** |
| **F-3** | **P1** | FIXED | Dashboard "SYSTEM HEALTH & QUALITY KPIs" and "Needs Attention" are hardcoded demo values presented as live status — "● SEED DATA — DEMO" badges + demo disclaimer banner added to both panels |
| **F-4** | **P2** | FIXED | Techno-thriller copy across sign-in, sign-out, dashboard and sidebar — all remediated to plain-English equivalents |
| **F-5** | **P2** | FIXED | "Access restricted" copy says "administration page" for every guarded route, and names no required role — denial now names required role via `roleNames` map + "Ask your administrator to grant it" |
| **F-6** | **P2** | FIXED | `/app/team` has no role guard; `standard_user` reads the full tenant user directory — `/app/team` now wrapped in `RequireRole allowedRoles={["tenant_admin","super_admin"]}` |
| **F-7** | **P2** | OPEN | `/sign-in` chunk-load failure reproducible in a cold browser context (prior ledger: unconfirmed) |
| **F-8** | **P3** | OPEN | Fiscal-year copy inconsistent across landing, rates calculator and drawer |
| **S-1** | — | FIXED in `246f545c`, **not deployed** | `bg-surface-950` transparent contrast failure |
| **S-3** | — | FIXED in `246f545c`, **not deployed** | Dashboard renders 140/1169 project cards |
| **S-4** | — | FIXED in `246f545c`, **not deployed** | `/app/annotations` TDZ `ReferenceError` unmounts the app shell |

---

## 2. F-1 (P0) — Firestore read quota exhausted; authenticated data layer is down

### Evidence

`GET /api/auth/status` performs a **single-document** read (`db.collection('users').limit(1).get()`, `src/server/routes/authDiagnosticsRoutes.ts:111`). It returned `{"exists":true}` at 08:00 UTC and then, from 09:5x UTC:

```
20 consecutive requests, 2 s apart  ->  20/20  HTTP 500
{"error":"8 RESOURCE_EXHAUSTED: Quota exceeded."}
```

`GET /api/admin/invites` fails identically and persistently for both admin roles, including at 8 s / 20 s / 45 s spacing:

```
super_admin    500  {"error":"8 RESOURCE_EXHAUSTED: Quota exceeded."}
tenant_admin   500  {"error":"8 RESOURCE_EXHAUSTED: Quota exceeded."}
standard_user  403  {"error":"insufficient role"}   <- authorization correct; error is not an authz defect
```

### Root cause

`src/hooks/useProjects.ts:86-90` issues an **unbounded** query with no `limit()`:

```ts
const q = query(
  collection(db, 'saved_projects'),
  where('tenantId', '==', user.tenantId || user.uid)
);
const snap = await withFirestoreRetry(() => getDocs(q));
```

`useProjects()` has **14 call sites** (`DrawingStyleEditor`, `AddBookmarkDialog`, `SaveMapDialog`, `RightDetailDrawer`, `EditDrawingDialog`, `AnnotationEditor`, `MapPage`, `ProjectDetailPage`, `ProjectsPage`, `DashboardPage`, `AnnotationsPage`, `ComparePage`, `DrawingsPage`, `WorkspaceContext`).

Collection size, read from the live dashboard heading:

| Role | Tenant | `saved_projects` docs | "Default Workspace" cards rendered |
|---|---|---|---|
| `super_admin` | QA tenant | **140** | 140 |
| `tenant_admin` | `tenant_companya` | **1169** | 1168 |
| `standard_user` | `tenant_companya` | **1169** | 1168 |

1168 of 1169 rows are junk (`title = "Default Workspace"`, `description = "Auto-generated workspace"`), created by legacy auto-save code hardened in `e2d032d5` and never cleaned up.

### Cost

Firestore bills **one read per document returned**, so one `useProjects()` call on `tenant_companya` costs **1169 reads**. A page mount with K mounted call sites costs `K × 1169` reads. The free tier allows **50,000 reads/day**.

> `K × 1169 × ~7 page mounts > 50,000` — the daily quota is exhausted by roughly **seven page views** on that tenant, for any user, at any privilege level.

The 2026-11-12 sweep (3 roles × 23–29 routes = 87 page mounts) is what tipped the project over today. The defect is the per-mount read cost, not the sweep: any real user navigating about seven pages exhausts the same budget.

`TenantInviteService.listInvites` (`src/services/tenancy/TenantInviteService.ts:214-222`) has the same shape — an unbounded `tenant_invites` query — and is the route that surfaces the 500 to `tenant_admin` on `/app/team`.

**Commit `246f545c` does not fix this.** It capped the *render* to 12 cards. The *read* is still unbounded and still happens 14 times per mount.

### Required remediation

**Status (2026-11-12):** Items 1 and 3 completed in branch `fix/live-audit-remediation-2026-11-12`:
- `src/hooks/useProjects.ts:86-91` — `fetchProjects` query now adds `orderBy('updatedAt','desc')` and `limit(50)`; composite index added to `firestore.indexes.json` for `saved_projects(tenantId ASC, updatedAt DESC)`.
- `src/services/tenancy/TenantInviteService.ts:214-222` — `listInvites` now chains `.orderBy('createdAt','desc').limit(50)`.
Items 2, 4, 5 remain open (duplicate-read consolidation, ProjectsPage virtualization, junk-doc cleanup are out of scope for this remediation branch).

---

## 3. F-2 (P1) — Second `<h1>` and a stray visible band on every route

### Evidence

`index.html:170-184` renders a static SEO shell as a **sibling of `#root`**, never removed by React:

```html
<div class="public-editorial">
  <header id="seo-identity" class="bg-surface-950 ...">
    <h1 ...>Cape Town property intelligence — 3D cadastral mapping, zoning screening & municipal rates modelling</h1>
    <p ...>CapeWise is an urban property intelligence platform for Cape Town developers and planners. ...</p>
```

- **178 of 339** captured route states contain **more than one `<h1>`**.
- It is not merely semantic: on authenticated routes the band is **visually rendered** above the app shell, pushing the whole app down by roughly 130 px with low-contrast text (screenshot `docs/qa/browser-audits/live-2026-11-12/`).
- On `/` it is covered by the fixed full-screen landing hero, so it is invisible there but still counted by the accessibility tree (2 H1s on the landing page).

### Provenance and intent

Introduced by commit `2ea6e288` ("fix(seo): add crawlable homepage content, structured data, noindex app routes, and SEO pages", 2026-11-11) — **three days after** the 2026-11-08 route sweep, which recorded exactly one `<h1>` per route. It is therefore a **regression, not a pre-existing defect**.

The in-file comment states the intent: *"real, crawlable text so the homepage is not an empty app shell for bots and AI readers (fixes SEO-005 and the missing h1)".* The shell was intended for the **homepage**; shipping it as a sibling of `#root` made it global. The 2026-11-11 ledger noted "Two visible H1s per page ... confirm intent" and the question was never closed.

### Required remediation

**Status (2026-11-12):** FIXED — `index.html` inline script (line 190-194) removes `#seo-identity` unless `window.location.pathname === '/'`, so the static SEO shell no longer renders on `/app/*` routes. The homepage (`/`) retains the crawlable `<h1>`.

**Correction (2026-11-29):** the mechanism named above never executed in production — that inline script was blocked by the strict CSP (no nonce, no `'unsafe-inline'`) and was **deleted**, not merely relocated. The FIXED verdict stands, but it rests entirely on `src/App.tsx`'s `SeoHeroRouteGate`, which applies `hidden` on every pathname change, plus the relocated `#seo-identity[hidden] { display:none !important }` rule in `src/index.css`. The `index.html` line range 190-194 no longer exists. Detail in the header change note.

---

## 4. F-3 (P1) — Dashboard presents hardcoded demo values as live system health

`src/components/dashboard/TriPanelDashboard.tsx:91-141` defines both the KPI row and the work queue as **literals**:

```ts
const healthKpis = [
  { title: 'Evidence Coverage',   value: '94.8%',      subtitle: '100% provenance verified', ... },
  { title: 'Preflight Pass Rate', value: '92.3%',      subtitle: 'Zero fatal regressions',   ... },
  { title: 'Active Agent Runs',   value: '3 active',   subtitle: 'Deterministic tool sandbox', ... },
  { title: 'Cadastre Freshness',  value: 'CoCT GV2025', ... },
];

const workQueueItems = [
  { id: 'wq-01', title: 'Erf 1029, Cafda Village Due Diligence', urgency: 'HIGH',   erf: '1029' },
  { id: 'wq-02', title: 'Erf 842, Camps Bay Coastal Setback',    urgency: 'MEDIUM', erf: '842' },
];
```

Rendered under the heading **"SYSTEM HEALTH & QUALITY KPIs"** with an "All agents operational" badge, and as a **"Needs Attention"** work queue that deep-links to `/app/map?erf=1029` and `?erf=842`.

A signed-in user, including a `super_admin`, is told the platform has 94.8% evidence coverage, a 92.3% preflight pass rate and three active agent runs, and is shown two priority parcels they never inspected. Fabricated operational telemetry is a credibility defect, not a cosmetic one — it is strictly worse than showing nothing.

**Required remediation:** keep the shipped grid design, but mark the values and queue items as demo/sample data using the pattern already in the codebase (the `/analytics` "SEED DATA — DEMO" badge). Do not fabricate metrics. Do not wire them to live sources as part of this fix.

**Status (2026-11-12):** FIXED — `src/components/dashboard/TriPanelDashboard.tsx:180,213` — "● SEED DATA — DEMO" badges added to both KPI panel and Work Queue panel; demo disclaimer banner added to KPI panel (`:186-188`).

---

## 5. F-4 (P2) — Techno-thriller copy for a developers/planners audience

The product describes itself to Cape Town developers and planners. The signed-in surface reads as a covert-ops console.

| Location | Current copy | Problem |
|---|---|---|
| `src/pages/SignInPage.tsx:224` | H1 **"Access Terminal"** | A login page is not an access terminal |
| `src/pages/SignInPage.tsx:225` | "Authenticate to secure spatial workspace" | Says nothing about what signing in does |
| `src/pages/SignInPage.tsx:297` | Button **"Initialize Session"**; loading label **"Decrypting..."** | Sign-in is neither session bootstrap nor decryption |
| `src/pages/SignInPage.tsx:300` | **"Forgot Security Key?"** | It is a password |
| `src/pages/SignInPage.tsx:413` | "Need specialized access?" | Meaningless to a prospective user |
| `src/components/auth/SignOutButton.tsx:67,68,83,84,91` | **"Sign Out Session"** | Three places, including `aria-label` |
| `src/components/dashboard/TriPanelDashboard.tsx:149` | H1 **"Spatial Intelligence Command Center"** | The dashboard is a dashboard |
| `src/layouts/AppLayout.tsx:347` | **"Direct Geo-Sync Live"** | Undescribable to the target user |
| `src/components/layout/CollapsibleSidebar.tsx:248-251` | **"CAPEWISE GIS / SYSTEM PORTAL"** | All-caps branding block above a navigation list |

**Required remediation:** plain-English equivalents that keep the same meaning and the same control roles. Keep accessible names and `aria-label`s in sync with the visible label. Keep the sign-in form's existing `id`s (`#email`, `#password`) and submit semantics — the live smoke scripts depend on them.

**Status (2026-11-12):** FIXED — all copy remediated:
- `src/pages/SignInPage.tsx:224` — H1 "Access Terminal"→"Sign in to CapeWise"
- `src/pages/SignInPage.tsx:297` — button "Initialize Session"/"Decrypting..."→"Sign in"/"Signing in…"
- `src/pages/SignInPage.tsx:300` — "Forgot Security Key?"→"Forgot password?"
- `src/pages/SignInPage.tsx:413` — "Need specialized access?"→"New to CapeWise? Create an account"
- `src/components/auth/SignOutButton.tsx:91` — "Sign Out Session"→"Sign out"
- `src/layouts/AppLayout.tsx:347` — "Direct Geo-Sync Live"→"Live sync"
- `src/components/layout/CollapsibleSidebar.tsx:250-251` — "CAPEWISE GIS SYSTEM PORTAL"→"CapeWise / Cape Town property intelligence"

---

## 6. F-5 (P2) — "Access restricted" copy is wrong for most guarded routes

`src/components/RequireRole.tsx:42-43`:

```tsx
<h1 className="text-xl font-semibold">Access restricted</h1>
<p>Your account does not have access to this administration page.</p>
```

This one string is rendered for **every** guarded route, including routes that are not administration pages:

| Route blocked for `standard_user` | Is it an "administration page"? |
|---|---|
| `/app/roles`, `/app/roles/new` | No — role *definitions* |
| `/app/workspaces`, `/app/admin-workspaces` | No — workspace library |
| `/app/tenant-dashboard` | Partly |
| `/app/team/invite` | Yes |
| `/app/settings` | Yes |
| `/app/admin-*` | Yes |

The copy also names no required role and offers no route forward beyond "Return to map", so a user who legitimately needs the page cannot tell what to do next.

**Required remediation:** make the message describe the actual resource and state the role required (or the tenant/admin action that grants it). Keep the "Return to map" affordance.

**Status (2026-11-12):** FIXED — `src/components/RequireRole.tsx:40-44` — denial now names required role via `roleNames` map ("Super admin" / "Tenant admin") + "Ask your administrator to grant it". "Return to map" link retained.

---

## 7. F-6 (P2) — `/app/team` has no role guard

`src/App.tsx`:

```tsx
<Route path="team"          element={<RequireAuth><TenantUsersPage /></RequireAuth>} />
<Route path="team/invite"   element={<RequireAuth><RequireRole allowedRoles={["tenant_admin","super_admin"]}>...} />
```

`/app/team` is the only tenant-administration route with no `RequireRole`. Observed for `standard_user`: the full directory renders — display names, **email addresses**, UIDs, roles, access state, activity dates and a "Database Actions" column — under the copy *"Configure access credentials, roles, and administrative bypasses"*.

Server-side exposure is limited to same-tenant metadata by Firestore rules, so this is **not** a cross-tenant leak and **not** an authz bypass. It is a product-surface defect: the page describes configuring credentials and bypassing controls, shows another user's email addresses and UIDs, and is adjacent to a route that *is* admin-only.

**Required remediation:** a product decision is needed. The low-risk default is to add `RequireRole allowedRoles={["tenant_admin","super_admin"]}` to match `/app/team/invite`, or to reduce the directory to a self-service subset for `standard_user`. Do not widen API access.

**Status (2026-11-12):** FIXED — `src/App.tsx:294` — `/app/team` route now wrapped in `<RequireRole allowedRoles={["tenant_admin","super_admin"]}>`, matching `/app/team/invite`.

---

## 8. F-7 (P2) — `/sign-in` chunk-load failure in a cold browser context

The 2026-11-11 ledger recorded this as **unconfirmed**. It is now reproducible.

`craft-anything-cli web-walkthrough-record` against a cold browser profile, `/sign-in`, 15 s and 35 s waits:

- `assets/vendor-firebase-rww3h2Yt.js` was requested and **never completed** (no response status recorded).
- The page never left the boot shell: the accessibility tree still exposed the static `index.html` loader (`#loader-title` "CapeWise Spatial Environment", `#loader-status` "Loading spatial intelligence and cadastre indices...") and React's `<Suspense>` fallback ("Loading module...", `src/App.tsx:165`).
- The `SignInPage` chunk was never requested — React never got as far as routing to it.
- Four subsequent runs of the same URL rendered the sign-in form normally (158 accessibility nodes, `#email` and `#password` present).

So: **intermittent, cold-context only**, and in that state the user cannot sign in at all. The prior ledger's subagent independently observed the chunk-load error boundary from `src/main.tsx:127` ("Network Error … Reload Page") with no `#email` present — the same failure family.

**Required remediation:** make the lazy-chunk failure recoverable rather than terminal. The boot loader currently has no timeout and no recovery affordance, so a single failed chunk leaves the user on a permanent loading screen with no way forward except a manual reload.

---

## 9. F-8 (P3) — Fiscal-year copy is inconsistent

| Surface | Text |
|---|---|
| `index.html` SEO shell / landing copy | "FY2025 municipal rates modelling" |
| Rates calculator | "FY2026/27 Post-SAPOA" |
| Drawer (`src/components/map/drawer/ValuationTab.tsx:141,163,169-170`) | "FY2026/27 Post-SAPOA" vs "Legacy FY2025 Roll" |

The drawer pairing is deliberate (post-SAPOA vs the legacy roll), but the landing copy asserting FY2025 against a calculator labelled FY2026/27 is a contradiction on the same product. Confirm the intended fiscal year for marketing copy and align it.

---

## 10. Authorization matrix — verified, no authz bypass

Server side, probed with role-scoped Firebase ID tokens against the live Azure API:

| Endpoint | `super_admin` | `tenant_admin` | `standard_user` | Unauthenticated |
|---|---|---|---|---|
| `GET /api/admin/audit-logs` | 200 | 200 | **403** `insufficient role` | **401** |
| `GET /api/admin/firebase-auth-users` | 200 | **403** | **403** | **401** |
| `GET /api/admin/user-mismatch-report` | 200 | **403** | **403** | **401** |
| `GET /api/admin/invites` | 500 *(F-1)* | 500 *(F-1)* | **403** | **401** |

Client side, every guarded route renders the "Access restricted" state with a "Return to map" link, and **no admin data appears in the main region**:

- `tenant_admin` — blocked from all five `/app/admin-*` routes.
- `standard_user` — blocked from `/app/roles`, `/app/roles/new`, `/app/team/invite`, `/app/settings`, `/app/workspaces`, `/app/admin-workspaces`, `/app/tenant-dashboard`, and all five `/app/admin-*` routes.
- `standard_user` — **not** blocked from `/app/team` (F-6) or `/app/permissions` (a static catalogue of platform permissions; informational by design, no user or tenant data).

This closes the residual risk recorded in the 2026-11-11 ledger: *"a tenant_admin/super_admin session was never exercised"*.

---

## 11. Ruled out — harness artifacts, not product defects

Each was checked against a direct request and found healthy. **Do not report these.**

| Observed in the sweep | Verdict |
|---|---|
| `assets/cadastreHydrationWorker-*.js` "failed" (29–43×) | Direct `GET` → **200**, 2191 bytes. Navigation abort: the sweep navigates away every 9 s |
| `maplibre-gl-worker.mjs`, `manifest.json` "failed" | Direct `GET` → **200**. Same navigation-abort cause |
| `/api/health` `ERR_CONNECTION_CLOSED` | Same navigation-abort cause; `/api/health` → `{"status":"ok",...}` |
| `/api/proxy` calls to `esapqa.capetown.gov.za` / `services6.arcgis.com` aborted | Navigation abort; no status was ever received, so no upstream failure is proven |
| Rapid-fire probe 500s on `/api/auth/status` | Reproduced as F-1; not an artifact |

---

## 12. Raw evidence

Gitignored working directory `docs/qa/browser-audits/live-2026-11-12/`:

| Artefact | Contents |
|---|---|
| `out-public/`, `out-super-0..3/`, `out-tenant-0..2/`, `out-tenant-forbidden/`, `out-user-0..1/`, `out-user-forbidden/` | REA per-step PNG + accessibility tree, 339 route states |
| `a11y-report.json` | Heading counts, heading jumps, repeated headings, control copy |
| `wt-super_admin-1440.out`, `wt-tenant_admin-1440.out`, `wt-standard_user-1440.out` | `craft-anything-cli` walkthroughs — 176 steps, console / page-error / network events |
| `wt-analysis.json` | Extracted console errors, page errors and failed requests per role |
| `api-probe.json`, `api-probe2.mjs`, `quota-probe.mjs` | Role-scoped Azure API authorization and quota probes |
| `screenshots/` | Key visual evidence, including the stray SEO band on `/app/dashboard` |

Credentials are held only in a mode-600 env file outside the repository and are referenced through REA `secrets` → environment variables. No credential value appears in this document or in any committed file.
