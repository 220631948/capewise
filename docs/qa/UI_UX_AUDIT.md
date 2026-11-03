<!--
FILE: docs/qa/UI_UX_AUDIT.md
PURPOSE: Audit public and authenticated route groups for UI/UX, design-system consistency, accessibility, responsive navigation, loading states, and map alternatives using source and recorded QA evidence.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Public route audit retained; appended authenticated route-group review and corrections for current route, axe, Lighthouse, and mobile navigation evidence. No source or test files changed.
-->

# CapeWise UI/UX Audit — Public and Application Route Groups (Read-Only)

**Scope:** public pages (`src/pages/Landing.tsx`, auth, source catalog/detail, and report verification), shared UI/layouts/tokens, and an appended audit of the major authenticated GIS, workspace, planning, tenant-admin, and platform-admin route groups.

**Status:** READ-ONLY AUDIT. No source code was modified. Findings are derived from source inspection plus recorded prior QA evidence (Lighthouse, axe-core, route sweeps) documented in `docs/qa/`. No new browser runs were executed during this audit; all runtime results are attributed to existing evidence.

---

## Executive Summary

The recorded six-route public smoke passed basic page-load checks, but it does not cover every public path or interaction. **P1/P2 issues and gaps:** missing route metadata on `/verify`, keyboard-inaccessible catalogue cards in three categories, a clickable-but-not-keyboard-operable PDF drop zone, map CTA contrast at 3.22:1 (below the 4.5:1 AA threshold), a landing heading-order skip, and no field Web Vitals or manual screen-reader/keyboard confirmation.

Routes audited: `/`, `/sign-in` (+`/signin` alias), `/sign-up` (+`/signup` alias), `/register-tenant`, `/sources`, `/sources/:sourceId`, `/verify`, `/verify/:sealId`.

---

## 1. Per-Page Findings

### 1.1 Landing Page (`/`)

**Load status:** PASS. Recorded prior run: `live-public-routes.spec.ts` 6/6 public URLs loaded with zero page errors, unhandled rejections, or non-ignored failed responses. Lighthouse mobile: Performance **49**, Accessibility **98**, SEO **92**; FCP 1.3s, LCP 5.5s, TBT 930ms, CLS 0.

**SEO metadata:** `useRouteMeta` sets title `"CapeWise GIS — Urban Property Intelligence"` and a description. Both are factual and within length. No `og:*`/`twitter:*` per-route social tags (static in `index.html` only — acceptable per `useRouteMeta.ts:27` note, but noted as a gap). No per-route `rel=canonical` (deliberately omitted per `useRouteMeta.ts:28-30`: canonical origin `capewise.co.za` was unverified from the audit machine). **P2.**

**Accessibility:** Skip-to-main link present; `main#main-content` landmark; focus reset on navigation via `useRouteFocusReset`. Single `main` landmark (nested-main defect previously fixed). Decorative icons `aria-hidden`. Lighthouse A11y 100 on prior run. **Residual:** mobile Lighthouse failed heading-order audit on an `h4` in the parcel/cadastral search section (heading hierarchy skip). **P2.**

**Navigation:** Header brand link keeps accessible name at all breakpoints (`sr-only sm:not-sr-only`, not `hidden`). Desktop nav hides below `md`; mobile nav mirrors destinations with `min-h-[44px]` targets. Sign-in present on mobile nav (fixed previously). Footer links verified.

**Layout/responsiveness:** Responsive grid columns (`grid-cols-1 md:grid-cols-2 lg:grid-cols-3`), CTA rows wrap at 320px. Cinematic WebGL canvas deferred until window load + idle (LCP protection). Reduced-motion fallback via `ReducedMotionFallback` + `prefers-reduced-motion`.

**Risk:** `surface-950` shell is sanctioned only inside `.public-editorial` (LPD-005). The page relies on the `.dark .public-editorial` runtime pin at `src/index.css:457-476` to keep light surfaces under `.dark`. Verified present in source.

---

### 1.2 Sign-In Page (`/sign-in`, alias `/signin`)

**Load status:** PASS (recorded). Redirect alias `/signin` → `/sign-in` with `replace` (`src/App.tsx:219`).

**SEO metadata:** `useRouteMeta` title `"Sign in — CapeWise GIS"`, description present. Factual. **P0 none.**

**Auth flow validation behavior:**
- Email/password: HTML5 `type="email"` + `required` on both inputs; password toggle button (`aria-pressed`, `aria-label` "Show/Hide password"); `min-h-[50px]` touch targets.
- Client-side: no pre-submit email/password format validation beyond HTML5 `required`/type; Firebase error codes mapped to user-safe messages via `getAuthErrorMessage` (`auth/user-not-found`, `auth/wrong-password`, `auth/invalid-email`, `auth/network-request-failed`, etc.).
- Error messages render in `role="alert" aria-live="assertive"` regions (announced to AT).
- Forgot-password dialog: `sendPasswordResetEmail`, status states (loading/success/error) each in `role="status"`/`role="alert"` live regions; dialog restores focus to the triggering button on close (`onCloseAutoFocus` + `recoveryTriggerRef`).
- Google OAuth: `signInWithGoogle()` via `handleGoogleSignIn`; loading state `isGoogleLoading`; button disabled while either email or Google flow loads.
- **Removed:** Demo Auth panel, embedded privileged credentials, `/api/auth/dev-login`, and failed-credential dev-login fallback were removed 2026-09-27 (privilege-escalation path). Sign-in failure now only signs the user out and runs `runAuthDiagnostics`. **Confirmed removed in source.**

**Redirect behavior:** On successful sign-in, restores `location.state.from` (pathname + search + hash) or falls back to `/app/map`, with `replace: true` and internal-path guard (`!pathname.startsWith('//') && !pathname.includes('\\')`).

**Accessibility:** All text classes `>= text-xs` (12px); opacities `>= 90%`; focus rings via `focus-ring` token; `aria-invalid`/`aria-describedby` not used on sign-in inputs (contrast with SignUp which does use them — **P2 inconsistency**). Inputs have `aria-label` + visible `htmlFor` labels.

**Keyboard:** Form is fully keyboard-operable; submit button 44px+; password toggle `min-w-[28px] min-h-[28px]`.

---

### 1.3 Sign-Up Page (`/sign-up`, alias `/signup`)

**Load status:** PASS (recorded). Redirect alias `/signup` → `/sign-up` with `replace` (`src/App.tsx:221`).

