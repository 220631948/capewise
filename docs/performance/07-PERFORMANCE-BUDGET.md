<!--
FILE: docs/performance/07-PERFORMANCE-BUDGET.md
PURPOSE: Turn the measured baseline into enforceable ceilings per route class, and state plainly that no
  such budget exists in the repository today.
LAST-VERIFIED: 2026-10-07. Baseline columns are copied from docs/performance/08-LIGHTHOUSE-BASELINE.md
  (artifacts/diagnostics/metrics.tsv); byte ceilings are derived from dist-perf chunk measurements in
  02-BUNDLE-ANALYSIS.md. No company requirement is invented: every threshold carries a reason.
CHANGE NOTES:
  - 2026-10-08 (CLS row): `/sources/:sourceId` measured 0.0964 mobile on two agreeing runs — **inside** the
    ≤ 0.10 ceiling by 0.004, which is the clearest argument in this audit for a route-class ceiling below the
    CWV line: a near-boundary pass has no headroom for the next async card, and `07` would report it green
    forever. Filed as PERF-026 / OPT-056, not as a budget relaxation.
  - CURRENT and PROPOSED are separate columns on purpose. Nothing in the PROPOSED column has been
    met yet, and nothing here was agreed with anyone outside this audit.
  - CURRENT is the 2026-10-07 deployed BUILD, not "what the host serves today". Measured 2026-10-08:
    the deployed CSS hash already equals a post-fix working-tree build, so at least one deploy
    happened after 08 §2 was collected (08 §7.2). Any CURRENT value below may therefore be a stale
    description of a build that is no longer live; OPT-004 (baseline-v2, medians) is what replaces it.
  - Requests row corrected 2026-10-08: it was labelled "excluding tiles" while its desktop cell (335)
    included 285 tile/glyph requests per `02` §4's own breakdown, and three deployed repeats put the
    desktop total at 778 / 912 / 997 (`08` §7.3). The desktop ceiling is withdrawn, not lowered.
  - The budget is per route class, because a WebGL workstation and a login form cannot share a ceiling.
-->

# 07 · Performance Budget

## 1. Status

**CURRENT: there is no performance budget in this repository.** No config file, CI job or npm script
asserts a byte, metric or score ceiling (`package.json` has `test:quality`, `security:scan`, `smoke`; the
`validate` CI job runs eslint + `tsc` + build + the quality regression only). Everything below is
**PROPOSED** and is worthless until it is enforced, which is OPT-002 in
[09-PERFORMANCE-IMPLEMENTATION-PLAN](./09-PERFORMANCE-IMPLEMENTATION-PLAN.md).

Reference points used, stated as references and not as CapeWise requirements: Core Web Vitals
"good" thresholds (LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms at the 75th percentile of real users). This
project has **no field-data source**, so only the lab halves of LCP/CLS/TBT/SI can be budgeted today;
INP is explicitly not proposed as a target because nothing measures it.

## 2. Budget by route class

Class A = public marketing/identity/catalogue (PAGE-001…005, 007, 008).
Class B = authenticated work surfaces (PAGE-009…032) — **unmeasured**, ceilings are provisional.
Class C = map workstation (PAGE-006 and the map-heavy states) — the only class where a WebGL runtime is
legitimate.

