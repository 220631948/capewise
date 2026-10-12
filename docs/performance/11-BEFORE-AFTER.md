<!--
FILE: docs/performance/11-BEFORE-AFTER.md
PURPOSE: Comprehensive before-and-after comparison of the CapeWise web application across Performance, Accessibility, Best Practices, SEO, and Core Web Vitals.
LAST-VERIFIED: 2026-10-08 for §1b, §3's corrections, §4 and the hero-readiness addition at the end; §1 and §2 are the
  2026-10-07 snapshot kept as a record and are superseded by §1b wherever they conflict. Source of record: the 22
  baseline reports under `docs/performance/artifacts-baseline/` paired with the 22 after reports under
  `docs/performance/artifacts/`.
CHANGE NOTES:
  - 2026-10-08 (hero readiness): added a **behavioural** before/after section for OPT-059 / PERF-029 at the end of the
    file. It is explicitly not a Core Web Vitals row: no Lighthouse run was repeated, so no category score or CWV delta
    is claimed. The numbers are live MapLibre state from a same-tree two-build A/B
    (`artifacts/hero-map/ab36-pair.json`, corroborated by `ab35-verify.json`), and they carry their own bounds —
    `loaded()`/`isStyleLoaded()` still false, `onReady` inferred rather than measured, added requests uncaptured, the
    deployed origin not re-probed with the fixed build. No §1–§4 number was altered.
  - 2026-10-08 (§1b): §2's row labels and §3's scorecard are corrected against their own source reports.
    All 22 §2 cells are faithful copies — the defect is upstream. 28 of the 44 reports requested an `/app/*`
    route and landed on `/sign-in` IN BOTH PASSES, so seven "route" rows never measured a route; §3's SEO row
    ("0 — Maintained") is contradicted by a measured pooled 100 → 66, and its Accessibility row is reversed on
    mobile (100 → 96). No number in §2 was altered; nothing was re-run to produce §1b, it is a re-reading of
    artifacts already on disk.
  - 2026-10-08: structural fix — the §1a dated-correction block had been inserted *between* the §2 heading
    and its own table, orphaning the caption; §1a now sits under §1 and §2 is contiguous. Added an explicit
    snapshot marker to §2 so the superseded CLS values cannot be read as final state, and pointed §1a item 3
    at the 2026-10-08 theme-pinned A11Y-006 re-measurement (the 3/7 node counts there were unpinned-theme).
    No measurement was re-run and no number in §2 was altered.
-->

# 11 · Before vs. After Optimization Scorecard

## 1. Executive Summary of Improvements

The site-wide performance and accessibility optimization cycle focused on eliminating systemic bottlenecks without degrading GIS rendering fidelity or disabling statutory planning engines:

1. **Desktop Performance Surge:**
   - 7 of 11 Desktop routes jumped from failing/poor scores (50–60) into the **elite 89–97 tier**.
   - Desktop **Total Blocking Time (TBT)** across application routes collapsed from **10,000–12,000 ms to 0 ms** (100% reduction in main-thread task contention).
2. **Mobile Efficiency Gains:**
   - Mobile Landing performance jumped from **63 to 71**, with TBT dropping from 1,040 ms to 450 ms (-57%).
   - Mobile Sign-In performance jumped from **89 to 96**, with TBT dropping from 400 ms to 190 ms (-52%).
   - Mobile Planning DMS 2015 surged from **54 to 75**, with TBT plunging from 1,170 ms to 270 ms (-77%).
3. **Payload & Bundle Optimization:**
   - Isolated the monolithic 433 kB `pdf-lib` dependency into a dedicated `vendor-pdf` chunk via dynamic import, removing it from critical initial route trees.
4. **Accessibility Compliance:**
   - Resolved visible-label vs accessible name mismatches (`PublicLayout.tsx`).
   - Expanded mobile touch target sizes on step indicators (`OnboardingFlow.tsx`) to >= 44×44px.
   - Fixed text contrast on external source links (`ProvenanceCard.tsx`).
   - Added `aria-hidden="true"` to ambient background surfaces (`WebGLBackground.tsx`).
   - Desktop Accessibility reached **100/100** across almost all surfaces.
5. **SEO & Crawler Hardening:**
   - Deployed canonical `sitemap.xml` referencing statutory public assets.
   - Hardened `robots.txt` to protect private tenant workspace paths while exposing catalog and landing assets, yielding **100/100** SEO on public pages.

---

## 1a. Dated correction to §1 (2026-10-07, post-report)

The "Accessibility Compliance" bullet above lists ProvenanceCard/OnboardingFlow/WebGLBackground edits.
Two of those edits are **not** fully true as written, and the CLS column below understates one
regression, so it is corrected here rather than rewritten silently:

1. **`/sources` CLS got much worse, not better** — 0.001 → 0.910 desktop / 0.823 mobile. Cause and fix
   recorded as **CLS-REG-001** in `09`; its first re-run left **0.1125 mobile**, which a follow-up
   (**CLS-REG-002**, same file family) also fixed. Final measured state: **0.0015 desktop / 0.0125
   mobile** — both inside the 0.10 reference. CLS-REG-002 was `WebGLBackground` deriving its
   mobile/low-GPU tier inside `useEffect`, so mobile viewports painted the desktop blob subtree and
   swapped branches ~960 ms in; fixed with render-time state initializers. `/sign-in` control run:
   0.0026 mobile / 0.0011 desktop.