**SEO metadata:** `useRouteMeta` title `"Create your account — CapeWise GIS"`, description present. Factual. **P0 none.**

**Auth flow validation behavior:**
- Password matching: client-side check `password !== confirmPassword` → error "Passwords do not match.", `errorField='confirmPassword'`, focuses `#confirmPassword`. **Functional.**
- `aria-invalid` + `aria-describedby='signup-error'` on email/confirmPassword when in error state; error in `role="alert" aria-live="assertive" id="signup-error"`. Focus moves to the referred field on failure.
- Firebase error mapping: `email-already-in-use`, `weak-password` (≥6 chars), `invalid-email`, `popup-closed-by-user`, `popup-blocked`. All user-safe messages.
- Google OAuth via `signInWithGoogle()`; loading/disabled state consistent with sign-in.

**Redirect behavior:** On `user` present, navigates to `location.state.from?.pathname || '/app/map'` with `replace: true`. Restores only pathname (not search/hash) — **minor gap vs sign-in** which restores search+hash too. **P3.**

**Accessibility:** Contrast fixes recorded 2026-10-07 (badge, verified-endpoints line, register-org link all ≥ 3.81:1). Error live region present. All inputs labelled (`htmlFor` + `aria-label`).

**Note:** Sign-up lacks `runAuthDiagnostics` and credential-alert UI that sign-in has — asymmetry but not a defect.

---

### 1.4 Register Tenant Page (`/register-tenant`)

**Load status:** PASS (recorded). Requires an authenticated Firebase user (`useAuth()` `user`); unauthenticated users see a "Please create an account or sign in" interstitial with links to `/sign-up` and `/sign-in`.

**SEO metadata:** `useRouteMeta` title `"Register an organisation — CapeWise GIS"`, description present. Factual.

**Tenant provisioning flow:**
- Form: single `tenantName` text input, `required`, `aria-invalid`/`aria-describedby='register-tenant-error'` on error, focus returns to `#tenantName` on failure.
- Submit: `POST /api/register-tenant` with Bearer ID token; on success exchanges `data.customToken` via `signInWithCustomToken(auth, data.customToken)`, then navigates to `/app/map`.
- Error: `role="alert" aria-live="assertive" id="register-tenant-error"`, `aria-invalid` on input, focus to input.
- Loading state via `Loader2` spinner in submit button; button disabled while submitting or when name is blank.

**Accessibility:** Live region error present; input labelled (`htmlFor` + `aria-label`); contrast tokens upgraded to `primary-600`/`primary-400`. **P0 none.**

**Gap:** No client-side validation beyond non-empty trim; server-side validation contract not visible in this read-only audit (endpoint `/api/register-tenant` not inspected). **P3.**

---

### 1.5 Sources Page (`/sources`)

**Load status:** PASS (recorded). Lighthouse mobile: Performance **49**, Accessibility **100**, SEO **92**; FCP 5.0s, LCP 8.0s, TBT 350ms, CLS 0. CLS regression from `WebGLBackground` anchoring was fixed 2026-10-07 (CLS-REG-001).

**SEO metadata:** `useRouteMeta` title `"Spatial data sources — CapeWise GIS"`, description present. Factual.

**Functionality:** Catalog loads via `useSourceCatalog` (Firestore `source_catalog`, falls back to `VERIFIED_SOURCES` seed when unauthenticated or on error). Case-insensitive free-text search with 300ms debounce. Four category sections (authoritative public registries, open contextual, analytical imagery, enterprise registries). The authoritative group links to `/sources/:sourceId`; three other groups currently navigate on click handlers. EmptyState when no matches. Skeletons during load.

**Accessibility — P1:** Source navigation cards in the contextual, imagery, and commercial groups use clickable `motion.div` handlers — **not links/buttons**, with no keyboard activation semantics or visible focus target. Recorded as P1 in `route-navigation-accessibility-20261102.md:82`; current source audit confirms the authoritative group now uses a `<Link>` at `SourcesPage.tsx:287-302`, while the other groups still use `onClick` at `:332-348,377-392,422-437`. Replace the remaining handlers with real links and test Tab/Enter/Space.

**Contrast:** `ProvenanceCard` grid wrapper opacity raised `opacity-60` → `opacity-80` 2026-10-07 (OPT-016) after axe found badge/link composites at 3.36–4.17:1 failing WCAG AA; at 0.80 composite 5.08–6.49:1 passes.

---

### 1.6 Source Detail Page (`/sources/:sourceId`)

**Load status:** NOT RUN in recorded browser evidence (route-navigation-accessibility-20261102.md:67 lists it as NOT RUN). Static source review only.

**SEO metadata:** `useRouteMeta` sets dynamic title `"${source.name} — CapeWise spatial data source"` and description from `source.purposeDesc` or fallback. **Present.**

**Functionality:** Resolves `sourceId` via `useParams`, loads via `getSourceById`. Renders metadata (category, coverage, QA, licensing, verification status), "What this source powers" / "What it does NOT provide" sections, official documentation external link (`rel="noopener noreferrer" target="_blank"`), back button to `/sources`, DataFreshnessPill, DataStatusBanner.

**Not-found/loading states:** Renders into ONE reserved `min-h-screen` shell so `<main>` height is stable across the loading/not-found swap (CLS fix OPT-056/PERF-026, 2026-10-09). Loading state: `role="status"` box. Not-found: `h1` "Source not found" + "Return to Catalog" button (heading fixed h2→h1 2026-10-09 for `page-has-heading-one`).

**Accessibility:** Placeholder text contrast fixed `text-surface-500` → `text-surface-400` (4.24:1 → 7.87:1 vs `bg-surface-950`). External link has `target="_blank" rel="noopener noreferrer"`.

**Gap:** No `aria-label`/`aria-labelledby` on the back button beyond visible text "Back to Catalog" (acceptable). No skip-link override needed (layout provides one).

---

### 1.7 Verify Report Page (`/verify`, `/verify/:sealId`)

**Load status:** Base route PASS (recorded); seal-ID route NOT RUN (`route-navigation-accessibility-20261102.md:68`). Static source review only for both.

**SEO metadata — P1:** `VerifyReportPage` has **no `useRouteMeta` call** while all other public pages do. `/verify` returned the generic `index.html` title in the live URL smoke (recorded in `route-navigation-accessibility-20261102.md:11`). **Missing route-specific title/description.** Add `useRouteMeta({ title, description })`.

