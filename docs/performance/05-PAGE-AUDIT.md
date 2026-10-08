<!--
FILE: docs/performance/05-PAGE-AUDIT.md
PURPOSE: One section per measured route with its own numbers, findings, root causes and priority, plus the
  routes that were requested but not measured and why.
LAST-VERIFIED: 2026-10-08 against artifacts/diagnostics/metrics.tsv + diagnostics.json (reduced from the
  22 Lighthouse 13.5.0 reports in artifacts/), network-request tables from 02-BUNDLE-ANALYSIS.md, and the
  curl/header probes recorded in 04-SEO-AUDIT.md; the 2026-10-08 a11y-assert gate matrix confirms the
  contrast resolution (03 §12.1).
CHANGE NOTES:
  - Targets are PROPOSED by this audit (07-PERFORMANCE-BUDGET) and marked as such; none is a
    pre-existing company requirement.
  - Status per row: CURRENT = measured this pass. n = 1 on the deployed target, so no row here is a
    median and no cross-run delta is implied (see 08 §4).
  - Shared causes are named (PERF-nnn) instead of being re-reported 4 times.
-->

# 05 · Page-by-Page Audit

Legend: ✅ within proposed target · ❌ outside it · ⚠ value contradicted by host load · — not measured.

---

# PAGE-001 — `/` Landing

**Context** — public marketing page with a "live GIS proof" map card. First touch for prospective
tenants; the only page a search engine can read (and even that is compromised, see 04).
**Test environment** — deployed Firebase Hosting, production build, Lighthouse 13.5.0, `simulate`
throttling (rtt 150 ms / 1.6 Mbps / CPU×4), cold cache, anonymous, n=1, host load avg 14.4.

| Metric | Mobile | Desktop | Target (07) | Status |
|---|---|---|---|---|
| Performance | 63 | **40** | ≥75 / ≥75 | ❌ ❌ |
| Accessibility | 100 | 100 | 100 | ✅ (but see A11Y-001/002 — score is not compliance) |
| Best Practices | 100 | **96** | 100 | ❌ console errors |
| SEO | 100 | 100 | 100 | ✅ *as scored* · ❌ in reality (04 §2) |
| FCP | 1,394 ms | 445 ms | ≤1,200 | ❌ / ✅ |
| LCP | **4,019 ms** | 1,831 ms | ≤2,500 | ❌ / ✅ |
| — LCP TTFB subpart | 539 | 183 | — | network is not the problem |
| — LCP render-delay subpart | 986 | 1,346 | — | paint waits on JS |
| TBT | 1,038 ms | 1,484 ms | ≤600 | ❌ ⚠ ❌ ⚠ |
| CLS | 0.022 | **0.258** | ≤0.10 | ✅ / ❌ **fails the CWV line by 2.6×** |
| Speed Index | 3,888 ms | 4,578 ms | ≤3,400 | ❌ ❌ |
| TTI | 7,089 ms | 10,945 ms | — | — |
| Script evaluation | 2,319 ms | 4,801 ms | ≤1,200 | ❌ ❌ |
| Long tasks | 11 | 20 | ≤5 | ❌ ❌ |
| Transfer / JS | 743 / 600 kB | 1,299 / 972 kB | ≤500 / ≤200 | ❌ ❌ |
| Requests | 42 | **335** | ≤45 | ✅ / ❌ |

