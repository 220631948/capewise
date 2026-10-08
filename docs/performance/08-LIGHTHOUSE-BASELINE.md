<!--
FILE: docs/performance/08-LIGHTHOUSE-BASELINE.md
PURPOSE: The measurement record for this audit — exact test conditions, the master baseline table, and the
  ranked extremes that drive engineering priority. Everything here is lab data from synthetic runs.
LAST-VERIFIED: 2026-10-07. Source of truth: docs/performance/artifacts/lh-page-*.json (Lighthouse 13.5.0,
  channel "node") reduced by scripts/qa/perf-extract.mjs to artifacts/diagnostics/metrics.tsv.
CHANGE NOTES:
  - n = 1 per row for the deployed target. No medians are claimed. The critical-path rows must be
    re-run 3× behind a load gate before any before/after table is produced.
  - Rows are the canonical PAGE ids from 01-ROUTE-INVENTORY §8. The seven auth-bounced alias rows are
    excluded from this table entirely, not averaged into it.
  - Timing columns are flagged CONTAMINATED where host load makes them non-comparable; payload,
    request-count, a11y and console columns are unaffected by load and stand as CURRENT.
-->

# 08 · Lighthouse Baseline

## 1. Test conditions (recorded before the scores, per the method)

| Condition | Value | How known |
|---|---|---|
| OS / arch | Linux (Kali) `7.1.5+kali-amd64`, x86-64, **12 cores** | `uname`, `nproc` |
| Browser | Google Chrome (headless=new), `/usr/bin/google-chrome`, driven by chrome-launcher | Lighthouse `channel: "node"` |
| Lighthouse | **13.5.0** | `lighthouseVersion` in every report |
| Node / npm | Node v24.15.0, npm 11.14.1 (repo targets Node 22; **CI installs 22** — a real divergence) | `node -v`, `.github/workflows/ci.yml` |
| Application build | **Production** — `vite build` (Vite ^8.3.1, rolldown), never the dev server for scoring | build command |
| Target | deployed Firebase Hosting SPA `https://capewise-fd-dev.web.app` (primary), local `vite preview` on `127.0.0.1:4173` from `dist-perf` (secondary reference) | report `requestedUrl` |
| Categories | performance, accessibility, best-practices, seo | `configSettings.onlyCategories` |
| Throttling | **`simulate`** — `rttMs 150`, `throughputKbps 1600`, `cpuSlowdownMultiplier 4` | `configSettings.throttling` |
| Mobile viewport | `screenEmulation` 360×800, DPR 2, `mobile: true` | `configSettings.screenEmulation` |
| Desktop viewport | 1350×900, DPR 1 (matrix default in `scripts/qa/perf-matrix.mjs`) | runner source |
| Cache | cold (storage reset per run) | default runner behaviour; `--cache warm` sets `disableStorageReset` |
| Max wait | 25,000 ms navigation budget | `configSettings.maxWaitForLoad` |
| Auth state | **anonymous only** — see the bounce finding in 01 §6 | `finalDisplayedUrl` |
| Page state | default landing state per route; empty/heavy/error/dialog states **not yet measured** | scope gap |
| Known limitation | host load average **14.4** during collection (parallel agent browsers); results in `Other` main-thread inflation and TBT instability | `/proc/loadavg`, `ps` during the run |

## 2. Master baseline — deployed target, valid rows only (n = 1)

| Page ID | Route | Device | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | SI | TTI | Req | Transfer | JS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PAGE-001 | `/` | mobile | 63 | 100 | 100 | 100 | 1,394 | **4,019** | 1,038 | 0.022 | 3,888 | 7,089 | 42 | 743 kB | 600 kB |
| PAGE-001 | `/` | desktop | **40** | 100 | 96 | 100 | 445 | 1,831 | 1,484 | **0.258** | 4,578 | 10,945 | **335** | **1,299 kB** | 972 kB |
| PAGE-002 | `/sign-in` | mobile | 89 | 100 | 100 | 100 | 1,236 | **1,236** | 399 | 0.001 | 3,467 | 6,885 | 38 | 657 kB | 513 kB |
| PAGE-002 | `/sign-in` | desktop | 62 | 100 | 100 | 100 | 648 | 1,742 | *11,136* | 0.001 | 1,281 | 16,121 | 38 | 657 kB | 513 kB |
| PAGE-005 | `/sources` | mobile | **34** | 96 | 100 | 100 | **5,452** | **12,788** | 999 | 0.000 | **23,363** | 14,435 | 36 | 587 kB | 446 kB |
| PAGE-005 | `/sources` | desktop | 46 | 96 | 100 | 100 | 1,615 | 3,463 | 463 | 0.001 | 9,558 | 5,661 | 36 | 587 kB | 446 kB |
| PAGE-006 | `/app/map` | mobile | 38 | 96 | 100 | 100 | 1,366 | **12,804** | **43,114** | 0.000 | 7,343 | **60,973** | 103 | 1,346 kB | **1,149 kB** |
| PAGE-006 | `/app/map` | desktop | 42 | 96 | 100 | 100 | 426 | 3,363 | 5,437 | 0.000 | 5,079 | 12,217 | 135 | 1,320 kB | 1,149 kB |