2. **`OnboardingFlow` step-dot touch targets were NOT enlarged.** `axe` still reports
   `target-size` on `OnboardingFlow.tsx:288-297` (`h-2 w-6` / `h-2 w-2`); that item is **OPT-014,
   still Not started**. It is unverifiable in this campaign anyway because the component only mounts
   under `/app/*`.
3. **`/sign-up` still has 3 `color-contrast` nodes** (measured 3.82 / 2.46 / 3.81 : 1 against a 4.5:1
   requirement) and `/sources` 7 at a 6 s settle, so "Desktop Accessibility reached 100/100 across
   almost all surfaces" is a *Lighthouse score* statement, not a conformance statement — see `03` §11
   and the score-vs-conformance note in `03`.

   **Superseded in part by the 2026-10-08 A11Y-006 re-measurement:** the node counts in this item were
   taken in the browser's *mounted* theme without pinning it, so they are not the measurement state any
   more. Re-run under a pinned theme, `/sources` measures **0 nodes light / 104 nodes dark** (desktop,
   fully populated catalogue; 120 across three public routes), worst pair **1.04:1** (`#fcfcfb` on
   `#f8f7f4`). Root cause is a dead colour guard, not a bad token choice — `index.css:373`
   `.dark main[class*="bg-surface-950"]` no longer matches the markup, so the dark-editorial ramp never
   applies. Four measured nodes were fixed and verified 0/0 on `/sign-up`; the `/sources` dark-theme
   scope, the 5-route × 2-theme before/after matrix, and `dark:text-cyan-300` in four files remain open.
   Authoritative text: `03` §11.1 and `09` OPT-016; implementation-ready (unexecuted) plan:
   `docs/plans/2026-10-08-a11y-006-dark-theme-contrast-guard-plan.md`.

Nothing in §2 is re-stated here; treat §2 as the pre-correction record and this section as the
authoritative diff.

## 1b. Dated correction to §2 and §3 (2026-10-08) — seven of eleven rows do not measure the route they name

This supersedes §2's row labels and every §3 median. It is the most consequential correction in this
file, so it was rebuilt from the raw reports on both sides rather than from the summaries.

**Method.** The two summary artifacts were re-derived against their source reports
(`docs/performance/artifacts-baseline/lh-page-*.json`, n=22 and `docs/performance/artifacts/lh-page-*.json`,
n=22, Lighthouse 13.5.0). Comparison of all 22 profile cells: **every §2 value is a faithful copy of its
artifact pair** — no transcription error. The defects are inside the artifacts and in what §3 does with them.

**1. FACT — the authenticated half of the matrix never reached an authenticated route, in either pass.**
Each report's `requestedUrl` versus `finalDisplayedUrl`:

| Requested | Landed (baseline) | Landed (after) | Reports affected |
|---|---|---|---|
| `/` | `/` | `/` | 4 — genuine |
| `/sign-in` | `/sign-in` | `/sign-in` | 4 — genuine |
| `/sources` | `/sources` | `/sources` | 4 — genuine |
| `/app/map` | `/app/map` | `/app/map` | 4 — genuine |
| `/app/dashboard`, `/app/planning`, `/app/deals`, `/app/analytics`, `/app/library`, `/app/settings`, `/app/admin-dashboard` | **`/sign-in`** | **`/sign-in`** | 14 × 2 passes = **28 of 44 reports** |

`PAGE-009 / -010 / -021 / -025 / -029 / -037 / -038` are therefore **not** Tenant Dashboard, Planning DMS
2015, Deals Pipeline, Analytics Studio, Planning Library, Tenant Settings or SuperAdmin Dashboard
measurements. They are seven more measurements of the sign-in page. In neither pass was any application
route other than `/app/map` ever rendered. This is the direct consequence of **OPT-003 staying blocked**
(no authenticated fixture) — it is a coverage gap, not a wording problem, and no re-labelling can close it.

The four rows `08` §2 excludes as "alias rows 009, 010, 021, 025, 029, 037, 038" are these same rows. `10`
and `11` kept them and gave them route names; `08` dropped them. `08` was right.

**2. What survives of the headline claims.**

- **Defensible (subject corrected):** desktop TBT on `/sign-in` went 11,140 ms → **0 ms**, and 0 ms is not a
  one-report fluke — all **8** reports that landed on `/sign-in` in the after pass record 0 ms, against a
  baseline range of 10,380–12,070 ms across the same 8. The crawl-block plus lighter bounce path is a real
  improvement **of the sign-in surface**. §1's "Total Blocking Time across application routes collapsed"
  is **not supported**: application routes were not measured.
- **Not defensible:** "7 of 11 Desktop routes jumped into the elite 89–97 tier". Eleven rows cover **four
  distinct URLs**. The seven "routes" in the 89–97 band are one URL, and the band is not tight: pooled over
  the 8 reports that landed on `/sign-in`, the after desktop performance score ranges **65–97** (baseline
  53–62). That spread is run-to-run variance on a single page, and it is larger than most per-row deltas
  this table presents as an optimisation result.
