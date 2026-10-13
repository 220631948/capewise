<!--
FILE: docs/performance/05-PAGE-AUDIT.md
PURPOSE: One section per measured route with its own numbers, findings, root causes and priority, plus the
  routes that were requested but not measured and why.
LAST-VERIFIED: 2026-10-08 against artifacts/diagnostics/metrics.tsv + diagnostics.json (reduced from the
  22 Lighthouse 13.5.0 reports in artifacts/), network-request tables from 02-BUNDLE-ANALYSIS.md, and the
  curl/header probes recorded in 04-SEO-AUDIT.md; the 2026-10-08 a11y-assert gate matrix confirms the
  contrast resolution (03 §12.1).
CHANGE NOTES:
  - 2026-10-08: four sections added (PAGE-003 `/sign-up`, PAGE-004 `/register-tenant`, PAGE-007
    `/sources/:sourceId`, PAGE-008 unmatched) from the completed deployed matrix in `08` §7.4 — these routes
    had never had a page section at all. Timing cells are labelled `REJECTED` (25 % spread) rather than being
    quietly printed as if valid; only payload, request count and category scores are `CURRENT`. PAGE-007's CLS
    0.0964 (0.5 % range) is the one stable timing-class number in the set, and PAGE-008's 1,097-request /
    1.55 MB desktop bounce is the largest payload measured anywhere in this audit.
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

**Dated note (2026-10-09) — a scare about this row's CLS, retracted the same day.** OPT-055's artifacts seemed to show a further 0.22222 desktop / 0.32787 mobile shift firing at 31–57 s that every read here excludes, which would have made `/` 0.2301 / 0.3383 on a 60 s session — over the 0.10 line. **It was the harness**: `.qa/opt055/variant-probe.mjs` prepends a 300 px div as its CLS positive control and samples the headline value before injecting it, so the two constants are exactly 300/900 × 600/900 = 0.22222 and 300/915 = 0.32787. An independent 65-second instrument with no injected content (`.qa/cls-attrib.mjs`) reports `/` at **0.0080 desktop / 0.0104 mobile**, one early event each and nothing late. **This row and the 0.0077 / 0.0104 residual stand unchanged.** Full record: `06` §PERF-031 (retracted), `09` §OPT-061 (closed rejected).
attribution.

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

# Four routes that had no section until 2026-10-08

`08` §7.4 produced the first measurements for PAGE-003, PAGE-004, PAGE-007 and PAGE-008. Phase 14 requires a section
per tested page, so they are added here rather than left as rows in a table nobody reads as page evidence.

Read every table below with two shared caveats, stated once:

- **Timing cells are `REJECTED`, not `CURRENT`.** Each row fails the 25 % intra-route spread on at least one timing
  metric, so the medians are printed for traceability only and are not quotable as performance (the per-metric
  amendment in `08` §7.4 explains which cells are actually stable — only PAGE-007's CLS, PAGE-006's TBT/LCP, and
  PAGE-008's payload).
- **`Accessibility 100` is not "accessible".** `03` §1 documents that failing axe audits in Lighthouse 13 can carry
  zero weight, so a 1.00 category score coexists with real failures (proof: `/app/map` scores 1.00 in all six of its
  runs while listing `label-content-name-mismatch`). Treat the a11y column as a floor, never as a verdict.

Targets quoted below are the `07` §2 proposed budgets, marked **PROPOSED** there — they are not inherited company
requirements.

---

# PAGE-003 — `/sign-up`

**Context:** public credential form, `PublicLayout`, Firebase Auth. Previously unmeasured.

| Metric | Mobile | Desktop | Target (PROPOSED) | Status |
|---|---|---|---|---|
| Performance | 60 (0.60) | 39 (0.39) | — | REJECTED (spread) |
| Accessibility / BP / SEO | 100 / 100 / 100 | 100 / 100 / 100 | 100 floor | CURRENT (with caveat above) |
| FCP | 1,114 | 1,133 | ≤ 1,800 | REJECTED (2 % / 11 % — desktop stable-ish) |
| LCP | 6,404 | 5,861 | ≤ 2,500 | REJECTED but 2 % / 14 % spread — the value is real, the level is bad |
| TBT | 297 | 555 | ≤ 200 | REJECTED (119 % / 46 %) |
| CLS | 0.0000 (max 0.00006) | 0.00029 | ≤ 0.10 | **CURRENT, stable** |
| Speed Index | 3,438 | 2,441 | — | REJECTED |
| Requests / transfer | 37 / 667,932 B | 37 / 667,175 B | ≤ 45 / ≤ 700 kB | CURRENT |

**Network:** 37 requests, no tile host — this route never mounts a map, which is why it is 1/25th of `/` desktop's
912. **Console:** `No CSP found in enforcement mode` (deployed, all routes — a header posture question, not a
page-specific one). **Root causes:** LCP ≈ 5.9–6.4 s on a form page points at the shared document/shell, not at this
route: the identical shape appears on `/sign-in` and `/register-tenant`, so the cause is the app bootstrap
(`main.tsx` eager chunk), already owned by PERF-001/PERF-005.
**Recommended actions:** none route-specific. Fix the shared bootstrap (OPT-033/OPT-034 family) and re-measure all
three form routes together. **Priority** P3 for this page; the shared cause is P1 where it is already filed.
**Related:** PERF-001, PERF-005, A11Y-006 (contrast history on this form), OPT-018 (`page-has-heading-one` sibling).

---

# PAGE-004 — `/register-tenant`

**Context:** public multi-step tenant registration, `/api/register-tenant`. Previously unmeasured.

| Metric | Mobile | Desktop | Target (PROPOSED) | Status |
|---|---|---|---|---|
| Performance | 55 (0.55) | 39 (0.39) | — | REJECTED |
| Accessibility / BP / SEO | 100 / 100 / 100 | 100 / 100 / 100 | 100 floor | CURRENT (caveat above) |
| FCP | 1,113 | 1,252 | ≤ 1,800 | **REJECTED on spread only — 574 % mobile is one contaminated run** |
| LCP | 6,044 | 5,734 | ≤ 2,500 | REJECTED (27 %) / **CURRENT-ish (1 %)** |
| TBT | 138 | 437 | ≤ 200 | REJECTED (657 % / 54 %) |
| CLS | 0.00049 | 0.000046 | ≤ 0.10 | **CURRENT** |
| Speed Index | 2,772 | 2,788 | — | REJECTED (170 % / 43 %) |
| Requests / transfer | 35 / 665,852 B | 35 / 665,167 B | ≤ 45 / ≤ 700 kB | CURRENT — the lightest route measured |

**Root causes:** same shared-bootstrap family as PAGE-003. This route is also the one carrying the audit's only open
structural a11y item on a public page — `page-has-heading-one` (OPT-018) — which a 100 score does not discharge, for
the weight reason above.
**Recommended actions:** keep OPT-018 open and independent of any LCP work here; do not bundle.
**Priority** P2 for OPT-018 (it is a heading-structure issue on an indexable form page), P3 for route-level
performance.

---

# PAGE-007 — `/sources/C0160000000000` (source detail)

**Context:** indexable, in sitemap, dynamic record route. Fixture id may render the empty state. Previously
unmeasured.

| Metric | Mobile | Desktop | Target (PROPOSED) | Status |
|---|---|---|---|---|
| Performance | 59 (0.59, one run 0.86) | 38 (0.38) | — | REJECTED |
| Accessibility / BP / SEO | 100 / 100 / 100 | 100 / 100 / 100 | 100 floor | CURRENT (caveat above) |
| FCP | 1,272 | 1,127 | ≤ 1,800 | REJECTED (193 %) / 4 % |
| LCP | 1,272 | 4,577 | ≤ 2,500 | mobile run 1 had **LCP = FCP** (1,271.9 ms) — the record paints with first content; 340 % spread rejects the median anyway |
| TBT | 257 | 526 | ≤ 200 | REJECTED (33 % / 201 %) |
| **CLS** | **0.0964** (range 0.0964–0.0969) | **0.0471** | ≤ 0.10 | **CURRENT — the most stable timing-class number in the matrix (0.5 %)** |
| Requests / transfer | 46 / 675,782 B | 46 / 682,319 B | ≤ 45 / ≤ 700 kB | CURRENT; **requests exceed the proposed ceiling by 1** |

**Rendering:** the finding was the CLS. 0.0964 passed the 0.10 CWV line by 0.004 with **no headroom**, reproducibly,
and the shifting node was unidentified because the harness wrote `shiftElements: []` for a page that demonstrably
shifts (`07` §2 flagged this row as budget-green, functionally not).
**Root cause: ATTRIBUTED 2026-10-09.** The site `footer` is displaced **twice** by 363.6 px — once into the viewport
and once back out — because the route commits its **terminal** not-found shell (`mainH` 915) before its loading
placeholder (`mainH` 551.4): `useSourceCatalog` initialises `isLoading = false` (`src/hooks/useSourceCatalog.ts:292`),
so `!source && !isLoading` paints first for one frame. Full frame-rate table and the corrected headline (the 0.243
belonged to the *seeded* branch and was one entry of a 0.48582 pair): `06` PERF-026.
**Status: FIXED 2026-10-09 by OPT-056 (VALIDATED)** — mobile session CLS **0.19352 → 0.00476–0.00485**, desktop
**0.05937 → 0.00116–0.00124**, the seeded branch and the `/sources` list unchanged, and `layout-shift-elements` now
names the node on this route. Two accessibility defects were caught by the retest gate and fixed in the same change
(A11Y-023). **Priority** P2, closed. **Related:** PERF-026, A11Y-023, CLS-REG-001 (list-route sibling), SEO-005 (this
page is client-rendered content, the P1 rendering-strategy decision — unaffected by this fix; the detail content is
byte-identical after it).

---

# PAGE-008 — `*` unmatched route (deployed: `/definitely-not-a-route`)

**Context:** the fallback row. Every run of this route **landed on `/`** — the SPA has no not-found state.

| Metric | Mobile | Desktop | Target (PROPOSED) | Status |
|---|---|---|---|---|
| Performance | 64 (0.64) | 30 (0.30) | — | REJECTED (measured the wrong document anyway) |
| Accessibility / BP / SEO | 100 / 100 / 100 | 100 / **96** / 100 | 100 floor | CURRENT; BP 96 is PERF-025's decode error, inherited with the landing page |
| FCP | 1,119 | 1,122 | ≤ 1,800 | 1 % / **52 %** |
| LCP | 3,984 | 6,351 | ≤ 2,500 | REJECTED (11 % / 4 %) |
| TBT | 564 | **75,342** (1 %) | ≤ 200 | mobile REJECTED (79 %); **desktop stable and enormous — see `08` §7.4 item 3** |
| CLS | 0.0010 | 0.0013 | ≤ 0.10 | CURRENT |
| **Requests / transfer** | **44 / 769,894 B** | **1,097 / 1,551,727 B** | ≤ 45 / ≤ 700 kB | **CURRENT — and the worst payload on the site** |

**Root cause:** `firebase.json` rewrites `** → /index.html` and `App.tsx` has no `*` route, so an unmatched URL renders
the landing page — map, tile fan-out and all. This is the *measured* half of **SEO-006**: a soft 404 is not merely a
wrong status code, it is the most expensive page on the property, and it is a duplicate-content exposure for every
typo, stale link and probing crawler.
**Recommended actions:** a real not-found view (no map mount, no tile requests) plus a correct 404 status where the
host can express it — `09` OPT-042 already owns the SEO half; the payload consequence is now recorded against it
rather than added as a new task.
**Priority** P2. **Related:** SEO-006, SEO-005, PERF-002 (tile fan-out), PERF-025, `08` §7.4.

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
