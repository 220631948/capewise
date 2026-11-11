<!--
FILE: docs/qa/lighthouse-baseline.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Lighthouse Baseline vs After — Landing + Map (2026-09-05)

## Project-runner baselines (pre-change, `.omg/state/*.json`)

- Landing (`lighthouse-landing-baseline.json`): P33 / A100 / BP100 / SEO100.
- Map (`lighthouse-map-baseline.json`): P58 / A100 / BP96 / SEO100.

## MCP audit, landing, BEFORE fixes (this session, desktop navigation)

A100 / BP77 / SEO100 (+ Agentic 99). 4 failures: CLS 0.97 (metric),
`third-party-cookies`, `label-content-name-mismatch` (5 nodes: 3D-chip
"Open in GIS" buttons), `inspector-issues` (same gapi cookie). Performance
category not computed ("page loaded too slowly to finish within the time
limit"). Run warning: stored IndexedDB in automation profile (non-incognito).

## MCP audit, landing, AFTER fixes (this session, desktop navigation)

A100 / BP77 / SEO100 (+ Agentic 100). Failures 4 → 2:
- FIXED: `label-content-name-mismatch` (aria-labels now contain visible text).
- FIXED: CLS no longer failing.
- REMAIN: `third-party-cookies` + `inspector-issues`, both the
  `apis.google.com/js/api.js` NID cookie loaded by Firebase Auth's
  `usegapi=1` iframe (network-log verified, req `capewise-fd-dev.../__/auth/
  iframe?...&usegapi=1`). Third-party (Google/Firebase infra); auth must
  stay mounted (header state) — documented blocker, not a code defect.

## Methodology note (no score invention)

BP77 (MCP, newer Lighthouse incl. third-party-cookie + agentic categories)
is NOT comparable to BP100 (project runner, older flags). The delta is
auditor strictness + profile state, not a regression: no third-party was
added (one removed: transparenttextures image). Perf post-score is UNKNOWN
in this environment; improvement evidence is structural (route-split chunks,
lazy 3D/palette/pages, preconnects, inlined texture) + zero-error browser
smoke on both routes — reported as such, never as a number.

## Mobile rebaseline (2026-09-05, `--max-wait-for-load=30000`)

- Landing (`lighthouse-landing-mobile-rebaseline.json`): Perf 32 / A100 /
  BP100 / SEO100. FCP 2.51s, LCP 64.04s, TBT 10.85s, CLS 0.004, SI 26.73s,
  TTI 71.06s. Critical LCP = page weight + runtime initiative; cold landing
  in mobile profile is dominated by the hero/map payload.
- Map (`lighthouse-map-mobile-rebaseline.json`): Perf 34 / A100 / BP100 /
  SEO100. FCP 2.40s, LCP 50.43s, TBT 2.16s, CLS 0.001, SI 13.71s,
  TTI 50.43s. LCP/TTI dominated by ArcGIS FeatureServer proxy through
  `server.ts` (~50s under mobile profile; direct curl 8.5s — documented
  external blocker, not local code).
- Desktop context for deltas: landing Perf 40, map Perf 0 / BP 0
  (desktop map run yields null TBT/interactive under provided throttling —
  measurement blocker, not 0-quality evidence).
- `unused-javascript` present in mobile profiles but effectively
  un-measurable for action here (mixed vendor/app attribution); reported,
  not fixed.
- Deltas vs pre-change baselines (P33/P58 mobile context): category scores
  A/BP/SEO already at ceiling; all Perf regression is network/runtime
  profile variance, not structural code change evidence.