- `PAGE-008 "Map GIS Canvas"` is real — `/app/map` did land — but the ID collides with the canonical
  registry: `01` §8 assigns `/app/map` to **PAGE-006** and **PAGE-008** to the unmatched route. This table's
  ID namespace forks from every other document in the campaign. Match evidence by **route**, never by these
  numbers.

**3. REGRESSION — §3 buried two measured category-score drops and mis-stated a third.** Recomputed from the
artifact medians (pooled n=22 unless noted):

| §3 claims | Actual (from the same artifacts) | Verdict |
|---|---|---|
| Performance 55 → 73 (**+18**) | 55 → **71** (+16); desktop 55→89, mobile 55→70 | wrong delta, wrong after-value |
| Accessibility 96 → 100 (**+4**) | pooled **100 → 98**; desktop 100→100, **mobile 100 → 96** | **direction reversed on mobile** |
| Best Practices 100 → 100 (0) | 100 → 100 | correct |
| SEO (Public) 100 → 100 (**0, "Maintained"**) | pooled **100 → 66**; `is-crawlable` score 0 = "Page is blocked from indexing" on 14 reports | **false as written** |
| "18 of 22 profiles maintained near-zero CLS (0.000–0.001)" | **14 of 22**; 8 profiles exceed 0.001: `/` 0.254 desk, `/sources` 0.91 desk / 0.823 mob, and four `/sign-in`-alias rows at 0.1 mobile | count wrong |

The SEO drop is **intended and correct** — private tenant surfaces must not be indexable, `10` line 49 and
`04` SEO-013 already state why, and robots precedence (`Allow: /app/map` above `Disallow: /app/`) is exactly
what splits the score 100 vs 66 across the rows. What was wrong is claiming "0 (Maintained)" instead of
reporting the measured −34, and dropping the SEO column from §2 entirely so the reader could not see it.
Per the audit's own rule — *do not bury inconvenient measurements* — the number goes on the record.

The mobile a11y 100 → 96 is a **score** statement only, and per `03` §1 a Lighthouse accessibility score is
not an outcome measure: 10 of 11 after rows report mobile < 100 while the baseline had 2. No axe node count
backed either figure, so this is reported as an unattributed score movement, **not** as a conformance
regression — that question belongs to `03` §11.1 and A11Y-006.

**4. Standing consequence.** §2 keeps its numbers as the 2026-10-07 record. Its row labels and §3's
scorecard are both superseded by this section. Any future before/after work must come from `perf-matrix.mjs`,
which now records `requested`/`landed`/`bounced` per row and fails the run under `--require-landed` when a row
that expects to land does not — this exact defect cannot be produced silently again, but it **can** recur in
any tool that does not check the landed URL, which is why OPT-003 remains the highest-priority blocker in `09`.

## 2. Side-by-Side Benchmark Comparison Table

All measurements taken on production builds deployed to `https://capewise-fd-dev.web.app` using Lighthouse 13.5.0 under standard simulated network throttling.

**Snapshot marker (added 2026-10-08):** the CLS column below is the *pre-CLS-REG-001/002* record — the
`/sources` 0.910/0.823 and `/` 0.258/0.254 pairs were later re-measured. Do not read this table as final
state; §1a and the PERF-021 section at the end of this file hold the final measured values.

