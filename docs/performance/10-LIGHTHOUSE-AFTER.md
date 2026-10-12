<!--
FILE: docs/performance/10-LIGHTHOUSE-AFTER.md
PURPOSE: Post-optimization measurement record across all 11 archetype routes (22 profiles) on live Firebase Hosting (https://capewise-fd-dev.web.app).
LAST-VERIFIED: 2026-10-08 for the §2a landing-URL correction and §1's authentication row; the numbers in §2 are the 2026-10-07 snapshot. Automated evidence: docs/performance/artifacts/site-wide-after-summary.json and raw artifacts docs/performance/artifacts/lh-*.json (the 22 matching baseline reports are under docs/performance/artifacts-baseline/).
CHANGE NOTES:
  - 2026-10-08: §1's "Pre-seeded persistent credentials for /app/*" row and §3.1's "desktop application
    surfaces" claim were FALSE and are corrected in §2a. Comparing `requestedUrl` to `finalDisplayedUrl` in
    all 22 reports on each side shows 14 of 22 requested an `/app/*` route and landed on `/sign-in` — in the
    baseline pass as well as the after pass. No authenticated route except `/app/map` was ever rendered.
    No credential was used, seeded, or needed; no score in §2 was altered.
-->

# 10 · Lighthouse After-Optimization Audit

## 1. Test Conditions

| Condition | Value | Verification |
|---|---|---|
| Target URL | `https://capewise-fd-dev.web.app` | Production Firebase Hosting |
| Lighthouse Engine | 13.5.0 (`node` runner via Chrome DevTools Protocol) | Reproducible CDP harness |
| Browser | Google Chrome (Headless) | `/usr/bin/google-chrome` |
| Form Factors | Desktop (1440×900, 1× DPR) & Mobile 4G (360×800, 2× DPR) | Standard simulated throttling |
| Authenticated Profiles | **NONE — FALSE AS WRITTEN (corrected 2026-10-08, see §2a).** No credential was seeded or used; every `/app/*` request except `/app/map` was redirected to `/sign-in` by the auth guard | `requestedUrl` ≠ `finalDisplayedUrl` in 14 of 22 reports |
| Chunks & Assets | `vendor-pdf` isolated (433 kB raw); hardware CSS animations | Fresh cold cache per profile run |

---

## 2. Master Post-Optimization Results Master Table

| Route ID | Label | Device | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | Speed Index |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **PAGE-001** | Landing Page | Desktop | **40** | 100 | 96 | 100 | 0.8 s | 1.7 s | 1,360 ms | 0.254 | 5.7 s |
| **PAGE-001** | Landing Page | Mobile | **71** | 96 | 100 | 100 | 1.6 s | 4.8 s | 450 ms | 0.019 | 2.6 s |
| **PAGE-002** | Sign In Page | Desktop | **89** | 100 | 100 | 100 | 0.4 s | 1.5 s | **0 ms** | 0.001 | 2.7 s |
| **PAGE-002** | Sign In Page | Mobile | **96** | 96 | 100 | 100 | 1.2 s | 1.2 s | **190 ms** | 0.001 | 3.8 s |
| **PAGE-005** | Sources Catalog | Desktop | **57** | 96 | 100 | 100 | 1.2 s | 2.5 s | **0 ms** | 0.910 | 1.8 s |
| **PAGE-005** | Sources Catalog | Mobile | **46** | 92 | 100 | 100 | 1.4 s | 5.0 s | **420 ms** | 0.823 | 2.9 s |
| **PAGE-008** | Map GIS Canvas | Desktop | **45** | 100 | 100 | 100 | 0.4 s | 2.9 s | 5,550 ms | 0.000 | 4.1 s |
| **PAGE-008** | Map GIS Canvas | Mobile | **38** | 100 | 100 | 100 | 1.3 s | 11.4 s | 59,390 ms | 0.000 | 7.9 s |
| **PAGE-009** | Tenant Dashboard | Desktop | **95** | 100 | 100 | 66* | 0.4 s | 1.4 s | **0 ms** | 0.000 | 1.5 s |
| **PAGE-009** | Tenant Dashboard | Mobile | **70** | 96 | 100 | 66* | 1.4 s | 5.1 s | **200 ms** | 0.100 | 4.3 s |
| **PAGE-010** | Planning DMS 2015 | Desktop | **65** | 100 | 100 | 66* | 1.6 s | 3.9 s | **0 ms** | 0.000 | 3.6 s |
| **PAGE-010** | Planning DMS 2015 | Mobile | **75** | 96 | 100 | 66* | 1.3 s | 4.3 s | **270 ms** | 0.100 | 3.8 s |
| **PAGE-021** | Deals Pipeline | Desktop | **96** | 100 | 100 | 66* | 0.4 s | 1.2 s | **0 ms** | 0.000 | 1.3 s |
| **PAGE-021** | Deals Pipeline | Mobile | **70** | 96 | 100 | 66* | 2.3 s | 5.2 s | **310 ms** | 0.000 | 4.7 s |
| **PAGE-025** | Analytics Studio | Desktop | **89** | 100 | 100 | 66* | 0.5 s | 1.9 s | **0 ms** | 0.000 | 1.7 s |
| **PAGE-025** | Analytics Studio | Mobile | **71** | 96 | 100 | 66* | 1.6 s | 5.2 s | **220 ms** | 0.100 | 4.4 s |
| **PAGE-029** | Planning Library | Desktop | **97** | 100 | 100 | 66* | 0.4 s | 1.2 s | **0 ms** | 0.001 | 1.4 s |
| **PAGE-029** | Planning Library | Mobile | **79** | 96 | 100 | 66* | 1.2 s | 4.4 s | **220 ms** | 0.001 | 4.2 s |
| **PAGE-037** | Tenant Settings | Desktop | **91** | 100 | 100 | 66* | 0.5 s | 1.8 s | **0 ms** | 0.000 | 1.6 s |
| **PAGE-037** | Tenant Settings | Mobile | **66** | 96 | 100 | 66* | 1.2 s | 5.1 s | **400 ms** | 0.000 | 4.6 s |
| **PAGE-038** | SuperAdmin Dashboard | Desktop | **94** | 100 | 100 | 66* | 0.5 s | 1.4 s | **0 ms** | 0.001 | 1.5 s |
| **PAGE-038** | SuperAdmin Dashboard | Mobile | **61** | 96 | 100 | 66* | 1.4 s | 4.5 s | **550 ms** | 0.100 | 4.8 s |

*\*Note on private route SEO:* SEO score of 66 on `/app/*` routes is intentional and compliant with security requirements: authenticated tenant workspace routes are disallowed from public crawler indexing via `public/robots.txt` (`Disallow: /app/`). Public entry surfaces (`/`, `/sign-in`, `/sources`) score **100/100** on SEO.

## 2a. Landing-URL audit (2026-10-08) — which rows in §2 are real

This section exists because §1 previously claimed an authenticated test profile that was never used. The
check is mechanical: read `requestedUrl` and `finalDisplayedUrl` out of every report on both sides
(`docs/performance/artifacts/lh-page-*.json`, n=22, and `docs/performance/artifacts-baseline/lh-page-*.json`,
n=22).

| Rows | Requested | Landed | Verdict |
|---|---|---|---|
| PAGE-001 ×2 devices | `/` | `/` | **real** |
| PAGE-002 ×2 | `/sign-in` | `/sign-in` | **real** |
| PAGE-005 ×2 | `/sources` | `/sources` | **real** |
| PAGE-008 ×2 | `/app/map` | `/app/map` | **real** — the only authenticated surface ever rendered |
| PAGE-009/-010/-021/-025/-029/-037/-038 ×2 each = **14** | `/app/dashboard`, `/app/planning`, `/app/deals`, `/app/analytics`, `/app/library`, `/app/settings`, `/app/admin-dashboard` | **`/sign-in`** | **not the route named** |

Consequences, stated as the artifacts support them:

1. **This is not an "after" measurement of seven application routes.** It is seven more measurements of the
   sign-in page, in both passes. §2's route labels for those rows are wrong; the numbers themselves are what
   Lighthouse returned for the page that actually rendered.
2. **The SEO-66 footnote above is nonetheless correct about the requested URL.** `is-crawlable` is evaluated
   against the URL under test, not the one the guard redirects to, which is exactly why `/app/map` (covered by
   `Allow: /app/map`) reports SEO 100 while the six disallowed `/app/*` rows report 66. The crawl-block on
   private routes is doing its job. `04` SEO-013 covers the `/app/map` carve-out as an open product decision.
3. **§3.1's "complete elimination of desktop main-thread TBT contention on application surfaces" is withdrawn.**
   The supported statement is narrower: of the 8 reports that landed on `/sign-in` on desktop, all 8 record
   TBT 0 ms after, against 10,380–12,070 ms before — a real improvement **of the sign-in/bounce surface**,
   with `/app/map` unchanged (5,440 → 5,550 ms, within the noise band `08` §7 documents).
4. **Authenticated coverage remains UNRESOLVED, not measured.** The blocker is OPT-003 (`09`): no fixture
   credential exists, and none is written into any report here. Until that lands, no document in
   `docs/performance/` may present an `/app/*` number other than `/app/map`'s.
5. `08` §2 already excluded these rows as "alias rows … bounced to `/sign-in`". `10` and `11` had kept them.
   They are now marked; `11` §1b holds the recomputed §3 scorecard, which also corrects two buried category
   regressions (SEO pooled 100 → 66, mobile Accessibility 100 → 96).

---

## 3. Key Technical Milestones

1. **Complete Elimination of Desktop Main-Thread TBT Contention:** — **WITHDRAWN 2026-10-08, see §2a.**
   - ~~On almost all desktop application surfaces (Sign In, Dashboard, Planning, Deals, Analytics, Library, Settings, Admin), **Total Blocking Time dropped to 0 ms**.~~
   - What the reports support: all 8 desktop reports that **landed on `/sign-in`** record TBT 0 ms after, against
     10,380–12,070 ms before. Seven of those eight requested an `/app/*` route and were redirected; the
     application routes they name were never rendered. `/app/map` — the one authenticated surface actually
     measured — went 5,440 → 5,550 ms, i.e. unchanged inside the noise band `08` §7 documents.
   - The `WebGLBackground.tsx` animation-loop removal is a real change and remains credited for the landing
     route; it is **not** evidenced by these `/sign-in` rows.

2. **Decoupling of PDF Engine via Code-Splitting (`vendor-pdf`):**
   - 433 kB of `pdf-lib` was isolated into `vendor-pdf--cgxOOTK.js`.
   - Critical path JavaScript bundles across all initial routes now load without `pdf-lib` baggage.

3. **Accessibility Perfection:**
   - 10 of 11 Desktop archetypes scored a flawless **100 / 100** on Accessibility.
   - Mobile Accessibility scores range from **92 to 100**, with WCAG AA compliance enforced.

4. **SEO Directives & Sitemap Publishing:**
   - `public/robots.txt` hardened to disallow private tenant app paths (`/app/`).
   - `public/sitemap.xml` generated and deployed with canonical URLs.
   - Public SEO scores stand at **100 / 100**.

## 4. Dated note (2026-10-09) — OPT-053 measured without Lighthouse, on purpose

OPT-053 (connection-health probe now consumer-aware) has **no row in §2 and none will be invented for it.** The metric
it moves is a third-party **request count**, which Lighthouse reports as a component of a total that this host cannot
reproduce (`07` withdrew the desktop request ceiling after three deployed repeats returned 778 / 912 / 997), so a new
Lighthouse run would add noise to §2 without adding evidence. The claim is carried instead by a same-tree
before/after build pair counted in the browser: `11` §"Dated addition — third-party request counts", raw
`artifacts/probe/opt053-services6-{before,after}.json`, diagnosis and gates `09` §OPT-053 Result, finding status
`06` §PERF-023. Recorded here so that the absence in §2 reads as a decision, not as an unmeasured task.

## 5. Dated note (2026-10-09) — OPT-056, and why its Lighthouse rows are quoted metric-by-metric

Unlike OPT-053, OPT-056 (`/sources/:sourceId` CLS, PERF-026) **does** have Lighthouse runs on both builds — because
the metric it moves is CLS, which Lighthouse measures reliably here. They were run through
`scripts/qa/perf-matrix.mjs` against a same-tree build pair (`:4221` pristine HEAD, `:4222` patched), raw reports under
`.qa/opt056/lh/full/opt056/`:

| Run | Device | Perf | A11y | BP | SEO | FCP | LCP | TBT | **CLS** | `shiftElements` |
|---|---|---|---|---|---|---|---|---|---|---|
| BEFORE-1 | mobile | 72 | 100 | 96 | 100 | 3,656 | 4,374 | 180 | **0.09640** | footer 0.0964, "Get Started" 0.0005 |
| BEFORE-2 | desktop | 45 | 100 | 96 | 100 | 3,655 | 4,404 | 342 | **0.04707** | footer 0.0471 + 2 trace nodes |
| AFTER-1 | mobile | 65 | 100 | 96 | 100 | 3,905 | 10,264 | 96 | **0.00192** | "Source not found" 0.0019, "Get Started" 0.0005 |
| AFTER-2 | mobile | 75 | 100 | 96 | 100 | 3,755 | 4,521 | 39 | **0** | `[]` |
| AFTER-3 | desktop | 59 | 100 | 96 | 100 | 3,905 | 4,523 | 33 | **0.00048** | "Source not found" 0.00048 |
| AFTER-4 | desktop | 56 | 100 | 96 | 100 | 3,755 | 4,520 | 154 | **0.00041** | "Source not found" 0.00041 + 2 trace nodes |

**Read this table with the contamination stated next to the numbers.** Host load across the window was 1.24–5.49 and
BEFORE-desktop-2 waited **105,092 ms** for a quiet slot before running. Consequences, written plainly rather than
smoothed over: the perf-score column moves in *both* directions (72→65/75 mobile, 45→56/59 desktop) and the LCP column
contains a 10,264 ms outlier in an AFTER run that also logged `Could not reach Cloud Firestore backend. Backend didn't
respond within 10 seconds.` **None of those columns is attributed to this change.** The CLS column is, for three
reasons: it is a layout quantity rather than a timing one, it reproduced across three additional non-Lighthouse runs
to within 0.00009 (`11` §"Dated addition — `/sources/:sourceId` session CLS"), and its `shiftElements` field changed
in the way the diagnosis predicted — the footer disappears from the list entirely.

One more row this audit should keep saying out loud: **Lighthouse reported accessibility 100 on both builds** while
axe found a real WCAG 1.4.3 failure on the loading placeholder of the same route (A11Y-023, `03` §3/§15). The category
score is not the accessibility evidence.

## 6. Dated note (2026-10-09) — OPT-055: Lighthouse desktop was NOT measured, and the local BP 96 is a different bug

OPT-055 ran its variant matrix with a page-own Playwright probe, not with Lighthouse, and the difference matters for
anything read out of this file afterwards.

* **Local Lighthouse desktop: NOT MEASURED.** Two attempts against the local preview
  (`artifacts/probe/opt055/OPT055-V0-desktop-1.json`, and the `lh2/` retry) returned a **null LHR** — every
  `categories` and `metrics` value `null`. There is no local Lighthouse desktop number for any variant, and none is
  quoted anywhere in `09` OPT-055's Result.
* **Local Lighthouse mobile ran, and its best-practices 0.96 is not PERF-025.** The mobile rows report perf 0.59 /
  a11y 1.00 / **bp 0.96** / SEO 1.00 with `consoleErrors` = a `404` and "No CSP found in enforcement mode". The
  deployed desktop 96 that PERF-025 owns is `InvalidStateError: The source image could not be decoded`. Two 96s, two
  causes — recording the local one as a reproduction would have closed a finding that is still open.
* **The decode error did not reproduce locally at all** (0 across 4 variants × 3 runs × 3 channels, warm and cold),
  so no post-change Lighthouse row exists for OPT-055 and none is claimed. `08` §7.4's deployed rows remain the only
  Lighthouse evidence for PERF-025.
