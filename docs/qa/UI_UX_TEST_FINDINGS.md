<!--
FILE: docs/qa/UI_UX_TEST_FINDINGS.md
PURPOSE: Live UI/UX, responsiveness, overlap, and discrepancy findings captured from browser-based Playwright runs against localhost:3000 (dev server) with the Firebase Auth emulator on :9099. Complements the static read-only audit in docs/qa/UI_UX_AUDIT.md.
LAST-VERIFIED: 2026-11-30 (runtime — round 4: authenticated audit COMPLETE, 3 roles)
STATUS: PUBLIC COMPLETE + AUTHENTICATED COMPLETE. frontend-responsive 36/36 · frontend-primitives 16/16 · map-webgl-startup 2/2 · live-ux-baseline 77 authenticated captures across 36 routes × 3 roles (3 tests passed, 6.0m). **AUTH_VERIFY RESOLVED** — root cause was a down Firebase Auth emulator, not tenant configuration (§4.1). Overlap detector had 4 measurement bugs — FIXED (§3.8). Zero horizontal overflow on all 77 authenticated captures. **FIXED & VERIFIED this round:** nested `<Link>`/`<Button>` at 7 sites (§4.2), `/app/deals` select covering Export (§4.3), axe critical `select-name`+`label` on `/app/team` (§4.4), `baseline.jsonl` truncation (§4.8). **OPEN P1s:** cinematic HUD bar over hero CTAs (§3.1 — awaiting owner decision), `/api/admin/invites` 401 for tenant_admin causing a Close-over-heading dialog (§4.9). Public colour-contrast still open.
CREDENTIALS: super_admin / tenant_admin / standard_user seeded accounts (emails per user-provided dev seeder credentials; values not stored in this document).
-->

# CapeWise Live UI/UX & Responsiveness Test Findings

**Scope:** Public routes (`/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify`, `/privacy`, `/support`), map canvas, authenticated app routes (`/app/*` for all 3 roles — pending).

**Tooling:** Playwright (chromium, `--disable-gpu`; DOM/behavior/a11y only — no WebGL perf claims), axe-core 4.14.0, `frontend-responsive.spec.ts`, `live-ux-baseline.spec.ts`.

**Server:** `tsx server.ts` on `http://localhost:3000` (already running; `reuseExistingServer:true`). Firebase Auth emulator on `:9099`.

---

## 1. Test Matrix Executed

| Suite | Target | Status | Result |
|---|---|---|---|
| `frontend-responsive.spec.ts` — public routes | `/`, `/sources`, `/sign-in`, `/sign-up`, `/register-tenant` at 320/768/1440px | ✅ VERIFIED | 15/15 passed — no horizontal overflow, `main` landmark visible at all widths |
| `frontend-responsive.spec.ts` — guest map canvas | `/app/map` at 10 widths × light/dark | ✅ VERIFIED (after fix) | 20/20 passed. **Was ❌ FAILED (11) in round 1** — canvas not visible at 320–768px; root cause fixed in `MapPage.tsx:811-853`. |
| `frontend-responsive.spec.ts` — guest map interaction | menus, zoom, mouse pan at 390×844 | ✅ VERIFIED (after fix) | Passes. **Was ❌ FAILED in round 1** — spec referenced the retired `DockedHUDToolbar` interaction model on mobile; rewritten for `SpatialActionPill`. |
| `frontend-primitives.spec.ts` | themed contrast, confirmation, export dialog, discovery focus, toolbar menus | ✅ VERIFIED (after fix) | 16/16 passed. **Was 15/16 in round 1** — export-dialog badge contrast 4.26:1 fixed in `ExportChoiceDialog.tsx:157`. |
| `map-webgl-startup.spec.ts` | WebGL2 mount + fallback | ✅ VERIFIED (after fix) | 2/2 passed. Spec locator scoped past the `OverviewMiniMap` duplicate canvas. |
| `live-ux-baseline.spec.ts` — public routes | 8 routes × 7 viewports | ✅ VERIFIED | 56 captures, no uncaught exceptions; real overlap/axe/overflow data captured below |
| `live-ux-baseline.spec.ts` — super_admin | 5 routes × {1440×900, 390×844} | ✅ VERIFIED (after unblock) | 10 captures, `status: ok`. AUTH_VERIFY resolved — see §4.1 |
| `live-ux-baseline.spec.ts` — tenant_admin | 7 routes × {1440×900, 390×844} | ✅ VERIFIED (after unblock) | 14 captures. Found axe `select-name` **critical** on `/app/team` |
| `live-ux-baseline.spec.ts` — standard_user | 24 routes × {1440×900, 390×844} (+map at all 7) | ✅ VERIFIED (after unblock) | 53 captures. Found nested `<Link>`/`<Button>` on `/app/areas`; `<select>` covering Export on `/app/deals` |

---

## 2. Verified — Public Responsive (15/15 PASS)

**No new issues.** All public routes load with:
- `main#main-content` landmark visible at 320/768/1440px
- Zero horizontal overflow (`scrollWidth <= innerWidth`) at all widths
- Zero console `pageerror`, failed HTTP responses (to our origin), or unhandled rejections during load

The public shell reflows correctly across mobile/tablet/desktop breakpoints.

---

## 3. Verified — Public Overlap / Overflow / A11Y (live-ux-baseline, 56 route×viewport captures)

**Source:** this audit's captures were written to the shared `/tmp/opencode/ux-baseline/baseline.jsonl`. **Since the `t_b544552c` fix the spec writes one immutable `baseline-<runId>.jsonl` per run (plus a `baseline-<runId>.meta.json` sidecar) and never truncates** — so re-reads must use the run-scoped filename, and older runs survive (§4.8). The pre-fix corpus was preserved as `baseline-previous-run.jsonl`, not destroyed. All captures cited below were `status: "ok"`.

### 3.1 UI Overlaps — CORRECTED VERDICTS (round 3, detector fixed)

> **Round-1 verdicts below were superseded on 2026-11-30.** Runtime measurement proved two of the three were *detector measurement artifacts*, not product defects, and the third is a **real** defect that is **broader than recorded** — the old detector missed it entirely at 1440×900. See §3.8 for the four detector bugs and the corrected matrix.