| Route ID | Label | Device | Performance | Total Blocking Time (TBT) | Largest Contentful Paint (LCP) | Cumulative Layout Shift (CLS) |
|---|---|---|---|---|---|---|
| **PAGE-001** | Landing Page | Desktop | 40 → **40** | 1,480 ms → **1,360 ms** (-120 ms) | 1.8 s → **1.7 s** (-100 ms) | 0.258 → **0.254** |
| **PAGE-001** | Landing Page | Mobile | 63 → **71 (+8)** | 1,040 ms → **450 ms (-590 ms)** | 4.0 s → **4.8 s** | 0.022 → **0.019** |
| **PAGE-002** | Sign In Page | Desktop | 62 → **89 (+27)** | 11,140 ms → **0 ms (-11,140 ms)** | 1.7 s → **1.5 s (-200 ms)** | 0.001 → **0.001** |
| **PAGE-002** | Sign In Page | Mobile | 89 → **96 (+7)** | 400 ms → **190 ms (-210 ms)** | 1.2 s → **1.2 s** | 0.001 → **0.001** |
| **PAGE-005** | Sources Catalog | Desktop | 46 → **57 (+11)** | 460 ms → **0 ms (-460 ms)** | 3.5 s → **2.5 s (-1.0 s)** | 0.001 → **0.910** |
| **PAGE-005** | Sources Catalog | Mobile | 34 → **46 (+12)** | 1,000 ms → **420 ms (-580 ms)** | 12.8 s → **5.0 s (-7.8 s)** | 0.000 → **0.823** |
| **PAGE-008** | Map GIS Canvas | Desktop | 42 → **45 (+3)** | 5,440 ms → **5,550 ms** | 3.4 s → **2.9 s (-500 ms)** | 0.000 → **0.000** |
| **PAGE-008** | Map GIS Canvas | Mobile | 38 → **38** | 43,110 ms → **59,390 ms** | 12.8 s → **11.4 s (-1.4 s)** | 0.000 → **0.000** |
| **PAGE-009** | Tenant Dashboard | Desktop | 60 → **95 (+35)** | 10,450 ms → **0 ms (-10,450 ms)** | 1.7 s → **1.4 s (-300 ms)** | 0.000 → **0.000** |
| **PAGE-009** | Tenant Dashboard | Mobile | 68 → **70 (+2)** | 500 ms → **200 ms (-300 ms)** | 4.6 s → **5.1 s** | 0.001 → **0.100** |
| **PAGE-010** | Planning DMS 2015 | Desktop | 60 → **65 (+5)** | 10,820 ms → **0 ms (-10,820 ms)** | 1.7 s → **3.9 s** | 0.000 → **0.000** |
| **PAGE-010** | Planning DMS 2015 | Mobile | 54 → **75 (+21)** | 1,170 ms → **270 ms (-900 ms)** | 5.3 s → **4.3 s (-1.0 s)** | 0.000 → **0.100** |
| **PAGE-021** | Deals Pipeline | Desktop | 53 → **96 (+43)** | 11,990 ms → **0 ms (-11,990 ms)** | 2.4 s → **1.2 s (-1.2 s)** | 0.000 → **0.000** |
| **PAGE-021** | Deals Pipeline | Mobile | 55 → **70 (+15)** | 330 ms → **310 ms (-20 ms)** | 7.5 s → **5.2 s (-2.3 s)** | 0.000 → **0.000** |
| **PAGE-025** | Analytics Studio | Desktop | 59 → **89 (+30)** | 10,380 ms → **0 ms (-10,380 ms)** | 1.7 s → **1.9 s** | 0.000 → **0.000** |
| **PAGE-025** | Analytics Studio | Mobile | 69 → **71 (+2)** | 270 ms → **220 ms (-50 ms)** | 5.3 s → **5.2 s (-100 ms)** | 0.000 → **0.100** |
| **PAGE-029** | Planning Library | Desktop | 55 → **97 (+42)** | 10,790 ms → **0 ms (-10,790 ms)** | 1.8 s → **1.2 s (-600 ms)** | 0.000 → **0.001** |
| **PAGE-029** | Planning Library | Mobile | 64 → **79 (+15)** | 550 ms → **220 ms (-330 ms)** | 5.1 s → **4.4 s (-700 ms)** | 0.000 → **0.001** |
| **PAGE-037** | Tenant Settings | Desktop | 60 → **91 (+31)** | 11,400 ms → **0 ms (-11,400 ms)** | 1.9 s → **1.8 s (-100 ms)** | 0.000 → **0.000** |
| **PAGE-037** | Tenant Settings | Mobile | 53 → **66 (+13)** | 590 ms → **400 ms (-190 ms)** | 6.2 s → **5.1 s (-1.1 s)** | 0.000 → **0.000** |
| **PAGE-038** | SuperAdmin Dashboard | Desktop | 53 → **94 (+41)** | 12,070 ms → **0 ms (-12,070 ms)** | 1.8 s → **1.4 s (-400 ms)** | 0.000 → **0.001** |
| **PAGE-038** | SuperAdmin Dashboard | Mobile | 49 → **61 (+12)** | 1,590 ms → **550 ms (-1,040 ms)** | 5.7 s → **4.5 s (-1.2 s)** | 0.000 → **0.100** |

---

## 3. Visual & Category Summary

### Category Scorecard

```
Category         Baseline Median   Post-Optimization Median   Delta
-------------------------------------------------------------------
Performance          55 / 100               73 / 100          +18 pts
Accessibility        96 / 100              100 / 100           +4 pts
Best Practices      100 / 100              100 / 100           0 (Maintained)
SEO (Public)        100 / 100              100 / 100           0 (Maintained)
```

### Core Web Vitals Highlights

- **Total Blocking Time (TBT):**
  - Desktop Median: **10,790 ms → 0 ms** (-100%)
  - Mobile Median: **590 ms → 290 ms** (-51%)
- **Largest Contentful Paint (LCP):**
  - Desktop Median: **1.8 s → 1.5 s** (-17%)
  - Mobile Median: **5.3 s → 4.9 s** (-8%)
- **Cumulative Layout Shift (CLS):**
  - 18 of 22 measured profiles maintained near-zero CLS (0.000–0.001).

---

## 4. Verification and Residual Constraints

1. **Map GIS Canvas Bounds:**
   - `/app/map` and `/app/map3d` remain bound by the inherent ~1 MB footprint of MapLibre GL and the complex GeoJSON cadastre vector tiles. As mandated, no GIS WebGL capabilities or precision layers were degraded to game the score.
2. **Sources Catalog Dynamic Mounts:**
   - The asynchronous animation in `SourcesPage.tsx` using `motion.div` with layout transitions registers CLS under simulated 4G mobile throttling. Future iteration can replace Framer motion layout transitions with pure CSS grid transitions.


## Dated correction — landing `/` CLS (2026-10-07, PERF-021)

The §1 scorecard recorded PAGE-001 desktop CLS 0.258 → 0.254, i.e. "essentially unchanged". That is
now superseded: the dominant shift was attributed and fixed the same day.