**Accessibility findings** — `label-content-name-mismatch` on the brand link
`<a aria-label="CapeWise GIS Beta — Urban Property Intelligence">`: the visible text is not contained in
the accessible name (WCAG 2.5.3). Same node on `/sources` and `/app/map` → it is a **shared header
component**, so it is one fix, not three (A11Y-001).
**Best practices** — `errors-in-console` (desktop only): repeated
`InvalidStateError: The source image could not be decoded.` ≥10 occurrences. `valid-source-maps` fails on
every route (PERF-008). `bf-cache` score 0 with 2 failure reasons → back/forward restore is disabled.
**Network** — 335 requests on desktop vs 42 on mobile, of which **Esri 158 + demotiles.maplibre.org 127**
(desktop). Self-hosted `web.app` requests only 34. The page is dominated by third-party tiles.
**Bundle** — unused JS downloaded on a marketing page: vendor-gis 146 kB, vendor-firebase 115,
**vendor-turf 77**, vendor-ui 48, vendor-react 31 → ≈417 kB of bytes that no interaction on this page
will ever execute.
**Rendering** — the desktop CLS event shifts the page shell:
`<div class="relative z-[2] flex min-h-screen flex-col">`, i.e. something above the fold grows or a
late-mounting block (hero map / async content) repositions the document.
**Root causes** — PERF-001 (eager vendor graph on every route), PERF-002 (map runtime + tile storm on a
marketing page, desktop-only mount), PERF-003 (unsized/late-mounted shell content → CLS), PERF-006
(console `InvalidStateError`).
**Priority** — **P1** (highest traffic, worst CLS, cheapest payload win).

---

# PAGE-002 — `/sign-in`

**Context** — credential form; the gate every paying user passes through. Guarded routes bounce here,
so it is also the de-facto landing page for mis-typed app URLs.

| Metric | Mobile | Desktop | Target | Status |
|---|---|---|---|---|
| Performance | 89 | 62 | ≥75 | ✅ / ❌ |
| Accessibility | 100 | 100 | 100 | ✅ (axe reported no failing node on the mobile run) |
| Best Practices | 100 | 100 | 100 | ✅ (except the repo-wide `valid-source-maps`) |
| SEO | 100 | 100 | — | should be **noindex**; a sign-in form should not be in the index at all |
| FCP | 1,236 ms | 648 ms | ≤1,200 | ❌ / ✅ |
| LCP | 1,236 ms | 1,742 ms | ≤2,500 | ✅ ✅ |
| TBT | 399 ms | *11,136 ms* | ≤600 | ✅ / ⚠ **not credible** — unthrottled desktop cannot cost 28× a 4×-throttled mobile run; contradicted by the same page's 389 ms script evaluation |
| CLS | 0.001 | 0.001 | ≤0.10 | ✅ ✅ |
| Speed Index | 3,467 ms | 1,281 ms | ≤3,400 | ❌ / ✅ |
| Script evaluation | 856 ms | 389 ms | ≤1,200 | ✅ ✅ |
| Transfer / JS | 657 / 513 kB | 657 / 513 kB | ≤500 / ≤200 | ❌ ❌ |
| Requests | 38 | 38 | ≤45 | ✅ ✅ |

**Findings** — rendering and layout are genuinely good (CLS 0.001, no shifts worth reporting). The
problem is *cost of arrival*: a two-field form downloads **513 kB of JavaScript**, of which 195 kB is
never executed (vendor-firebase 115, vendor-ui 49, vendor-react 31). The mobile SI of 3,467 ms against an
LCP of 1,236 ms says the viewport fills slowly after the first paint — consistent with a client-rendered
shell rather than a network problem.
**Root causes** — PERF-001 (eager graph), PERF-009 (metadata/indexation policy for identity pages, 04).
**Priority** — **P2** for experience, **P1** for payload, because this route is the funnel for every
signup and it is the template for the other 40 authenticated routes' shared cost.

---

# PAGE-005 — `/sources`

**Context** — public data catalogue with a 300 ms-debounced search; the page most worth indexing.

| Metric | Mobile | Desktop | Target | Status |
|---|---|---|---|---|
| Performance | **34** | 46 | ≥75 | ❌ ❌ |
| Accessibility | 96 | 96 | 100 | ❌ |
| Best Practices | 100 | 100 | 100 | ✅ |
| SEO | 100 | 100 | — | scored perfectly while serving no title and no canonical of its own (04 §2) |
| FCP | **5,452 ms** | 1,615 ms | ≤1,200 | ❌ ❌ |
| LCP | **12,788 ms** | 3,463 ms | ≤2,500 | ❌ ❌ |
| TTFB (document) | **3,468 ms** | **4,816 ms** | ≪600 | ❌ ❌ — and *not* the app: the same build served locally answered in 4 ms (08 §5) |
| TBT | 999 ms | 463 ms | ≤600 | ❌ / ✅ |
| CLS | 0.000 | 0.001 | ≤0.10 | ✅ ✅ |
| Speed Index | **23,363 ms** | 9,558 ms | ≤3,400 | ❌ ❌ |
| Script evaluation | 1,674 ms | 335 ms | ≤1,200 | ❌ / ✅ |
| Transfer / JS | 587 / 446 kB | 587 / 446 kB | ≤500 / ≤200 | ❌ ❌ |
| Requests | 36 | 36 | ≤45 | ✅ ✅ |