**Functionality:**
- Resolves shortcodes (`CW-XXXXXXXX`) and full 64-char SHA-256 digests via `GET /api/reports/verify/:identifier`.
- In-flight promise dedupe cache (`inflightFetchCache`).
- Search form submits and navigates to `/verify/:clean`, while the route-param effect also calls `fetchVerification`. Current source has an in-flight promise cache keyed by identifier (`VerifyReportPage.tsx:54-70,108-115`), so concurrent identical requests are deduplicated; the earlier duplicate-request finding in `route-navigation-accessibility-20261102.md:90` is stale for the current code. **STATIC RISK remains:** different identifiers can complete out of order and overwrite the current result; stale-response handling has not been verified.
- 404 handling: sets error "Digest or shortcode not registered..." without live-region announcement (recorded P2, `:91`).
- Client-side WebCrypto PDF hash verification (drag-and-drop + file input). Drop zone is a clickable `div` with hidden file input — **keyboard-inaccessible** (recorded P1, `:83`). Needs labelled keyboard-operable trigger, associated input/help text, selected-file and error announcements.
- Renders Trust Certificate with status (verified/tampered/unregistered), profile badge, ADR-0022 statutory currency warning, 4 decoupled statutory claims, property summary grid (erf, allotment area, zoning, valuation), artifact verification drop zone, technical identifiers footer.

**Accessibility — P1 critical:** On `/verify/QA-UNKNOWN-SEAL`, axe found one button with no accessible name (recorded `:100`). Error alert renders without live-region/alert semantic (recorded P2, `:91`). POPIA zero-PII presentation claimed in header comment.

**POPIA/PII:** Header comment claims strict POPIA zero-PII. Property summary shows erf/allotment/zoning/valuation — verify these are sanitized public fields (type `SanitizedPublicVerification`). Not verifiable read-only beyond trusting the type name.

---

## 2. Shared UI Components (`src/components/ui/**`)

**Button:** Accessible primitive: `aria-busy` on loading, `disabled:pointer-events-none disabled:opacity-50`, focus ring `focus-visible:ring-2 focus-visible:ring-focus-ring`, min-h-[44px] default/sm. `destructive` variant uses raw `bg-red-600` (not a theme token) — noted but not a public-page defect. Outline/ghost variants harmonized 2026-10-28 for contrast.

**Input:** `min-h-[44px]`, focus ring via `focus-ring` token, placeholder contrast AA. Used correctly on auth pages.

**Card:** Surface-styled, flips in dark mode; `CardTitle` uses `<h2>` (not configurable heading level — beware hierarchy when nesting).

**Dialog (Radix):** Focus trap, escape-to-close, close button 44px + `aria-label="Close dialog"`. Animate-in classes are INERT (no tailwindcss-animate plugin) — documented, no visual impact.

**IconButton:** 44px target + accessible name prop.

**Label:** `@radix-ui/react-label` based.

**SkeletonBlock/Skeleton:** Dimension-matched skeletons used on Sources to prevent CLS.

**ProvenanceCard:** Used on Sources; opacity contrast fixed per OPT-016.

**DataStatusBanner / DataFreshnessPill:** Used on Sources/SourceDetail; semantic status colors.

**WebGLBackground:** Decorative; `pointer-events-none`; fixed `inset-0 z-[-1]` root (anchoring fixed 2026-10-07 CLS-REG-001).

**Common theme:** All components use `surface-*`/`primary-*`/`state-*` tokens exclusively; no raw `white`/`black`/`slate`/`zinc` for surfaces. Focus rings use `var(--focus-ring)`.

---

## 3. Layouts

**PublicLayout (`src/layouts/PublicLayout.tsx`):**
- Sticky header with brand, nav (Live Map, Catalog; desktop hidden below `md`), auth actions (Sign In/Get Started when signed out; Workbench/Sign Out when signed in).
- Mobile nav (`<md`) mirrors destinations with `min-h-[44px]`; includes Sign In for signed-out users (fixed 2026-10-10).
- Skip-to-main link; `main#main-content` `tabIndex={-1}`; `useRouteFocusReset()` on navigation.
- Footer with data jurisdiction + catalog pointer (fabricated "100% Online" and municipal-affiliation copy removed 2026-10-10).
- Desktop header/footer links now `min-h-[24px]` for WCAG 2.2 SC 2.5.8 (fixed 2026-10-10).
- Brand link keeps accessible name at all breakpoints (`sr-only sm:not-sr-only`, not `hidden`) — fixed 2026-10-07.

**AppLayout:** Out of scope (authenticated), referenced only for contrast.

---

## 4. Design Tokens (`src/index.css`)

Single source of truth (Tailwind v4 `@theme`). `primary-500 = #0e98d9`. Surfaces `surface-50`–`surface-900` flip in dark mode; `surface-950` sanctioned only inside `.public-editorial` (LPD-005, runtime pin at lines 457-476). Valid shades 50–950 only; non-standard shades silently no-op. Semantic `state-*` tokens. `focus-ring` flips `primary-600`↔`primary-400`. Typography scale semantic (`text-display-xl/lg/md`, `text-h1/h2/h3`, `text-body`, `text-small`, `text-meta`). Self-hosted fonts (no Google Fonts, LPD-011). Reduced-motion media query sets `animation/transition-duration: 0.01ms` (`.animate-spin` excepted at 1s).

---

## 5. SEO Findings (per page)

| Page | Title | Description | Canonical | Robots/noindex | Social tags | Status |
|------|-------|-------------|-----------|----------------|-------------|--------|
| `/` | ✅ set | ✅ set | ❌ none | ❌ none | static only | OK |
| `/sign-in` | ✅ set | ✅ set | ❌ none | ❌ none | static only | OK |
| `/sign-up` | ✅ set | ✅ set | ❌ none | ❌ none | static only | OK |
| `/register-tenant` | ✅ set | ✅ set | ❌ none | ❌ none | static only | OK |
| `/sources` | ✅ set | ✅ set | ❌ none | ❌ none | static only | OK |
| `/sources/:id` | ✅ dynamic | ✅ dynamic | ❌ none | ❌ none | static only | OK |
| `/verify` | ❌ missing | ❌ missing | ❌ none | ❌ none | static only | **P1** |
| `/verify/:sealId` | ❌ missing | ❌ missing | ❌ none | ❌ none | static only | **P1** |