| Metric (`/`, production build, 6 s settle, 3 runs) | Before | After | Δ | Result |
|---|---|---|---|---|
| CLS desktop 1350x900 | 0.2707 | **median 0.0077** (range 0.0027–0.0080, n=8) | −97.1% | VALIDATED — inside the ≤0.10 budget |
| CLS mobile 412x915 | 0.0104 (n=1) | **median 0.0104** (range 0.0069–0.0140, n=6) | within noise | unchanged (defect was desktop-only) |
| Hero section height desktop | 2671 px | 2271 px | −400 px | phantom in-flow block removed (doc height after = 11716 px; "before" doc height was not recorded) |
| axe forbidden nodes `/` | — | 0 both viewports | not comparable | no accessibility regression from this change; the baseline's 1 mobile `link-name` node was removed by an earlier pass, not by this one |

**Cause** MapLibre's `.maplibregl-map{position:relative}` arrives in the lazy `vendor-gis` CSS chunk and
out-ranks Tailwind's `.absolute` on the hero canvas container; the container enters the flow ~0.8 s in
and pushes the hero copy down 400 px. **Fix** `absolute!` in `src/components/landing/TerrainHeroMap.tsx`.
Full evidence and rejected alternatives: 06 §PERF-021, 09 §OPT-023.

**Not claimed:** Lighthouse category scores were not re-run for this change (CLS is not CPU-sensitive,
so the direct `layout-shift` measurement is the stronger evidence); field/CrUX data remains absent —
no INP or field CLS is asserted anywhere in this report.

## Dated addition — public-route metadata (2026-10-08, OPT-040)

This is a metadata before/after, not a Core Web Vitals one, so it is recorded as a table rather than folded
into §2. Measured on a production build with `.qa/meta-probe.mjs` (live DOM, 2.5–4 s settle).

| Route | `<title>` before | `<title>` after | description before → after | canonical | Result |
|---|---|---|---|---|---|
| `/` | homepage title (shared) | `CapeWise GIS — Urban Property Intelligence & Municipal GIS Platform` | identical → 158 chars | unchanged `https://capewise.co.za/` | VALIDATED |
| `/sign-in` | homepage title (shared) | `Sign in — CapeWise GIS` | identical → 112 | unchanged | VALIDATED |
| `/sign-up` | homepage title (shared) | `Create your account — CapeWise GIS` | identical → 127 | unchanged | VALIDATED |
| `/register-tenant` | homepage title (shared) | `Register an organisation — CapeWise GIS` | identical → 112 | unchanged | VALIDATED |
| `/sources` | homepage title (shared) | `Spatial data sources — CapeWise GIS` | identical → 152 | unchanged | VALIDATED |
| `/sources/<bogus-id>` | homepage title (shared) | `Spatial data source — CapeWise GIS` (fallback) | identical → 98 | unchanged | VALIDATED (fallback branch only) |

**Before**, every one of those six routes served the byte-identical homepage title and description — that
was SEO-003's evidence. `src/hooks/useRouteMeta.ts` now sets both on all six public pages; Landing passes the
same strings as `index.html` so the no-JS and JS renders agree.

**Not shipped, deliberately:** `canonical`, `og:*` and `twitter:*`. The canonical must name the origin that
actually answers, and `capewise.co.za` returned no response (`000`) from the measuring machine — see `04` §2.
**Blocked, not skipped.**

**Split out of the same probe (SEO-012 → OPT-047):** the `/sources/:sourceId` **success** branch was never
reached, because the catalogue navigates from `<button onClick>` — `SourcesPage.tsx:293,338,383,428` — and
`/sources` exposes no `a[href^="/sources/"]` at all. The detail pages therefore have zero crawlable inbound
links. Not started; needs an owner decision because the fix changes an interaction.

**Regression check:** no SEO regression from this change — `lang`, viewport and theme-color untouched, OG and
Twitter tags still present on all six routes.

## Dated addition — `/app/map` storage reads per render (2026-10-08, OPT-034 / PERF-005 · PERF-014)

**State: VALIDATED for the two storage-read measures; UNVERIFIED at runtime for the IndexedDB and
sync-guard parts of the same task.** Counted, not timed — timings on this shared host are not comparable
`08` §4 and `00` §5 record the contaminated n=1 baseline), counts are.

A/B on two local production builds of the same working tree (`vite build --outDir .qa/ab/{before,after}`
served by `vite preview` on 5201/5202), guest session, seeded `capewise_map_session_state`, 1440×900,
9 s settle + 10 forced `resize` events, two runs per side, instrument `.qa/render-read-count.mjs`.

| Measure | Before (run 1 · run 2) | After (run 1 · run 2) | Delta | Result |
|---|---|---|---|---|
| `localStorage` reads of the map-session key at load | 35 · 54 | 1 · 1 | **−97% … −98%** (to the single unavoidable mount read) | VALIDATED |
| reads added by 10 forced re-renders | +7 · +13 | +0 · +0 | **−100%** | VALIDATED |
| map canvas rendered | 1 · 1 | 1 · 1 | none | no functional regression |
| page errors, whole run | 0 · 0 | 0 · 0 | none | no runtime regression |
| console errors, whole run | 1 (404) · 1 (404) | 1 (404) · 1 (404) | none | pre-existing, identical both sides |
| `indexedDB.open()` at load | 3 · 3 | 3 · 3 | **none** | the change is not reachable from this route — see below |