**Accessibility findings** — `color-contrast` fails **1 node on desktop and 10 nodes on mobile**
(`lh-page-005-{desktop,mobile}.json`), measured ratios **1.36:1** (`#082f49` on `#0a1022`, 12 px) down
through 4.21:1 / 3.88:1 / 3.72:1 / 3.55:1 / 2.89:1 — against a 4.5:1 AA requirement. The offending markup
includes `<strong class="block mb-0.5 font-semibold text-primary-950 dark:text-cyan-300">`; the
`dark:text-cyan-300` literal is a raw Tailwind colour rather than a `state-*`/`primary-*` token, which is
how the light/dark pair drifted apart. Same row also carries A11Y-001's brand-link mismatch. Full item
list and root cause in [03-ACCESSIBILITY-AUDIT](./03-ACCESSIBILITY-AUDIT.md) A11Y-008.
**Resolution 2026-10-08 (OPT-016):** contrast on this route now measures **0 nodes in both themes** —
the controlling root cause was the dead `index.css:366` re-pin (03 §12.1), not the banner's own classes.
**Rendering** — the reported LCP subparts for the desktop run (10,182 + 4,707) do not sum to the row's
3,463 ms LCP. Reported as an anomaly, **UNRESOLVED**, not reinterpreted; the test is a clean repeat run
where the document TTFB is not 3–5 s.
**Root causes** — PERF-004 (multi-second document TTFB on the deployed host for this route), PERF-001,
A11Y-003 (contrast).
**Priority** — **P1** twice over: it is the worst mobile experience in the audit *and* the page whose
SEO value is being thrown away.

---

# PAGE-006 — `/app/map` (map workstation, guest-reachable)

**Context** — MapLibre workstation: vector tiles, CoCT ArcGIS services, IndexedDB geometry cache,
Firestore preference sync, agent rail over SSE. Guest-reachable by decision D-01, so this is also the
product demo. **This is the worst measured route in the application.**

| Metric | Mobile | Desktop | Target | Status |
|---|---|---|---|---|
| Performance | 38 | 42 | ≥60 | ❌ ❌ |
| Accessibility | 96 | 96 | 100 | ❌ |
| Best Practices | 100 | 100 | 100 | ✅ |
| SEO | 100 | 100 | — | indexability irrelevant; `noindex` appropriate (04 SEO-007) |
| FCP | 1,366 ms | 426 ms | ≤1,200 | ❌ / ✅ |
| LCP | **12,804 ms** | 3,363 ms | ≤4,000 | ❌ / ✅ |
| — TTFB / render-delay subparts | **251 / 8,822** | 1,489 / 4,926 | — | the network contributes 2 % of the mobile LCP |
| LCP element | `<p class="text-base text-surface-300 …">` "Enterprise spatial analytics", 278×156 | — | — | a **paragraph** is the largest content — the map canvas never becomes LCP |
| TBT | **43,114 ms** | 5,437 ms | ≤2,000 | ❌ ❌ |
| CLS | 0.000 | 0.000 | ≤0.05 | ✅ ✅ |
| Speed Index | 7,343 ms | 5,079 ms | ≤5,000 | ❌ / ✅ |
| TTI | **60,973 ms** | 12,217 ms | — | 61 s to interactive |
| Script evaluation | **9,668 ms** | 2,480 ms | ≤3,500 | ❌ / ✅ |
| Long tasks | 20 | — | ≤12 | ❌ |
| Main-thread work | 60.7 s (Other 49.4 s, Script Eval 9.7 s) | — | — | — |
| Top `bootup-time` | `vendor-gis` (largest contributor; `long-tasks` names it at 495 ms per task, first at t=58.8 s) | | | |
| Transfer / JS | 1,346 / **1,149 kB** | 1,320 / 1,149 kB | ≤1,000 / ≤700 | ❌ ❌ |
| Requests | 103 (Esri 18, maplibre 2) | 135 | ≤90 | ❌ ❌ |