Italics = timing value contradicted by the same route's opposite form factor (load contamination, see §4).
Excluded: 14 reports whose `finalDisplayedUrl` was `/sign-in` (alias rows 009, 010, 021, 025, 029, 037, 038).

### LCP breakdown, as reported by `lcp-breakdown-insight`

| Row | TTFB subpart | Element render delay | LCP element |
|---|---|---|---|
| PAGE-001 mobile | 539 ms | 986 ms | text block in the hero |
| PAGE-001 desktop | 183 ms | 1,346 ms | hero content |
| PAGE-002 mobile | 277 ms | 264 ms | form heading block |
| PAGE-006 mobile | 251 ms | **8,822 ms** | `<p class="text-base text-surface-300 …">` "Enterprise spatial analytics" — a **text** LCP, 278×156 px |
| PAGE-005 desktop | 10,182 ms ⚠ | 4,707 ms | inconsistent with the row's own 3,463 ms LCP → UNRESOLVED |

Read the map row properly: **97 % of the worst LCP in the audit is render delay on a text node with a
251 ms TTFB.** No network, image or font fix can move that number; it moves only when the code that
blocks the main thread stops blocking it. The `/sources` desktop subparts do not sum to its LCP, so that
cell is reported as anomalous rather than reinterpreted to fit a story.

## 3. Ranked extremes (priority input, not a scoreboard)

| Question | Answer | Value |
|---|---|---|
| Lowest performance score | PAGE-005 `/sources` mobile | 34 |
| Worst LCP | PAGE-006 `/app/map` mobile (PAGE-005 mobile 12,788 ms is a close second) | 12,804 ms |
| Worst TBT | PAGE-006 `/app/map` mobile | 43,114 ms |
| Worst TTI | PAGE-006 `/app/map` mobile | 60,973 ms |
| Worst CLS | PAGE-001 `/` desktop | **0.258** (mobile same route: 0.022) |
| Lowest accessibility | PAGE-005, PAGE-006 (both form factors) | 96 |
| Lowest SEO | none | 100 across all rows — and see 04 §2 for why that score is misleading |
| Lowest best practices | PAGE-001 desktop | 96 (console errors) |
| Largest transfer | PAGE-006 mobile | 1,346 kB |
| Largest JS | PAGE-006 both | 1,149 kB |
| Most requests | PAGE-001 desktop | **335** (vs 42 mobile — see 02 §4) |
| Highest measured script evaluation | PAGE-006 mobile | 9,668 ms (`bootup-time` numeric) |

## 4. Why no median is quoted, and the contradiction that proves it

The same route cannot cost 11,136 ms of TBT on desktop and 399 ms on mobile when desktop runs
**unthrottled CPU** and mobile is simulated at 4× slowdown. Every bounced row shows the same inverted
pattern on `/sign-in`, which is the tell that the cause is the host, not the page: during collection the
machine carried load average 14.4 on 12 cores with two Lighthouse Chromiums resident, and the fingerprint
in the traces is `mainthread-work-breakdown → Other ≈ 15 s` against `Script Evaluation ≈ 0.4 s`
(PAGE-002 desktop). Starved threads produce long tasks that belong to no bundle.

Therefore:
- **Valid and load-independent (CURRENT):** category scores for a11y/BP/SEO, transfer sizes, request
  counts, per-chunk unused JS, console errors, axe failure nodes, LCP *element* identity, and the two
  extreme TBT/LCP rows (43 s and 12.8 s on the map are far outside any plausible contamination band for a
  38-point page whose script evaluation is 9.7 s — the route is genuinely heavy).
- **Not valid (UNRESOLVED):** any median, any cross-run delta, any claim of "improvement", and the
  `/sign-in` desktop TBT. Re-collection is serial, with a load gate, at 3 runs per critical row.

## 5. Secondary target (local `vite preview` from `dist-perf`), for reference only

`scripts/qa/perf-matrix.mjs --tag baseline --repeats 3` completed PAGE-001 mobile ×3 before it was
stopped to end the contention; medians of those three: **perf 53, LCP 8,892 ms, TBT 665 ms, CLS 0.0005**,
TTFB ≈ 4 ms (localhost). An earlier single smoke run on the same target gave FCP 3,758 ms, LCP 5,874 ms,
44 requests, 851 kB. These rows prove one thing and are used for nothing else: **the multi-second TTFB
figures on `/sources` are a deployed-host/network effect, not the application**, because the same build
served locally answers in single-digit milliseconds.

## 6. Instrument now in place

| Tool | Purpose | Status |
|---|---|---|
| `scripts/qa/perf-matrix.mjs` | repeatable matrix (route × form factor × repeats × cache), full reports + compact summary | CURRENT |
| `scripts/qa/perf-extract.mjs` | reduces reports to `metrics.tsv`, `by-file.tsv`, `diagnostics.json`; flags `VALID`/`BOUNCED` | CURRENT |
| load gate (proposed) | refuse to start / pause between runs while `loadavg(1)` exceeds a threshold, and stamp each run with the load it ran under | **PROPOSED — OPT-000 in 09** |
| authenticated harness (proposed) | Playwright sign-in → CDP → Lighthouse, asserting `landed === requested` | **PROPOSED — OPT-001 in 09** |

No field (real-user) data source exists for this project, so **every CWV number in this audit is lab
data**. `max-potential-fid` and TTI are lab estimates; no INP is reported, because none was measured.