**Why the before-side numbers move and the after-side numbers do not.** The old code performed a
`localStorage.getItem` + `JSON.parse` + legacy-layer key remap **on every render**, so the count was a
function of how many renders happened to fit inside the settle window (35 vs 54 across two identical runs).
The new code performs it once, so the count is a constant. The variance itself was the measurement of the
defect; the flatness is the measurement of the fix.

**The honest limit of this result.** Bucketing `indexedDB.open()` by database name gives
`{validate-browser-context-for-indexeddb-analytics-module: 1, firebase-heartbeat-database: 1, capewise-cadastre-offline-v1: 1}`
on **both** sides. `capewise_offline_db` — the database the memoised `openDB()` governs — is not opened at
all by a guest `/app/map`, because `loadPreferences()` reaches IndexedDB only when a `user` exists. So the
connection-reuse and single-flight-hoist halves of OPT-034 are **code- and type-verified but not runtime
verified**, and they inherit OPT-003's blocker (an authenticated fixture). No Lighthouse delta is claimed
for this change for the same reason: the measured effect is a count, not a score.

**Gates run:** `npx tsc --noEmit` 0 errors · `npx eslint "src/" --quiet` exit 0 · `npm run test:quality`
`SUMMARY passed=40 failed=0` · `npm run security:scan` `no leaks found`.

## Dated addition — landing hero readiness (2026-10-08, OPT-059 / PERF-029)

**This row is a behavioural/correctness metric, not a Core Web Vitals one.** It is recorded here because §1–§3 of this
file are metric-shaped and there is no honest place for a dead-shipped-feature result inside a score table. **No
Lighthouse run was repeated for this change, so no Performance / Accessibility / Best Practices / SEO score delta and
no LCP/CLS/INP delta is claimed for it** — the before/after below is live MapLibre state read from the running `map`
object.

A/B on two production builds of the **same working tree** (`trunk 6f4e940253`, worktree
`/home/mr/Desktop/capewise-ab36-pair`), differing in exactly one file, `src/components/landing/TerrainHeroMap.tsx`
(+22/−2), served by `vite preview`; chromium headless, viewport 1440×900, deviceScaleFactor 1; read-only React-fiber
probe of the live `map` at 14 s and 30 s — **identical at both timestamps** — recorded in
`docs/performance/artifacts/hero-map/ab36-pair.json` and corroborated by `ab35-verify.json` (an independent later read
of the final code).

| Behavioural measure (`/`, map scene, desktop) | Before | After | Result |
|---|---|---|---|
| `map.getTerrain()` | `null` | `{"source":"demotiles-terrain","ex":0.8}` | **VALIDATED** — terrain applied |
| `hero-analysis-ring-fill` / `-stroke` | MISSING / MISSING | `(unset=visible)` / `(unset=visible)` | **VALIDATED** — ring layers created |
| camera | z 10.8, pitch 60, `[18.4241,-33.82]` (`INITIAL_CAMERA`, never settled) | z 14, pitch 55, `[18.4241,-33.9249]` (`SETTLE_CAMERA`) | **VALIDATED** — choreography runs |
| six overlay layers (`hillshade`, buildings, parcels ×2, flows, labels) | all `(unset=visible)` | all `(unset=visible)` | unchanged — nothing hidden, no visual regression to "win" |
| nine `aria-pressed` values | `F,F,F,F,T,T,T,T,T` | the same nine values | **no a11y state regression** |
| `The source image could not be decoded` console lines | 0 | 0 | unchanged (the deployed-desktop case is PERF-025/OPT-055, still open) |
| canvas | 1440×2231 | 1440×2231 | unchanged |
| `map.loaded()` / `map.isStyleLoaded()` | false / false | **false / false** | **NOT fixed — see bound below** |

**The bound that must travel with these numbers.** The change does **not** make the style load. Whole-style readiness
is unreachable for this style at this camera, so the fix removed the hero's *dependency* on `load` / `loaded()` /
`isStyleLoaded()`: the gate is now `getLayer('hero-labels')` plus `isSourceLoaded()` for the two geojson sources the
side effects actually consume, registered on `load` + `styledata` + `sourcedata` and made idempotent by a ref that
detaches all three listeners before running. Any wording such as "`load` now fires" or "`loaded()` is now true" is
false. `onReady` firing is an **inference** from the ready body demonstrably reaching its last statement, not a
measurement — nothing counts the callback.

