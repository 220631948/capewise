<!--
FILE: docs/qa/CORE_WEB_VITALS.md
PURPOSE: Record the approved field Core Web Vitals target and distinguish it from available Lighthouse lab evidence.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Documents user-confirmed field p75 LCP target, the current measurement gap, and the latest lab-only samples.
-->

# Core Web Vitals — Target and Evidence Gap

## Approved target

The user-confirmed sign-off target is **field p75 LCP ≤ 2.5 seconds across routes**. It is a field-data target, not a Lighthouse score threshold. The selection is recorded in [route-qa-followups-20261102.md](route-qa-followups-20261102.md) and [route-navigation-accessibility-20261102.md §Performance](route-navigation-accessibility-20261102.md#performance-lcp-and-measurement-limits).

## Current evidence

| Measure | Status | Evidence |
|---|---|---|
| Field LCP p75 by route | **NOT RUN / no data source evidenced** | No real-user cohort, sample window, route breakdown, or p75 result appears in this review. |
| Field INP p75 | **NOT RUN** | No field INP result or `web-vitals` callback instrumentation was found in the inspected application source/package manifest. |
| Field CLS p75 | **NOT RUN** | No real-user distribution or field reporting was found. |
| Mobile Lighthouse LCP | **LAB ONLY, n=1 per route** | `/`: 5.5 s; `/sources`: 8.0 s; guest `/app/map`: 5.6 s, all Lighthouse 13.5.0 simulated software-rendered runs on the dev deployment. |
| Mobile Lighthouse CLS | **LAB ONLY, n=1 per route** | 0 on the three recorded route samples; this does not establish field CLS p75. |

The lab samples exceed the 2.5 s number in each measured route, but they neither pass nor fail the approved field p75 target. Use them to prioritize diagnosis; do not substitute their single-run values for a real-user distribution. See [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md) for category scores, TBT, and method limits.

## Measurement setup still needed

Before declaring the field target met or missed, capture privacy-safe real-user LCP and CLS, and INP if it is included in release acceptance, with route grouping and enough eligible page views to compute p75. Record sample period, browser/device mix, route identity, consent rules, and deployment version. No instrumentation or collection was added in this audit.

**Budget status:** `NOT ENFORCED`. The canonical [performance budget](../performance/07-PERFORMANCE-BUDGET.md) labels its ceilings proposed and states there is no wired budget gate. No build, browser trace, or field-data query was run here.