- `useRouteMeta` writes `document.title` + `<meta name="description">` only; applied in an effect so first paint uses static `index.html` title (landing passes same string to avoid flip).
- `rel=canonical` deliberately NOT touched (canonical origin unverified). **P2** to resolve and add.
- No per-route `og:*`/`twitter:*` (crawlers that read social cards generally don't execute JS; documented trade-off).
- Authenticated `/app/*` surfaces need `noindex` (not in scope for this public audit; flagged in `route-navigation-accessibility-20261102.md:94` as P1 SEO/privacy).
- `robots.txt` returns 200 `text/plain` disallowing `/app/` and `/api/` (direct HTTP check); Lighthouse fetch timed out — measurement artifact, not a malformed file.

---

## 6. Accessibility Findings

**Keyboard navigation:** PublicLayout provides a skip link and source declares focus reset. Auth forms expose labels and named controls, but no keyboard-only run is recorded. **P1:** three catalogue groups remain click-only. **P1:** Verify PDF drop zone is a clickable `div` with a hidden input.

**ARIA:** Auth inputs labelled (`htmlFor` + `aria-label`). Sign-in/sign-up/register-tenant errors use alert/status semantics. The Verify error block is not a live region (`VerifyReportPage.tsx:237-249`); it is inaccurate to count it among announced error regions. Dialog close buttons have accessible names. Decorative icons use `aria-hidden` where inspected.

**Focus management:** `useRouteFocusReset` returns focus to `#main-content` on navigation; skips first mount and while a dialog owns focus. Dialog restores focus to trigger on close (sign-in forgot-password). Source cards have no focus target (P1).

**Contrast:** Recorded axe found 52 serious color-contrast nodes across 28 routes (shared sidebar CollapsibleSidebar + page headings) — mostly authenticated. Public-page-specific: map CTA "Load interactive map" at 3.22:1 (below 4.5:1 AA) — recorded P1. Sources badge/link composites fixed to ≥5.08:1. Sign-up contrast fixes recorded ≥3.81:1.

**Headings:** Landing mobile Lighthouse failed heading-order on an `h4` (P2). Source detail not-found fixed h2→h1 (2026-10-09). Card component `CardTitle` renders `<h2>` fixed level — hierarchy risk when nested.

**Touch targets:** 44px min on buttons/inputs/map controls. MapLibre controls `min-width/height 44px`.

**Reduced motion:** `prefers-reduced-motion` freezes transitions; motion/react `MotionConfig reducedMotion="user"`; landing defers canvas and offers ReducedMotionFallback.

**Residual/unverified:** No screen-reader walkthrough recorded for public auth routes; no keyboard-only route navigation recorded. Lighthouse A11y 100/98 is necessary but not sufficient.

---

## 7. Navigation Findings

**Working links:** All public nav links resolve (`/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/app/map`). Alias redirects `/signin`→`/sign-in`, `/signup`→`/sign-up` with `replace`.

**Broken links:** None identified statically. External source `websiteUrl` links use `target="_blank" rel="noopener noreferrer"`.

**Redirect chains:** `/signin` and `/signup` are single-hop `replace` redirects. Sign-in restores `from` (pathname+search+hash); sign-up restores pathname only (P3 asymmetry). Catch-all `*` → `/` (unknown paths show landing, no 404 — static risk, P2).

**Breadcrumbs:** `Breadcrumb` component exists but only one usage found in `src/pages` (`ValuationAppealsPage.tsx:288`). No breadcrumbs on public pages. Not a public-page defect (catalog/detail are flat), but deep-link orientation on `/sources/:id` relies on the "Back to Catalog" button only.

**Mobile vs desktop:** PublicLayout mobile nav mirrors desktop destinations; desktop nav hidden below `md`. Header CTAs responsive.

---

## 8. Prioritized Remediation Plan

**P0 (release blockers):**
1. None identified as hard release blockers on public pages from static review. (Auth trust/false-assurance blockers listed in `route-navigation-accessibility-20261102.md` are on authenticated app pages, out of scope.)

**P1 (fix before release):**
1. Add `useRouteMeta` title + description to `VerifyReportPage` for `/verify` and `/verify/:sealId` (currently missing; returns generic index.html title).
2. Make source catalog cards on `/sources` keyboard-operable: replace clickable `motion.div` with real `<Link>`/`<button>`, preserve visible focus, test Tab/Enter/Space (contextual/imagery/market sections too).
3. Make Verify PDF drop zone keyboard-operable: labelled trigger, associated hidden input + help text, announce selected-file/error state.
4. Fix map CTA "Load interactive map" contrast to ≥4.5:1 AA (currently 3.22:1).
5. Provide accessible name for the unnamed button on `/verify` unknown-seal state (axe critical).
6. Add live-region/alert announcement to Verify error alert (currently unannounced).

**P2 (fix in next cycle):**
1. Resolve canonical origin (`capewise.co.za` unverified) and add per-route `rel=canonical`.
2. Add per-route `robots`/`noindex` directives; confirm `/app/map` and protected pages are noindex while public pages stay indexable.
3. Fix landing heading-order skip (`h4` out of sequence on mobile).
4. Add per-route `og:*`/`twitter:*` social metadata (or document the deliberate static-only trade-off).
5. Sign-up: restore search+hash on post-sign-up redirect to match sign-in behavior (minor asymmetry).
6. Re-run axe/keyboard/screen-reader on public routes (no current recorded evidence for keyboard-only navigation on auth routes).

**P3 (polish / track):**
1. Sign-in inputs lack `aria-invalid`/`aria-describedby` (inconsistent with sign-up/register-tenant).
2. Register-tenant: no client-side validation beyond non-empty; server contract unverified (read-only).
3. Catch-all `*` → `/` without a 404/unknown-route state (static risk).
4. Source detail: confirm heading/empty-state structure on project/team/role detail pages (from route sweep notes).

---

## 9. Evidence & Limitations

**Recorded evidence (not re-run this session):**
- `live-public-routes.spec.ts`: 6/6 public URLs loaded, zero page errors/unhandled rejections/failed responses.
- Lighthouse 13.5.0 mobile: Landing P49/A98/SEO92 (LCP 5.5s); Sources P49/A100/SEO92 (LCP 8.0s); guest map P43/A96/SEO100.
- axe-core 4.14.0 WCAG 2.0–2.2 A/AA: 51/51 routes scanned; 29 routes had violations (1 critical button-name, 52 color-contrast across 28 routes, 24 label-content-name-mismatch across 24 routes).
- Route sweeps: 51 URLs super-admin/standard-user; 28 role-gated tenant-admin/standard-user; zero navigation/page/HTTP failures.
- `docs/qa/route-navigation-accessibility-20261102.md`, `docs/qa/ROUTE_INVENTORY.md`, `docs/qa/accessibility-audit.md`, `docs/qa/ACCESSIBILITY_AUDIT.md`.

**Limitations (read-only audit):**
- No new browser runs executed; no console/network capture on auth flows.
- No screen-reader or keyboard-only testing recorded for public routes.
- No field Web Vitals (lab Lighthouse only; p75 target ≤2.5s not measured).
- `/api/register-tenant` endpoint and Firestore rules not inspected (backend scope).
- `VERIFIED_SOURCES` seed used when unauthenticated; live Firestore catalog not confirmed.

---

---

## 10. Dashboard & User Workflow Audit (`src/pages/app/*`)

**Scope:** DashboardPage, TenantDashboard, AnalyticsPage, ProfilePage, LibraryPage, TasksPage, WatchlistsPage, BookmarksPage, SavedMapsPage, plus `src/components/dashboard/TriPanelDashboard.tsx` and shared `src/components/ui/*`. Data hooks inspected: `useProjects`, `useTasks`, `useWatchlists`, `useBookmarks`, `useSavedMaps`, `useProfile`. **Read-only audit; no source modified, no credentials used, no live calls.**

### 10.1 Per-Page Analysis

#### DashboardPage (`/app/dashboard`) — PASS (static)
- **Loading:** `Skeleton`-based page shell while `isLoading` (header + 4 grid + 2 panel skeletons). No `aria-busy` at container level (acceptable page-level).
- **Error:** Full-page `ErrorState` ("Failed to load dashboard") when `useProjects` sets `error`.
- **Empty:** Handled inside `TriPanelDashboard` ("No active projects" when `projects.length === 0`).
- **Form:** Quick-create modal (Radix Dialog) validates non-empty title via HTML `required` + disabled submit; submit disabled while creating ("Creating…"). Errors logged to console only — no user-visible error in modal. **P3.**
- **Navigation:** "Explore Map" → `/app/map`; "New Project" → modal → `/app/projects/${id}`; project cards & work-queue items → `/app/projects/${id}`. No breadcrumbs (top-level landing).
- **A11y:** Radix Dialog (focus trap, Escape, close button, ARIA title). `DialogDescription` `sr-only`. Input `autoFocus` + explicit `<label>`. Button focus ring via primitive.
- **Perf:** Projects fetched once on mount via `useProjects` (retry + `waitForAuthToBeReady`). No virtualization needed (small grid).

#### TriPanelDashboard (dependency) — DATA CONSISTENCY GAP
- Four KPI cards ("Evidence Coverage 94.8%", "Preflight Pass Rate 92.3%", "Active Agent Runs 3 active", "Cadastre Freshness CoCT GV2025") are **hardcoded mocks** with no provenance/timestamp, always rendered regardless of data.
- Work queue is static 2 items referencing `projects[0]?.id || 'proj-default'`.
- **P1:** Either wire live data or label as static/mock consistent with Analytics' "SEED DATA — DEMO" disclosure.

#### TenantDashboard (`/app/tenant-dashboard`) — PASS (static)
- **Loading:** Table body "Sourcing team list…" while `loading`; stats render initial hardcoded values then overwrite.
- **Error:** `catch` → destructive `toast` "Load Error"; resets stats to 0 / users to `[]`. No inline error UI (toast-only). **P2.**
- **Empty:** "No matching members." when `filteredTeam.length === 0`.
- **Loading:** Single `getDocs` on mount, no real-time subscription (stale until manual "Sync Workspace"). **P3.**
- **Data consistency:** `memberCount` is live (Firestore); `projectCount`/`drawingsCount`/`activeTasks` hardcoded (6/14/19) with DEMO badges. **P1** inconsistent labeling.
- **A11y:** Table `scope=col` headers, `sr-only` caption, `tabular-nums`; search `sr-only` label + `aria-label`; role pills & DEMO badge min 11px.

#### AnalyticsPage (`/app/analytics`) — PASS (static)
- **Data:** Static `REGIONAL_MARKET_DATA` seed (6 Cape Town regions), explicitly labeled "SEED DATA — DEMO" (amber banner + inline note). Not live municipal records.
- **Charts:** 4 `recharts` (AreaChart valuation trend, PieChart zoning, BarChart property type, BarChart sub-area pricing) in `ResponsiveContainer`; always render (data guaranteed). Tooltips formatted.
- **Loading:** `isFetching` (500ms simulated) → `KpiSkeleton`/`ChartSkeleton` on KPI grid + all 4 charts. BigQuery `isBqRunning` spinner; Python terminal `isTerminalRunning` + pulse dot; AI `isGenerating` spinner; CSV export `isExporting`.
- **Error:** BigQuery `bqError` inline rose-tinted; AI failure message in report box. Market tab never errors (static).
- **Empty:** BigQuery table "No active results" when `bqRows.length === 0`.
- **A11y:** Region select `sr-only` label + `aria-label`; Python selects/slider `htmlFor`/`id` + `aria-label`. Tab buttons are plain `<button>` without `role="tab"`/`aria-selected` — **minor P2.**
- **Navigation:** Tabs client-only (not deep-linkable). "View live parcel comps" → `/app/parcel/wcgp-1029`. BigQuery "Locate on Map" dispatches `gis:highlight` event + toast (no navigation).

#### ProfilePage (`/app/profile`) — PASS (static)
- **Loading:** `isSaving` shared across 4 save flows → buttons "Saving…" + disabled. No skeleton on initial load (auth context synchronous).
- **Error/Success:** Inline red/green boxes above first card. No per-field inline errors (avatar errors set global `error`). **P2.**
- **Validation:** Avatar MIME + 2MB cap (client-only). Identity: HTML `required` + maxLength 128. Map prefs: HTML `type="number"`, zoom min/max 1-20, lat/lng step 0.0001; `parseFloat`/`parseInt` with fallback defaults — invalid input silently coerced. **P1** (lenient coercion).
- **Dual-write divergence:** Map prefs written to `user_profiles` AND `useLayerPreferences` separately, no transaction — divergence risk if one fails. **P1.**
- **A11y:** Avatar `sr-only` label + `aria-label` on hidden input; identity/map/notifications `htmlFor`/`id` + `aria-label` + `required`; theme `role="radiogroup"` + `role="radio"` `aria-checked`/`aria-label`. Focus rings on all buttons.

#### LibraryPage (`/app/library`) — PASS (static)
- **Loading:** `isLoading` = OR of 5 hooks → header chip "Syncing…". No page-level skeleton (tabs render immediately).
- **Error:** None at Library level (errors live in individual hooks/pages; a failing hook yields stale/empty list with no surface). **P2.**
- **Empty:** Per-tab "No X match" with deep-link to managing route. Watchlists shows unread-alert banner.
- **Navigation:** `?tab=` param preserved via `setSearchParams`; "Open full list" + footer deep-links to 5 deep routes; "Open Map Workspace" → `/app/map`.
- **A11y:** `role="tablist"`/`"tab"`/`"tabpanel"` with `aria-selected`/`aria-controls`/`aria-labelledby`; search `sr-only` + `aria-label`; all buttons min-h-[44px] + focus ring; icons `aria-hidden`.
- **Perf:** 5 concurrent hook subscriptions/fetches on mount; lists capped at 6 per tab; client-side search filtering.

#### TasksPage (`/app/tasks`) — PASS (static), SILENT-FAILURE GAPS
- **Loading:** `useTasks` `isLoading` gates filter/sort controls; top progress bar on empty state. No skeleton on task list.
- **Error:** None surfaced to user. `useTasks` `createTask`/`updateTask`/`deleteTask` have no try/catch user feedback — Firestore failure leaves optimistic local state with no visible error and no rollback. **P0.**
- **Empty:** "No tasks yet" (Create First Task); "No tasks match your current filters" (Clear all filters).
- **Validation:** Create title required (`disabled={!newTaskTitle.trim()}`); inline edit `if (!editTitle.trim()) return;`. Due date HTML `type="date"` (no min validation).
- **CRUD flow:** `handleCreateTask` calls `createTask` without await error handling (unhandled rejection possible). Delete uses ConfirmDialog → `deleteTask`. Drag-drop: optimistic local reorder + `reorderTasks` persistence with `fetchTasks()` fallback on error.
- **A11y:** Search `sr-only` + `aria-label`; status toggle `aria-label`; edit form `sr-only` labels + `aria-label` on all inputs/selects; delete dialog AlertDialog; subtask expand `aria-label`. Drag handle + filter pills lack `aria-label` — **minor P2.**
- **Perf:** Fetched once on mount; optimistic updates for drag/reorder/status toggle; client-side filter/sort via `useMemo`.

#### WatchlistsPage (`/app/watchlists`) — PASS (static)
- **Loading:** Full-page loader with `role="status"` `aria-label="Loading watchlists"`.
- **Error:** None. `useWatchlists` `onSnapshot` errors `console.warn` only — no UI error surface. **P2.**
- **Empty:** "No watchlists configured yet" / "No alerts yet" with icons.
- **Validation:** Name required (`if (!newWatchlist.name) return;`). Prices `type="number"`, `parseInt` with `undefined` fallback — non-numeric silently omitted. **P1** (lenient).
- **CRUD:** `handleCreate` → `createWatchlist` no try/catch (unhandled rejection possible). Form resets after create.
- **Navigation:** Match log "View Map" → `markMatchLogRead` then `navigate('/app/map', { state: { queryErfNumber } })`. Comment notes coordinates aren't in log; MapPage must re-search (unverified in this scope).
- **A11y:** Inputs `htmlFor`/`id` + `aria-label`; delete `aria-label="Delete watchlist ${name}"`; loading `role="status"`.

#### BookmarksPage (`/app/bookmarks`) — PASS (static)
- **Loading:** Empty-state overlay pulse bar while `isLoading` (only when `filteredBookmarks.length === 0`). No page-level skeleton.
- **Error:** Full-page `ErrorState` ("Failed to load bookmarks").
- **Empty:** "No bookmarks yet" / "No bookmarks match your filter" + "Go to Map Workspace".
- **CRUD:** Compare toggle optimistic via context (no error surface). Live upgrade `getLiveErfRecord` in `useEffect` with empty `.catch(() => {})` — failures silently ignored, stale badge shown with no notice. **P0.**
- **Navigation:** Bookmark → "View Project" `/app/projects/${id}` / "Open Parcel" `/app/parcel/${id}` / "Open Map" `/app/map` with `state={focusErf}`.
- **A11y:** Search `sr-only` + `aria-label`; `title` attr on bookmark name. Live badge state change not announced (`aria-live`) — **P2.**
- **Perf:** `getLiveErfRecord` fires per `map-state` bookmark in `useEffect` — potential N+1 external calls. No debounce/cancellation. **P3.**

#### SavedMapsPage (`/app/saved-maps`) — PASS (static)
- **Loading:** Empty-state overlay pulse bar while `isLoading` (only when empty). No page-level skeleton.
- **Error:** Full-page `ErrorState` ("Couldn't load saved maps").
- **Empty:** `EmptyState` (`role="status"`, `aria-live="polite"`) + "Go to Map Workspace".
- **CRUD:** Delete via ConfirmDialog (AlertDialog, focus trap). No `isLoading` spinner during delete. Compare optimistic via context.
- **Navigation:** "View Project" `/app/projects/${id}`; "Open Map" `/app/map` with `state={{ savedMapId }}`.
- **A11y:** Search `sr-only` + `aria-label`; delete button visible descriptive text; ConfirmDialog ARIA; cards `title` attr on heading.

### 10.2 Cross-Cutting Findings

| Area | Finding | Priority |
|------|---------|----------|
| Loading states | Dashboard/Analytics/Profile/Bookmarks/SavedMaps declare error+loading; Tenant/Watchlists/Library handle loading/empty. Consistent `Skeleton`/full-page loader patterns. | — |
| Error states | Errors swallowed/console-only on Tasks (create/delete/update), Watchlists (listener), Bookmarks (live upgrade), TenantDashboard (toast only). No user-visible recovery. | P0/P2 |
| Empty states | All pages handle empty lists appropriately; Analytics never empty (static data). | — |
| Form validation | Required fields client-side on Dashboard/Tasks/Watchlists/Profile. Lenient coercion on Profile lat/lng + Watchlists prices. No per-field inline errors. | P1/P2 |
| Navigation | No breadcrumbs (flat `/app` landings). Deep links on Library/Bookmarks/SavedMaps; Analytics tabs not deep-linkable; Watchlists map via state. | P3 |
| Accessibility | Radix Dialog primitives on Dashboard/Tasks/SavedMaps; `role="tablist"` on Library; `role="radiogroup"` on Profile theme. Gaps: Analytics tabs lack `role="tab"`, Tasks drag handle/filter pills lack `aria-label`, Bookmarks live badge not announced, hardcoded `text-red-500`/`text-rose-600` delete buttons (dark-mode contrast unverified). | P2 |
| Performance | No virtualization (all lists <100 items — acceptable). TasksPage duplicates `localTasks` from `useTasks` (minor redundancy). Bookmarks N+1 `getLiveErfRecord` calls. Analytics `isFetching` simulated delay is UX theater on static data. | P3 |
| Data consistency | TriPanelDashboard KPIs hardcoded mocks; TenantDashboard 3/4 stats hardcoded; Profile dual-write divergence; Bookmarks silent live-upgrade failure. | P0/P1 |

### 10.3 Prioritized Remediation Plan (Dashboard Section)

**P0 — fix before release (silent failures / data integrity):**
1. TasksPage: `createTask`/`updateTask`/`deleteTask` lack try/catch user feedback + rollback. Add error state + user-visible toast/inline error. (`src/hooks/useTasks.ts`, `src/pages/app/TasksPage.tsx`)
2. BookmarksPage: `getLiveErfRecord` `.catch(() => {})` swallows errors. Surface upgrade failure or remove silent swallow. (`src/pages/app/BookmarksPage.tsx`)

**P1 — fix next cycle (data consistency / validation):**
3. TriPanelDashboard: hardcoded KPIs presented as live with no provenance. Wire live data or label static/mock. (`src/components/dashboard/TriPanelDashboard.tsx`)
4. TenantDashboard: `memberCount` live, other 3 stats hardcoded (6/14/19) with DEMO badges — inconsistent labeling. Wire live counts or uniformly mark DEMO. (`src/pages/app/TenantDashboard.tsx`)
5. ProfilePage: map prefs dual-write to `user_profiles` + `useLayerPreferences` with no transaction (divergence risk); lat/lng no range validation. (`src/pages/app/ProfilePage.tsx`)
6. Lenient form coercion: Profile lat/lng `parseFloat`/`parseInt` silently accept invalid input; Watchlists prices `parseInt` silently omit non-numeric. Add inline field validation + error messages. (`src/pages/app/ProfilePage.tsx`, `src/pages/app/WatchlistsPage.tsx`)

**P2 — polish (a11y / UX):**
7. Add `aria-label` to Tasks drag handle & filter pills; add `role="tab"`/`aria-selected` to Analytics tab buttons. (`src/pages/app/TasksPage.tsx`, `src/pages/app/AnalyticsPage.tsx`)
8. Announce Bookmarks live-status change via `aria-live="polite"` on badge/status message. (`src/pages/app/BookmarksPage.tsx`)
9. Add inline error UI on TenantDashboard (currently toast-only). (`src/pages/app/TenantDashboard.tsx`)
10. Verify color contrast: `surface-600` on `surface-50`, hardcoded `text-red-500`/`text-rose-600` delete buttons, TriPanelDashboard/TenantDashboard badges. Run `contrast-probe.mjs` on localhost:3000. (Tool: `node scripts/qa/contrast-probe.mjs --base http://localhost:3000`)

**P3 — enhancements:**
11. Deep-link Analytics tabs via URL param (currently client-only).
12. Pagination/virtualization on Watchlists match logs & Library lists if collections grow beyond ~100.
13. TenantDashboard: convert single `getDocs` to real-time subscription.
14. Dashboard quick-create: surface create errors to user (currently `console.error` only).

### 10.4 Evidence & Limitations (Dashboard Section)

- This UI/UX audit used source and recorded reports only; it did not perform credentialed logins, data mutations, or new browser route runs. Deployed behavior is not newly asserted.
- Route guards (`RequireAuth`, `RequireRole`, `TenantAuthGuard`) consistent with `docs/qa/AUTH_RBAC_AUDIT.md` and `docs/qa/ROUTE_INVENTORY.md`; all 9 dashboard pages behind authentication.
- Per AGENTS.md §18.10: no governance markers (`AGENTS.md §N`, `Spec §N`) appear in user-reachable strings in audited pages.
- For runtime checks, use the authorized test setup and retrieve credentials from the approved secret store; do not put credentials in repository documents.
  - Standard User: retrieve the ephemeral test credential from approved environment variables when a credentialed check is explicitly authorized; do not store identity values here.
  - Tenant Admin: retrieve the ephemeral test credential from approved environment variables when a credentialed check is explicitly authorized; do not store identity values here.

---
**End of dashboard & user-workflow audit section.** Read-only; no source modified.

---

## 10. Route-group UI/UX addendum — 2026-11-02

The preceding audit was authored for public routes. This addendum extends it to the major authenticated route groups using current source and the recorded route/axe/Lighthouse results. It does not claim a live visual or keyboard review of those app pages.

### Shared application shell and navigation

- **SOURCE FACT:** `AppLayout` renders a desktop sidebar outside map routes and a mobile drawer for the app shell (`src/layouts/AppLayout.tsx:159-220`). Header tools are responsive, and menu, watchlist, profile buttons have 44 px targets and names (`:254-270,333-365`). App route focus reset and a skip link are present (`:109-115,165-180`).
- **MEASURED:** the desktop axe scan found 52 serious contrast nodes across 28 routes; the report maps repeated selectors to the sidebar's “View Mode” label and browse-mode control (`src/components/layout/CollapsibleSidebar.tsx:269-300`; `route-navigation-accessibility-20261102.md:34,39`). Fix these shared colors first, then verify both themes and hover/focus states.
- **STATIC RISK:** the mobile drawer trigger has no `aria-expanded` or `aria-controls`; the fixed panel is not marked as a dialog and no focus trap, Escape handler, or focus-return logic appears in `AppLayout.tsx:182-220,264-270`. Navigation selection does not pass a close callback to `CollapsibleSidebar`; its `NavLink`s at `src/components/layout/CollapsibleSidebar.tsx:345-367` do not close the drawer. Confirm open, close, route selection, focus return, and page usability behind the drawer on mobile.
- The layout only sets `mobileMenuOpen` false on backdrop click or the close button (`AppLayout.tsx:191,205-208`); the sidebar's NavLinks do not receive a close callback. **STATIC RISK:** choosing a destination may leave the drawer open across route changes. Confirm by using the menu at mobile width.
- **NOT VERIFIED:** the route-role sweep is desktop-only and reports navigation/guard outcomes, not actual nav menu journeys. No keyboard-only or screen-reader traversal of the app sidebar/drawer is recorded (`route-navigation-accessibility-20261102.md:23-24,115-119`).

### GIS/map routes and access to nonvisual data

- **SOURCE FACT:** mobile deliberately waits for a user tap before mounting MapLibre; desktop defers to idle (`src/pages/app/MapPage.tsx:822-850`). Normal map controls expose Open Data and Table View actions (`:4232-4251`). A WebGL failure state gives browser setup guidance (`:4787-4807`), and normal loading, retry, and error states exist (`:4816-4855`).
- **MEASURED:** the guest-map Lighthouse run scored Performance 43, Accessibility 96, LCP 5.6 s and TBT 2.86 s; CTA text contrast is 3.22:1, below AA for normal text (`route-navigation-accessibility-20261102.md:33`). The mobile screenshot was taken before activating the map, so it does not establish post-load legibility or control usability (`:45`).
- **STATIC RISK:** the WebGL-unavailable branch contains no Table View/Open Data action; those controls are elsewhere in the normal map panel (`MapPage.tsx:4232-4251,4787-4807`). Whether the separate controls can be reached with WebGL unavailable is **NOT VERIFIED**. Keep a usable table or list/search path reachable without the map canvas.
- **NOT VERIFIED:** MapLibre canvas navigation by keyboard, post-load touch target sizing, floating HUD collisions at 320–375 px, full-screen escape/navigation, and alternatives for users who cannot perceive or operate a visual map.

### Workspace, operations, analytics, and property detail

- **SOURCE FACT:** Dashboard and Projects provide skeleton/error/empty states (`src/pages/app/DashboardPage.tsx:72-91`; `src/pages/app/ProjectsPage.tsx:73,125-135`). Watchlists has a loading status and explicit empty/no-alert copy (`src/pages/app/WatchlistsPage.tsx:79-83,180-216`). `LibraryPage` provides cross-links into drawings, annotations, bookmarks, saved maps, and watchlists when a category is empty (`src/pages/app/LibraryPage.tsx:245-317`).
- **STATIC RISK:** the dashboard’s project-create modal shows a “Project Title” label that is not associated with the input (`src/pages/app/DashboardPage.tsx:110-123`). The input has a placeholder, which does not replace a programmatic label. Reproduce against the label/name axe findings and associate the label with an input id.
- **MEASURED / NOT VERIFIED:** the fresh axe aggregate includes dashboard, operational, and admin routes, but selector summaries do not retain visible text. The 250 ms route sweep found no `h1` for specific project detail/team edit/role edit test IDs; this needs a longer settled-page check before calling it a defect (`route-navigation-accessibility-20261102.md:23,119`).

### Planning, zoning, heritage, and valuation workflows

- **SOURCE FACT:** Planning shows the selected geography, a horizontal 11-studio tablist, 44 px tab targets, and load/error/status/empty states (`src/pages/app/PlanningPage.tsx:352-427,431-447,464-465`). RezoningWizard has a level-one heading and labels for parcel/zoning/scenario inputs (`src/pages/planning/RezoningWizard.tsx:203,250-380`).
- **STATIC RISK:** the arrow-key handler sets the active tab from the currently selected tab but does not move focus to the next tab (`PlanningPage.tsx:400-420`). The `screening` and `reports` panels have `role="tabpanel"` but lack `aria-labelledby` (`:1045,1101`). Verify the APG tab keyboard pattern and names in the accessibility tree; long tab labels also need horizontal-scroll and 200% zoom checks.
- **STATIC FUNCTIONAL UX DEFECT:** after studio loading fails, “Retry loading studios” sets `selectedGeography` to the same value (`PlanningPage.tsx:436-441`). The data-loading effect depends on `selectedGeography` (`:185-255`), so this update does not trigger the effect again. The retry action should invoke a real reload path; verify by forcing the error state and observing a new request.
- **NOT VERIFIED:** page-specific screenshots, responsive interaction, no-data vs unavailable language, chart/table alternatives, and status/alert announcements on heritage, appeals, valuation, and analytics routes.

### Tenant and platform administration

- **SOURCE FACT:** Tenant and super-admin dashboards include visible page headings, labeled search or action controls, and table/status content (`src/pages/app/TenantDashboard.tsx:155-159,234-257`; `src/pages/app/SuperAdminDashboard.tsx:109-132,198-217`). Tenant and platform route/page access is not the same thing as verified data provenance.
- **MEASURED:** axe issues aggregate across admin routes include shared sidebar contrast and label/name mismatches (`route-navigation-accessibility-20261102.md:34,39`). Current screenshot and exact affected nodes were not retained.
- **Trust/UX blocker from recorded route audit:** the Feature Verification page and Tenant Settings can present client-generated or simulated signals as if they prove tenant isolation, immutable audit, or real API-key issuance (`route-navigation-accessibility-20261102.md:85-86`). Treat this as a trust and information-design defect until claims are backed by real server/rules evidence or clearly identified as demonstration UI.
- **NOT VERIFIED:** form flows, destructive confirmations, keyboard tables, no-permission states, contrast in both themes, and role-revocation/error behavior were not manually traversed in this workstream.

### Corrections and acceptance boundaries

- **Catalog-card correction to §1.5:** it is no longer accurate to say all four groups are click-only. The authoritative group now uses `<Link>` at `src/pages/SourcesPage.tsx:287-302`; the contextual, imagery, and commercial groups still use click-only `motion.div` elements at `:332-348,377-392,422-437`.
- **20/20 correction:** the previous test's custom checks and stale paths do not establish 20 conforming pages. The fresh axe run is **51/51 scanned**, with violations on **29/51** attempted routes; the counts are issue nodes/routes, not a pass count. The three Lighthouse audits are single mobile lab runs and are separate from axe and field Web Vitals. Full correction is appended to [`ACCESSIBILITY_AUDIT.md`](ACCESSIBILITY_AUDIT.md#3-current-evidence-and-correction--2026-11-02).
- **Current result:** **PARTIAL evidence.** Source shows many good patterns, and existing automation identifies concrete failures, but no manual keyboard/screen-reader audit, full mobile route navigation, or post-load map visual review was completed. Do not claim site-wide WCAG conformance or mobile GIS acceptance until those checks pass.

**No application or test source was changed.** The existing route, axe, and Lighthouse outcomes above are attributed to their recorded reports; no new runtime check was run for this addendum.