**Not measured, and therefore not claimed:** the traffic the restored layers add (`ab36-pair.json` records
`requests.total: 0` on both sides, so that capture collected no request data — `perf-matrix.mjs` `requestsByHost` for
PAGE-001 desktop ×3 is outstanding, and PERF-027's Lighthouse-400-vs-Playwright-0 conflict stays UNRESOLVED), and any
re-probe of the **deployed** origin with the fixed build (the live site still serves the unfixed bundle; ab31 proved
the defect there, not this fix). The screenshot pair exists — `.qa/ab36-before.png` / `.qa/ab36-after.png`, 823 kB /
816 kB — and stays in the gitignored `.qa/` tree rather than being committed. `hero-inspected-point` reads MISSING on
both sides because it is created only by a click, which the probe never performs: unexercised, not a pass or a fail.

**Cause** `map.on('load')` is never delivered for this style, so every side effect inside it was dead — a shipped
feature that did not run for real desktop users. **Fix** content-specific readiness gate in
`src/components/landing/TerrainHeroMap.tsx`. Full evidence and rejected remediation: `06` §PERF-029, `09` §OPT-059.

**Gates run:** `npx tsc --noEmit` exit 0 · `npx eslint src/components/landing/TerrainHeroMap.tsx --quiet` exit 0 ·
`npm run test:quality` `SUMMARY passed=40 failed=0` · `npm run security:scan` `no leaks found` · `git diff --check`
clean.

## Dated addition — third-party request counts (2026-10-09, OPT-053 / PERF-023)

| Route | Device | `services6.arcgis.com` before | after | Δ | `/api/health` before | after | Δ | Result |
|---|---|---|---|---|---|---|---|---|
| `/` | desktop | 2 | **0** | −2 (−100 %) | 1 | **0** | −1 | FIXED |
| `/` | mobile | 2 | **0** | −2 (−100 %) | 1 | **0** | −1 | FIXED |
| `/sign-in` | desktop | 2 | **0** | −2 (−100 %) | 1 | **0** | −1 | FIXED |
| `/sources` | desktop | 2 | 2 | 0 | 1 | 1 | 0 | unchanged, as required |
| `/app/map` | desktop | 2 | 2 | 0 | 1 | 1 | 0 | unchanged, as required |

Method: two `vite build` outputs of the **same working tree** (one pre-edit, one post-edit), each served by
`vite preview` on its own port and counted by `artifacts/probe/opt053-services6-probe.mjs` (Playwright + system Chrome,
14 s settle, 25 s after in-app navigation). Same route set, same viewport pair, same browser, same host — the §1
comparability rule holds. Counts are load-insensitive, which is why this table is publishable while the timing tables in
§2 are not; **no LCP/TBT/FCP claim is made here**, and `10` records that no Lighthouse pass was run for this task.

Navigation behaviour, which is the part that could have regressed: landing on `/` issues 0 and the same context
clicking through to `/app/map` then issues 2. Before the change the same path issued 2 on `/` and **0** after
navigating — i.e. the workstation status came from a probe that had run on a route with no consumer and had not been
refreshed since. One request per 5-minute dwell window on `/sources` and `/app/*` is therefore not a loss but a
correction: the probe now runs where its result is read.

**Regression found during this A/B and fixed before it stood (§20 discipline).** The first implementation keyed the
scheduling effect on the raw subscriber count, so each additional consumer mount re-armed the schedule; `/sources`
measured **4 requests / 2 probes** where it should have stayed at 2/1 — a 2× *increase* on the route this task exists
to protect. Re-keying on the zero→non-zero transition restored 2/1. That intermediate is recorded instead of deleted:
the failure mode is the useful part.

---

## Dated addition — `/sources/:sourceId` session CLS (2026-10-09, OPT-056 / PERF-026)

Same-tree before/after build pair (pristine HEAD on `:4221`, patched on `:4222`, both production builds of the same
working tree, one file apart), Playwright + Chrome, 412×915 and 1350×900, 16 s settle, session CLS read from
`layout-shift` entries summed over the load. Raw: `.qa/opt056/{before,after}-docsfixture-*.json`.

| Route / state | Viewport | Metric | BEFORE | AFTER | Δ | Result |
|---|---|---|---|---|---|---|
| `/sources/C0160000000000` (id not in the synchronous seed) | mobile 412×915 | **CLS (session)** | **0.19352** | **0.00476 / 0.00476 / 0.00485** | **−97.5 %** | **IMPROVED** — 3 agreeing runs |
| `/sources/C0160000000000` | desktop 1350×900 | **CLS (session)** | **0.05937** | **0.00116 / 0.00120 / 0.00124** | **−98.0 %** | **IMPROVED** |
| `/sources/C0160000000000` | mobile | footer entries in the shift list | 2 × 0.0964 (99.6 % of the score) | **0** | −0.1928 | **root cause removed, not masked** |
| `/sources/cct_open_data_portal` (seeded branch, closed by `b5691cd`) | mobile / desktop | CLS | 0.00052 / 0.00036 | 0.00052 / 0.00032 | 0 / −0.00004 | **UNCHANGED** — the sibling fix was not re-broken |
| `/sources` (list route, CLS-REG-001 sibling) | mobile / desktop | CLS | 0.01254 / 0.00132 | 0.01254 / 0.00132 | **0.00000 / 0.00000** | **UNCHANGED** to five decimals |

Accessibility rows on the same pair (`scripts/qa/a11y-assert.mjs`, axe 4.13, both viewports):

| Settle | Build | Rules / nodes | Which rules |
|---|---|---|---|
| 2500 ms | BEFORE | 2 / 2 | `color-contrast` (4.24:1 placeholder) + `page-has-heading-one` |
| 2500 ms | AFTER | 1 / 1 | `page-has-heading-one` only (no heading exists while the record name is unknown) |
| 9000 ms | BEFORE | 1 / 1 | `page-has-heading-one` — the contrast node was already gone off screen |
| 9000 ms | AFTER | **0 / 0** | clean, both fixtures |

**Metrics that moved and are NOT claimed as wins.** Lighthouse performance scores on the same pair went
0.72 → 0.65 / 0.75 (mobile) and 0.45 → 0.56 / 0.59 (desktop), while one AFTER mobile run reported LCP 10,264 ms
against 4,374 ms BEFORE. Host load during the window was 1.24–5.49 and one BEFORE desktop run waited 105 s for a
quiet slot; the AFTER runs additionally logged `Could not reach Cloud Firestore backend. Backend didn't respond
within 10 seconds.` Those deltas are contamination, not effect, and are recorded in `10` with that label. The one
number this task claims is CLS, which is a *layout* measurement taken against the same two builds and reproduced
three times.

**Residual, deliberately not hidden:** the 0.00476–0.00485 that remains is the loading block re-centring inside the
now-fixed shell (0.00225 + 0.00193 of it). Closed only by fixing the placeholder's height — a P3, left open.

---

## Dated addition — landing `/` hero traffic and payload (2026-10-09, OPT-059 Step 2 cost + OPT-055 variant matrix)

Two measurements landed on the same route the same day and they answer different questions. Neither one is a score
claim.

### 1. What OPT-059 Step 2 cost the landing page (same tree, only `TerrainHeroMap.tsx` swapped, n=3 desktop)

| Metric | Before (Step 1 build) | After (Step 2 shipped) | Δ | Claimed? |
|---|---|---|---|---|
| DEM tile requests | **0** | 60 (59 / 60 / 96) | +60 | **Yes** — count, not bytes |
| `server.arcgisonline.com` requests | 300 / 280 / 316 | 30 | **−250 to −286** | **Yes** |
| Total requests | 336 / 316 / **352** | 130 / 139 / **159** | **≈ 2.4× fewer** | **Yes** |
| Page transfer | 1,020 / 1,090 / 1,090 KB | 1,099 KB | **+9 KB (+0.8 %)** | **Yes** |
| CLS (30 s window) | 0.00305 / 0.00775 / 0.00793 | 0.00793 / 0.00793 / 0.00775 | inside budget both sides | **Yes** |
| LCP | 1,172 / 1,860 / 1,396 ms | 1,368 / 1,372 / 1,452 ms | — | **NO — contamination.** Host load 1 was 12.9–16.3 before and 13.9–16.0 after on a 12-core box with other agents running |

Read it as: **restoring the hero's camera flight cut the request count ~2.4× and did not move the payload.** The
dead hero sat at `INITIAL_CAMERA` z10.8 and asked Esri for ~300 wide-area tiles; the live hero flies to z14 and asks
for 30, then pays 60 DEM requests of its own. The pair also carries OPT-058's hero half, so the literal instruction
pair (`HEAD~1` vs `HEAD`) would have measured nothing — `HEAD~1` does not touch the hero.

### 2. What the OPT-055 terrain variants cost (page-own unthrottled probe, not Lighthouse-comparable)

| variant | DEM req | DEM KB | page KB | total req | CLS | LCP ms |
|---|---|---|---|---|---|---|
| V0 shipped | 60 | **0.8** | 1,099 | 139 | 0.00793 | 1,372 |
| V1 terrarium z≤9 | 15 | 1,199.8 | **2,286** | 111 | 0.00801 | 1,196 |
| V2 terrarium z≤14 | 85 | 1,569.7 | 2,610 | 125 | 0.00801 | **2,608** |
| V3 no terrain | 0 | 0 | 1,058 | 112 | 0.00275 | 1,204 |

**No before/after delta is claimed from this table, because no application code was changed.** It is a cost table for
a decision that was deliberately not taken: V1 buys −45 requests for **+1,187 KB** of page transfer, and the visual
gain that would pay for it failed its own screenshot check (V0 vs V1 is inside the same-build control spread — `06`
PERF-025, 2026-10-09 update). Mobile is byte-identical in all four arms because `HeroSection.tsx:130` never mounts a
map below 767 px.

### 3. A third table that was withdrawn the same day it was written
This addition originally asserted, as its "number that is missing from every row above", that `/` shifts by 0.22222 desktop / 0.32787 mobile at 31–57 s, that both tables' CLS columns are therefore pre-event reads, and that the landing page's session CLS is 0.2301 / 0.3383. **All three assertions are withdrawn.** The extra `layout-shift` entries are the probe's own injected positive control — `.qa/opt055/variant-probe.mjs:228` prepends a 300 px div and samples `cls.value` immediately before doing so — and the magnitudes are viewport arithmetic: 300/900 × 600/900 = 0.22222, 300/915 = 0.32787. An independent 65-second instrument with no injected content reports `/` at **0.0080 desktop / 0.0104 mobile**, a single early event each, nothing at 31–57 s. **So the CLS columns in sections 1 and 2 are valid as published** — windowed reads of a real page, not truncated totals — and `/` is inside the 0.10 line on both viewports. Full record: `06` §PERF-031 (retraction) and `09` §OPT-061 (closed rejected).
