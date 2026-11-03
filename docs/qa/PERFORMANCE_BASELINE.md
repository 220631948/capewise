<!--
FILE: docs/qa/PERFORMANCE_BASELINE.md
PURPOSE: Add the 2026-11-02 Lighthouse samples to the canonical performance record without replacing historical baselines.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Links the existing canonical performance suite and records three latest mobile lab samples with their limits.
-->

# Performance Baseline Addendum — 2026-11-02

This is an additive pointer and dated sample, not a replacement for the canonical performance analysis under [`docs/performance/`](../performance/00-EXECUTIVE-SUMMARY.md). That suite separates route inventory, bundle analysis, SEO, budgets and dated Lighthouse runs; preserve each run's subject and environment when comparing results.

## Latest recorded Lighthouse samples

The route audit records one mobile Lighthouse 13.5.0 simulated/software-rendered lab sample per URL against the dev deployment. These are diagnostic samples (`n=1` each), not field Web Vitals or a stable trend.

| Route | Performance | LCP | TBT | CLS | A11y | SEO | Interpretation |
|---|---:|---:|---:|---:|---:|---:|---|
| `/` | 49 | 5.5 s | 930 ms | 0 | 98 | 92 | Hero paragraph LCP; about 6.45 s element render delay |
| `/sources` | 49 | 8.0 s | 350 ms | 0 | 100 | 92 | About 3.0 s TTFB and 8.6 s element render delay; host/network may dominate |
| `/app/map` guest | 43 | 5.6 s | 2,860 ms | 0 | 96 | 100 | Map “Load interactive map” contrast also measured 3.22:1; Lighthouse state is not authenticated/device-GPU usage |

Detailed measurement and route limits are in [route-navigation-accessibility-20261102.md §Executed verification](route-navigation-accessibility-20261102.md#executed-verification) and [§Performance, LCP, and measurement limits](route-navigation-accessibility-20261102.md#performance-lcp-and-measurement-limits). The raw JSON files are under `/tmp/capewise-lighthouse-*-20261102.json`, not durable repository artifacts.

## Canonical performance documents

- [00 Executive Summary](../performance/00-EXECUTIVE-SUMMARY.md) — read the dated correction/close-out sections before quoting older summary claims.
- [02 Bundle Analysis](../performance/02-BUNDLE-ANALYSIS.md) — existing measured build output and eager graph; its bundle capture predates this review.
- [04 SEO Audit](../performance/04-SEO-AUDIT.md) — existing SEO findings and crawl/indexability evidence.
- [07 Performance Budget](../performance/07-PERFORMANCE-BUDGET.md) — records that existing numeric budgets are proposed/unwired; do not treat proposed rows as release gates.
- [08 Lighthouse Baseline](../performance/08-LIGHTHOUSE-BASELINE.md), [10 Lighthouse After](../performance/10-LIGHTHOUSE-AFTER.md), [11 Before/After](../performance/11-BEFORE-AFTER.md) — dated, environment-specific reports; their numbers are not directly comparable to this one-run sample without matching build, host, device, throttle, auth and run count.

## Status

- **Lab samples:** `PARTIAL` — three single mobile runs.
- **Desktop repeat set:** `NOT RUN` in this pass.
- **Authenticated map / planning / dashboard route profiling:** `NOT RUN` in this pass.
- **Field p75:** `NOT RUN`; see [CORE_WEB_VITALS.md](CORE_WEB_VITALS.md).
- **Fresh bundle build or analyzer:** `NOT RUN`; see [BUNDLE_ANALYSIS.md](BUNDLE_ANALYSIS.md).