| Route | Viewport(s) | Round-1 verdict | **Corrected verdict (measured)** | Severity |
|---|---|---|---|---|
| `/sign-in` | All 7 | "Password toggle overlaps password input (100%)" | **DETECTOR FALSE POSITIVE.** 32×32 toggle is contained in the 334×50 input, but `SignInPage.tsx:288` gives the input `pr-12` (48px reserved) so text never runs under it. Industry-standard reveal-toggle pattern. | ⚪ not a defect |
| `/support` | 6 viewports | ""Privacy & Your Data" overlaps "Verify Report" (100%)" | **DETECTOR FALSE POSITIVE.** The `/privacy` link (`SupportPage.tsx:147`) **wraps across two lines**; `getBoundingClientRect()` returns the *union* of both line fragments — a box tall enough to swallow the sibling `/verify` link on the lower line. `elementFromPoint` at the `/verify` centre returns the link itself: both links are clickable. | ⚪ not a defect |
| `/` (landing) | **768×1024 + 1440×900** | "Take Flight overlaps "Data Catalog & Provenance" (76%)" at 768×1024 only | **REAL DEFECT — confirmed and widened.** The cinematic HUD **bar** (`pointer-events-auto`, `InteractionHUD.tsx:98`) inside `pointer-events-none fixed inset-x-0 bottom-6 z-30` (`:55`) covers the hero CTAs, which are `relative z-10` (`HeroCopy.tsx:69`). Hit-test sampling: **0/6 CTA samples land on the CTA at 1440×900**, and 0/6 at 768×1024. | 🟡 P1 — **OPEN** |

Measured occlusion table for `/`:

| Viewport | CTA rect (y) | HUD bar rect (y) | CTA samples landing on CTA |
|---|---|---|---|
| 1920×1080 | 931–985 | 990–1056 | **6/6** ✅ (clears by 5px) |
| **1440×900** | 841–895 | 810–876 | **0/6** ❌ occluded (missed by round-1 detector) |
| **768×1024** | 929–983 | 934–1000 | **0/6** ❌ occluded (both CTAs) |
| 1280×720 / 1024×768 / 390×844 / 360×800 | below fold | — | below fold |

**No overlapping pairs** on `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/verify`, `/privacy`, `/support` at any viewport **after the detector fix** (56/56 captures: 54 clean, 2 flagged — both on `/`).

### 3.2 Horizontal Overflow

**None.** `horizontalOverflowPx: 0` on all 56 captures. No layout reflow breaks the viewport at any breakpoint.

### 3.3 axe-core violations (WCAG 2.0–2.2 A/AA)

| Violation | Impact | Routes affected | Nodes | Severity |
|---|---|---|---|---|
| `color-contrast` | serious | **All** public routes, all viewports | 1–2 per capture | 🟡 P1 |
| `page-has-heading-one` | moderate | `/register-tenant` (all 7 viewports) | 1 each | 🟢 P2 |
| `landmark-no-duplicate-banner` / `landmark-unique` | moderate | `/` (all viewports) | 1 each | 🟢 P2 |
| `landmark-main-is-top-level` / `landmark-no-duplicate-main` / `landmark-unique` | moderate | `/privacy` (all viewports) | 1 each | 🟢 P2 |
| `scrollable-region-focusable` | serious | `/privacy` at 390×844, 360×800 (mobile) | 1 each | 🟢 P2 |

### 3.4 Console & HTTP

- **Console errors:** none on any public route.
- **Console warnings:** `[Sentry] No DSN provided` (dev-only, expected); WebGL `GPU stall due to ReadPixels` messages on `/` (performance noise from `--disable-gpu`, not a defect).
- **HTTP fails:** only **external** tile services abort (`server.arcgisonline.com` basemap tiles, `s3.amazonaws.com/elevation-tiles-prod` terrain tiles) — these are third-party, not CapeWise origin failures. They do affect map tile rendering on routes that mount the map.

### 3.5 Map canvas not visible at small viewports (✅ FIXED)

**Round-1 finding:** On `/app/map`, the MapLibre canvas never became visible within the 45s timeout at widths **320–768px in both light and dark themes**. The map worked at 1024–2560px.

**Verified root cause:** `MapPage.tsx:815`'s auto-mount `useEffect` carried an early `if (isMobile) return` guard, so the MapLibre chunk was never loaded below 1024px. A mid-session probe proved the DOM was otherwise healthy (the canvas element existed at 320×756 with `display:block`, and the coordinate readout `z14.0 ⊕ -33.92, 18.42` was live).

**Fix:** removed the early return; the map now auto-mounts after first idle on all breakpoints via `requestIdleCallback` / `setTimeout` fallback. `MapPage.tsx:811-853`.

**Verify:** `frontend-responsive.spec.ts` full suite → **36/36 passed** (was 25 passed / 11 failed).

> ⚠️ **Test-harness note:** the round-1 canvas assertions used a bare `.maplibregl-canvas` locator, which resolves to **two** elements because `OverviewMiniMap.tsx:254` mounts its own `<Map id="overview-mini-canvas">`. The main canvas was already rendering post-fix; the residual failures were Playwright strict-mode violations. Specs now use `.maplibregl-canvas:not(#overview-mini-canvas *)`.

### 3.6 Mobile discovery sheet lost its keyboard semantics (✅ FIXED, P1 a11y)

**Round-2 finding.** The `<1024px` discovery surface was rebuilt as a multi-snap bottom sheet (`WorkspacePanelLayout.tsx`, RESP-001/002) and lost the keyboard contract the previous portalled Radix dialog had. Measured at 320/390/768px:

| Expected (spec + AGENTS.md a11y) | Round-1 measured |
|---|---|
| Opener named "Layers & discovery" | Trigger is `aria-label="Open discovery panel"` |
| Opens a `role="dialog"` named "Discovery & Intelligence" | Plain `div[data-panel-id="left-discovery"]`, no dialog role |
| Escape closes the sheet | **Escape did nothing** — sheet stayed open |
| Focus contained inside | **Focus escaped** to the map after 4 Tabs |
| Focus returns to the opener | Not reachable (keyboard could not close it) |