| Metric | Class A CURRENT (mobile / desktop) | Class A PROPOSED | Class B PROPOSED | Class C CURRENT | Class C PROPOSED | Reason for the number |
|---|---|---|---|---|---|---|
| Lighthouse perf (lab) | 63 / 40 · worst 34 | ≥ 75 | ≥ 70 | 38 / 42 | ≥ 60 | A ≥75 is reachable at ≤2.5 s LCP; C gets a lower floor because tile + geometry work is inherent, not accidental |
| LCP | 4,019 / 1,831 ms · `/sources` 12,788 ms | ≤ 2,500 ms | ≤ 3,000 ms | 12,804 / 3,363 ms | ≤ 4,000 ms | 2.5 s is the published CWV "good" line; C relaxes it to the value the drawer-free first paint can plausibly hit |
| CLS | 0.022 / **0.258** | ≤ 0.10 | ≤ 0.10 | 0.000 / 0.000 | ≤ 0.05 | 0.1 is the CWV line; A/desktop currently fails it by 2.6× and is the single cheapest win. **2026-10-08:** `/sources/:sourceId` measures 0.0964 mobile across two agreeing runs — *inside* the ≤ 0.10 line by 0.004 and therefore budget-green while functionally not: a passing-but-near-boundary detail page has no headroom for the shift the next async card will add (PERF-026 / OPT-056). **2026-10-09, that argument now has its evidence:** OPT-056 attributed the shift (the footer, displaced twice by a state swap) and the *session* value turned out to be **0.19352** mobile — i.e. the page was already over the 0.10 line once the read settled, and the 0.0964 that the ceiling was argued against was a truncated window. Post-fix: **0.00476–0.00485** mobile / **0.00116–0.00124** desktop. The ceiling is unchanged at ≤ 0.10 and this route now clears it with real headroom, but the row's original point stands and is stronger: a single Lighthouse CLS sample was 0.0975 of the way to the truth while the settle-dependent session total was 2× the limit. Measure CLS over the whole session, not over the audit window. **2026-10-09, a false second instance — retracted the same day:** OPT-055's artifacts appeared to show a 0.22222 desktop / 0.32787 mobile shift on `/` at 31–57 s that the 14 s / 30 s reads excluded, which would have put the landing page at 0.2301 / 0.3383 on a session basis and broken this ceiling. **It was the probe's own injected positive control**, not a page event (see `06` §PERF-031 retraction): 300/900 × 600/900 = 0.22222, 300/915 = 0.32787, and an independent 65-second instrument reports `/` at 0.0080 / 0.0104 with no late event. The session-window rule above still stands on PERF-026's evidence alone; the `/` rows in `05`, `08` and `11` are correct as published |
| TBT (lab) | 1,038 / 1,484 ms | ≤ 600 ms | ≤ 800 ms | **43,114** / 5,437 ms | ≤ 2,000 ms | 600 ms is the Lighthouse "good" lab band; C's 2 s is honest about a heavy boot, not a wish |
| Speed Index | 3,888 / 4,578 · worst 23,363 ms | ≤ 3,400 ms | ≤ 4,500 ms | 7,343 / 5,079 ms | ≤ 5,000 ms | derived from A's own best current value, so the ceiling is achievable rather than aspirational |
| FCP | 1,394 / 445 · worst 5,452 ms | ≤ 1,200 ms | ≤ 1,500 ms | 1,366 / 426 ms | ≤ 1,200 ms | A already achieves 445 ms on desktop; the mobile cost is payload ahead of first paint |
| Initial JS (transferred, first route) | **600 kB** `/`, **513 kB** `/sign-in`, 446 kB `/sources` | ≤ 200 kB | ≤ 350 kB | 1,149 kB | ≤ 700 kB | the eager preload graph is ≈327 kB brotli (02 §3); the ceiling forces route-only code out of it |
| Total transfer (cold) | 743 / 1,299 kB · map 1,346 kB | ≤ 500 kB | ≤ 700 kB | 1,320 kB | ≤ 1,000 kB | excludes tile traffic, which is cached by the service worker (`tile-cache-v1`) and budgeted separately |
| Requests (total, all origins) | mobile 44 / 44 / 44 · desktop **778 / 912 / 997** (spread 28.1 % → row **REJECTED** under OPT-004's own rule) · map 103 / 135 | ≤ 45 **(mobile only)** · desktop ceiling **cannot be stated** | ≤ 60 | — | ≤ 90 | This row read "Requests (excluding tiles) — 42 / 335", but `02` §4 accounts **158 Esri + 127 `demotiles.maplibre.org` requests inside that 335**: the label never described the number. Three deployed repeats of the same route (`08` §7.3) then showed the desktop total has no stable value while the hero pulls from a tile host, so a single desktop ceiling would be a fabricated precision. Mobile repeats exactly (44, three runs) because `HeroSection.tsx:130` never mounts the map there — only mobile keeps a ceiling |
| Long tasks | 11 / 20 (`/`), 20 (map) | ≤ 5 | ≤ 8 | 20+ | ≤ 12 | a long task is the unit TBT is made of; this is the leading indicator for interaction latency |
| Script evaluation (`bootup-time`) | 2,319 / 4,801 ms · map 9,668 ms | ≤ 1,200 ms | ≤ 2,000 ms | 9,668 ms | ≤ 3,500 ms | the load-insensitive JS-cost measure (08 §4); this is the number a code change actually moves |
| CSS | 321 kB raw / **27 kB brotli**, 1 file | ≤ 40 kB br | — | — | — | already compliant; budgeted only to stop it regressing |
| Font payload | 3 families × 5+5+2 weights via Google Fonts, deferred + `display=swap` | no new families without a measured need | — | — | — | refuted as a bottleneck in 02 §6 — budgeted to prevent speculative "font optimization" |
| Third-party tile payload, **named per host** | `server.arcgisonline.com` **156 req / 384 kB** (`/` desktop) · `services.arcgisonline.com` **48 req / 536 kB** desktop, **16 / 201 kB** mobile (`/app/map`) · `demotiles.maplibre.org` 127 req / 127 kB (`/` desktop), 2 req (`/app/map`) · `tiles.openfreemap.org` 1 req · `services6.arcgis.com` **2 req on all 22 reports** | **no host may be budgeted inside a vendor rollup** — each tile origin gets its own line, and a new tile origin requires a new row | — | — | — | Added 2026-10-08 after PERF-024: two Esri hostnames one character apart were collapsed into one "Esri ArcGIS" column in `02` §4, which hid the workstation's largest third-party payload (536 kB) from every table, ceiling and task. `06` §PERF-024, `09` §OPT-054. The `services6` line is the PERF-023 probe: constant at 2 across all 22 archived reports. |
| DOM size | UNRESOLVED (`dom-size-insight` yielded no value in this pass) | TBD after measurement | TBD | TBD | TBD | not guessed. First run that reports it sets the baseline |

## 3. What the ceilings demand, in engineering terms

The Class A initial-JS ceiling (200 kB) is **not reachable by shrinking a library**. It is reachable only
if the three heaviest chunks stop being part of every route's eager graph: `vendor-firebase` (159 kB br),
`vendor-ui` (96 kB br), `vendor-react` (72 kB br) are preloaded on a page that paints text. That single
graph change is the difference between a budget that reads well and one that holds.

For Class C, the binding constraint is 9.7 s of script evaluation and an 8.8 s render-delay LCP, not
bytes. A byte-only budget would let the map route pass while users still wait 61 s for TTI.

## 4. Enforcement (the part that decides whether this file matters)

| Control | State |
|---|---|
| `scripts/qa/perf-matrix.mjs` produces `artifacts/lighthouse-<tag>.json` | CURRENT |
| `scripts/qa/perf-extract.mjs` reduces reports to `metrics.tsv` | CURRENT |
| A checker that fails when a row exceeds a ceiling in this file | **PROPOSED** (OPT-002) |
| An npm script + CI step that runs the matrix on every release to trunk | **PROPOSED** (OPT-002) — costs minutes of CI, and today nothing prevents a regression from landing |
| Load gate so a contaminated run cannot be mistaken for a result | **PROPOSED** (OPT-000) |

A budget with no gate is a document. A budget with a gate becomes a stop condition, and that is the
difference this section exists to insist on.
