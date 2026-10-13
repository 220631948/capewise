<!--
FILE: docs/performance/03-ACCESSIBILITY-AUDIT.md
PURPOSE: WCAG 2.2 AA audit of CapeWise performed with automated axe evidence AND static-code inspection,
  because the automated half alone reports 96-100 while real AA failures exist in the shared chrome.
LAST-VERIFIED: 2026-10-09 (A11Y-022 §14 and A11Y-023 §15 added; the `/app/map` 2.5.3 rows in §13 were re-run against a
same-build A/B the same day). Automated evidence: artifacts/lh-page-00{1,2,5,8}-*.json (axe via Lighthouse
  13.5.0; node counts re-read directly from each report's details.items) plus the 2026-10-08
  a11y-assert gate matrix (artifacts/diagnostics/a11y-*-{light,dark}.json). Code evidence: static inspection
  of index.html, src/layouts/*, src/App.tsx, src/components/{ui,layout,map,search}/*, src/pages/*auth*
  pages, src/index.css.
CHANGE NOTES:
  - 2026-10-08 (A11Y-021 **OPEN → VALIDATED**): OPT-058 shipped in `be7357d` and is measured by
    `artifacts/hero-map/ab37-toggle.json` (production build, 4 steps, 52/52 assertions PASS, 0 page errors) —
    each hero toggle now addresses only its own MapLibre layers and its own `aria-pressed`, so the announced
    value tracks the rendered overlay content instead of contradicting it. Row's code pointers re-pinned to the
    post-fix tree (`TerrainHeroMap.tsx:141,143,557-569`; seed `HeroSection.tsx:254-256` → `:282`; publish `:511`),
    with the pre-fix locations kept labelled as such. Recorded bounds: local `vite preview` not the deployed
    origin, `hillshade`/`hero-labels` deliberately unmanaged, counterfactual not run, `hero-inspected-point`
    untested. Gates re-run on trunk after the concurrent commits: `tsc --noEmit` exit 0, `eslint src/ --quiet`
    exit 0, `test:quality` passed=40 failed=0, `security:scan` no leaks.
  - 2026-10-09 (A11Y-010 VALIDATED, A11Y-001 CLOSED, and a harness defect that explains why
    this rule survived every earlier "GREEN" claim): the three `/app/map` HUD controls are fixed
    and measured **3 → 0 nodes desktop, 2 → 0 nodes mobile**, same-build A/B, positive control
    firing 3/3 at every run (`artifacts/a11y-map/`). Root cause of the persistence:
    **`scripts/qa/a11y-assert.mjs` could never execute this rule.** axe 4.13 tags
    `label-content-name-mismatch` `experimental` *in addition to* `wcag21a`; axe drops
    experimental rules at run time unless that tag is requested, but
    `axe.getRules(['wcag21a',…])` still lists the rule — so tag-eligibility cannot be inferred
    from `getRules(tags)`. The gate therefore reported 0 hits and, because its own
    unknown-rule check read the violations-only result buckets, it aborted rather than pass
    whenever the rule was genuinely enforceable. Both the false zero and the false abort are now
    closed: the gate validates against axe's registry **and** each rule's own tags, so an
    unenforceable `--forbid` id aborts with the missing tag named. Consequence for the record
    books: **the 2026-10-08 "10/10 `a11y-assert` gates GREEN" pass never tested WCAG 2.5.3** —
    it is not contradicted by these findings, it simply did not cover them.
  - 2026-10-09 (A11Y-023 **FILED → FIXED**, §15): closing PERF-026 on `/sources/:sourceId` produced two accessibility
    defects that **the retest gate found, not a code read**: the route's loading placeholder was `text-surface-500`
    over the `bg-surface-950` shell at **4.24:1** (AA 1.4.3 fail in both themes) and its not-found state used `<h2>`,
    leaving the indexable route with **no level-one heading**. Now `text-surface-400` (7.87:1) and `<h1>`. Two things
    recorded because they generalise: the contrast node only exists during the loading phase, so axe returns **2 rules
    at a 2500 ms settle and 1 at 9000 ms on the same unpatched build** (same phase-dependence trap as A11Y-022), and
    **Lighthouse reported accessibility 100 for this route on both builds** while the failure was on screen.
  - 2026-10-09 (A11Y-022 filed, §14): the OPT-054 attribution fix's own a11y retest surfaced a second,
    unrelated `color-contrast (serious)` node on the shared-chrome offline badge. Six axe reads of one live
    element prove the defect is **the `animate-pulse` opacity cycle, not the colour pair**: unanimated the
    badge measures **5.49:1** (AA pass) and mid-pulse axe computes **2.64 / 2.67 / 3.83:1**. Recorded with its
    measurement-integrity consequence — a contrast assertion against an animating element is phase-dependent,
    so a gate can pass by luck. Discovered by this audit, **not fixed, no owner yet**.
  - 2026-10-08 (A11Y-001 reopened to PARTIALLY VALIDATED): the deployed matrix (`08` §7.4) lists
    `label-content-name-mismatch` in all six `/app/map` runs, while every one of those runs still scores
    accessibility 1.00 — precisely the zero-weight behaviour §1 item 2 predicts. A11Y-001's 2026-10-07
    validation only re-measured `/`; its own evidence row had counted 2 nodes on `/app/map`. Consequence
    recorded in `08` §3 and §7.4: **a Lighthouse a11y score is not this audit's outcome measure**, and the
    96 → 100 movement in the new matrix is explicitly not claimed as an improvement.
  - 2026-10-08 §12.1: OPT-016 fully shipped — root cause was a premature `*/` at `src/index.css:366`
    closing the landing pin comment mid-line (the garbage selector absorbed the pin rule's declarations;
    the same defect emitted 7 Lightning CSS warnings). After the fix the `.dark .public-editorial`
    re-pin (16 light literals) is emitted and the 5-route × 2-theme matrix is GREEN:
    **149 → 0** color-contrast nodes, both themes, mobile+desktop, 10/10 `a11y-assert` gates PASS.
    The `/sources` "data-loaded baseline" below is superseded — it was itself a symptom of the dead pin.
    Sole residual: pre-existing `page-has-heading-one` on `/register-tenant` (OPT-018). See §12.1.
  - 2026-10-07 §12: OPT-016 partially shipped — 4 color-contrast nodes fixed and re-measured
    (SignUpPage.tsx ×3, ConnectionDashboard.tsx ×1); `/sign-up` now measures 0/0 under
    `--forbid all`. `/sources` data-loaded baseline reproduced: 6 color-contrast nodes fail
    intermittently (render-timing dependent — PRE-EXISTING, not a regression). See §12.
  - 2026-10-07 §11: A11Y-006 root cause corrected by live-DOM contrast measurement
    (light-branch tokens on hard-coded dark containers); the planned `.dark`-forcing
    experiment would have returned a false decision. No token edited, finding UNRESOLVED.
  - "axe" = measured in a rendered report. "code" = proven from source (file:line). "code (latent)" =
    the defect is in the markup but the state that renders it was off during the run, so axe could not
    see it. Latent items are not speculation — the markup is quoted.
  - Status corrected 2026-10-07 evening: three items ARE now fixed and re-measured (§7). The earlier
    line "No item here has been fixed" was true when written and is superseded by §7.
  - §7 supersedes parts of A11Y-005/A11Y-006: a direct axe-core 4.13 run disagrees with the Lighthouse
    node counts for contrast on `/sources`, and the discrepancy is recorded rather than smoothed over.
  - ACCESSIBILITY REGRESSION RULE (audit-wide, binding): a performance fix is invalid if it causes an
    accessibility regression — replacing semantic controls with divs, removing labels, hiding content
    incorrectly, breaking focus, disabling zoom, reducing contrast, or removing status announcements.
    Every UI change in 09 must re-run the §8 commands before it is retained.
  - Deliberately excludes re-recommending things the codebase already does right (§4).
-->

# 03 · Accessibility Audit — WCAG 2.2 AA

## 1. Why the Lighthouse score is not the result

Every measured row scored **96 or 100 for accessibility** (08 §2). That number is not evidence of AA
conformance, for two mechanical reasons visible in the artifacts:

1. axe in Lighthouse inspects only what is rendered in the measured window. Three `/app/map` defects
   (§A11Y-009, and the layer-panel/HUD items) were invisible because the state that shows them was off —
   e.g. `cctServerOffline` was `false`, so the banner containing the unnamed close button never mounted.
2. The failures that *did* fire barely moved the score, which strongly suggests the failing audits carry
   low or zero weight in Lighthouse 13's a11y aggregation. **INFERENCE, test:** read
   `categories.accessibility.auditRefs[].weight` for `target-size` and
   `label-content-name-mismatch` in any report; if weight is 0, the score can never drop for them, and
   then a11y CI gating on the Lighthouse score alone is worthless (this is the same trap PERF-008/07 §4
   warns about for performance).

The honest summary: **automated tooling found 3 real AA/AAA failure families; static reading found 17
more, including two that block core tasks for keyboard and screen-reader users.**

## 2. Findings — shared surfaces (fix once, at the root)

| ID | SC | Severity | Where | Evidence | What breaks | Status |
|---|---|---|---|---|---|---|
| A11Y-001 | 2.5.3 Label in Name (A) | **P1** | `src/layouts/PublicLayout.tsx:64` | code + **axe**: 1 node `/` desktop, 1 `/` mobile, 1 `/sources`, 2 `/app/map` | Brand `Link` carried `aria-label="CapeWise GIS Beta — Urban Property Intelligence"` while its visible subtree read "CapeWise GIS Beta / URBAN PROPERTY INTELLIGENCE"; the ` — ` broke axe's containment test in both directions. Voice-control users saying the visible words missed the target. | **VALIDATED then REGRESSION then VALIDATED (§7)**: the `aria-label` was removed, and a later pass also hid the visible brand text below `sm`, which moved the failure from `label-content-name-mismatch` to `link-name` on every public route at mobile. Fixed by `sr-only sm:not-sr-only sm:block`; `/` re-measured **1 → 0** at both viewports. **NOT CLOSED — `/app/map` still
fires it.** The 2026-10-08 deployed matrix lists `label-content-name-mismatch` in all 6 `/app/map` runs
(mobile + desktop, `08` §7.4), while its accessibility category still scores 1.00 — which is exactly the zero-weight
mechanism this section's §1 predicts, so the score hiding it is not evidence of a fix. A11Y-001's original evidence
row already counted 2 nodes on `/app/map`; only `/` was re-measured after the fix. **CLOSED 2026-10-09 (§13)**: those
`/app/map` nodes are A11Y-010's HUD controls, not the brand link — no `aria-label` remains on the brand link in
source, and after A11Y-010 shipped the rule measures **0 nodes at both viewports** on `/app/map`. |
| A11Y-002 | 2.4.3 Focus Order (A) | **P1** | `PublicLayout.tsx:129`, `AppLayout.tsx:357`, `App.tsx:204-300` | code **+ Playwright 2×2 matrix (§9)** | Both `<main>`s have `tabIndex={-1}` and **nothing ever focused them**; no `.focus()` or announcement existed anywhere in `src/` on `location` change. After every navigation, focus stayed on the link just activated: SR users heard nothing and had to rewind to find the heading; keyboard users resumed tabbing mid-page. | **VALIDATED** (public shell, §9): `src/hooks/useRouteFocusReset.ts` called from both layouts; focus lands on `#main-content` after mouse- and keyboard-activated navigation. Authenticated shell wired identically but browser-unverified (needs the OPT-003 fixture). |
| A11Y-003 | 2.4.3 + 4.1.2 (A) | **P1**, GuidedTour **P0** on `/app/map` | `ui/GuidedTour.tsx:121`, `ui/OnboardingModal.tsx:150`, `ui/OnboardingFlow.tsx:143-147`, `search/OmniSearchPalette.tsx:931-935`, `layout/WorkspacePanelLayout.tsx:476,505,534` | code | `grep trapFocus\|useFocusTrap\|focus-trap` → **zero hits in `src/`**, and no focus-trap dependency in `package.json`. Six overlays are hand-rolled: `GuidedTour` is a `fixed inset-0` takeover with no `role`, no `aria-modal`, **no Escape handler**, and it auto-opens 1500 ms after mount on `/app/map` (`:87-95` + `MapPage.tsx:6630`); `OnboardingModal` mounts on **every `/app/*` route** (`AppLayout.tsx:155`) with no Escape at all. Tab walks straight out of them into the map HUD behind; where `aria-modal="true"` *is* set, the SR hides the background while the browser still tabs into it — the user is lost. | PROPOSED: consume the existing Radix `Dialog`/`Drawer`/`Sheet` primitives (they are already correct — §4). **No new dependency.** |
| A11Y-004 | 4.1.2 (A) + 2.4.7 (AA) | **P1** | `search/OmniSearchPalette.tsx:945-981`, `:1094`, `:1114`, `:1169` | code | The app-wide search input handles ArrowUp/ArrowDown (`:952-968`) to drive an off-screen `selectedIndex` with **no `role="combobox"`, `aria-expanded`, `aria-controls` or `aria-activedescendant`**, and the result rows carry no `listbox`/`option` roles — arrowing is silent and Enter activates an unknown hit. Separately `:980` sets `border-none outline-none … focus:ring-0` with no `focus-within` on the container: **the primary search field on every `/app/*` route has no visible focus indicator.** | PROPOSED: `focus-visible:ring-2 focus-visible:ring-focus-ring` (the token exists, `index.css:115,205,277`) + combobox semantics, or move to the Radix listbox pattern the rows already imply. |
| A11Y-005 | 2.5.8 Target Size Minimum (AA) | **P1** | `ui/OnboardingFlow.tsx:288-297` | **axe, both form factors**: 3 nodes in `lh-page-008-desktop.json` **and** 3 in `lh-page-008-mobile.json` | Step dots are `h-2 w-6` / `h-2 w-2` → 24×8 px and 8×8 px at 6 px spacing, against the 24×24 minimum; the 2.5.8 spacing exception also fails, so nothing rescues them. They are also the only non-linear step navigation. Tremor/switch-access users cannot reach a step. | PROPOSED: keep the pill, wrap the button in `min-h-[44px] min-w-[44px] flex items-center justify-center` with the pill as an `aria-hidden` child — the pattern already used correctly at `UnifiedMapControlStack.tsx:503`. |
| A11Y-006 | 1.4.3 Contrast Minimum (AA) | **P1** | `ui/DataStatusBanner.tsx:188,212-215,233,237`, `ui/ProvenanceCard.tsx:80`, `ui/SourceBadge.tsx:56,65,73,81` | **axe: 10 nodes** `/sources` mobile, 1 desktop — measured ratios **1.36, 2.89, 3.55, 3.72, 3.88, 4.21 : 1** vs 4.5 required | Worst pair `#082f49` on `#0a1022` = **1.36:1** — effectively unreadable. Architectural cause: `src/index.css:373` re-pins the `surface-*` scale for `.dark main.bg-surface-950` **on landing only**, so elsewhere light-branch text tokens (`text-*-900`, `text-primary-950`, `opacity-90`) land on hard-coded dark containers. Several offenders are also 10 px text, where the 4.5:1 rule applies without the large-text exemption. | **PARTIALLY FIXED 2026-10-07 (§12)**: 4 color-contrast nodes fixed and re-measured — `/sign-up` `:231` (`text-surface-500`→`text-surface-400`, 3.82:1), `:270` (`text-surface-600`→`text-surface-400`, 2.46:1), `:284` (`text-white/40`→`text-white/60`, 3.81:1), plus ConnectionDashboard Retry button (`dark:text-surface-200`→`dark:text-surface-700`, ~1.17:1). `/sign-up` now **0/0** under `--forbid all`, both viewports, 3+ clean runs. **Still open:** the `SourceBadge.tsx:56` emerald/cyan/amber badges and the raw `dark:text-cyan-300` literal in 4 files — `/sources` fails 6 color-contrast nodes intermittently once data-loaded (pre-existing baseline, §12). **RESOLVED 2026-10-08 (§12.1)**: the controlling root cause was the premature `*/` at `src/index.css:366` killing the landing re-pin; after the fix all 5 public routes measure **0 color-contrast nodes in BOTH themes** (10/10 a11y-assert gates, mobile+desktop). |
| A11Y-007 | 3.3.1 Error Identification (A) | **P1** | `pages/SignUpPage.tsx:204` (+ handler `:102-107`), `pages/RegisterTenantPage.tsx:187-192` | code + **Playwright §10** | Error rendered as a plain `<div>` — **no `role="alert"`, no `aria-live`, no `aria-describedby`, no `aria-invalid`**, and the handler returned after setting it without moving focus. A SR user pressed Enter, heard nothing, and the page appeared to do nothing. `SignInPage.tsx:221-258` already did it right and was used as the template. | **VALIDATED on `/sign-up` (§10)** — live region + field association + focus, measured 3 FAIL → 3 PASS. `/register-tenant` got the identical edit but is **code-verified only**: an anonymous visitor gets no submit control, so the case SKIPs. |
| A11Y-008 | 2.1.1 Keyboard (A) + 2.4.6 (AA) | **P1** | `map/LayerPanel.tsx:645-655`, `:656-659` vs `:157`, `:681` | code | Layer rows are `<div … cursor-pointer onClick>` with no `role`/`tabIndex`/key handler — zoom-to-layer is **unreachable by keyboard**. The visibility toggle's `aria-label` is `"Hide layer"`/`"Show layer"` while the layer name sits in a sibling div (`:681`), so an SR user tabbing the panel hears "Hide layer" ~20 times with no idea which layer. The same file already has the correct convention at `:157` (`Toggle visibility for ${name}`) — two conventions in one component. | PROPOSED: interpolate the name at `:659`; make `:645` a `<button>` or move the action onto an existing focusable control. |
| A11Y-011 | 1.4.1 Use of Color (A) + 4.1.2 | P2 | `OmniSearchPalette.tsx:1021-1069` (5 mode chips), same class at `MapPage.tsx` layer toggles | code | Selection is conveyed by `bg-primary-500 text-white` vs grey only; no `aria-pressed`, no `role="radiogroup"/"radio"`. State is invisible to non-visual users. | PROPOSED: `role="radiogroup>`+`aria-checked`, or `aria-pressed` per chip. |
| A11Y-012 | 4.1.3 Status Messages (AA) | P2 | `ui/Toast.tsx:86-91`, `ui/useToast.tsx:128,132` | code | `Toast.Root` never receives Radix's `type`, so everything defaults to `role="status"` / polite; `variant` is hard-coded to `"default"` at `:128` and dismissal is a flat 5 s (`TOAST_REMOVE_DELAY`). A destructive error toast competes with whatever the SR is reading and then disappears before it can be re-read. | PROPOSED: `type={variant === 'destructive' \|\| variant === 'warning' ? 'prominent' : 'simple'}` at `Toaster.tsx:46`. |
| A11Y-013 | 1.4.1 + 4.1.2 | P2 | `layout/CollapsibleSidebar.tsx:350-361`, `:352`, `:359`, `:361`, `:389`, `:293/:374` | code | Active item is signalled by `bg-surface-900/90` + `border-l-2 border-emerald-500` only — **no `aria-current="page"`**, so an SR user cannot tell where they are. Locked items are live `to="#"` links with `opacity-40 cursor-not-allowed` but no `aria-disabled`, and the `Lock` icon has no `aria-hidden`/text; the "Sign in required" explanation is `title`-only, and when collapsed the `title` becomes the link's *name*, so a locked link announces as "Sign in required" instead of its destination. | PROPOSED: `aria-current`, render locked items as `aria-disabled` buttons (or keep the real target + `sr-only` suffix). |
| A11Y-014 | best practice (WCAG 2.3.3 is AAA) | P2 | `index.css:503-510` (only global block, 3 named classes), `App.tsx:191` (`MotionConfig` covers `motion` only), live examples `AppLayout.tsx:214,283,295,304,330`, `index.html:106` | code | 268 Tailwind `animate-*` instances are unaffected by `prefers-reduced-motion`; `animate-spin/pulse/bounce/ping` keep running — the offline strip and header status dots pulse **forever on every `/app/*` route**. Landing is already handled correctly (§4). | PROPOSED: one global `@media (prefers-reduced-motion: reduce)` block in `index.css`. No SC obligates it at AA, but it removes a whole class of vestibular risk for a 4-line change. |
| A11Y-015 | 1.1.1 Non-text Content (A) | P2 | `ui/WebGLBackground.tsx:96`, `:104` (canvas + `animate-pulse` blobs `:107-115`) | code | Decorative fixed-position WebGL background on `/sign-in`, `/sign-up`, `/register-tenant` has no `aria-hidden="true"`; an unnamed canvas sits in the reading order and VoiceOver announces a group nobody can read. | PROPOSED: `aria-hidden="true"` on both root divs. |

## 3. Findings — per route

| ID | SC | Sev | Route | Where | Evidence | Note |
|---|---|---|---|---|---|---|
| A11Y-009 | 4.1.2 (A) + 2.5.8 | P1 | `/app/map` | `MapPage.tsx:7184-7189` | **code (latent)** — `button-name` and `target-size` both fail, axe missed it because `cctServerOffline === false` during the run | The cadastre-offline banner's close button is `<button onClick={…}><X className="w-3 h-3"/></button>`: no name, 12 px target. Siblings at `:6928`/`:6943` **do** carry `aria-label` — this is the outlier. Fires exactly when a service is down, i.e. when the user most needs to act. |
| A11Y-010 | 2.5.3 (A) | P1 | `/app/map` | `map/DockedHUDToolbar.tsx:501` vs visible `:510`; `controls/UnifiedMapControlStack.tsx:500` vs `2D` at `:508`; `UnifiedMapControlStack.tsx:425` vs `0/5000` at `:432`; **+ a 4th found here:** `DockedHUDToolbar.tsx:199` vs `getSelectLabel()` at `:208` | axe (2 nodes mobile) + code → **axe, same-build A/B (§13)** | Three HUD controls whose `aria-label` ("AI Spatial Query Assistant", "Switch to 3D view", "Toggle API quota details") has no substring relationship to the visible glyph. `MapPage.tsx:3768/:3778` are already compliant — leave them. The 4th is **code-latent**: the Select button's visible word changes with `selectionMode` (Multi / Lasso / Box) under a fixed name, so it broke 2.5.3 in every mode except the default — and the default is the only mode any Lighthouse run ever rendered. | **VALIDATED 2026-10-09 (§13)**: all four names now contain the visible text (`AI Query spatial assistant`; `Switch to ${target} view — currently ${current}`; `Toggle API quota details (N/LIMIT)`; `Select and inspect parcels (${mode})`). Measured desktop **3 → 0** nodes, mobile **2 → 0**, pre- and post-fix built from the same tree, positive-control fixture firing 3/3 on every run. **Not claimed:** the Lasso/Box mode state was never reached in-app (the dock's chevron rejects synthetic pointer events), so that 4th fix is verified by source + fixture pattern only. |
| A11Y-016 | 4.1.3 (AA) | P2 | `/app/map` | `MapPage.tsx:7166-7177` (`<span>{toastMsg}</span>`), set at `:7153` | code | "Center set — adjust distance in Buffer Tools." — confirmation of a completed core GIS action — renders in an ad-hoc `motion.div` with no `role="status"`/`aria-live`. Credit: `MapCanvas.tsx:287-353` does have proper `role=status`/`alert` regions; the ad-hoc one bypasses them. |
| A11Y-017 | 2.4.7 (AA) | P2 | `/app/map` | `MapPage.tsx:3793` (behaviour on parent `:3787`) | code | Sidebar search trigger sets `focus:outline-none` with no substitute while every neighbour uses `focus-visible:ring-2 … ring-focus-ring`. |
| A11Y-018 | 4.1.2 (A) | P3 | `/app/map` | `MapPage.tsx:7100-7160`, `:7157`; Escape handled `:3035-3037` | code | Right-click map menu: no `role="menu"`, no `aria-label`, focus never moved in. `Disc3 animate-spin` lacks `aria-hidden`. |
| A11Y-019 | 2.4.6 (AA) / 1.3.1 | P2 | `/sign-in`, `/sign-up`, `/register-tenant` (guest branch) | `SignInPage.tsx:208`, `SignUpPage.tsx:146`, `RegisterTenantPage.tsx:121` (authed branch has `h1` at `:155`) | code | No `h1` on three public pages; each opens on an `<h2>` ("Access Terminal", "Create Credentials", "Organization Registration"). Heading levels must be fixed **without** changing visual size — the sizes come from classes, so this is a tag change. |
| A11Y-020 | 4.1.2 (A) | P2 | `/register-tenant` | `RegisterTenantPage.tsx:199-206`, spinner `:200`, `:180` | code (latent) | While submitting, the button's only content becomes an unnamed `<Loader2>` SVG — the accessible name disappears mid-action. `ui/Button.tsx:81` already implements a `loading` prop that sets `aria-busy`; this page hand-rolls instead. |
| A11Y-021 | 4.1.2 (A) Name, Role, Value | **P1** | `/` (PAGE-001, hero layer toggles) | `TerrainHeroMap.tsx:538` (`visibleLayersState.includes(id as LayerToggleId)`), `HeroSection.tsx:187-192` + the `aria-pressed` publish, mount without `visibleLayers` — **these are the pre-fix locations**; the shipped correction is `TerrainHeroMap.tsx:141` (`TOGGLE_IDS`) + `:143` (`TOGGLE_LAYERS`) + the `:557-569` effect, seeded by `HeroSection.tsx:254-256` → passed at `:282`, published at `:511` | **browser, measured** — `artifacts/hero-map/ab29-interact.json` (6 steps, one page load) | The announced state of every hero toggle is **false**. The effect compares MapLibre layer ids against the disjoint `LayerToggleId` union, so `visible` is always `false` once it runs: at rest all six overlay layers are visible, and the **first** click sets **all six** to `visibility: none`, recorded as never returning across the six steps — while `aria-pressed` still reports the toggles that were never clicked as pressed. A screen-reader user is therefore told "Buildings on, Parcels on, Analysis on, Flows on" over a map whose overlay content is gone, and cannot use the control state to find what is actually displayed. This is a Name/Role/**Value** failure, not a missing-label one: the roles and names are correct and the value is wrong. The `as` cast means the repo's own `tsc --strict` gate cannot catch it (verified in isolation, exit 0), and no axe rule fires — automated scanning is blind to a state that is syntactically valid but semantically false. Remediation is owned by OPT-058 / PERF-028: a per-toggle `Record<LayerToggleId, readonly string[]>` map plus passing the parent's state down so `aria-pressed === that toggle's own layers visible`. Status: **VALIDATED 2026-10-08 18:40 SAST** — shipped in `be7357d` and measured by `artifacts/hero-map/ab37-toggle.json` (production build, 4 steps, **52/52 assertions PASS**, 0 page errors): at rest `hero-buildings-fill`/`-parcels-fill`/`-parcels-stroke`/`-flow-lines` are all `visible` with all four chips `aria-pressed=true`; clicking **Parcels** sets **only** `hero-parcels-fill` + `hero-parcels-stroke` to `none` and flips **only** that chip to `false` (buildings/analysis/flows unaffected), and clicking it again restores both layers and the `true`; a second step clicking **Analysis** likewise moves only the two ring layers and only its own chip. So the announced value now tracks the rendered content instead of contradicting it. **Honest bounds:** (i) measured on a local `vite preview` of a production build, not on the deployed origin; (ii) `hillshade` and `hero-labels` are deliberately **unmanaged** (basemap chrome with no owning label) so they stay default-visible — the fix does not give the toggles control over them; (iii) the counterfactual was not run, i.e. ab37 shows the shipped behaviour passes, not that removing the `heroReady` re-apply would fail; (iv) `hero-inspected-point` is `MISSING` at all four steps because the inspect chip was never clicked, so that path remains untested. Automated scanning is still blind to this class of defect — no axe rule fired before the fix and none is expected to fire after it, which is why the click probe, not a scan, is the closing evidence. |
| A11Y-022 | 1.4.3 Contrast (Minimum) (AA) | **P2** | every `/app/*` route (shared chrome), observed on `/app/map` | `src/layouts/AppLayout.tsx:296-303` (offline branch: `bg-rose-50 text-rose-700 … animate-pulse`), label span `:311` | **axe, 6 reads of one live element in one page load (§14)** — `color-contrast (serious)`, node `.bg-rose-50 > .sm\:inline` | The connection-health badge's *offline* state pulses the **whole button**, so text and its own background fade together toward the header's composite and the ratio collapses mid-cycle: axe computes **2.64 / 2.67 / 3.83:1** while the animation runs and **5.49:1 with it forced off**. The colour pair is compliant; `animate-pulse` (`opacity 1 → 0.5 → 1`, measured min 0.5) is the defect, and it hits exactly the state that matters — a provider is down. **Not caused by OPT-054**; attribution was proven absent on the deployed origin (badge count 0 deployed vs 2 local) and the overlap hypothesis was tested and rejected. Remediation PROPOSED: pulse the icon (`WifiOff`, `:310`) or the border/shadow instead of the text container — **not** darkening the rose tokens, and **not** `prefers-reduced-motion` alone (1.4.3 must hold for users who have not set it). Status: **FIXED 2026-10-09 by OPT-060** — see §14 for the before/after sweep. Whether other `animate-pulse` text pairs listed in A11Y-014 degrade the same way is **still unmeasured** — only this node has been probed, and the fix touches only this node. |

| A11Y-023 | 1.4.3 Contrast (Minimum) (AA) | **P2** | `/sources/:sourceId` (PAGE-007, indexable) — loading placeholder only | `src/pages/SourceDetailPage.tsx` placeholder `div.text-surface-500` over `div.bg-surface-950` (pre-fix), plus the not-found heading at `h2` | **axe 4.13 via `scripts/qa/a11y-assert.mjs`, same-build A/B on two builds side by side** — `color-contrast (serious)`, 1 node, both viewports, at the 2500 ms settle | Two defects found by the OPT-056 **retest gate, not by inspection** while closing PERF-026. (1) The in-flight "Loading source metadata…" text was `text-surface-500` on the `bg-surface-950` shell: computed **4.24:1** at 14 px, i.e. below the AA 4.5:1 line, in **both** themes (`.public-editorial` re-pins the scale, so light and dark resolve to the same pair). Now `text-surface-400` = **7.87:1**, measured the same way. (2) The empty/not-found state used `<h2>` and the route had **no level-one heading at all** in that state (`page-has-heading-one`, axe best-practice, the A11Y-012 class) — now `<h1>`. **Note the phase-dependence, which is the same trap as A11Y-022:** the contrast node exists only while the placeholder is on screen, so axe reports 2 rules at a 2500 ms settle and **1** rule at 9000 ms on the *same* unpatched build — a gate that settles after the read resolves cannot see it. **Honest bounds:** at the default 2500 ms settle the patched build still exits 1 on `page-has-heading-one` alone (no heading exists while the record name is genuinely unknown — unchanged from HEAD, which failed 2 rules there); `--forbid all` exits 0 at the settled state on both fixtures and both viewports. **Lighthouse reported accessibility 100 for this route on both builds** while axe had a real 1.4.3 failure in the loading phase. Status: **FIXED 2026-10-09 (OPT-056)**. |

## 4. Already correct — do not re-do this work

Recording it so nobody "audits" these again, and because several of them are the template for the fixes above:

- `index.html:2` `lang="en"` (3.1.1) · `:6` non-empty `<title>` (2.4.2) · `:5` viewport with **no**
  `user-scalable=no`/`maximum-scale` → 1.4.4 zoom intact.
- **Skip links exist on both shells** and both targets are focusable: `PublicLayout.tsx:57` and
  `AppLayout.tsx:148` → `#main-content`. Do **not** add another one in `index.html`.
- **Landmarks are correct and consistently named**: one `<main>` per route (`PublicLayout.tsx:129`,
  `AppLayout.tsx:357`), `header`/`footer` as banner/contentinfo, every repeated `nav` uniquely labelled —
  `Primary` (`PublicLayout.tsx:74`), `Mobile` (`:112`), `Sidebar Navigation`
  (`CollapsibleSidebar.tsx:304`) inside `aside aria-label="Workspace Sidebar"` (`:215`). `Landing.tsx:77`
  and `MapPage.tsx:3661` deliberately avoid nested `main`; the map container is `role="region"` with a
  name and `MapPage.tsx:3662` has an `sr-only` `h1`.
- **Radix primitives are done right** — `ui/Dialog.tsx:76-88`, `ui/Drawer.tsx:71-86`, `ui/Sheet.tsx:85-98`
  inherit trap/initial focus/Escape/restoration, add `aria-modal`, and give 44 px close buttons with
  `sr-only` "Close". A11Y-003's fix is to *use* them, not to write a trap.
- **Loading / empty / error primitives already announce**: `ui/Skeleton.tsx:44-45`
  (`role="status" aria-label="Loading"`), `ui/EmptyState.tsx:76-77`, `ui/ErrorState.tsx:66-67`
  (`role="alert"` + assertive), `ui/DataStatusBanner.tsx:159-209`, `map/MapCanvas.tsx:288/310/346`,
  `components/RequireAuth.tsx:71`, `components/TenantAuthGuard.tsx:74`.
- **Forms are semantically paired** with unique ids, `required`, and correct `autocomplete`
  (`email`/`current-password`/`new-password`) on all three auth pages
  (`SignInPage.tsx:261-277`, `SignUpPage.tsx:159-203`, `RegisterTenantPage.tsx:162-176`); the password
  visibility toggle has `aria-label` + `aria-pressed` (`SignInPage.tsx:272-273`). None of those
  `aria-label`s contradicts its visible label, so no A11Y-001-class mismatch hides there.
  `/sign-in`'s error block (`:221-258`) is the A11Y-007 template.
- **`/app/map` HUD is genuinely 44 px+ with the focus token applied**:
  `UnifiedMapControlStack.tsx:485/503/519`, `DockedHUDToolbar.tsx:503/521`, `MapPage.tsx:6714`,
  `MapCanvas.tsx:174-216`, `WorkspacePanelLayout.tsx:643/823/841`. `index.css:340-348` force-applies both
  44 px and a `:focus-visible` outline to **third-party MapLibre controls** — that is the correct fix and
  must be kept.
- `--focus-ring` is theme-aware (`index.css:115,205,277`) and used consistently.
- Valid widget semantics: `PricingSection.tsx:165-177` and `LayerToggles.tsx:98` use
  `role="switch"` + `aria-checked`; `CustomerSolutionsSection.tsx:247-280`, `LiveMvpGisCard.tsx:219-392`
  and `SandboxPanel.tsx:188-195` use complete `tablist`/`tab`/`tabpanel` with every referenced id present.
- **Landing reduced-motion is handled properly**: `App.tsx:191` `MotionConfig reducedMotion="user"`,
  `HeroSection.tsx:129` swaps to `ReducedMotionFallback.tsx:134-135` (`role="img"` + name, `aria-hidden`
  svg), `:285/315-359` zero animation durations, and `TerrainHeroMap.tsx:424` correctly disables
  `map.keyboard` on that decorative backdrop only.

## 5. Needs runtime verification (static reading cannot settle these)

| # | Question | Test |
|---|---|---|
| 1 | Is the MapLibre canvas named, and is keyboard pan/zoom live? `MapPage.tsx:4497-4499` sets `id="map-canvas"` with no `aria-label`; the name comes from whatever maplibre-gl injects. | focus the canvas, read `getAttribute('aria-label')`; verify arrow/`+`/`-` still work (no `map.keyboard.disable()` on this instance in `src/`) |
| 2 | Do GuidedTour / OnboardingModal actually leak focus? | clean `localStorage`, open `/app/map`, press Tab 15×, screenshot the ring — it must never land behind the overlay |
| 3 | A11Y-014 blast radius | emulate `prefers-reduced-motion: reduce`, confirm the header status dots (`AppLayout.tsx:283/295/330`) stop — they currently will not |
| 4 | A11Y-006 exact fix | axe DevTools on `/sources` in **both** themes; if `#082f49`-on-`#0a1022` disappears under `.dark`, the fix is the `index.css:373` re-pin rather than the banner's own classes |
| 5 | A11Y-002 side effects — **answered for the public shell (§9), open for `/app/*`** | The palette opens without changing `pathname`, so the focus effect cannot fire on open; the hook additionally no-ops while any `[role=dialog]/[aria-modal]` is mounted. Both were reasoned from code and measured only on public routes — confirming it on `/app/map` still needs the OPT-003 fixture. |
| 6 | 9–11 px type (`UnifiedMapControlStack.tsx:418,460,465`, `SignUpPage.tsx:204`, `OnboardingFlow.tsx:164`, `RegisterTenantPage.tsx:133`) | no AA SC fixes size, but axe cannot judge 9 px reliably; measure `text-[9px]` on `bg-amber-500/10` at 200 % zoom |
| 7 | `WorkspacePanelLayout.tsx:702-898` legacy 4-panel branch can mount a second `CollapsibleSidebar` beside `AppLayout`'s; `/app/map` uses the `leftPanelContent` branch today (`MapPage.tsx:3666`) so no duplicate exists now | axe `landmark-complementary-is-top-level` + duplicate-region-name sweep after the next panel refactor |
| 8 | 36 authenticated routes are unaudited by axe entirely (01 §6) | the authenticated harness (OPT-001) then `@axe-core/playwright` per route — axe is already available in this repo's devDeps, no install needed |

## 6. Compliance statement this audit will **not** make

Automated axe results plus static reading cannot prove WCAG 2.2 AA conformance: screen-reader behaviour,
focus management under real navigation, reflow at 200 % zoom, and 36 unmeasured routes are outside what
was tested. The defensible claim is: **13 shared-surface and 7 route-specific failures identified against
named SCs, 5 already-correct areas confirmed, and no compliance assertion made.**

## 7. Direct axe-core 4.13 measurement, 2026-10-07 14:40–14:48 +0200

Evidence source changed for this section: `scripts/qa/a11y-assert.mjs` drives the system Chrome
(154.0.8037.97, the same binary Lighthouse uses) against a fresh `vite build --outDir dist-a11y` of the
working tree, injects **axe-core 4.13.0** directly, and tags WCAG 2.0/2.1/2.2 A+AA **plus
`best-practice`**. Raw per-route JSON: `artifacts/diagnostics/a11y-<route>.json`.

Remediation still obeys the ACCESSIBILITY REGRESSION RULE: a performance or polish change that breaks
anything in §2–§4 is invalid, and §7 is the proof that this rule is not theoretical.

| Route | Viewport | Rules failing | Nodes | Dominant rule (selector) |
|---|---|---|---|---|
| `/` | mobile | 1 | 1 | `link-name` — `.hover:opacity-80` (brand link) |
| `/` | desktop | 0 | 0 | — |
| `/sign-in` | mobile | 2 | 2 | `link-name`, `page-has-heading-one` |
| `/sign-in` | desktop | 1 | 1 | `page-has-heading-one` |
| `/sign-up` | mobile | 3 | 5 | `color-contrast` ×3 (`.bg-surface-900/80`), `link-name`, `page-has-heading-one` |
| `/sign-up` | desktop | 2 | 4 | `color-contrast` ×3, `page-has-heading-one` |
| `/sources` | mobile | 2 | 2 | `color-contrast` ×1 (`.dark:border-surface-700`), `link-name` |
| `/sources` | desktop | 1 | 7 | `color-contrast` ×7 |
| `/app/map` (guest) | both | 0 | 0 | see caveat below |
| `/app/dashboard` anonymous | mobile/desktop | 2 / 1 | 2 / 1 | measured **on `/sign-in`** — the route is unreachable without a session (OPT-003) |

### What this corrects in §2–§4

- **A11Y-001 was half the story, and the implemented fix regressed it.** The brand link carried
  `aria-label="CapeWise GIS Beta — Urban Property Intelligence"` while its visible text is
  `CapeWise GIS` → `label-content-name-mismatch` (SC 2.5.3). Removing the label — the fix that landed in
  the working tree — silenced that rule but exposed a worse one: the visible text lives inside
  `hidden sm:block`, so **below the `sm` breakpoint the link has no accessible name at all** →
  `link-name` (SC 2.1.1 / 4.1.2, *serious*), on **every public route, mobile only**. A screen-reader user
  on a phone got an unlabelled link where before they got a wrong label. Fixed by
  `src/layouts/PublicLayout.tsx:68` → `sr-only sm:not-sr-only sm:block`, which keeps the text in the
  accessibility tree at all widths without changing the visual design; verified §8.
- **A11Y-006 node counts and form factors are superseded.** This audit previously reported `/sources`
  contrast as 10 nodes mobile / 1 desktop (from the Lighthouse reports). Direct axe gives
  **mobile 1 / desktop 7**, and adds a failure this document did not list: `/sign-up` has
  **`color-contrast` ×3 on both form factors** (`.bg-surface-900/80`). The counts also moved between two
  runs of the *same* build (desktop 7 → 1), so **contrast node counts on data-driven pages are
  UNRESOLVED**: the node set depends on how much catalogue content had rendered at the 3 s settle.
  OPT-016 must be re-measured with a fixed fixture and repeated runs before its "before" number is quoted.
- **A11Y-005 (`target-size`) did not reproduce** in direct axe at either viewport on these routes, and
  **A11Y-014-style `page-has-heading-one` did reproduce** on both auth pages. `target-size` needs the
  onboarding/layer-panel states to be mounted to be testable at all; it is *not* disproven, only unmeasured.
- **New, previously undocumented: `link-name` and `page-has-heading-one` are the two cheapest real AA
  wins in the audit** — three markup-level edits, no design change, 8 measured nodes removed.

### Caveats on this section

1. `/app/map` reporting 0 violations is **not** proof the map is accessible: the HUD, layer panel and
   right drawer are state-dependent and may not have mounted within the settle window under a host load
   average of ~19. The harness now records `rendered.{buttons,nodes,title}` in every JSON so a future
   "clean" reading can be told apart from an under-rendered one. Read `/app/map` here as **UNRESOLVED**.
2. `networkidle` cannot be used on this app — `/sources` and `/app/map` hold live connections and never
   go idle (measured: a 60 s `networkidle` navigation times out). The harness waits for `load` +
   `--settle`; shorter settles under-report, longer ones over-report transient nodes.
3. axe cannot see focus order, announcement behaviour, or the six hand-rolled overlays (§2 A11Y-003),
   all of which remain open. A zero-violation route in this table is not a conformant route.

### §8 Verification actually run

| Command | Result |
|---|---|
| `node scripts/qa/a11y-assert.mjs --url http://127.0.0.1:4180/sources --forbid color-contrast` | `ERROR: … not reachable` → **exit 2** (a dead server cannot read as a pass) |
| `… --forbid target-size` under a WCAG-only tag set | `rule id(s) not present in axe 4.13.0 … Reporting zero would be a false pass` → **exit 2** |
| `npx vite build --outDir dist-a11y` (after the three edits) | exit 0 |
| `… --url …/` `--forbid all`, after | mobile **1 → 0** nodes, desktop 0 → 0 |
| `… --url …/sign-in` `--forbid all`, after | mobile **2 → 0**, desktop **1 → 0** |
| `… --url …/sign-up` `--forbid all`, after | mobile **5 → 3**, desktop **4 → 3** (remaining: `color-contrast` ×3) |
| `… --url …/sources` `--forbid all`, after | mobile **2 → 1**, desktop 7 → 1 (**unstable, see §7 caveat 1–2 — not claimed as a fix**) |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint --quiet src/layouts/PublicLayout.tsx src/pages/SignInPage.tsx src/pages/SignUpPage.tsx scripts/qa/a11y-assert.mjs scripts/qa/auth-session.mjs scripts/qa/perf-matrix.mjs` | exit 0 |
| **2026-10-07 (post-§12)** `… --url …/sign-up --forbid all`, both viewports, 3+ runs | **0/0, forbidden 0, exit 0** |
| **2026-10-07 (post-§12)** `… --url …/sources`, `--settle 2500` and `--settle 6000` | intermittent: 0/0 pre-data-load; **6 color-contrast nodes fail data-loaded — pre-existing baseline (§12), not claimed as a fix** |
| **2026-10-07 (post-§12)** `npx tsc --noEmit` / `npx eslint --quiet` (changed files) | exit 0 / exit 0 |
| **2026-10-07 (post-§12)** `npm run test:quality` / `npm run security:scan` | passed=40 failed=0 / no leaks |
| **2026-10-08 (post-fix)** `a11y-assert.mjs --forbid color-contrast --theme light\|dark` × 5 routes × mobile+desktop (final build `index-BTkAmk6g.css`, settle 8000) | **10/10 PASS**, forbidden hits 0, exit 0; artifacts `a11y-{root,sign-in,sign-up,register-tenant,sources}-{light,dark}.json` |
| **2026-10-08 (post-fix)** `npx tsc --noEmit` / `npx eslint src/ --quiet` / `npm run test:quality` / `npm run security:scan` | exit 0 / exit 0 / passed=40 failed=0 / no leaks found (666 commits) |

## 9. A11Y-002 closed by behaviour measurement — 2026-10-07 15:20 +0200

`scripts/qa/focus-route-assert.mjs` loads a public route, activates the header nav link, waits for the
client-side route change, and reads `document.activeElement`. It runs the same probe twice: once with a
real mouse click (`--via mouse`) and once by focusing the link and pressing Enter (`--via key`), because
2.4.3 is a keyboard requirement and a click-only test would prove the wrong thing.

**Negative control first.** The `dist/` build (14:14, before the hook existed) fails both activation modes
with the exact symptom the finding described — focus stays on the `<a>` that was just activated:

```
base=http://localhost:4178 from=/sign-in via=mouse landed=/sources
  activeElement before nav : BODY
  activeElement after nav  : A (settled: A)
FAIL focus is NOT on #main-content after navigation (stuck on A) — A11Y-002 present   → exit 1
```
Identical output for `--via key`. `EXIT=1` in all four baseline cells.

**After `useRouteFocusReset()` in both layouts (`dist-a11y`, served on 4179):**

| Route pair | via | activeElement after nav | settled | one more Tab | exit |
|---|---|---|---|---|---|
| `/sign-in` → `/sources` | mouse | `A` | **`MAIN#main-content`** | `INPUT#sources-search-input` | 0 |
| `/sign-in` → `/sources` | key | `A` | **`MAIN#main-content`** | `INPUT#sources-search-input` | 0 |

The immediate read is still `A` and the settled read is `MAIN` in the fixed build: React commits the
navigation before the effect runs, so focus lands within the same frame batch but after the history
change. That ordering is why the harness reads twice rather than asserting on the first sample.
`Tab` then advances into the page's own first control, which rules out the landmark becoming a stop
where the user is stuck.

**Regression re-check on the same build** (`a11y-assert.mjs --forbid all`, axe 4.13.0, both viewports,
`artifacts/diagnostics/a11y-*.json`):

| Route | mobile | desktop | rules firing |
|---|---|---|---|
| `/` | 0 / 0 | 0 / 0 | — |
| `/sign-in` | 0 / 0 | 0 / 0 | — |
| `/sources` | 1 / 1 | 1 / 1 | `color-contrast` (A11Y-006, open at §9 — partly fixed later, §12) |
| `/sign-up` | 1 / 3 | 1 / 3 | `color-contrast` (A11Y-006, open at §9 — partly fixed later, §12) |

No new rule family appeared and no previously-cleared family came back, so the focus change is not an
accessibility regression by this measure. `color-contrast` is the only failure left on public routes and
it is OPT-016, which had not been attempted at §9 time (partly fixed later, §12; **RESOLVED 2026-10-08 —
§12.1**: 0 color-contrast nodes on all public routes in both themes).

**Not verified.** `AppLayout` calls the same hook, but no `/app/*` route was exercised in a browser —
unauthenticated loads bounce to `/sign-in`, so the authenticated half of A11Y-002 waits on the OPT-003
fixture credential, together with the §5 palette check on `/app/*`.

## 10. A11Y-007 closed on `/sign-up` by behaviour measurement — 2026-10-07 15:39 +0200

`scripts/qa/form-error-assert.mjs` fills the signup form so that its own client-side validation fires
(mismatched passwords — an empty submit is intercepted by `required` and produces no error at all),
clicks submit, then asserts three things axe cannot see: a `[role=alert]` with
`aria-live="assertive"` and non-empty text; at least one field with `aria-invalid="true"` whose
`aria-describedby` resolves to that alert's `id`; and focus inside an `INPUT/TEXTAREA/SELECT`.

| Build | announced | associated | focus in field | exit |
|---|---|---|---|---|
| `dist/` (pre-change) | **FAIL** — "nothing was announced" | **FAIL** — "aria-invalid fields: none" | **FAIL** — `activeElement: BUTTON` | 1 |
| `dist-a11y` (with OPT-012) | **PASS** — `"Passwords do not match."` | **PASS** — `confirmPassword` | **PASS** — `INPUT#confirmPassword` | 0 |

`/register-tenant` reports **SKIP — "no `button[type=submit]` within the settle window — the guard rendered
something else"**. It is registered at `App.tsx:212` but an anonymous visitor never sees the form, so that
page's identical edit is code-verified only (tsc/eslint/build) and no pass is claimed for it.

**Regression re-check, same build, `--forbid all`:** `/` 0/0, `/sign-in` 0/0, `/sources`
`color-contrast:1` both viewports, `/sign-up` `color-contrast:3` both viewports — identical to §9, so the
added `aria-invalid` / `aria-describedby` broke nothing. `/register-tenant` was measured for the first time
in this pass and is **not clean**: `page-has-heading-one` fires on both viewports, i.e. the registration
page has no `<h1>` — the same class as the fixed sign-in/sign-up headings, still open as part of OPT-018.


## 11. A11Y-006 root cause corrected by live-DOM measurement (no fix shipped)

### §11.1 Corrected again (2026-10-07, end of day) — the controlling variable is THEME, not data load

An earlier note in this section claimed `/sources` measured **203** `color-contrast` nodes "at full data
load" and that the mobile viewport returned 0 "because the catalogue had not populated at settle time".
**Both claims are withdrawn** — the second was an inference written as a measurement, and testing it
disproved it, along with the number it was meant to explain:

- No stored artifact contains a 203-node run, and the run's theme state was never recorded, so the figure
  is **unattributable and not reproducible**. It must not be quoted.
- At settle 12000 ms the catalogue renders identically on both viewports (`mobile {"cards":17,"h3white":17}`
  / `desktop {"cards":17,"h3white":17}`), yet both report **0** nodes. Population was never the variable.

The variable is the mounted theme. Reading every stored `a11y-*.json` in
`docs/performance/artifacts/diagnostics/` (correct keys: `viewports.<vp>.byRule[].nodeCount`, `theme`,
`settleMs`) gives a clean split across **six routes**:

| seeded theme | `/` | `/sources` | `/sign-up` | `/sign-in` | `/register-tenant` | `/app/map` |
|---|---|---|---|---|---|---|
| `--theme light` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 1 |
| `--theme dark` | 30 / 25 | 9 / **104** | 11 / 12 | 2 / 3 | 3 / 4 | 10 / 21 |
| unseeded (host `prefers-color-scheme`) | 0 | 0–7 (varies by settle) | 0 | 0 | 0 | 0 |

(mobile / desktop node counts, `settleMs` 2500 unless noted. The unseeded row is **not** a measurement
state — it resolves to whatever the host prefers, which is exactly why `a11y-assert.mjs` grew `--theme`.)

**Measured color pairs (2026-10-07).** `scripts/qa/contrast-probe.mjs` gained `--theme` in this pass —
without it a probe reports whichever theme mounts, so it could not attribute its own output. With
`--theme dark --viewport desktop --settle 8000` over three public routes it reports **120 violating nodes**
(`/sources` 104, `/sign-up` 12, `/register-tenant` 4), and the pairs are unambiguous:

| route | fg | bg | ratio | need | node |
|---|---|---|---|---|---|
| `/sign-up` | `#fcfcfb` | `#f8f7f4` | **1.04:1** | 4.5:1 | `span.text-[10px].font-mono` |
| `/sources` | `#ffffff` | `#faf9f4` | **1.05:1** | 4.5:1 | card `h3.text-white` (×14) |
| `/register-tenant` | `#ffffff` | `#f9f8f3` | **1.06:1** | 3:1 (large) | `h2.text-xl.text-white` |
| `/register-tenant` | `#00d492` | `#ffffff` | **1.93:1** | 4.5:1 | `span.text-emerald-400` |
| `/sources` | `#ffa1ad` | `#f9f7f2` | ~1.9:1 | 4.5:1 | `text-rose-400` (×14) |

The 1.04:1 pair **replaces the 1.17:1 previously published here as the audit's worst measured contrast**
(§11 table): near-white text on a near-white surface, in the theme the user selects as "Dark".

**Root cause, code-grounded.** `src/index.css:187` `:root` defines the dark-navy ramp
(`--surface-950: #020617`, `:198`), and `src/index.css:259` `.dark` **inverts** it
(`--surface-900: #f8f6f0`, `--surface-950: #ffffff`, `:269-270`). The landing guard at
`src/index.css:373` (`.dark main[class*="bg-surface-950"]`) exists to re-pin the navy ramp so the
dark-editorial hero survives that inversion — but **the selector matches nothing in the app**, so the guard
is dead CSS:
- `src/layouts/PublicLayout.tsx:138` is the `<main>` for every public page and its class is
  `flex-1 flex flex-col` — no `bg-surface-950`;
- `src/App.tsx:133` (`bg-surface-50`) and `src/layouts/AppLayout.tsx:363` (`bg-surface-100`) are the only
  other `<main>` elements;
- the page roots that *do* carry the class are `<div>`s by explicit design — `Landing.tsx:84` and
  `SourcesPage.tsx:141`, and `Landing.tsx:81-82` documents why ("Root is `<div>`, not `<main>` —
  PublicLayout already renders `<main id="main-content">` and nested main landmarks confuse AT navigation").

So an accessibility-driven markup change silently invalidated the color guard, and under `.dark` those roots
resolve to `#ffffff`/`#faf9f4` while their components hardcode light text (`text-white`, `text-rose-400`,
`text-emerald-400`, `text-cyan-400`). This also **falsifies §11's consequence that "widening the re-pin
would not have changed a single computed color"**: the pin block (`:374-385`) sets `--surface-950: #020617`,
i.e. exactly the value the failing containers need, so a broader selector would change these colors.

**What this changes for OPT-016.** (1) Scope is the **dark** theme, not "some nodes on `/sources`": 120
nodes over three public routes in one measured pass, 104 on `/sources` desktop alone. (2) The fix is a
two-theme token problem with a named mechanism, so the candidate fixes are now concrete — broaden the
`index.css:373` guard to the page roots that actually use `bg-surface-950`, or stop hardcoding light text
in those components — and each must be measured with `--theme dark` **and** `--theme light` because AGENTS.md
§7 makes a single-theme choice silently regress the other. (3) The gate command for before/after is
`node scripts/qa/a11y-assert.mjs --url <preview>/sources --forbid color-contrast --theme dark --settle 8000`
(expect 104 → 0); `--theme light` must stay 0 in the same pass.

**Still not measured:** whether `.dark` is the theme most users actually get (the unseeded default follows
the OS), and whether the `/app/map` 10/21 dark nodes share this root cause or a different container.


The A11Y-006 remediation was written against a code-reading hypothesis: that `/sources` and `/sign-up`
fail because `index.css:373` re-pins the `surface-*` scale for `.dark main.bg-surface-950` **on landing
only**, so light-branch text tokens land on dark containers. The plan's own deciding experiment was to
force `.dark` and see whether the failures move. Measured on the live preview build (axe-core 4.13.0,
`runOnly: color-contrast`, reading each node's computed colors):

| Route | Node | fg | bg | ratio | required |
|---|---|---|---|---|---|
| `/sign-up` | "Identity Sync" `SignUpPage.tsx:231` | `#64748b` | `#0d1528` | **3.82:1** | 4.5:1 |
| `/sign-up` | "Verified Endpoints" `:270` | `#475569` | `#0c1223` | **2.46:1** | 4.5:1 |
| `/sign-up` | "Register Organization" `:284` | `#6d717b` (inherited) | `#0c1223` | **3.81:1** | 4.5:1 |
| `/sources` | palette button (`dark:border-surface-700`) | `#e2e8f0` | `#f8fafc` | **1.17:1** | 4.5:1 |

**FACT:** `#64748b`/`#475569` are the `:root` light-branch values (`index.css:188+`), while the `.dark`
branch defines `--surface-500: #b5b2a6` / `--surface-600: #cecbc0` (`index.css:260+`). Those labels
therefore resolved to **light-mode colors on hard-coded dark-navy containers** — and the landing re-pin
block (`:374+`) contains the *same* light-branch ramp, so widening it would not have changed a single
computed color here. Forcing `.dark` would have "fixed" nothing and the experiment would have returned a
false decision.

**Consequences recorded:**
1. A11Y-006 stays **UNRESOLVED**; no token was edited. A shade chosen without the both-theme matrix is a
   guess, and AGENTS.md §7 makes a wrong guess silently regress the other theme.
2. The real fix is per-component token pairs chosen against the container's actual branch, re-measured to
   ≥4.5:1 — 5 routes × 2 themes of before/after evidence (re-scoped in 09 OPT-016).
3. The "10 nodes on `/sources`" figure is **state-dependent**: the current build measures 1 node because
   the banner/badge content that produced the other 9 only renders once data loads. Scope must be
   re-derived from a data-loaded run, not from `lh-page-005-mobile.json`.
4. The `/sources` 1.17:1 pair (near-white text on near-white surface) is the worst measured contrast in
   the whole audit and is invisible to any single-theme screenshot pass.

**Superseded in part (2026-10-07, same day) — §12:** consequence 1's claim that "no token was edited" is
no longer current: four color-contrast nodes were fixed and re-measured under a new per-component token
approach (§12). Consequences 2–4 still govern — the both-theme matrix discipline, the state-dependent
`/sources` scope, and the invisible-to-single-theme nature of the 1.17:1 pair are unchanged. §11 is kept
as written because its live-DOM root-cause correction was the deciding evidence.

## 12. OPT-016 shipped (partial) — 4 color-contrast nodes fixed, 2026-10-07

Four of the §11-measured nodes were fixed with per-component `surface-*`/`white` token pairs (AGENTS.md
§7 — no raw hex; every edit carries a `CHANGE NOTES:` entry in the source file). Git-diff verified:

| File:line | Element | Before (class, ratio) | After |
|---|---|---|---|
| `src/pages/SignUpPage.tsx:231` | "Identity Sync" badge | `text-surface-500`, **3.82:1** | `text-surface-400` |
| `src/pages/SignUpPage.tsx:270` | "Verified Endpoints" label | `text-surface-600`, **2.46:1** | `text-surface-400` |
| `src/pages/SignUpPage.tsx:284` | "Register Organization" link | `text-white/40`, **3.81:1** | `text-white/60` (hover stays `text-white`) |
| `src/components/ui/ConnectionDashboard.tsx` | Retry button (inside PublicLayout `.dark` scope) | inherited `dark:text-surface-200`, **~1.17:1** on `bg-surface-50` card header | explicit `dark:text-surface-700` |

Also on `SignUpPage.tsx`: `<h2>` → `<h1>` on "Create Credentials" (heading hierarchy) and the error
summary gained `id="signup-error" role="alert" aria-live="assertive"`.

### Verification actually run (2026-10-07, preview port 4179, axe-core via `a11y-assert.mjs`)

| Command | Result |
|---|---|
| `… --url …/sign-up --forbid all` (mobile + desktop, 3+ runs each) | **0 rules / 0 nodes, forbidden hits 0, exit 0 — both viewports** |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint --quiet` (changed files) | exit 0 |
| `npm run test:quality` | passed=40 failed=0 |
| `npm run security:scan` (gitleaks) | no leaks |

### Caveats — honest boundaries of this claim

- **`/sign-up` is claimed clean**: 0/0 under `--forbid all`, both viewports, 3+ clean runs.
- **`/sources` is NOT claimed clean.** The 6 failing color-contrast nodes (SourceBadge emerald/cyan/amber
  badges at `SourceBadge.tsx:56`, plus `deeds.gov.za` / `property24.com` links ×2 at `text-rose-300`, all
  inside the `opacity-60 grayscale` card container at `SourcesPage.tsx:426`) are a **PRE-EXISTING
  data-loaded baseline — not a regression from these fixes.** Measurement is render-timing dependent:
  with `--settle 2500` the route passes 0/0 before data loads and fails 6 nodes once cards render; with
  `--settle 6000` mobile passed 0/0 while desktop failed 6 (exit 1). `SourceBadge.tsx` was untouched by
  this work. Root cause of the failure: 60% opacity drops text below 4.5:1 — a data-loaded-baseline fix
  (re-scope §11 consequence 3), out of scope for OPT-016.
- An older artifact (`artifacts/diagnostics/a11y-sources-settle6000.json`, 2026-10-07 14:15Z) recorded
  **7** nodes — the extra was `.dark:border-surface-700` (`AppLayout.tsx:351`), absent from current runs.
- Evidence: `docs/performance/artifacts/diagnostics/a11y-sign-up.json` (0/0 PASS) and
  `a11y-sources*.json`. `contrast-probe.mjs` output is diagnostic only — never quoted as conformance.
- `dark:text-cyan-300` literals remain in 4 files (`OmniSearchPalette.tsx:1268`,
  `DataStatusBanner.tsx:233`, `FloodWaterTableRiskCard.tsx:184`, `RightDetailDrawer.tsx:1211`) — **not**
  fixed, must not be claimed.
- The full 5-route × 2-theme before/after matrix (§11 consequence 2, 09 OPT-016) was **not** run; `/app/*`
  routes remain unexercised (auth bounce).

### §12.1 2026-10-08 — OPT-016 completed: root cause found, full matrix GREEN

**Root cause (FIXED).** A premature `*/` at `src/index.css:366` (`--surface-*/--focus-ring`) closed the
landing pin comment mid-line; the garbage that followed parsed as a selector which absorbed the pin
rule's declarations — so the `.dark .public-editorial` re-pin was never emitted. The same defect emitted
7 Lightning CSS "warnings while optimizing generated CSS" and is the mechanical explanation behind the
§11 theme-dependent node counts (with the pin dead, `.dark` inverted the surface ramp and light-branch
text landed on light surfaces). Fix: rephrase the line; `grep '\*/' src/index.css` afterwards shows only
legitimate comment terminators.

**Fix landed:** `src/index.css:366` rephrased; the `.dark .public-editorial` re-pin (16 light literals —
mapped layer only; raw `--surface-*`/`--focus-ring` deliberately NOT pinned, they must flip with the
global theme outside the editorial subtree) is now emitted in the build
(`dist/assets/index-BTkAmk6g.css`, verified by grep: pin=1, light-literal=1, 0 minifier warnings).

**Full 5-route × 2-theme matrix (§11 consequence 2) — GREEN.** All routes (`/`, `/sign-in`, `/sign-up`,
`/register-tenant`, `/sources`) × `--theme light|dark` × mobile+desktop measure **0 color-contrast
nodes** (Oct-7 dark baseline was 149: `/`=30, `/sign-in`=2, `/sign-up`=11, `/register-tenant`=3,
`/sources`=103). **10/10** `a11y-assert.mjs --forbid color-contrast` gates PASS (exit 0); artifacts
`a11y-{root,sign-in,sign-up,register-tenant,sources}-{light,dark}.json` (settle 8000, mobile 412×915 /
desktop 1350×900).

**Sole residual (not contrast):** `page-has-heading-one` (best-practice, moderate) on `/register-tenant`
— identical to the Oct-7 artifact; the registration page has no `<h1>` (OPT-018, out of OPT-016 scope).

**Still open (unchanged):** `dark:text-cyan-300` literals in 4 files — they no longer fail contrast under
the fixed pin (matrix is green) but remain raw Tailwind colours, i.e. token debt per AGENTS.md §7.
`/app/*` routes remain unexercised (OPT-003 fixture credential).

## 13. A11Y-010 / A11Y-001 · WCAG 2.5.3 on `/app/map` — implementation and same-build A/B (2026-10-09)

**Change.** Four `/app/map` HUD controls stopped letting `aria-label` override their visible text; the accessible
name now *contains* it (`UnifiedMapControlStack.tsx` quota pill + 2D/3D toggle, `DockedHUDToolbar.tsx` AI Query
button + Select button). One fix per failure class, in the two files that render the controls — no shared utility,
no CSS, no behavioural change, nothing hidden or removed.

**Method.** Both bundles are `vite build` output from the *same* working tree, one before the edit and one after,
served by `vite preview` on the same host and audited with `axe-core 4.13.0` in system Chrome (the same binary
`perf-matrix.mjs` drives) at 1350×900 and 412×915 with `--settle 5000`. The tag list must include `experimental`
(see the harness note in §0 CHANGE NOTES) or the rule never executes.

| Run | `/app/map` desktop | `/app/map` mobile | control fixture |
|---|---|---|---|
| before (pristine HEAD) | **3** nodes | **2** nodes | 3 nodes |
| after (patched) | **0** nodes | **0** nodes | 3 nodes |

The baseline reproduces the deployed matrix's per-viewport counts exactly (2 mobile / 3 desktop), which is what
ties this local A/B to `08` §7.4 rather than to a new measurement of a different thing. The control fixture
(`artifacts/a11y-map/control-fixtures.html`) carries one deliberate instance of each failing pattern plus four of
the proposed fixes, so the "0" column is a detection result, not an absence of detection: **the fix shapes were
validated by axe before any application file was edited.**

**Measured state transitions.** `.bg-primary-500/15` appearing in the before-run's node list proves the 3D state
was really entered (that class is the `is3D` branch), and the after-run reads `text="3D" aria="Switch to 2D view —
currently 3D"` — the exact combination that failed in both directions before.

**Boundaries of this claim.** (1) The Select button's Multi/Lasso/Box modes were **not** reached in-app: Playwright's
actionability guard rejects the dock chevron ("element is not visible" inside the `overflow-x-auto` nav), and
forcing a synthetic click through it was rejected as a test that would prove nothing. That control is therefore
verified by source plus the fixture's equivalent interpolation, not by an in-app axe run. (2) `/app/map` is reachable
anonymously (`src/App.tsx:223`), so no credential was needed and none was used. (3) One run per state, not a
median — axe node counts for static markup are deterministic, unlike the timing metrics in `08`/`10`. (4) The
onboarding takeover (`aria-modal="true"`, no Escape handler — A11Y-003) was dismissed via its own
`Close onboarding` button before the HUD could be interacted with; A11Y-003 remains open and is *not* fixed here.

## 14. A11Y-022 · the offline badge fails contrast only while it pulses (2026-10-09)

**Why this is here and not inside OPT-054.** The OPT-054 attribution fix's a11y retest is what surfaced the node
(`06` §PERF-030 carries the attribution work and the `target-size` regression). Attribution did **not** cause it —
proved three ways there: the badge does not exist on the deployed origin at all (`querySelectorAll('[class*="bg-rose-50"]')`
→ deployed **0**, local **2**), it lives in `src/layouts/AppLayout.tsx`, a file that task never opened, and the
overlap hypothesis was measured and rejected (attribution rect y=778, badge y=9.5, intersection `null` at both
viewports). It is filed as its own finding so the two defects cannot be conflated by a future reader.

**What fails.** `AppLayout.tsx:296-303` is the shared-chrome connection-health button. Its offline branch
(`isAnyOffline || !isOnline`) applies `bg-rose-50 text-rose-700 … animate-pulse` to the **whole button**, and axe
4.13 reports `color-contrast (serious)` against the label span at `:311`.

**Measured.** Six `axe.run` calls scoped to that one live span, in one page load, production `vite build` served by
`vite preview` at 1350×900 (`artifacts/diagnostics/a11y-badge-contrast.json`; the opacity column is
`getComputedStyle` read immediately after each run returned):

| opacity at read | axe verdict | ratio | composited fg on bg |
|---|---|---|---|
| 0.52 | pass | 4.54 | — |
| 0.52 | **violation** | **2.67** | `#dc718e` on `#f4edef` |
| 0.72 | **violation** | **2.64** | `#dd728f` on `#f4edf0` |
| 0.87 | **violation** | **3.83** | `#d5426a` on `#f8eef1` |
| 0.96 | pass | 4.79 | — |
| 1.00 (`animation: none` forced) | **pass** | **5.49** | — |

The pulse's opacity range was measured on the same node: **min 0.5, max 1.0** over the 2 s cycle.

**Root cause — it is not the colour tokens.** With the animation forced off, `text-rose-700` on `bg-rose-50`
composited over the header (`HEADER` computed `oklab(0.984146 … / 0.9)`) measures **5.49:1**, comfortably above the
4.5:1 AA line for 14 px text. `animate-pulse` fades text *and its own background* together toward a third colour,
which flattens the pair: axe's reported foregrounds are already composited (`#be123c` → `#dc718e`), and the ratio
falls to **2.6–3.8:1** for a large share of every cycle. So the defect is an **animation applied to a text-bearing
container**, not a bad token choice — which matters, because the obvious "fix" (darker rose) would degrade a
compliant state to mask a different one.

**Stated honestly.** The two rows that both read 0.52 disagree because axe computes on a frame it captured *during*
its own run, while the opacity I print is read *after* — the animation is still running between the two. That makes
the exact pairing unreliable; it does **not** weaken the finding, which rests on three independent violation reads
(2.64/2.67/3.83) plus a clean 5.49 pass with the animation off. **Consequence for tooling: any contrast assertion
against an animating element is phase-dependent and can pass by luck.** A gate for A11Y-022 must freeze the element
first (`getAnimations().forEach(a => a.pause())`, or disable the animation and set the trough opacity) and needs a
fixture that fails deterministically — the same class of harness defect recorded in §0's 2026-10-09 entry, where
`a11y-assert` could not execute WCAG 2.5.3 at all.

**Cross-run corroboration (stated with its confound).** The three gate runs of this route are
`.qa/opt054/a11y-ts.log` → `target-size ×1`, **no** `color-contrast`; `a11y-full.log` and `a11y-final.log` (after
`compact={false}`) → `color-contrast ×1` + `focus-order-semantics ×2`, **no** `target-size`; the committed
pre-task artifact → **0 rules / 0 nodes**. The badge node appearing in some runs of the same route and not others is
*consistent with* the phase-dependence above, but it is not proof of it: those runs differ by a build change as well
as by timing. The proof is the six reads inside one page load, where verdicts flipped with no DOM change at all.

**Remediation (PROPOSED, nothing shipped).** Move the pulse off the text: animate `WifiOff` (`:310`) alone, or
animate `border-color`/`box-shadow` instead of `opacity`, or drop the pulse. Explicitly **not** the fix:
(a) darkening the rose shades until axe is quiet — the pair already passes at 5.49; (b) `prefers-reduced-motion`
alone — that is A11Y-014's AAA-adjacent motion concern, and 1.4.3 must hold for users who have not set it;
(c) hiding the label on small screens, which is already done (`sm:hidden sr-only`) and does not help the desktop
node that failed.

**Severity P2, with the reason stated.** 1.4.3 is not "sometimes", so a continuously repeating failure is a real
violation, but the trigger is state-gated: the badge renders only while a geo provider is offline, and the deployed
origin currently serves a build with no such element. It escalates the moment that badge ships — which is the
condition worth watching, since the pulse is precisely the "attention" affordance somebody will want on a status
control. Scope of the *class* is unmeasured: A11Y-014 lists other `animate-pulse` text in the same chrome
(`AppLayout.tsx:214,283,295,304,330`); whether each pair falls below 4.5:1 has not been probed, and this row does
not claim it has.

**Owner: OPT-060. FIXED 2026-10-09, verified by a same-tree build pair on `/app/map`.** One class removed
(`animate-pulse` from the badge `<button>`); the attention affordance survives as the icon's `animate-bounce`, which
animates transform and cannot touch opacity. The re-measurement deliberately samples **with the animation running** —
pausing it would prove nothing:

| Build | 12 axe `color-contrast` reads of the live label, animation running | `animationName` on the button | on the icon |
|---|---|---|---|
| BEFORE (`:4231`) | ratios `5.33, 5.27, 4.12, 2.77, 2.56, 3.05, 4.31, 5.26, 5.49, 5.04, 3.77, 2.77` → **7 violations / 5 passes**; opacity swept 0.51–0.999 | `pulse` | `bounce` |
| AFTER (`:4232`) | **5.49 at all twelve reads → 12 passes / 0 violations**; opacity pinned at 1 | `none` | `bounce` |

Full-document gate (`a11y-assert --forbid all --settle 9000`, both viewports): BEFORE **1 rule / 1 node**
(`color-contrast`, `.bg-rose-50 > .sm\:inline.hidden`) → FAIL; AFTER **0 / 0** → PASS, with **no `target-size`
regression** — the check OPT-054's own fix needed. Raw: `artifacts/probe/a11y022/{probe.mjs,ab.json,gate-before.json,
gate-after.json}`.

**Two things this measurement corrected in its own filing.** (1) The violation is **desktop-only at this fixture**: at
412 px the label is `hidden sm:inline` and the visible content is the `sr-only` "Offline", so axe had 0 nodes to score
on mobile both before and after. The §3 row's "every `/app/*` route" wording is right about scope and was wrong to
imply both viewports; `prefers-reduced-motion` aside, a mobile user was never exposed to the failing text. (2) The
badge **does not render offline on a normal local load any more** — all four probed services currently answer from
this host, so a clean `/app/map` shows the emerald "Direct Geo-Sync Live" branch. Reproducing the defect needed
`navigator.onLine === false`, which is the real device state the finding describes; the earlier 09:40 reads were taken
when a probe failure was enough to flip the badge. **Honest bounds:** measured on local `vite preview` of production
builds, not the deployed origin (which serves a build with no such element at all); and the remaining `animate-pulse`
text pairs in the same chrome (`AppLayout.tsx:214,283,295,304,330` per A11Y-014) are still unprobed.

## 15. A11Y-023 · two defects on `/sources/:sourceId` that only a retest gate could find (2026-10-09, FIXED)

This entry exists because of a rule this audit has been testing rather than asserting: **a performance fix is invalid
if it causes an accessibility regression, so re-run the a11y gate on the changed UI.** OPT-056 changed one route's
loading/empty markup to close PERF-026's CLS. Running `scripts/qa/a11y-assert.mjs` against both builds surfaced two
defects that no code read of that JSX had produced in the two days it had been documented.

**The reads, with their settle times, because that is the whole lesson.** Same unpatched build, port `:4221`; patched
build, port `:4222`; axe-core 4.13.0; WCAG tags `wcag2a/aa`, `wcag21a/aa`, `wcag22aa` + `best-practice`; both
viewports reported identically throughout.

| Build | Settle | Rules | Nodes | Which rules |
|---|---|---|---|---|
| BEFORE (`:4221`, pristine HEAD) | 2500 ms | **2** | 2 | `color-contrast` (serious) on `.p-12 … text-surface-500` + `page-has-heading-one` |
| BEFORE | 9000 ms | 1 | 1 | `page-has-heading-one` only — the placeholder is no longer on screen |
| AFTER (patched) | 2500 ms | 1 | 1 | `page-has-heading-one` only — **`color-contrast` gone** |
| AFTER | 9000 ms | **0** | **0** | clean (also 0 / 0 on the seeded fixture `/sources/cct_open_data_portal`) |

**Defect 1 — WCAG 1.4.3 on the loading placeholder (the one that matters).** `text-surface-500` text painted over the
`bg-surface-950` shell resolved to rgb(100,116,139) on rgb(2,6,23) at 14 px: **4.24:1**, below the AA 4.5:1 floor, and
identically in light and dark because `.public-editorial` re-pins the surface scale on this route. Measured directly
against the live node with the computed background walked up the ancestor chain
(`docs/performance/artifacts/probe/opt056/cls-ab.mjs` sibling probe), and independently by axe's own
`color-contrast` rule. Changed to `text-surface-400` = **7.87:1** at the same font size — a token move, not a new
colour, so it stays inside the §7 design-token contract.

**Defect 2 — no level-one heading in the route's empty state.** The not-found branch rendered `<h2>Source not
found</h2>` and the page had no `<h1>` at all while in that state, which is what `page-has-heading-one` (axe
best-practice, the same class as A11Y-012) reports. Now `<h1>`. Honest limit: **this rule still fires at the 2500 ms
settle on the patched build**, because while the record name is genuinely unknown there is no heading to publish —
the state has no title yet. HEAD failed *two* rules at that settle; the patched build fails one, and the remaining
one is a property of an empty state, not of this change. Inventing an `<h1>` to silence the tool would be score
gaming and was not done.

**Why Lighthouse's accessibility column is not the evidence here.** Every one of those six runs — including the two
that failed WCAG 1.4.3 — reports Lighthouse `accessibility: 1.00` for the route (`10` §5). The category score samples
the page at the end of the audit; the placeholder is gone by then. This is the same blind spot A11Y-022 documents for
animating elements, arriving from a different direction: **phase-limited UI is invisible to a score that only looks at
the settled page.** Any future gate for transient states must probe them *while they are on screen*, which means a
short settle and a build-specific expectation, not a run after the data lands.