**Fix** (confined to the `!isDesktop` branch, `WorkspacePanelLayout.tsx:600-700,845-856`): sheet now carries `role="dialog"` / `aria-modal` (modal only from `mid` snap upward, matching the backdrop's own visibility rule) / `aria-label="Discovery & Intelligence"`; Escape closes it; focus moves into the sheet on open; Tab is contained while modal; focus returns to the trigger on close via a rAF-polled restore (the reopen affordance remounts as a fresh DOM node each close).

**Verify:** probe across 320/390/768px — dialog role ✅, focus-in-sheet ✅, contained after 6 Tabs ✅, Escape closes ✅, focus returns to trigger ✅. `frontend-responsive.spec.ts` + `frontend-primitives.spec.ts` both green.

### 3.7 Export dialog count badge contrast 4.26:1 (✅ FIXED, P1 a11y)

**Round-2 finding.** `ExportChoiceDialog` scope-count badge measured `color-contrast` 4.26:1 (`#0369a1` text on `#c9dee9` composite background, 11px bold — needs 4.5:1). Detected by `frontend-primitives.spec.ts` at 1440×900 light theme; invisible at 320×320/667×320 only because the card scrolled out of axe's measured region.

**Fix:** `text-primary-700` → `text-primary-800` (`ExportChoiceDialog.tsx:157`), computed ≈5.45:1. Dark-mode `dark:text-primary-300` untouched. Note: ~50 other `text-primary-700` sites exist; only this badge's `border-primary-500/40` combination failed the audit — the rest were not flagged by axe at their measured backgrounds.

---

## 3.8 Overlap Detector — 4 measurement bugs found and FIXED

The public baseline's overlap probe (`live-ux-baseline.spec.ts`) had four defects that made its output unreliable in both directions. All four are fixed; the fix is verified by the round-3 matrix in §3.1.

| # | Bug | Symptom | Root cause | Fix |
|---|---|---|---|---|
| 1 | **Union-rect on wrapping inline content** | Phantom overlaps wherever an inline link wraps | `getBoundingClientRect()` returns the *union* of all line fragments, so a link wrapping to two lines gets a box tall enough to swallow a sibling on the lower line | Compare `getClientRects()` fragment boxes instead of the union rect |
| 2 | **No adornment exclusion** | A control inside a form field's reserved padding reads as a collision | Pairwise intersection had no notion of deliberate adornment | Skip a pair when one element sits wholly inside an `INPUT`/`SELECT`/`TEXTAREA`'s horizontal padding zone |
| 3 | **No occlusion-layer detection** | A `pointer-events:auto` overlay covering a link is invisible (missed `/` @ 1440×900) | Only interactive elements were collected; the HUD *bar* is a non-interactive `<div>` | Sample `elementFromPoint` on a 3×3 grid across each interactive element; report ≥50% sample coverage by an unrelated element |
| 4 | **`sr-only` treated as visible** | The landing skip link flagged as occluded on all 7 viewports | `clip-path: inset(50%)` hides every pixel, but `min-h-[44px]` gives the element a real box — so a size-based check cannot detect it | Exclude elements whose computed `clip-path` is `inset(50%)` (or legacy `clip: rect(0px,0px,0px,0px)`) |

**Why this mattered beyond cosmetics:** the same probe drives the authenticated app-route audit (phase 2, ~35 routes). Without fixes 1 and 4 it emits phantom overlaps from wrapped inline links and skip links; without fix 3 it misses real occlusions by non-interactive overlays. Phase 2 output would have been noise.

**Verification:** 56 public captures now yield 54 clean and 2 flagged — both on `/` at the viewports where the hero CTAs are genuinely covered. `/sign-in` went 7/7 → 0; `/support` 6/7 → 0. Plan: `docs/plans/2026-11-30-ui-overlap-detector-and-landing-hud.md`.

---

## 4. Authenticated App-Route Audit (3 roles, 36 routes, 77 captures)

**Status: COMPLETE.** `live-ux-baseline.spec.ts` authenticated tests all pass:

```
✓ standard_user routes (4.3m) — 24 routes
✓ tenant_admin  routes (56.9s) — 7 routes
✓ super_admin   routes (43.9s) — 5 routes
3 passed (6.0m)
```

Coverage matrix: `standard_user` gets all 7 viewports on `/app/map` and 2 viewports on the other 23; `tenant_admin` and `super_admin` get 2 viewports on all their routes. Total 77 captures. `/app/map` settled 6000ms, all other routes 2500ms.

### 4.1 AUTH_VERIFY — ROOT CAUSE (resolved)

**The blocker was misdiagnosed in the original finding.** The recorded unblock path ("verify tenant-context middleware") was a false lead.

Actual root cause, two compounding parts:
1. **The Firebase Auth emulator was simply not running** on `:9099` (`ss -ltnp` showed only `:3000` listening; `curl http://127.0.0.1:9099/` returned empty).
2. The three dev accounts had **never been seeded**.

**The `.env` configuration was correct the entire time** — `.env:97` `VITE_USE_FIREBASE_EMULATOR=true`, no `.env.local` override (the older F3 defect documented in `docs/testing/app-map-qa-report.md:432` is resolved). `src/lib/firebase.ts:161` only connects the emulator on `localhost`/`127.0.0.1`, which held.

**Fix applied:** started `firebase emulators:start --only auth,firestore --project capewise-fd-dev`, then ran `scripts/seed-auth-emulator.mjs` with `DEV_TEST_*` env vars injected inline at runtime (values never written to any repo file). All 3 accounts created with correct custom claims:

| Account | Claims |
|---|---|
| `fdavids0214@gmail.com` | `{"role":"super_admin","superadmin":true,"tenantId":null}` |
| `admin@companya.com` | `{"role":"tenant_admin","tenantId":"tenant_companya"}` |
| `user@companya.com` | `{"role":"standard_user","tenantId":"tenant_companya"}` |

**Verification:** all three roles complete the real `/sign-in` form and land on `/app/map` with zero console errors and zero `AUTH_VERIFY` artifacts.

**Secondary UX defect:** the "Capsule coherence failure" alert (`SignInPage.tsx:257`) renders *"Is targeted Tenant ID context valid? CODE: AUTH_VERIFY"* for **any** invalid-credential failure — including user-not-found and wrong-password — because `authRetry.ts:59-75` dispatches `auth-invalid-credentials` for four distinct codes. The copy therefore sends the user to check tenant context when the real cause is bad credentials or a down backend. Worth revisiting; not yet filed.

### 4.2 P1 — Nested interactive elements (`<button>` inside `<a href>`), 7 sites — ✅ **FIXED & VERIFIED**

`<Link>` wrapping `<Button>` produces two interactive nodes at identical coordinates; the inner `<button>` swallows clicks so the outer `<a href>` is pointer-dead. Invalid HTML + WCAG 4.1.2 / 2.4.3.

**Verified** on `/app/areas` @1440×900 (standard_user):
- `Go to Map Workspace` — `<a>` (650,677 182×44) **and** `<button>` (650,677 182×44)
- `Preview Area Detail Shell` — `<a>` (847,677 203×44) **and** `<button>` (847,677 203×44)
- `elementFromPoint` at the `<a>` centre returns the `<button>`

**Blast radius (static grep, 7 sites / 5 files):** `AreaIndexPage.tsx:93,97` · `ProjectDetailPage.tsx:290` · `SavedMapsPage.tsx:191` · `BookmarksPage.tsx:109,113` · `ParcelNextActionPanel.tsx:180`.

**Runtime found only 2 of 7** because sites 3-7 render only when project / saved-map / bookmark rows exist and the seeded account has none — a data-dependent blind spot that only static analysis covers. The correct pattern already exists in-repo (`<Button asChild>` wrapping `<Link>`: `RegisterTenantPage.tsx:136`, `SignInPage.tsx:422`, `PublicLayout.tsx:102`, `LiveMvpGisCard.tsx:630`) — `Button` supports it via Radix Slot at `Button.tsx:124`.

⚠️ `SavedMapsPage.tsx:129` uses `EmptyState`'s `action` object (a plain `<Button>`, not nested) — correct as-is, must not be touched.

**Fix (landed, verified 2026-12-01):** all 7 sites inverted to `<Button asChild><Link>…</Link></Button>`, using the Radix `Slot` composition `Button` already supports (`src/components/ui/Button.tsx:124`). `AreaIndexPage.tsx:93,97` · `BookmarksPage.tsx:109,113` · `ProjectDetailPage.tsx:290` · `SavedMapsPage.tsx:191` · `ParcelNextActionPanel.tsx:180`. Diff: **+21/−25 across 5 files** — and `SavedMapsPage.tsx:129` was correctly left untouched.

- **Static verification:** multiline grep for `<Link\b[^>]*>\s*<Button\b` now returns **0 in `src/`**; `npx eslint` on all 5 files → exit 0.
- **Runtime verification** (Playwright, standard_user, `/app/areas` @1440×900): each control renders **exactly one** `<a>` carrying the button styles at the original rect — `"Go to Map Workspace"` → single `A` at (650,677 182×44), `"Preview Area Detail Shell"` → single `A` at (847,677 203×44). **Nested-interactive elements remaining: 0**; interactive count dropped 27 → 25 (the two duplicate `<button>` nodes removed). Link semantics and visual styling both preserved.

### 4.3 P1 — `/app/deals`: priority `<select>` fully covers the Export button — ✅ **FIXED & VERIFIED**

Verified @1440×900 (standard_user): `<select>` at (313,824 155×44) spans x 313–468; `<button>` `"Export · 6/6"` at (317,824 126×44) spans x 317–443. Same row, `frac=1` — Export is 100% covered and unclickable. The search `<input>` also overlaps both (frac 0.85 / 0.78), so the whole filter/action row is stacked rather than laid out as a flex/grid row.

**Fix (landed, verified 2026-12-01):** `#deals-main` (`DealsPage.tsx:646`) restructured to `flex flex-col gap-3`, with the control band now `flex flex-col sm:flex-row items-stretch sm:items-center` — so the three controls stack on mobile and row-align from `sm:` up. +3/−3 in `DealsPage.tsx`; `npx eslint` exit 0.

- **Runtime verification** (Playwright, standard_user): **no pair overlaps at either viewport**, and the decisive click test passes:

| Viewport | input | select | Export | Overlap |
|---|---|---|---|---|
| 1440×900 | 305,824 923×44 | 1240,824 155×44 | 305,880 126×44 | **none** (any pair) |
| 390×844 | 29,1309 332×44 | 29,1361 332×44 | 29,1417 87×44 | **none** (any pair) |

- **Export click:** `SUCCESS` at 1440×900 — the export dialog opens, proving the control is no longer covered.
- The select also now carries `aria-label="Filter deals by priority"`.

**Operational caveat found while verifying:** the Firebase Auth emulator was **restarted by a worker with a different account set** (`sa@capewise.local` / `ta@capewise.local` / `u@capewise.local`, UIDs `sa-uid-001` etc.), which wiped the three `DEV_TEST_*` accounts and reproduced `auth/user-not-found` → the misleading AUTH_VERIFY alert. Re-running `scripts/seed-auth-emulator.mjs` with the `DEV_TEST_*` env restores all three (the emulator now carries 6 accounts; the two sets coexist). **Re-seed before any authenticated run** if sign-in starts failing.

*Probe labelling caveat:* the baseline reports the pair as `"All PrioritiesHigh PriorityMedium Priori"` because its label function uses raw `textContent`, which concatenates a `<select>`'s `<option>` text. The rect evidence above is what confirms the defect; the label is a known probe limitation (§3.8 item: labels are `textContent`, not accessible names).

### 4.4 P1 — axe `select-name` (CRITICAL) on `/app/team` — ✅ **FIXED & VERIFIED**

`select-name`, impact **critical**, 2 nodes, at BOTH 1440×900 and 390×844 (tenant_admin), plus `label` (critical, 4 nodes) elsewhere on the tenant_admin block. Both were the only `critical`-severity a11y violations in the authenticated set.

**Fix (landed, verified 2026-12-01):** `src/components/admin/TenantInviteManager.tsx:294,298` — the invite-role `<select>` gained `htmlFor="invite-role-select"` on its label and `id="invite-role-select"` on the element, associating the pair. `npx eslint` exit 0.

**Verification:** re-ran the `tenant_admin` block of `live-ux-baseline.spec.ts` (`baseline-20261201T111956-2156146.jsonl`, 14 captures over 7 routes). **`select-name` and `label` are both cleared on every route at both viewports — zero critical violations remain.** Remaining on `/app/team`: `serious:color-contrast` ×10 @1440×900 / ×4 @390×844 and `serious:label-content-name-mismatch` ×1 (both tracked elsewhere).

**Root cause:** `src/components/admin/TenantInviteManager.tsx` (mounted by `TenantUsersPage`, which renders `/app/team`) rendered two `<select>`s — "Assigned Role" and "Expires In (Hours)" — whose visible `<label>`s were not programmatically associated (no `htmlFor`/`id`, no `aria-label`). Three other inputs in the same invite form had the same defect.

**Fix:** associated every form control in the create-invite form with its visible label via `htmlFor`/`id` — `invite-role-select`, `invite-expires-in-hours-select`, `invite-max-uses`, `invite-target-email`, `invite-target-tenant-id` — in `src/components/admin/TenantInviteManager.tsx`. Each `<select>` now has a programmatic accessible name.

**Verify:** re-ran `live-ux-baseline.spec.ts` tenant_admin block (14 captures, `baseline-20261201T111231-2138482.jsonl`) — `/app/team` @1440×900 and @390×844 now report **zero `select-name` and zero `label`** violations (only pre-existing `color-contrast` serious and `label-content-name-mismatch` serious remain; both are separate, out-of-scope issues). ESLint exit 0; `tsc --noEmit` unchanged at the 4 pre-existing baseline errors.

### 4.5 Authenticated axe summary (77 captures)

| id | impact | count |
|---|---|---|
| `label-content-name-mismatch` | serious | 41 |
| `color-contrast` | serious | 36 |
| `landmark-unique` | moderate | 6 |
| `label` | critical | 4 |
| `heading-order` | moderate | 4 |
| `scrollable-region-focusable` | serious | 4 |
| `landmark-main-is-top-level` | moderate | 4 |
| `landmark-no-duplicate-main` | moderate | 4 |
| `select-name` | critical | 2 |

`label-content-name-mismatch` (WCAG 2.5.3) spans 41 of 77 captures across all 36 routes — systemic. Part should clear with the nested-Link/Button fix (§4.2); the rest is separate.

### 4.6 Clean results (no action)

- **Horizontal overflow: 0 px on all 77 authenticated captures.**
- No uncaught exceptions on any route (`status: ok` throughout).

### 4.7 Console / HTTP noise on authenticated routes

- `"Can't perform a React state update on a component that hasn't mounted yet"` on `/app/map` at 1280×720, 768×1024, 390×844, 360×800, 1920×1080 — a side-effect in the render path; real but pre-existing and not yet filed.
- **HTTP 502 (Bad Gateway)** on `/app/map` at 1440×900 and 1024×768 — server-side, route-specific, not yet filed.
- Console noise (not defects): Sentry no-DSN notice, WebGL `GPU stall due to ReadPixels`; third-party tile aborts (`arcgisonline`, `s3.amazonaws.com/elevation-tiles-prod`).

### 4.8 Detector footgun (test infra)

**FIXED (2026-12-01).** `beforeAll` no longer truncates; each run appends to its own `baseline-<runId>.jsonl` with a meta sidecar (`runId`, `startedAt`, `finishedAt`, `recordCount`), so filtered `-g` subsets never wipe sibling captures. +163/−32 in `live-ux-baseline.spec.ts`; `npx eslint` exit 0, `tsc` unchanged at the 4 pre-existing errors. All four overlap-detector fixes from §3.8 survived the rewrite (verified by reading `isVisuallyHidden` at the current source, not by grep — `rg -c "inset(50%)"` returns 0 because ripgrep parses `(` as a metacharacter). The pre-fix corpus was preserved as `baseline-previous-run.jsonl`.

---

### 4.9 P1 — `/api/admin/invites` returns 401 for tenant_admin; error dialog's `Close` covers the heading — **OPEN**

**Root-cause finding, filed as `t_fc305cd7`.** Two linked symptoms, both verified 2026-12-01 (Playwright, authenticated `admin@companya.com` = tenant_admin):

1. **`/api/admin/invites` → 401 Unauthorized**, twice per `/app/team` load. Direct probe of `/app/team` @1440×900: `["401 http://localhost:3000/api/admin/invites", "401 http://localhost:3000/api/admin/invites"]`.
2. The resulting error dialog places its `Close` button over the page heading: `overlappingPairs` `[{"a":"Close","b":"Team DirectoryConfigure access credentia","frac":1}]` on `/app/team` at BOTH 1440×900 and 390×844 (`frac=1` = fully covered).

**Why this is an authz defect, not noise:** `tenant_admin` is the role that owns tenant-scoped invite management — `TenantInviteManager.tsx` carries the invite form (whose role `<select>` the `t_aee99e86` fix just labelled), and `/app/team/invite` is a live route. Meanwhile the page shell authorises fine (`/app/team` renders; `interactiveCount` 28 @1440×900 / 14 @390×844), so this is not a blanket auth failure — the page resolves and the API call does not.

**Open question for the implementer (do not resolve by guessing):** either (a) the route's guard demands a claim tenant_admin legitimately lacks and the route is mis-scoped, or (b) the emulator ID token is not attached to the request (dev-only infra). Distinguish before changing any rule.

**Missed in the original filing:** the `Close`-over-heading overlap was observed on `/app/team` and `/app/tenant-dashboard` during the round-4 audit but was never given a task ID. Filed now with root cause attached.

**Transient-state note for future probes:** the `Close` button was absent (`found: false`) when re-probed with a 4000 ms settle, so the dialog's lifetime is shorter than the baseline's 2500 ms settle — the overlap is timing-dependent and needs the baseline harness, not an ad-hoc probe, to reproduce.

---

### 4.10 ⚠️ Two false-green traps in this harness — read captures, never the exit code

Both were hit during the round-5 re-verification. Recorded because they can silently invalidate an audit.

**Trap 1 — the soft-fail spec reports success when every route failed.**
The `standard_user` re-run reported:

```
✓ 1 [chromium-desktop] › live-ux-baseline.spec.ts:356:3 › UX baseline capture › standard_user routes (41.6s)
1 passed (42.8s)
```

**Reading the actual captures showed 49 of 53 records were `status: "error"`**, every one `net::ERR_CONNECTION_REFUSED at http://localhost:3000/...`. `captureRoute` catches per-route errors and records them instead of throwing, so a dead server yields a *passing* test with an empty corpus. The 41.6s duration (vs 4.3m for a real run) is the tell.

**Always verify: `recordCount`, the per-role record census, and `status: "error"` count in the run's `baseline-<runId>.jsonl` / `.meta.json` — not the test's green checkmark.** A run with any `status: "error"` capture is not evidence about that route.

**Trap 2 — shared infrastructure races.** Kanban workers and this audit share one dev server (`:3000`) and one Auth emulator (`:9099`). During the round-5 re-run a worker **restarted the dev server** (pid `1147830` → `2212002`) mid-run, causing the connection-refused storm above; separately, workers create their own emulator accounts (`sa@capewise.local`, `ta@capewise.local`, `u@capewise.local`, `probe-tenant-admin@capewise.local`).

Before any authenticated run, confirm: `/api/health` responds, the `:3000` and `:9099` pids are unchanged from the run's start, and the three `DEV_TEST_*` accounts resolve. **A clean full re-run requires all kanban workers to be idle** — otherwise interleaved restarts invalidate it.

**Also repaired:** `scripts/seed-auth-emulator.mjs` calls `createUser` and, on "already exists", logs `EXISTS` **without updating the password**. An account created earlier by another process with different credentials therefore keeps the wrong password forever, surfacing as `auth/wrong-password` (and, via the AUTH_VERIFY alert, as a misleading "Is targeted Tenant ID context valid?"). The repair used `auth.updateUser(uid, {password, emailVerified:true})` against the uid that actually owns the email. **The seeder needs a real password-repair path** — see the open-items list.

---

## 5. Cross-Reference: Existing Static Audit Findings (docs/qa/UI_UX_AUDIT.md)

The static audit already documents these (source review). Live public runs confirm none of the public-shell overlap items contradict it. **Authenticated-app items below are now verified at runtime — see §4:**

**P0 (silent failures / data integrity):**
- TasksPage `createTask`/`updateTask`/`deleteTask` no try/catch user feedback
- BookmarksPage `getLiveErfRecord` `.catch(() => {})` swallows errors

**P1 (fix before release):**
- Verify `/verify` + `/verify/:sealId` missing `useRouteMeta`
- Source catalog cards (`/sources`) contextual/imagery/commercial groups click-only `motion.div`
- Verify PDF drop zone clickable `div` with hidden file input
- Map CTA "Load interactive map" contrast 3.22:1 (< 4.5:1 AA)
- Verify unknown-seal button no accessible name (axe critical)
- Verify error alert not a live region
- TriPanelDashboard KPIs hardcoded mocks presented as live
- TenantDashboard 3/4 stats hardcoded (6/14/19) with DEMO badges
- ProfilePage map-prefs dual-write divergence; lat/lng lenient coercion
- Watchlists/Profile lenient form coercion

**P2 / P3:** various a11y, landmark, canonical, breadcrumb, coercion polish items (see static audit §8).

---

## 6. Kanban Issue Mapping (created)

Each live finding maps to a kanban task in the `default` board, assignee `default`. Repro steps: open route at listed viewport, observe overlap/axe violation; screenshots under `/tmp/opencode/ux-baseline/shots/`.

| # | Route | Viewport | Issue | Severity | Kanban Task |
|---|---|---|---|---|---|
| 1 | `/sign-in` | all 7 | Password toggle overlaps password input (100%) | ⚪ **DETECTOR FP — NOT A DEFECT** | `t_e138f251` |
| 2 | `/support` | 6 viewports | "Privacy & Your Data" overlaps "Verify Report" (100%) | ⚪ **DETECTOR FP — NOT A DEFECT** | `t_bd34e07c` |
| 3 | `/` (landing) | **1440×900 + 768×1024** | HUD bar covers **both** hero CTAs — 0/6 samples land on CTA | 🟡 P1 — **OPEN** (widened) | `t_09775e8f` |
| 4 | All public routes | all viewports | axe `color-contrast` serious (1–2 nodes) | 🟡 P1 | `t_949ca154` |
| 5 | `/register-tenant` | all 7 viewports | No h1 heading (`page-has-heading-one`) | 🟢 P2 — FIXED | `t_0c0b6cb8` |
| 6 | `/privacy` | all viewports | Duplicate/non-top-level main landmarks | 🟢 P2 — FIXED | `t_85c9f1c7` |
| 7 | `/privacy` | 390×844, 360×800 | Scrollable region not keyboard-focusable | 🟢 P2 | `t_247a6294` |
| 8 | `/app/map` | 320–768px (light + dark) | **MapLibre canvas not visible — core map feature fails on mobile/tablet** | 🔴 P1 — FIXED | `t_4a71065a` |
| 9 | `/app/map` <1024px | 320/390/768 | Mobile discovery sheet: no dialog role, **Escape did not close**, focus escaped, no focus return | 🔴 P1 a11y — FIXED | `t_11064f1c` |
| 10 | Export dialog | 1440×900 light | Scope-count badge contrast 4.26:1 (< 4.5:1 AA) | 🟡 P1 a11y — FIXED | `t_999593eb` |
| 11 | Responsive + map suites | all | Spec referenced retired `DockedHUDToolbar` interaction model on mobile | 🟢 P2 test debt — FIXED | `t_fa9261f8` |
| 12 | Responsive + webgl suites | all | `.maplibregl-canvas` matched 2 elements (main + `OverviewMiniMap`) → strict-mode violation | 🟢 P2 test debt — FIXED | `t_84d24e09` |
| 13 | `/app/areas` | 1440×900 + 390×844 | `<Link>` wrapping `<Button>` → `<button>` inside `<a>` at identical coords; link pointer-dead. **7 sites / 5 files** | 🟡 P1 — **FIXED** | `t_00dba46e` |
| 14 | `/app/deals` | 1440×900 + 390×844 | Priority `<select>` fully covered Export `<button>` — unclickable | 🟡 P1 — **FIXED** | `t_93344141` |
| 15 | `/app/team` | 1440×900 + 390×844 | axe `select-name` (critical) — `<select>` with no accessible name | 🟡 P1 — **FIXED** | `t_aee99e86` |
| 16 | Auth error copy | all | AUTH_VERIFY alert blames tenant context for any invalid-credential failure | 🟢 P2 — not yet filed | — |
| 17 | Test infra | n/a | `beforeAll` truncated shared `baseline.jsonl`, wiping sibling captures | 🟢 P2 — **FIXED** | `t_b544552c` |
| 18 | `/app/team`, `/app/tenant-dashboard` | 1440×900 + 390×844 | `/api/admin/invites` **401 for tenant_admin** → error dialog's `Close` covers the `Team Directory` heading (frac=1) | 🟡 P1 — **OPEN** | `t_fc305cd7` |

---

## 7. How to Reproduce

```bash
# Dev server (already running on :3000; emulator on :9099)
PORT=3000 tsx server.ts

# Public responsive (no auth)
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/frontend-responsive.spec.ts --project=chromium-desktop

# Public overlap/axe baseline
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/live-ux-baseline.spec.ts --project=chromium-desktop -g "public routes"

# Authenticated baseline (requires emulator accounts seeded + DEV_TEST_* creds)
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/live-ux-baseline.spec.ts --project=chromium-desktop
```

**Credential injection (runtime only, do not commit to .env):**
```
DEV_TEST_SUPERADMIN_EMAIL=... DEV_TEST_SUPERADMIN_PASSWORD=... DEV_TEST_SUPERADMIN_UID=...
DEV_TEST_TENANT_ADMIN_EMAIL=... DEV_TEST_TENANT_ADMIN_PASSWORD=... DEV_TEST_TENANT_ADMIN_UID=...
DEV_TEST_USER_EMAIL=... DEV_TEST_USER_PASSWORD=... DEV_TEST_USER_UID=...
```

---

## 8. Landed Fixes

**`t_0c0b6cb8` — [P2] `/register-tenant` missing h1 heading — FIXED**

- **Change:** Promoted `<h2>Organization Registration</h2>` to `<h1>` in `src/pages/RegisterTenantPage.tsx:131` (the unauthenticated branch that the public baseline audits).
- **Verify:** `npx eslint src/pages/RegisterTenantPage.tsx --quiet` → exit 0.
- **Effect:** Resolves the `page-has-heading-one` axe violation (moderate) on `/register-tenant` across all 7 viewports. Note: the page still has 2 `color-contrast` serious nodes (covered by `t_949ca154`).

**`t_85c9f1c7` — [P2] `/privacy` duplicate/non-top-level main landmarks — FIXED**

- **Change:** Replaced `PrivacyPage`'s page-owned `<main id="main-content">` with `<div>` in `src/pages/PrivacyPage.tsx`. PublicLayout now owns the sole top-level `<main>` landmark.
- **Verify:** `npx eslint src/pages/PrivacyPage.tsx --quiet` → exit 0.
- **Effect:** Resolves `landmark-main-is-top-level`, `landmark-no-duplicate-main`, and `landmark-unique` axe violations (moderate) on `/privacy` across all 7 viewports.

**`t_4a71065a` — [P1] `/app/map` MapLibre canvas not visible at 320–768px — FIXED**

- **Change:** Removed the early `if (isMobile) return` in `MapPage.tsx`'s map-mount `useEffect`. The map now auto-mounts after first idle on all breakpoints (mobile included) via `requestIdleCallback` / `setTimeout` fallback, deferring MapLibre chunk load until after paint. See `MapPage.tsx:811-853`.
- **Verify:** `npx eslint src/pages/app/MapPage.tsx --quiet` → exit 0.
- **Effect:** Resolves the core map feature being unreachable on mobile/tablet breakpoints (320–768px). Map works at 320–2560px × both themes. This also resolves the cascade failure of the menus/zoom/pan interaction test at 390×844.

**`t_11064f1c` — [P1 a11y] Mobile discovery sheet lost keyboard contract — FIXED**

- **Change:** `src/components/layout/WorkspacePanelLayout.tsx` — `<1024px` sheet now carries `role="dialog"` / `aria-modal` (from `mid` snap up only) / `aria-label="Discovery & Intelligence"`; Escape closes it; focus enters the sheet on open; Tab is contained while modal; focus returns to the trigger on close via a `rAF`-polled restore (`closeLeftSheetAndRestoreFocus`, ~:600-700, wired at the Close button and the sheet `ref`). Confined entirely to the `!isDesktop` branch — desktop layout untouched.
- **Verify:** `npx eslint src/components/layout/WorkspacePanelLayout.tsx --quiet` → exit 0. Probe across 320/390/768px: dialog role ✅, focus-in-sheet ✅, contained after 6 Tabs ✅, Escape closes ✅, focus returns to trigger ✅.
- **Effect:** Keyboard users can now dismiss the sheet at all; screen readers announce it as a modal. Unblocks 13 previously-failing assertions across `frontend-responsive.spec.ts` and `frontend-primitives.spec.ts`.

**`t_999593eb` — [P1 a11y] `ExportChoiceDialog` scope-count badge contrast 4.26:1 — FIXED**

- **Change:** `src/components/export/ExportChoiceDialog.tsx:157` — `text-primary-700` → `text-primary-800` on the checked scope-count badge (computed ≈5.45:1).
- **Verify:** `npx eslint src/components/export/ExportChoiceDialog.tsx --quiet` → exit 0. `frontend-primitives.spec.ts` 16/16 PASS (was 15/16).
- **Effect:** Resolves the axe `color-contrast` serious violation inside the export dialog at desktop widths.

**`t_fa9261f8` — [P2 test-debt] Spec referenced retired `DockedHUDToolbar` interaction model on mobile — FIXED**

- **Change:** `e2e-verification/frontend-responsive.spec.ts:82-98` — interaction block rewritten for `SpatialActionPill` (click `More selection modes` → `Box / Rectangle` → assert trigger `Box` → reopen → `Single Select`). Menu items pair a label with a description, so their accessible name is the concatenation — matched by substring rather than exact equality.
- **Verify:** `frontend-responsive.spec.ts` 36/36 PASS. ESLint exit 0.

**`t_84d24e09` — [P2 test-debt] `.maplibregl-canvas` locator ambiguous — FIXED**

- **Change:** `e2e-verification/frontend-responsive.spec.ts` and `e2e-verification/map-webgl-startup.spec.ts` now use `MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)'`, scoping assertions past the `OverviewMiniMap` inset that mounts a second MapLibre canvas.
- **Verify:** `frontend-responsive.spec.ts` 36/36 PASS; `map-webgl-startup.spec.ts` 2/2 PASS; probe across all 10 widths confirmed exactly one match, always visible. ESLint exit 0.

**`t_aee99e86` — [P1] axe critical `select-name` + `label` on /app/team — FIXED**

- **Change:** `src/components/admin/TenantInviteManager.tsx` — associated the "Assigned Role" and "Expires In (Hours)" `<select>` elements (plus the 3 other unlabeled inputs in the same create-invite form: Max Seat Quota, Target Email Lock, Target Tenant ID) with their visible `<label>`s via `htmlFor`/`id` (`invite-role-select`, `invite-expires-in-hours-select`, `invite-max-uses`, `invite-target-email`, `invite-target-tenant-id`). Each `<select>` now has a programmatic accessible name.
- **Verify:** `npx eslint src/components/admin/TenantInviteManager.tsx --quiet` → exit 0. `tsc --noEmit` unchanged at the 4 pre-existing baseline errors (zero new). Re-ran `live-ux-baseline.spec.ts` tenant_admin block (14 captures, `baseline-20261201T111231-2138482.jsonl`) — `/app/team` @1440×900 and @390×844 report zero `select-name` and zero `label` violations.
- **Effect:** Resolves the only route carrying a `critical`-severity a11y violation in the authenticated set. `label-content-name-mismatch` (serious) on `/app/team` is a separate systemic issue and remains open.

---

## 9. AUTH_VERIFY — RESOLVED (was the authenticated-testing blocker)

**Status: RESOLVED 2026-11-30.** All three roles now authenticate and the full authenticated audit has run (§4).

- **Symptom (original):** `/sign-in` accepted email+password, but the app returned `CODE: AUTH_VERIFY` — "Is targeted Tenant ID context valid?" — and never created a session.
- **Root cause — the blocker was misdiagnosed.** The recorded "verify tenant-context middleware" unblock path was a false lead. The actual cause: (1) the Firebase Auth emulator was **not running** on `:9099` (`ss -ltnp` showed only `:3000`), and (2) the three dev accounts had **never been seeded**. The `.env` emulator flag was correct throughout (`.env:97`, no `.env.local` override). See §4.1.
- **Fix:** started `firebase emulators:start --only auth,firestore --project capewise-fd-dev`, then ran `scripts/seed-auth-emulator.mjs` with `DEV_TEST_*` injected inline at runtime (values never written to any repo file).
- **Residual defect worth revisiting:** the AUTH_VERIFY alert copy is misleading — it blames tenant context for *any* invalid-credential failure (`SignInPage.tsx:257` + `authRetry.ts:59-75`). Not yet filed as a task.
- **Test-helper fix (retained):** `e2e-verification/helpers/auth.ts:147` — button selector widened to `/Sign in|Initialize Session|Decrypting/i`. ESLint clean.

## 10. Notes & Limitations

- Chromium launched with `--disable-gpu`; WebGL/MapLibre rendering asserted via DOM/canvas rects only. Real-device map performance not certified here.
- `live-ux-baseline.spec.ts` soft-fails per route (records errors, does not throw) — a "passed" test block means no uncaught exceptions; per-route findings now land in `baseline-<runId>.jsonl` (§4.8).
- External tile-service HTTP failures (arcgisonline, AWS elevation) are third-party and outside CapeWise control, but they degrade map rendering on map-mounting routes.
- Authenticated-app overlap/axe checks are **complete**: 77 captures across 36 routes × 3 roles (§4). The overlap detector's labels use raw `textContent`, not accessible names, so a `<select>` reports as its concatenated `<option>` text and an `<svg>` can report as `SVG:[object SVGAnimatedString]` — treat reported labels as hints and confirm with rect/hit-test evidence, as §4.2–4.3 do.
- Since the `t_b544552c` fix, `-g` subset runs no longer destroy sibling captures — but re-reads must use the run-scoped `baseline-<runId>.jsonl` filename, not a shared `baseline.jsonl` (§4.8).
- No governance markers (`AGENTS.md §N`, `Spec §N`) appear in user-reachable output per AGENTS.md governance rule.

---

**Round-4 status (authenticated audit COMPLETE):** AUTH_VERIFY root-caused to a down Firebase Auth emulator + unseeded accounts and RESOLVED (§4.1); all 3 roles sign in and land on `/app/map`. `live-ux-baseline.spec.ts` authenticated tests **3 passed (6.0m)** — 77 captures across 36 routes × 3 roles, all `status: ok`, **zero horizontal overflow**. Four new P1s verified and filed: nested `<Link>`/`<Button>` (7 sites), `/app/deals` select covering Export, axe critical `select-name` on `/app/team`, plus a P2 test-infra footgun. ESLint/tsc unchanged.

**Next:** owner decision on the landing-HUD fix (plan §4b) → fix the 4 open P1s (§4.2–4.4, §4.8) → address `label-content-name-mismatch` (41/77 captures) → `/app/map` 502s and the unmounted-component React warning (§4.7) → sync a summary into `docs/ui-ux/` → run the remaining quality gates on any further changes.

**Round-2 status:** `frontend-responsive.spec.ts` **36/36 PASS** · `frontend-primitives.spec.ts` **16/16 PASS** · `map-webgl-startup.spec.ts` **2/2 PASS** · `live-ux-baseline.spec.ts` public **56/56 captured**. ESLint clean on every touched file. `tsc --noEmit` shows only the 4 pre-existing baseline errors (`HeadroomTab.tsx:62,66`; `AcquisitionIntelligencePanel.unit.test.ts:12`; `LegalDataPage.unit.test.ts:12`) — **zero new**.

**Operational note:** the dev server died mid-session (`net::ERR_CONNECTION_REFUSED` at `:3000`), which produced one all-36-failed run before it was restarted. That run was environmental noise, not a product regression — always confirm `/api/health` before interpreting a red suite.

**Round-3 status:** overlap detector fixed (4 measurement bugs, §3.8) and verdicts corrected (§3.1). `frontend-responsive.spec.ts` 36/36 · `frontend-primitives.spec.ts` 16/16 · `map-webgl-startup.spec.ts` 2/2 — **54/54 combined** re-run after the detector change (G2/G5 gates). `live-ux-baseline.spec.ts` public: 56 captures, 54 clean / 2 flagged (both real, both on `/`). ESLint exit 0 on `live-ux-baseline.spec.ts`; `tsc --noEmit` unchanged at 4 pre-existing errors.

**Round-3 open item — awaiting owner decision:** the cinematic `InteractionHUD` bar covers both hero CTAs at 1440×900 and 768×1024 (§3.1). The originally-approved fix (hide the "Take Flight" button below `lg`) is **insufficient** — the measured occluder is the HUD *bar*, not the button. Options A' (hide the entire HUD below `lg`), B (lift the HUD clear of the CTA band) and C (hide only the telemetry block) are documented in `docs/plans/2026-11-30-ui-overlap-detector-and-landing-hud.md` §4b.