**Accessibility findings** — `target-size` ×3 on **both** form factors (verified 3 failing nodes in each of
`lh-page-008-desktop.json` and `lh-page-008-mobile.json`; WCAG 2.2 **2.5.8 AA**): onboarding step dots
render at 24×8 px and 8×8 px (`h-2 w-6`, `h-2 w-2`) at 6 px spacing, against a 24×24 minimum **and** the
spacing exception, so the exception does not rescue them; plus `label-content-name-mismatch` ×2, including
the 3D toggle `aria-label="Switch to 3D view"` whose visible label text is not in the name (that control
does correctly set `min-h-[44px] min-w-[44px]` — the sizing pattern is known here, it just was not applied
to the step dots). Three further `/app/map` defects exist that axe could not see in this run because their
state was off: see A11Y-003, A11Y-009, A11Y-010 in
[03-ACCESSIBILITY-AUDIT](./03-ACCESSIBILITY-AUDIT.md).
**Rendering** — CLS is clean because the layout is fixed-height panels; the failure mode is *not*
stability, it is **responsiveness**: 43 s TBT and 61 s TTI mean the page is visible long before it is
usable. The `RightDetailDrawer` chunk (301 kB) arriving on drawer-open is a *second* blocking event on
top of the boot cost.
**Root causes** — PERF-005 (boot-time main-thread cost: geometry/tile/indexing work in the first commit),
PERF-001 (shared eager graph adds firebase+ui weight this route does not need at boot), A11Y-004
(target size), A11Y-001.
**Priority** — **P0/P1 boundary.** Justification, since the model says impact × frequency × cost ÷ risk:
this is the product's core surface, it is the public demo, the measured user-facing cost is the largest
in the audit (12.8 s LCP / 61 s TTI), and the fix path (defer non-visible work out of the first commit)
is contained. The accessibility items are P1, not P0: they degrade mobile operation rather than block it.

---

# Routes requested but deliberately not counted

Seven rows were requested anonymously and bounced to `/sign-in`; their reports exist under the alias IDs
009, 010, 021, 025, 029, 037, 038 and are excluded from every table above (01 §8). The 10,400–12,070 ms
"desktop TBT" that repeats across them is the *sign-in* page under load, so quoting it as
`/app/dashboard`'s cost would be a fabricated finding. Status **UNRESOLVED**: they need OPT-001 (the
authenticated harness) before any number can attach to them.

**Not yet measured at all:** PAGE-003 `/sign-up`, PAGE-004 `/register-tenant`, PAGE-007
`/sources/:sourceId`, PAGE-008 unmatched route — reachable anonymously, simply not run yet (2 runs each
× 2 form factors). Plus the eight non-route states in 01 §5, of which *drawer open*, *layer-heavy map*
and *dialog focus trap* are the ones most likely to change the conclusions above.

## Cross-page summary

| Problem | Pages affected | Class |
|---|---|---|
| Eager vendor graph (firebase/ui/react) on routes that do not use it | PAGE-001, 002, 005, 006 | shared architecture · PERF-001 |
| Map runtime + third-party tile storm on a marketing page | PAGE-001 (desktop) | shared architecture · PERF-002 |
| First-commit main-thread cost | PAGE-006 | route-specific · PERF-005 |
| Multi-second document TTFB on the deployed host | PAGE-005 (+ 2 alias rows) | infrastructure, unproven · PERF-004 |
| Un-sized/late-mounted shell content → CLS | PAGE-001 desktop | shared layout · PERF-003 |
| Brand-link accessible name | PAGE-001, 005, 006 | shared component · A11Y-001 |
| No source maps in production | all | shared build · PERF-008 |
| Metadata identical on every route | all public | shared document · SEO-003 |
