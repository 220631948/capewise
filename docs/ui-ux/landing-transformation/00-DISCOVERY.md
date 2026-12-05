<!--
FILE: docs/ui-ux/landing-transformation/00-DISCOVERY.md
PURPOSE: Phase 0-1 evidence record for the CapeWise public landing page (/) transformation — tool reality,
  file map, deployed-origin browser baseline, Product Truth Register, Copy and Claim Ledger, and ranked findings.
LAST-VERIFIED: 2026-10-11
CHANGE NOTES: 2026-10-11 (§A30 pass): the baseline below was captured against the deployed origin, which has
  since been replaced by a campaign build (`02-VERIFICATION.md` §A30, corrected in §6.1 here). The §4/§5 numbers
  remain the valid 2026-10-09 measurement **of the build that existed then** and must not be cited as current
  live behaviour.
  2026-10-09: Created. All browser evidence captured 2026-10-09 against the deployed origin with
  Playwright 1.63 / chromium-1243 and axe 4.13.0. No source file was modified during discovery.
  2026-10-10: §6 gained a reconciliation block (6.1) — the ledger was a pre-implementation baseline and every
  forbidden string was re-grepped against the working tree. Browser rows in §3-§5 are still the 2026-10-09
  deployed-origin capture and have NOT been re-measured; §6.1 is source-grep evidence, a different instrument.
  2026-10-11: §5 gained 5.1 — all 13 landing-scope prescriptions from the Product Truth Register re-checked
  against the working tree and satisfied. §3-§5 browser rows remain the 2026-10-09 capture, still un-re-measured.
  Two §5.1 evidence cells were written false on first pass (an `ArcGIS Pro`/`ArcGIS Proxy` substring collision
  plus a list read from a truncated grep); corrected in place with the counted result, and the method note now
  records both the trap and the correction. §6 heading was briefly destroyed by that insert and restored.
  2026-10-11 (§A34/§A35/§A36 pass): §5.1 gained two rows. The guest-map and `/sources` rows are no longer
  source-level only — they are now measured on the deployed origin (keyboard CTA activation, six destinations
  all 200, a real MapLibre canvas for a session-less visitor), which is what makes **LPD-001 Verified live**
  rather than "unwrapped in `App.tsx`". A second new row files `/register-tenant` as Implemented with
  limitations: 200 OK but no `h1` and anchor-actions for a logged-out visitor. Nothing was edited to fix it —
  that route is outside the 24-file landing tree. The §4/§5 baseline table is still un-edited and still the
  2026-10-09 capture.
-->

# Landing Page Transformation — Discovery & Product Truth

Status: **DISCOVERY COMPLETE / GATE A APPROVED / IMPLEMENTATION IN FLIGHT.** §1–§5 are the read-only
2026-10-09 discovery record and no `src/` file changed while they were captured; implementation began after
Gate A and is recorded in `02-VERIFICATION.md`. Read §5.1 before acting on §5 and §6.1 before acting on §6 —
both reconcile the dated baseline against the current working tree.
Evidence standard per [`AGENTS.md`](../../../AGENTS.md) §10: **FACT** = `path:line` or a command actually run,
**VERIFIED RESULT** = output pasted, **INFERENCE** = derived, **UNKNOWN** = not determined.

## 1. Environment and tool reality

| Item | Value | Class |
|---|---|---|
| Branch / HEAD | `fix-p0-multi-tenant-isolation` @ `dea33ca` (SEC-001 tenant isolation) | VERIFIED RESULT `git log -1 --oneline` |
| Working tree | 91 dirty paths, 10 stashes, 7 worktrees — all pre-existing, untouched | VERIFIED RESULT `git status --short \| wc -l` |
| Resolved trunk | `origin/master` | VERIFIED RESULT `git rev-parse --abbrev-ref origin/HEAD` |
| Instruction chain for `/` | root `AGENTS.md` → `src/components/AGENTS.md` (governs `src/components/`, `src/pages/`, `src/layouts/`) | VERIFIED RESULT `bash scripts/discover-instructions.sh --list src/pages` |
| Browser automation | Playwright 1.63.0, `chromium-1243`, `firefox-1543`, `webkit-2359` installed | VERIFIED RESULT `npx playwright --version`, `ls ~/.cache/ms-playwright` |
| Lighthouse | 13.5.0 CLI present | VERIFIED RESULT `ls node_modules/.bin/lighthouse` |
| axe | `@axe-core/playwright` 4.13.0 | VERIFIED RESULT manifest probe |
| Browser MCP | **None.** `mcp_list(keyword:"browser")` → 0 tools | VERIFIED RESULT |
| Spatial deps | `maplibre-gl` 6.11.2 (installed 6.11.2), `@turf/turf` 7.4.0, `framer-motion` 13.4.6 | VERIFIED RESULT |
| Absent (despite page copy) | `three`, `@react-three/fiber`, `deck.gl`, `leaflet`, `cesium` | VERIFIED RESULT — no 3D path exists except MapLibre's own |
| Question UI | `AskUserQuestion` present and used | VERIFIED RESULT |

Housekeeping defect found: `scripts/discover-instructions.sh` is mode `644`, so `./scripts/…` fails with
`permission denied` (exit 126); `bash scripts/…` works. Not fixed — out of this campaign's scope.

## 2. Live vs local

`curl https://capewise-fd-dev.web.app/` → **200, 8,649 bytes, TTFB 0.20 s**; `<div id="root">` is **empty** in the
initial HTML and "Cape Town" appears only inside `<meta>`. So the deployment is a client-rendered shell: no
landing copy is crawlable or visible without JavaScript. This is SEO-005 / OPT-062, still unowned in code.

Deployed hero text matched the working-tree strings ("Evidence-Led Spatial Intelligence…",
"COCT STATUTORY VALUATION ROLL — GV2025"), so **no version mismatch was observed on the hero**. Coverage of the
remaining six lazy sections on the deployed build was not separately diffed — **UNKNOWN**.

Metadata observed in the deployed `<head>`: `canonical` and `og:url` = `https://capewise.co.za/`;
`og:image` = `https://capewise.co.za/capewise-banner.png`. `capewise-banner.png` **does not exist anywhere in the
repo** (`find`), and `web.app/capewise-banner.png` returns `200` with `content-type: text/html` — the SPA
fallback, not an image. `capewise.co.za` itself fails TLS handshake (cert `CN=10-1.co.za`; see SEO-013/SEO-002,
tasks #33/#70). **Every share preview from this page is therefore broken.**

## 3. File map (working tree)

`/` → `PublicLayout` + `LandingPage`, both **eager** (`src/App.tsx:206-207`, `:68-69`). `PublicLayout` supplies
skip link (`:65-70`), sticky header (`:71-119`), a second mobile `<nav>` (`:121-136`),
`<main id="main-content" tabIndex={-1}>` (`:138-140`), footer (`:142-164`), route focus reset (`:61`).

| Component (`src/components/landing/`) | Bytes | Load | Network | Role |
|---|---|---|---|---|
| `HeroSection.tsx` | 32,184 | **eager** | `/api/proxy` on click | hero shell + HUD + scene gate |
| `LiveMvpGisCard.tsx` | 36,649 | lazy (from Hero) | none | scripted sandbox |
| `TerrainHeroMap.tsx` | 23,857 | lazy (from Hero) | Esri, openfreemap, demotiles | sole WebGL canvas |
| `SpatialStorySection.tsx` / `SpatialStoryMap.tsx` | 12,506 / 8,459 | lazy / nested lazy | none | 320vh scroll story, SVG |
| `CustomerSolutionsSection.tsx` | 17,442 | lazy | none | personas |
| `PricingSection.tsx` | 12,083 | lazy | none | 3 tiers |
| `FeatureCards.tsx` | 9,938 | lazy | none | 6 cards |
| `SpatialWorkflowStrip.tsx` | 9,694 | lazy | none | POC-6 chain |
| `CTASection.tsx` | 8,174 | lazy | none | closing CTA |
| `ReducedMotionFallback.tsx` | 8,688 | eager | none | a11y / no-WebGL hero SVG |
| `LandingMiniMap.tsx` | 7,681 | eager + lazy CSS | none | SVG + real `turf.circle` |
| `LayerToggles.tsx` / `DataSourceChip.tsx` | 5,176 / 1,930 | eager | none | chips, provenance pill |
| `spatial/SpatialPrimitives.tsx` / `SpatialCard.tsx` | 12,922 / 3,031 | eager | none | dividers, badges |
| `heroSceneData.ts` / `heroInspectPoints.ts` / `heroCanvasTypes.ts` | 7,221 / 3,860 / 5,252 | eager | none | synthetic data + types |
| **`HeroCopy.tsx` 6,354 · `SandboxPanel.tsx` 12,420 · `HeroSceneFallback.tsx` 9,963 · `storyMapStyle.ts` 3,627 · `spatial/index.ts`** | ~32 K | — | — | **ORPHANS — no importer** |

Shared-UI blast radius: the landing tree imports exactly two `src/components/ui/` modules — `Button`
(84 importers, 81 of them non-landing: **untouchable**) and `SkeletonBlock` (3 importers, 1 non-landing:
effectively landing-private). Everything else in the tree is landing-private.

Firebase is on the landing critical path: `AuthProvider` → `AuthContext.tsx:66-69` statically imports
`@/lib/firebase` + `firebase/firestore`; runtime confirms it (`[Firebase] Initializing Firestore…`,
`[AuthContext] Purged a legacy forged demo session…`, ServiceWorker registration) — so the landing page cannot
be made auth-free without restructuring the provider tree.

## 4. Baseline evidence (deployed origin, 2026-10-09, headless chromium, no throttling configured)

Probe: `.ai-memory/evidence/2026-10-09-landing-discovery/probe.mjs` (gitignored), screenshots in `shots/`.

| Check | Result |
|---|---|
| axe 4.13.0, tags wcag2a/aa/21aa/22aa + best-practice | **0 violations / 0 nodes**, `eligibleRuleCount: 90`, mobile + desktop. Genuine pass — I first suspected a vacuous scan and disproved it against `docs/performance/artifacts/diagnostics/a11y-root.json`. |
| WebGL | available (`webgl: true`), `maplibregl` container present |
| Hero canvas box | **1440 × 2231 at a 1440 × 900 viewport** — PERF-027 reproduced live on the deployed origin |
| Console errors | **15 × `InvalidStateError: The source image could not be decoded.`** (matches PERF-025 / OPT-055, still unfixed) |
| Failed requests | `server.arcgisonline.com :: net::ERR_ABORTED` (2 mobile, 6 desktop) |
| New, previously unrecorded | MapLibre warning: *"You are using the same source for a hillshade layer and for 3D terrain."* |
| Third-party hosts on load | `tiles.openfreemap.org`, `server.arcgisonline.com`, `demotiles.maplibre.org` (a **demo** host), `fonts.googleapis.com`, `fonts.gstatic.com` |
| Document height | **11,647 px** (~13 screens at 900 px) |
| Headings | exactly one `h1`; 8 `h2`; the workflow strip emits the **same five `h3`s twice** ("1. Buffer … 5. Export") |
| `overflowX` | 0 at 360, 390, 768 and 1440 (`probe3.mjs`, four viewports, no horizontal overflow anywhere) |
| Reduced motion | `invisibleSections: 0` (content not hidden — good) but **5 elements still animate** under `prefers-reduced-motion: reduce` |
| Lazy chunks | ~~all six sections present in DOM after 9 s settle~~ **CORRECTED — that row was a single lucky sample.** `probe4.mjs` measured six widths and found the body is *absent* at t≈9 s at every width where the WebGL hero mounts. See §4e. |

**CTA behaviour, observed by clicking (anonymous context):**

| Link text | Landed | Page headline |
|---|---|---|
| "Planning Observatory" | **`/sign-in`** | "Sign in to CapeWise", password form present |
| "Contact Enterprise Sales" | **`/sources`** | "Spatial Data Catalog" |

27 in-page links: `/app/map` ×12, `/register-tenant` ×4, `/sources` ×3, `/app/deals` ×2, `/app/planning` ×1,
`/sign-in` ×1, `/` ×1, `/app/map?erf=Erf%201029` ×1, `/register-tenant?plan=analyst` ×1,
`/register-tenant?plan=studio` ×1. `/app/deals`, `/app/planning`, `/app/dashboard`, `/app/analytics` are wrapped
in `TenantAuthGuard` → `RequireAuth` (`src/App.tsx:226-228`); only `/app/map` is guest-open (`:223`).
**No `<form>`, `<input>` or `mailto:` exists anywhere in the landing tree** — there is no lead-capture path.

**Probe limitations, stated plainly.** My CTA positive control used wrong accessible names ("Open Live Map"
where the real label is "Explore Live Map"), so 5 of 7 click tests returned *no match* rather than a result.
The two confirmed bounces remain trustworthy because "Contact Enterprise Sales" proved the probe *can* detect a
successful SPA navigation to a different route — a bounce is therefore page behaviour, not a probe artifact.
The claim that the hero HUD is inert on the mobile fallback scene is **NOT settled**: I clicked a waypoint chip
("ZONING COVERAGE SR1"), which did change the DOM (107 → 109 canvas/svg nodes, `aria-pressed="false"` at click
time). Layer/mode buttons specifically were not exercised.

**Performance baseline: no usable fresh number.** The 2026-10-09 `baseline-v2` run (`docs/performance/artifacts/lighthouse-baseline-v2.json`)
recorded `/` mobile `perf 0.36` with `landed: "blank"` and `bounced: true`, and `/` desktop with **all metrics
null** (rejected). Per the campaign's own landed-URL and per-metric validity rules neither row is a baseline.
The last recorded landing baseline remains [`05-PAGE-AUDIT.md`](../../performance/05-PAGE-AUDIT.md) §Lighthouse:
**LCP 4,019 ms mobile / 1,831 ms desktop**, TTFB subpart 539 vs 183 ("network is not the problem"),
LCP render-delay 986 vs 1,346 ("paint waits on JS"). **No field/CrUX data exists at all** — every figure here is
lab, and headless software WebGL is not representative of a real phone GPU.

## 4b. Second probe — is the sole public destination actually good? (2026-10-09, later run)

Concept 2 makes `/app/map` the single conversion goal, so that surface had to be verified before recommending
it. Probe: `.ai-memory/evidence/2026-10-09-landing-discovery/probe2.mjs` → `guest-map-report.txt` + `shots2/`.
Anonymous context, no storage state, deployed origin, headless chromium, 12 s settle.

**Positive control passed:** `/sign-in` reported `passwordField: true`, `h1: "Sign in to CapeWise"`. The probe can
detect an auth wall, so every "no wall observed" result below is meaningful.

| Route | Landed | Map rendered | Auth/tenant wall | Visible interactive targets | Notes |
|---|---|---|---|---|---|
| `/app/map` @1440×900 | `/app/map` | **yes** — `maplibre: true`, canvas 1121×804, non-empty | **none** (`passwordField:false`, `signInCopy:false`, `tenantPrompt:false`, `spinner:false`) | 44 | h1 "CapeWise Interactive Spatial Intelligence Map"; panels "LAYERS & CADASTRE", "PROPERTY INTELLIGENCE", "UNIVERSAL GIS LOOKUP"; control "Find my location" |
| `/app/map?erf=Erf%201029` | same URL | yes, identical | none | 44 | **byte-identical to plain `/app/map`** (`textLen` 2212 both) — runtime proof the param is inert |
| `/app/map` @360×640 | `/app/map` | yes, canvas 360×552 | none | 25 | `overflowX: 0`; attribution live: "© Esri, Maxar, Earthstar Geographics"; "Buffer Tools" present |
| `/sources` @1440 | `/sources` | n/a | none | 4 | load 4,085 ms; **`spinner: true` still set after 12 s settle** — needs a look |
| `/register-tenant?plan=analyst` | same URL | n/a | **soft wall** | 4 | h1 `null`; copy: "Please create an account or sign in to establish your organization's spatial workspace." |
| `/app/planning` @1440 | **`/sign-in`** | n/a | **hard wall** | 4 | "Sign in to CapeWise" |
| `/app/deals` @1440 | **`/sign-in`** | n/a | **hard wall** | 4 | "Sign in to CapeWise" |

**Conclusion — LPD-001's destination is sound.** The guest map is a real, populated workspace with a live
MapLibre canvas, a geodesic buffer tool and correct Esri/Maxar attribution, at both desktop and 360 px, with no
login or tenant gate. Driving the landing page's primary action there is justified rather than hopeful. This
closes the largest risk I raised at gate A.

**Two new findings from this run:**

- **P1 — the signup funnel is a pre-auth interstitial, not a form.** `/register-tenant` renders no `h1` and asks
  the visitor to "create an account or sign in" before any registration UI appears, and it ignores `?plan=`.
  Every "Get Started" and pricing CTA therefore lands on a gate, not on a task. Journey: highest-intent
  anonymous visitor. Root cause: `RegisterTenantPage` is gated behind account existence. Verify: anonymous
  click-through, assert a submittable form is present.
- **P2 — `/sources` still shows a spinner 12 s after load** while its 9,307 characters of copy are already
  rendered. Either a skeleton never resolves or a request is still pending. Verify: network trace on `/sources`.
- **Copy-ledger addition:** `/sources` advertises "We operate on a model of **absolute data transparency**.
  Every parcel boundary, zoning declaration, and spat…". Same overclaim class as the landing's "100% auditable
  provenance" and equally contradicted by `IMPLEMENTATION_VERIFICATION_MATRIX.md` GIS-001. It is outside the
  landing tree, so it is recorded here rather than silently folded into Batch 0.

## 4c. The destination contradicts the policy (2026-10-09, screenshot inspection)

Reading `shots2/GUEST-MAP-app-map.png` overturned the comfortable part of §4b. The route works, but **what an
anonymous visitor meets first on `/app/map` is not the map** — it is a full-screen onboarding modal
(`src/components/ui/OnboardingFlow.tsx:90`) that occludes the canvas, and it advertises precisely the claim
class LPD-002 removes from the landing page:

| Modal claim | Location | Problem |
|---|---|---|
| "850K+" / "CoCT Parcels" | `OnboardingFlow.tsx:197` | an unmeasured parcel count presented as fact |
| "2023 GV" / "Valuation Roll" | `OnboardingFlow.tsx` (stats block) | **contradicts the landing page's "GV2025"** — two valuation years in one product |
| "100%" / "Spatial Accuracy" | `OnboardingFlow.tsx:206` | a numeric accuracy guarantee with no measurement; `IMPLEMENTATION_VERIFICATION_MATRIX.md:29` GIS-001 reproduces a ~0.99° error |
| "VERSION 3.4 • COCT OPEN DATA CONNECTED" | modal header | asserts a connection status, not a capability |
| "statutory valuation rolls … real-time GIS buffer tools" | modal body | same "statutory"/"real-time" wording struck from the landing ledger |

The valuation-year split is not confined to the modal: `src/utils/capeTownMunicipalSearch.ts:293` labels its
data `'2023 GV Roll'` while `src/components/map/CadastreDataTableModal.tsx:689,917,946` and the landing page
label theirs "GV2025 Roll". **Two different general-valuation years are asserted as current inside one product.**
That is a data-currency defect, not a copy defect, and it needs an owner who knows which roll is actually loaded.

**Consequence for the plan.** LPD-001 (drive visitors to the map) and LPD-002 (remove unsubstantiated claims)
are in direct conflict: cleaning the landing page while its single destination opens with "100% Spatial
Accuracy" and "850K+" moves the problem rather than fixing it, and a visitor who compares the two finds the
landing page now understates what the app still promises. The 44 "interactive targets" counted in §4b were also
mostly *behind* this modal, so §4b's headline is qualified: the route renders and is unguarded, but the
first-run experience is a dialog, not a map.

**This is outside the stated landing scope** (`src/components/ui/OnboardingFlow.tsx` is a shared surface, not
`src/components/landing/`), so it is raised as **LPD-008** for a scope decision rather than folded in silently.

## 4d. Baseline moved under this campaign (2026-10-09 17:48)

While gate A was pending, a concurrent agent committed **`17d9d11`** on a new branch
**`feat/landing-truthful-redesign`** (author `Gemini CLI Agent`), touching exactly three files:
`HeroSection.tsx`, `TerrainHeroMap.tsx`, `heroInspectPoints.ts` (69 insertions / 73 deletions). The landing
tree is now clean and **several of my ledger rows and performance findings are already fixed**. Verified by
re-running my own acceptance greps against the current tree, not by trusting the commit message.

**Done by `17d9d11` — do not repeat:**

| Item | Was | Now |
|---|---|---|
| PERF-025 / OPT-055 decode errors | 15 × `InvalidStateError` on deployed origin; root cause only "named" | Root cause **explained better than my report did**: the raster-dem source's `tiles:` array pointed at a TileJSON document, so JSON was decoded as an image. Source + dependent hillshade + `setTerrain` removed. Commit claims 0 errors on local preview at 1440/768 — **NOT independently verified by me** |
| Attribution | `attributionControl: false` hid Esri + OSM credits | `AttributionControl` enabled; OpenFreeMap buildings source states provenance |
| Hardcoded rate factors | `heroInspectPoints.ts:79` `0.0063/0.0126` (AGENTS.md §5 breach) | **Gone** — `grep -rn "0\.0063\|0\.0126" src/components/landing/` now returns only a comment in the orphan `HeroCopy.tsx:51` |
| Hero badges | "COCT STATUTORY VALUATION ROLL — GV2025", "MPBL … OBSERVATORY", MapLibre version | Removed; `HeroSection.tsx:327` now reads "Advisory analysis · not a statutory determination" (a correct disclaimer — keep) |
| Zoning fixture codes | fills keyed on codes that never existed | Match real fixture codes (MU/GB1/GR1/SR2/GN1), so zoning actually renders |
| `INITIAL_CAMERA.pitch` | implicit | Explicit 60, matching MapLibre's own clamp |

**Still remaining — the truth pass is roughly 20% complete, hero-only.** Re-run grep, user-visible strings
excluded-comment/SVG noise removed:

- `HeroSection.tsx:351` subtitle still "…**statutory** zoning constraints"; `:575` h2 still "Test **Real-Time** Spatial Computation".
- `CustomerSolutionsSection.tsx` — `:126` badge "Statutory GV2025"; `:130` "…**real** comparable sales"; `:132` "**Statutory** sliding-tier rate calculator"; `:146` "coctFY2025() **Statutory** Engine"; `:154` badge "SHA-256 **Verified**"; `:158` + `:165` "**100%** auditable provenance" / `statMetric: "100%"`; `:237` "…**statutory** municipal rates".
- `FeatureCards.tsx` — `:85` "**ArcGIS Pro** Spatial Geoprocessing"; `:102` "Direct **live** proxying across City of Cape Town **statutory** registries"; `:117` "**Statutory** Valuation Roll (GV2025)"; `:119` badge "**Statutory** Rates"; `:133` + `:190` "**Salesforce**-Grade / **Salesforce** Acquisition CRM"; `:166` "**100%** auditable provenance chain".
- `PricingSection.tsx` — `:80` "Unlimited **Statutory** Valuation lookups (GV2025)"; `:86`/`:106` "Start … **Free Trial**"; `:123` "Custom **SSO (SAML / Okta)**"; `:124` "**99.9% SLA**"; `:150` "…**verified** … **statutory**"; `:290` GeoBadge "GV2025 **Statutory** Roll"; `:291` GeoBadge "EPSG:4326 **Verified**".
- `CTASection.tsx` — `:128` "CoCT **Statutory** Roll — GV2025"; `:137` "**Live Data**".
- `SpatialWorkflowStrip.tsx:110` "…canonical coctFY2025() **statutory** rate tiers".
- `index.html:7,19,26` — description / og:description / twitter:description all still assert "**statutory** municipal property valuation intelligence".
- Not yet checked this pass: `LiveMvpGisCard.tsx` "Live MVP Engine"/fabricated buffer area; `Landing.tsx` divider labels; the `?plan=`/`?erf=` dead params; the 5 animating-under-`reduce` elements.

**Governance consequence.** `17d9d11` implements part of this campaign's Batch 0 without gate A approval, on a
branch carrying the campaign's identity. The work is good and is kept. But it means **two agents are now
authoring the same product surface on two branches**, and my discovery line citations pre-date the commit.
Ownership must be settled before any further landing edit — see LPD-010.

## 4e. The page body does not exist for the first 20–43 seconds (P0, `probe4.mjs` + `probe5.mjs`)

I found this by accident while checking a responsive anomaly and it is the most consequential technical finding
of the discovery. Deployed origin, headless chromium (Playwright 1.63, software GL), 2026-10-09, **no throttling
configured**, zero interaction in the second probe.

`probe4.mjs` counted `<section>` elements before and after a full scroll at six widths:

| Width | WebGL hero canvas | sections in DOM at t≈9 s | scrollHeight at t≈9 s | after scrolling |
|---|---|---|---|---|
| 360 | no (0) | **7** | 14,820 | 7 (grew to 16,079) |
| 767 | no (0) | **7** | 12,710 | 7 |
| 768 | **yes (1)** | **1** | **2,894** | 1 — the scroll did *not* help |
| 769 | **yes (1)** | **1** | 2,894 | 7 (14,913) |
| 1024 | **yes (1)** | **1** | 2,464 | 7 (11,957) |
| 1440 | **yes (1)** | **1** | 2,465 | 7 (11,647) |

The break is exactly `HeroSection.tsx:135` — `window.matchMedia("(max-width: 767px)").matches` returns
`"fallback"`, so below 768 the non-WebGL `HeroSceneFallback` renders and the body appears; at ≥768 the
`TerrainHeroMap` mounts and the six `React.lazy` sections in `pages/Landing.tsx:88` (`Suspense
fallback={null}`) are still absent seconds later. `svgCount` 29 vs 118 and `textLen` 2,448 vs ~10,000 confirm
the content is genuinely not there, not hidden: `hiddenSections: 0`, `zeroHeightSections: []`, `overflowX: 0`
at all four widths in `probe3.mjs`.

**My first reading of this table was wrong and is retracted.** I wrote that scrolling "flushed" the body at
769/1024/1440. `probe5.mjs` removed the interaction variable entirely — it polled every 2 s for up to 60 s and
never touched the page:

| Case (1440×900 unless noted) | canvas | body (7 sections) appears |
|---|---|---|
| `reducedMotion: no-preference` | 1 | **43,100 ms** (1 section held from 2,300 → 40,000 ms) |
| `reducedMotion: reduce` — **positive control** | 0 | **2,000 ms** |
| 768×1024 `no-preference` | 1 | **19,600 ms** (1 section from 4,400 → 16,900 ms) |
| 768×1024 `reduce` | 0 | **2,000 ms** |

So it is **neither** "slow but fine" **nor** scroll-gated: the body resolves on its own after 19.6–43.1 s of
starvation, and the scroll in `probe4` merely happened to land near the same moment. The control is the clean
result: the *same page at the same width* with the map suppressed by
`HeroSection.tsx:134` (`prefers-reduced-motion: reduce` → `decideScene()` = `"fallback"`) renders the full body
in 2 s. **Mounting the WebGL hero starves the rest of the landing page.** Root cause between network contention
(MapLibre issues hundreds of tile requests — 394 to `server.arcgisonline.com` in one recorded run) and
main-thread starvation is being separated by `probe6.mjs` (chunk request/finish timings); the fix direction does
not depend on which it is, the acceptance criterion does.

**Corroboration from an older campaign, retroactively explained:** performance task #18 records the 2026-10-09
`baseline-v2` Lighthouse run where `/` mobile scored `perf 0.36` with `landed: "blank"` and `bounced: true`, and
`/` desktop returned all-null metrics. I treated those rows as harness noise and voided them. This finding says
they were probably **real**: the harness measured a page that legitimately had only the hero in the DOM. That is
a second, independent instrument seeing the same thing, and it means the voided rows are evidence *for* this
defect, not against the harness.

**Direct consequence for the approved design.** LPD-003 (static 2D hero, interactivity behind an explicit opt-in)
removes the cause rather than mitigating it, and `probe5`'s `reduce` control is a measurable proxy for the
target: **body complete at ~2 s with no canvas.** Batch 1's acceptance criterion is therefore numeric, not
aesthetic — see LPD-011.

### Mechanism probe (`probe6.mjs`) — and the honest limit of what it proved

At 1440×900, same origin, one variable (the canvas):

| Case | body complete | first tile-ish request | same-origin JS chunks seen | section chunk completion |
|---|---|---|---|---|
| `no-preference` (canvas) | **28,592 ms** | 1,739 ms | 26 | none of the first 12 by finish time; the shared chunks (`rolldown-runtime`, `vendor-react`, `vendor-ui`, `AuthContext`, `maplibreConfig`) all finished by 770 ms |
| `reduce` (no canvas) | **1,746 ms** | none | 23 | `CustomerSolutionsSection-*.js` finished at **1,038 ms** |

So nothing failed: every chunk did eventually load, and no page error was recorded in any run. What the
probe does **not** settle is which of two mechanisms is responsible, because I recorded `requestfinished`
and not request *start* — I cannot yet distinguish "requested at 0 s, starved by ~400 tile requests" from
"requested late because the main thread was busy". **That is a gap in my instrument, not a finding.** It does
not change the fix (the map is off the critical path either way) but it does mean I cannot claim a network-
versus-thread conclusion. Recorded as open in §11.

The one thing that is now FACT regardless of mechanism: **the static scene already exists and is wired**
(`HeroSection.tsx:291` renders `ReducedMotionFallback`, imported at `:106`), and it fetches zero map tiles.
LPD-003 is therefore a change of *default*, not new UI construction.

## 5. Product Truth Register

| Capability / claim | Status | Evidence | User-visible limitation | Landing-page decision | Conf. |
|---|---|---|---|---|---|
| Public map with real CoCT layers, guest access | **Verified live** | `App.tsx:223`; `/app/map` unwrapped | none observed | Make this the primary CTA destination | High |
| Geodesic buffer analysis (Turf, EPSG:4326, steps 64) | **Verified live** | `map/BufferAnalysisTool.tsx:96`, `landing/LandingMiniMap.tsx:88` | works on public map | Keep as the demonstrable proof point | High |
| Live CoCT ArcGIS catalog probe (count + latency) | **Verified live** | `HeroSection.tsx:633-642`, opt-in click | opt-in only, not automatic | Keep; this is the only genuinely live element | High |
| Data catalogue `/sources` | **Verified live** | `App.tsx:213-214`, deployed `/sources` renders "Spatial Data Catalog" | none | Keep as secondary destination | High |
| "Statutory Valuation Roll (GV2025)" lookup | **Unverified / contradicted** | `cctOpenDataClient.ts:59-61` "FeatureServer has no valuation fields"; `:841` deliberately no fallback → UI shows "Valuation data not in public register" | no roll ingestion exists | Strike "roll" and "lookup"; describe as a rate model | High |
| FY2025 rate factors as *statutory* | **Unverified** | hardcoded `heroInspectPoints.ts:79` (0.0063/0.0126); `CURRENT_STATE_AUDIT.md:38` "Current statutory rates UNKNOWN" | repo tables ≠ enacted tariffs | Remove figures; delegate to `coctFY2025()` and label "modelled" | High |
| `coctFY2025()` tier/rebate engine | **Implemented with limitations** | `SpatialComputationService.ts:929`, rebate `:134-234`; called by `LiveMvpGisCard.tsx:170` | real arithmetic on fixture inputs | Say "model", never "statutory result" | High |
| Divergent legacy rate formula (VAL-001) | **Known defect** | `AUDIT:38` literals in `siteAssemblyService.ts:165`, `RatesScorecard.tsx:132`, `CadastreDataTableModal.tsx:363` | same address can yield two answers | Do not promise accuracy | High |
| "Live MVP Engine" / "live cadastre" / "real-time" sandbox | **Deprecated (as a claim) — it is a UI mock** | `LiveMvpGisCard.tsx:94-136` three hardcoded fixtures; buffer area `return 785398 + current.extentSqm * 2` (`:190-195`) | no live query happens | Relabel "sample data", or delete the section | High |
| MPBL / C3 "live service-request hotspot layer" | **Unverified — fabricated** | `ServiceHotspotService.ts:58-133` discards fetched features, returns 4 hardcoded clusters; `suburb` arg unused | asserts a live observatory | Remove or mark illustrative | High |
| Planning dataset "CoCT open data" labels | **Partial — fixtures** | `DatasetAdapterService.ts:258` "Provide robust CoCT fixtures" | labels imply live source | Re-label | High |
| "Real comparable sales, historical deed transactions" | **Unverified** | `valuation/ComparableSalesPanel.tsx:247` "Demo"; `ValuationExplainPanel.tsx:94` "Deterministic demo comparables" | code itself says demo | Rewrite | High |
| "100% auditable provenance", "legal-grade", "SHA-256 sealed PDFs" | **Implemented with limitations** | `MATRIX:36` REP-001 PARTIAL — hashes JSON/in-process Map, not PDF bytes | a hash proves bytes, not source truth | Drop "100%" and "legal-grade"; say "content fingerprint" | High |
| "EPSG:4326 Verified" badge | **Contradicted** | `MATRIX:29` GIS-001 Lo19→WGS84 counterexample, lon 19.4946571 vs expected 18.5053429 (~0.99°) | ~1° error case reproduced | Remove "Verified" | High |
| Lo19/Lo27 reprojection | **Partial** | `utils/coordinateTransformService.ts`, `hooks/useLoCoords.ts`; GIS-001/002 PARTIAL | known failure case | Label beta | Med |
| Zoning bulk/density/setback/height/parking | **Partial** | `DevelopmentRightsService.ts`, `utils/zoningLookup.ts`, `RezoningWizard.tsx`; `MATRIX:34` GIS-005 "defaults found" | "instant zoning compliance" overstates | Soften to "surface constraints where data exists" | Med |
| Pricing R1,450 / R4,850, "14-Day Free Trial" | **Planned, not approved** | `COMMERCIAL_MODEL.md:14` prices are "hypotheses … not configured plan prices"; `PRODUCT.md:33` MISSING/PROPOSED; no stripe/payfast/paystack/invoice in `src/`, `server.ts`, `functions/src`; `RegisterTenantPage` never reads `?plan=` | sells an unconfigured product | Remove, or mark explicitly indicative | High |
| "99.9% SLA", "Custom SSO (SAML/Okta)", "Dedicated Private Firestore DB Partition" | **Proposed — forbidden to promise** | `PRODUCT.md:36` "PROPOSED — Not ready to promise" + non-goal "speculative enterprise SLA promises"; SAML/Okta appears only in `PricingSection.tsx` | named as commitments | Delete | High |
| "Join leading property developers… using CapeWise" | **Unverified — no evidence of any customer** | `CTASection.tsx:115-117`; no testimonial/logo data anywhere | fabricated adoption | Delete | High |
| "ArcGIS Pro Spatial Geoprocessing" | **Unverified — no such integration** | only Esri REST/FeatureServer clients exist | names a third-party desktop product | Rename to what it is (Turf geodesic) | High |
| "Open Geospatial Hub & Earth Engine", "live Sentinel-2 proxying" | **Partial** | `agent-core/tools/stacSentinelNdvi.ts`; "Earth Engine" appears only in `EarthEngineStatusBanner.tsx` | Google product name, STAC implementation | Rename; mark beta | Med |
| "Salesforce-Grade" pipeline | **Implemented with limitations** | `pages/app/DealsPage.tsx:16,143` behind auth (`App.tsx:268`) | auth-walled, and a competitor trademark | "Kanban acquisition pipeline — on the paid workspace" | High |
| GeoPandas / Jupyter generation | **Implemented with limitations** | `AnalyticsPage.tsx:453,716,754` behind `RequireAuth`+`TenantAuthGuard` | not reachable anonymously | Qualify "on the paid workspace" | High |
| POC 6 deterministic agent chain | **Implemented with limitations** | `AGENTS.md` §13, 15 registry tools, `MAX_STEPS=8` | internal demo, not a shipping product | Remove from public divider labels | Med |
| MapLibre version badge "6.6" | **Deprecated (wrong)** | `package.json:97` declares `^6.11.2`; installed 6.11.2 | stale magic string | Remove version from UI | High |
| Canonical + og:image host | **Broken** | §2 above | no working share preview | Owner decision (#70), not app code | High |
| Crawlable content without JS | **Absent** | §2 above | zero indexable landing copy | Needs prerender (OPT-062, #69) | High |

### 5.1 Reconciliation against the working tree, 2026-10-11 (read this before acting on any row above)

The table above was written on 2026-10-09. Batches 2–9 landed since, so every row whose *Landing-page decision*
prescribed a change was re-checked against the source with `grep -rnF` over `src/components/landing` +
`src/pages/Landing.tsx`. **All thirteen landing-scope prescriptions are now satisfied.** The table is kept
un-edited as the dated baseline; this is the current state.

| Row | Prescribed action | Status now | Evidence (2026-10-11) |
|---|---|---|---|
| Statutory Valuation Roll lookup | strike "roll"/"lookup" | **done in landing** | `Statutory Valuation Roll` → 1 file, `src/components/map/ContextualSpatialActionBar.tsx` (authenticated map surface, not landing) |
| FY2025 factors presented as statutory | remove figures, delegate | **done in landing** | `0.0063`/`0.0126` in landing = 1 hit, `HeroCopy.tsx:53`, which is the *prohibition* ("hardcoding … outside SpatialComputationService"); the `heroInspectPoints.ts:79` literals are gone |
| "Live MVP Engine" / "live cadastre" / "real-time" sandbox | relabel or delete | **done** | `Live MVP Engine` → 0 hits; `live cadastre` survives only inside the disclaimer `Cape Town fixtures · no live cadastre feed` (`LiveMvpGisCard.tsx:238`) |
| "100% auditable" / "legal-grade" / "SHA-256 sealed PDFs" | drop the first two, reword the third | **done in landing** | `100% auditable` → 0 hits; landing `legal-grade` = 2 hits, both prohibitions (`HeroCopy.tsx:55`, `SpatialWorkflowStrip.tsx:54`); `SHA-256 sealed` remains only in `report/ReportPreflightModal.tsx`, `agent/AgentExecutionDrawer.tsx`, `pages/app/DealsPage.tsx` |
| "EPSG:4326 Verified" badge | remove "Verified" | **done** | `EPSG:4326 Verified` → 0 hits; `CTASection.tsx` now renders `GeoBadge label="EPSG:4326 · WGS84"` (seen directly, §A21) |
| "Join leading property developers…" | delete | **done** | `Join leading` → 0 hits |
| "ArcGIS Pro Spatial Geoprocessing" | rename to what it is | **done in landing** | the only landing hit is the header *prohibition* `FeatureCards.tsx:40`, not rendered copy — the card H2 and titles carry no third-party product name. Repo-wide residue is 11 hits in 7 files, all authenticated surface or test: `map/ArcGisSpatialGeoprocessingHUD.tsx` ×4 (incl. the visible heading `:532` and aria-label `:521`), `map/DrawToolbar.tsx:236`, `map/selection/SelectionToolbar.tsx:5`, `hooks/useSpatialSelection.ts:5`, `pages/app/MapPage.tsx:10,1438`, `e2e-verification/verification.spec.ts:570` |
| "Open Geospatial Hub & Earth Engine" | rename, mark beta | **done in landing** | landing renders `FeatureCards.tsx:153` "Open Data Hub & Sentinel-2 NDVI (beta)" plus the `:154` disclosure "…Google Earth Engine support is scaffolded server-side and reports unavailable until a service account is configured" — name retained, qualified, beta-tagged. Elsewhere `Earth Engine` → 17 files (`server.ts`, `services/geospatialProviders/`, `contexts/`, `hooks/`, `registry/`, `sources/`, `types/`, `components/map/`, `pages/app/`) and `Open Geospatial Hub` → 1 hit, `map/OpenDataPortalExplorerModal.tsx:412` |
| "Salesforce-Grade" pipeline | requalify | **done in landing** | 1 hit, `pages/app/DealsPage.tsx` — behind auth, outside this remit |
| Pricing R1,450 / R4,850 / "14-Day Free Trial" | remove or mark indicative | **done** | `R1,450`, `R4,850`, `14-Day`, `Free Trial` → all 0 hits in landing |
| "99.9% SLA" / "Custom SSO (SAML/Okta)" / "Dedicated Private Firestore DB Partition" | delete | **done** | `99.9%`, `SLA`, `SAML`, `Okta` → 0 hits; `SSO` remains only in the negation "SSO, dedicated data partitions and service-level terms are outside this release" (`PricingSection.tsx:135`) |
| MapLibre version badge "6.6" | remove version from UI | **done** | `6.6` in landing → 0; the repo-wide hit is `src/data/wcg_provincial_cadastre_seed.json`, a data value, not a badge |
| CoCT fixtures labelled as live source; MPBL hotspot layer; comparable sales; zoning breadth; Lo19/Lo27 | soften / mark illustrative | **done in landing** for the surfaces this campaign owned | §6.1 (2026-10-10) plus §A14, §A17, §A18, §A20 — the floodline, fingerprint, valuation-layer, diagram-comparison and hotspot-count claims are all reworded in source |
| Guest map reachable via the primary CTA; `/sources` catalogue | source-level evidence only (`App.tsx:223`, `:213-214`) | **now measured on the deployed origin** | §A34: Enter on "Live Map" → `/app/map`, `redirectedToAuth: false`, `errors: []`. §A35: all six landing destinations return 200; `/app/map` mounts a real MapLibre canvas (`mapMounted: 1`) plus search / `EPSG:4326` / Geo-Sync controls for a session-less visitor; `/sources` renders "Spatial Data Catalog". **LPD-001 Verified live.** §A36: focus visible at 40/40 tab stops, by style diff and by pixel diff |
| Tenant-registration entry `/register-tenant` (reached by the header's "Get Started") | *not previously in this register* | **new row — Implemented with limitations** | §A35: 200 OK, but for a logged-out visitor it renders with **no `h1`** (`{h1:0, h2:1}`), 443 chars of body, and its two actions are anchors rather than buttons (`buttons: []`), over the copy "Please create an account or sign in to establish your organization's spatial workspace." Filed, **not edited** — outside the 24-file landing tree |

**Still open, and not this campaign's to close.** Rows 321–324 (`Verified live` capabilities) need no action.
`Canonical + og:image host` and `Crawlable content without JS` remain the owner's (WP0 was explicitly parked;
OPT-062 / #69 need a prerender decision). Every non-landing hit above belongs to `src/components/map/`,
`src/pages/app/`, `src/components/report/`, `src/components/agent/` — authenticated surfaces outside the granted
tree, so they are recorded here as filed, not ignored.

**One method note, because it nearly produced a false report.** A case-insensitive `grep -rl` over `src` made
`legal-grade`, `live cadastre`, `SSO` and `ArcGIS Pro` look like four surviving violations. Reading each match with
context showed three of them are **negations or prohibitions** — the correct fixed wording — and the fourth is
not landing copy at all: `ArcGIS Pro` names the product on the *authenticated* map surface
(`map/DrawToolbar.tsx:236`, `map/ArcGisSpatialGeoprocessingHUD.tsx:532`), outside this remit but a genuine finding
for whoever owns `map/`. A string match is not a claim; the sentence and the surface around it are. Also note the
register's own `Evidence` cells carry `file:line` pairs that have since moved; cite symbols and quoted strings, as
§A16/A18 do.

**Correction, same day — this note then caught its author.** The first version of the two product-name rows above
asserted "`ArcGIS Pro` → 6 files, all under `src/components/map/`" and "both strings now appear only in
`src/components/map/`". Both were false, and the cause was the very trap just described: plain `ArcGIS Pro` matches
inside `ArcGIS Proxy` (`server.ts:28`), which threw off the file tally, and I reported a list I had read from a
truncated first screen rather than a counted result. Re-derived with `ArcGIS Pro[^x]` (11 hits / 7 files) and a
`files_with_matches` count for `Earth Engine` (17 files). Neither residue is in landing copy, so the rows'
**done in landing** verdict stands — but the evidence cells are what a reader acts on, and they were wrong. A
grep's *shape* is part of its evidence; so is reading it to the end.

## 6. Copy and Claim Ledger — items requiring change

### 6.1 Reconciliation, 2026-10-10 (read this before acting on any row below)

This ledger is a **baseline snapshot** taken at discovery time, before Batches 3–6 landed. Its rows were
written as imperatives ("rename", "delete", "remove"), so read alone it drives duplicate work. Re-grepped
every forbidden string against the current working tree, scoped to `src/components/landing/`,
`src/pages/Landing.tsx`, `index.html` and `src/layouts/PublicLayout.tsx`:

- **No row below still describes live copy.** The rows are preserved verbatim as the baseline record
  (AGENTS.md §19.14 duty 7 — never rewrite a measurement without its original evidence).
- Remaining grep matches are of two kinds, neither actionable: text inside a `FILE:` header quoting the
  string it records as removed, and the truthful replacements themselves (e.g. `HeroSection.tsx`
  "Advisory analysis · not a statutory determination", `PricingSection.tsx` "Multi-seat billing and
  enterprise provisioning are not sold online yet", `CustomerSolutionsSection.tsx` "…demo data until a
  licensed feed is connected").
- **Two same-class defects the ledger did not list, found and fixed 2026-10-10:**
  `LayerToggles.tsx` AI AGENT NOTES cited the token contract to `AGENTS.md Sec.9`; §9 is "Engineering
  Baselines" and the contract is §7. `DataSourceChip.tsx` PURPOSE described the labelled layers as a
  "statutory origin" — CoCT open data and a FeatureServer endpoint are a *source*, not a statutory
  determination (§14 advisory-only). Both were header-comment claims; the pill's rendered text was
  already correct and neither fix changed rendered output.
- **Rows #39 and #40 closed without a code edit.** `maplibreConfig.ts` names the six verified importers and
  states `SpatialStoryMap` is deliberately not one. `HeroSection`'s "Mount HeroCopy" header claim went from
  stale-true-to-wrong back to accurate: the import is at `HeroSection.tsx:117` and the mount at `:336`,
  because WP5 adopted `HeroCopy`.
- **Limitation:** a source grep proves absence from the build input, not from the deployed bundle. The
  published origin ~~still serves the pre-campaign build, so every row above is still true **of the live
  site** until something is deployed~~ — **SUPERSEDED by §A30 (2026-10-11): the origin now serves a campaign
  build (`last-modified: Sun, 11 Oct 2026 09:48:39 GMT`, carrying batch 12's copy). So the §4/§6 baseline rows
  above are true *of the build they measured* and no longer describe what a visitor sees. Any claim that
  depends on "the live site still has the old behaviour" must be re-measured, not inherited.**

Substantiated and left alone: "SHA-256 sealed" (real `crypto.subtle`), "Turf.js offline", "Zero-token offline
Python & Jupyter generation" (qualify: paid workspace), the H1, and the subtitle's method nouns. Everything
below is unsubstantiated or contradicted **as at discovery time**.

| Current string | Location | Truthful replacement |
|---|---|---|
| "City of Cape Town **statutory valuation**, zoning DMS 2015, and spatial buffer analysis" | `index.html:7`, `pages/Landing.tsx:79` | "Municipal **rates modelling**, DMS 2015 zoning layers, and geodesic buffer analysis" |
| "**Enterprise** WebGIS and **statutory** municipal property valuation intelligence" | `index.html:19,26` | "WebGIS for property due-diligence workflows in Cape Town" |
| "COCT STATUTORY VALUATION ROLL — GV2025" | `HeroSection.tsx:323` | "CoCT open-data layers · FY2025 rate model" |
| "MPBL PLANNING & C3 OBSERVATORY" (pulsing) | `HeroSection.tsx:327` | "Planning Observatory (preview)" or drop the pulse |
| "res. 0.0063 / comm. 0.0126 rate-in-the-rand applied per band" | `heroInspectPoints.ts:79` | delete figures; "band-based rate model — see method" |
| "live service-request hotspot layer" | `heroInspectPoints.ts:94` | "illustrative service-request clustering" |
| "Statutory baseline from City of Cape Town GV2025 & MPBL Observatory" | `HeroSection.tsx:458` | "Model baseline; tariffs require Council confirmation" |
| "Test **real** municipal statutory rates … in real-time" | `LiveMvpGisCard.tsx:215` | "Try the rates model on **sample** properties" |
| "Live MVP Engine" / "City of Cape Town Spatial Cadastre" | `LiveMvpGisCard.tsx:209-211` | "Sandbox · fixture data" |
| "directly on the live cadastre" | `HeroSection.tsx:590` | "on sample parcels" |
| "instant zoning compliance" | `CustomerSolutionsSection.tsx:100` | "surface zoning constraints early" |
| "in seconds" (development envelopes) | `CustomerSolutionsSection.tsx:102` | drop the speed claim |
| "real comparable sales, historical deed transactions" | `CustomerSolutionsSection.tsx:130` | "demo comparables until a sales feed is licensed" |
| "Ensure 100% auditable provenance … Surveyor-General source extracts" | `CustomerSolutionsSection.tsx:158` | "Trace each result to its source where one exists" |
| "Cryptographically sealed PDF due diligence reports" | `CustomerSolutionsSection.tsx:161` | "SHA-256 content fingerprints (integrity only)" |
| "ArcGIS Pro Mapping Meets Salesforce Acquisition CRM." | `FeatureCards.tsx:189-191` | name the actual capabilities |
| "ArcGIS Pro Spatial Geoprocessing" | `FeatureCards.tsx:85` | "Geodesic geoprocessing with Turf.js" |
| "Open Geospatial Hub & Earth Engine" / "Direct live proxying across … Sentinel-2" | `FeatureCards.tsx:101-102` | "Open-data explorer with STAC/Sentinel-2 NDVI (beta)" |
| "Statutory Valuation Roll (GV2025)" + "R300,000 statutory rebates" | `FeatureCards.tsx:117-118` | "FY2025 rate model with residential exemption" |
| "Salesforce-Grade" | `FeatureCards.tsx:133,190` | "Kanban acquisition pipeline" |
| "100% auditable provenance chain" | `FeatureCards.tsx:166` | as above |
| "R 1450 / R 4850", "Save 20%", "Billed annually", "14-Day Free Trial" ×3 | `PricingSection.tsx:74-75,86,92-94,106,184,237,243`; `CTASection.tsx:171` | remove, or "indicative — subscription not yet live" |
| "Unlimited Statutory Valuation lookups" | `PricingSection.tsx:80` | "Unlimited rates-model runs" |
| "99.9% SLA & Dedicated Account Engineer" | `PricingSection.tsx:124` | "Custom terms — by agreement" |
| "Custom SSO (SAML / Okta) & Audit Logging" | `PricingSection.tsx:123` | "SSO and audit logging — planned" |
| "Dedicated Private Firestore DB Partition" | `PricingSection.tsx:120` | "Isolated tenancy (row-level)" |
| "Full access to verified City of Cape Town cadastre, statutory rates models" | `PricingSection.tsx:150` | "Access to CoCT open-data layers and a rates model" |
| "GV2025 Statutory Roll" / "EPSG:4326 Verified" / "SHA-256 Audit Trail" | `PricingSection.tsx:290-292` | "GV2025 model · EPSG:4326 target · content fingerprints" |
| "Join leading property developers, municipal valuers, and spatial planners using CapeWise" | `CTASection.tsx:115-117` | "Built for developers, valuers and planners" |
| "Live Data" (pulsing) / "GV2025 Roll Active" | `CTASection.tsx:128,136,194` | drop pulse; "FY2025 band table loaded" |
| "MapLibre GL 6.6" | `CTASection.tsx:192`, `HeroSection.tsx:~555` | remove version from UI |
| "every stage is traceable to official CoCT open data" | `SpatialWorkflowStrip.tsx:144` | "…to the source used, or flagged as an estimate" |
| "legal-grade report snapshots" | `SpatialWorkflowStrip.tsx:119` | "reviewer-ready" |
| "99.8% CoCT Parcel Match", "4.2x", "< 10ms" | `CustomerSolutionsSection.tsx:109-199` | delete — no measurement exists |
| Divider labels "GV2025 Roll · SHA-256", "POC 6", "ArcGIS REST · Turf.js" | `pages/Landing.tsx:90,96,102,114` | truthful layer/technique names |
| "100% Online" (footer) | `PublicLayout.tsx:161` | hard-coded; remove or derive |
| `heroInspectPoints.ts:39` cites "AGENTS.md Sec.2" for the coordinate mandate | `heroInspectPoints.ts:39` | it is §3 |
| `maplibreConfig.ts:17-18` names `SpatialStoryMap` and `LandingMiniMap` as map-creating importers | `maplibreConfig.ts:17-18` | both are now pure SVG and neither imports it |
| `HeroSection.tsx:23,65` header claims it mounts `HeroCopy` | `HeroSection.tsx:23,65` | stale — `HeroCopy.tsx` is an orphan |

## 7. Ranked findings

**P0 — blockers**

1. **Anonymous visitors dead-end on the two most prominent secondary CTAs.** Evidence: observed click results
   (§4) + `App.tsx:226-228`. Journey: click-to-try. Root cause: CTAs written against the route list, not the
   auth surface. Verify: incognito click each CTA, assert first paint is a usable map.
2. **"Contact Enterprise Sales" navigates to a data catalogue; no contact path exists at all.** Evidence:
   `PricingSection.tsx:127` → `/sources`; zero forms in the tree. Journey: highest-value persona. Root cause:
   no lead-capture surface was ever built. Verify: click + assert no submit handler or network call exists.
3. **Fabricated commercial promises published.** Evidence: §5 pricing/SSO/SLA/adoption rows vs
   `PRODUCT.md:33-36`, `COMMERCIAL_MODEL.md:14`, absence of payment code. Journey: trust and legal exposure.
   Root cause: marketing copy written ahead of the commercial build. Verify: claim-by-claim ledger review.
4. **Unsubstantiated statutory/numeric assertions contradict the code's own fail-closed guard.** Evidence:
   `cctOpenDataClient.ts:59-61,841`, `heroInspectPoints.ts:79`, `MATRIX:29`. Root cause: §5 P0 trust rule and
   decision D9 breached in copy. Verify: grep for `0.0063|0.0126|statutory` in `src/components/landing/`.
5. ~~**Mobile hero has no CTA above the fold and no brand name.**~~ **RETRACTED — both halves refuted by
   measurement.** `probe3.mjs` at 360×640 reports `brandWordmarkVisible: true` and
   `firstAppLink: {href:"/app/map", text:"LIVE MAP", top:89, visible:true}`, so a working primary destination
   *is* above the fold on a narrow phone, and the brand is not icon-only. My original claim came from
   eyeballing a screenshot, which was wrong. **What survives, restated (now P2, see item 20):** the hero's own
   button band is pushed down — `h1Box` is 361→548 px (5 wrapped lines) at 360 and `appLinksAboveFold: 1`,
   versus `appLinksAboveFold: 3` at 390×844 — so only the compact header link is visible above the fold at the
   narrowest width. Root cause is hero type weight at 360, not a missing CTA. Verify: re-run the fold probe at
   360/390 after the hero is rebuilt and assert the primary CTA box top < viewport height.
6. **The page body is absent for 19.6–43.1 s at every width where the WebGL hero mounts** (see §4e). Evidence:
   `probe4.mjs` six widths + `probe5.mjs` zero-interaction timelines, deployed origin. Journey: every first visit
   at ≥768 px — a visitor who scrolls finds a page that stops dead. Root cause: `TerrainHeroMap` mounting on
   first paint starves the six `React.lazy` sections in `pages/Landing.tsx`; `fallback={null}` makes the absence
   silent. **Status: FIXED in the working tree by Batch 1 (LPD-011) and verified 18/18 at localhost — NOT yet
   deployed, so the published page still has the defect.**

**P1 — high impact**

6. **Hero canvas 1440×2231 at a 1440×900 viewport** (PERF-027 reproduced live) — the WebGL surface is sized to
   the whole `<section>` including the below-fold sandbox (`TerrainHeroMap.tsx:642`, `HeroSection.tsx:568`).
7. **The hero renders as an unreadable dark void at desktop** — no legible Cape Town geography, a stray clipped
   map label, a visible gradient seam, and a LAYERS panel offering four toggles for content that is not visible.
   Evidence: screenshot. This is a communication failure, not only a performance one.
8. **15 tile decode errors + `ERR_ABORTED` on `server.arcgisonline.com`** (PERF-025/OPT-055, unfixed) and a
   production dependency on `demotiles.maplibre.org`.
9. **No `webglcontextlost` / MapLibre `error` handler in `TerrainHeroMap.tsx`** — WebGL capability is probed
   once upstream in `HeroSection.decideScene()`, but context loss after load is unhandled.
10. **Six sections behind one `Suspense fallback={null}`** (`pages/Landing.tsx:88`) with no error boundary —
    a single chunk failure silently erases most of the page.
11. **Reduced motion incomplete**: 5 elements still animate under `reduce`; `animate-pulse` at
    `HeroSection.tsx:326`, `LiveMvpGisCard.tsx:210`, `SpatialPrimitives.tsx:81` is ungated, and `whileInView`
    reveals (`SpatialSectionHeader:270`, `SpatialCard:84`, `PricingSection:196`, `CTASection:80`) have no
    `useReducedMotion` guard. Contradicts `03-ACCESSIBILITY-AUDIT.md` A11Y-014 "Landing is already handled".
12. **`.landing-noise` is `position: fixed`, `mix-blend-mode: overlay`, `z-index: 50`** (`index.css:407-415`) —
    equal to the sticky header's `z-50` and later in DOM order, so it likely blends over the header. Correctly
    `aria-hidden`. **CLOSED 2026-10-10 (Batch 5).** The word "likely" was the defect: the original finding was a
    CSS read, not an observation. `probe18.mjs` hit-tested `document.elementsFromPoint()` at the header centre on
    the rebuilt page and the returned stack contains only header descendants, with the noise element computing
    `z-index: 4`. Grain now textures the page beneath the header (`index.css` comment records why 4: landing
    content tops out at `z-[3]`).
13. **Scroll-jacked 320vh pin drives a non-map**: `SpatialStorySection.tsx:234-236` reserves 320vh, but
    `SpatialStoryMap.tsx:42` forbids maplibre — the "story" is a stylised SVG, not geographic content.
    **DOWNGRADED P1 → P3 (informational) 2026-10-10 on re-read.** Two parts of the framing failed: the pin is not
    unconditional (`SpatialStorySection.tsx:192` gates it on `mediaDesktop.matches && !reduceMotion && webglOk`,
    and the `else` branch at `:291-312` renders every chapter's full heading *and* description, so no content is
    reachable only by scrolling), and a `position: sticky` tall wrapper that advances on native scroll is ordinary
    page flow, not scroll hijacking — it does not call `preventDefault` or drive a synthetic scroller. What
    survives is the weaker point: a 320vh reservation spending vertical space on decoration. Not a defect to fix
    in this campaign.
14. **No prerender / no indexable landing copy** (SEO-005, task #69) and **broken canonical + og:image on a
    foreign TLS identity** (SEO-013, task #70). Both are owner/infra decisions, not this campaign's code.
15. **Positioning contradiction**: `DESIGN.md:18` — "A map is … **not** the differentiating product claim." The
    hero is a map.

**P2 — useful**

16. Duplicated five `h3`s in the workflow strip; `FeatureCards` `<section>` has no `aria-labelledby`; two
    adjacent `h2`s ("Test Real-Time Spatial Computation" then "Interactive Property Intelligence Sandbox").
    **PARTIALLY CLOSED 2026-10-10 (Batch 5), measured with `probe18.mjs` on a fresh build:**
    - *Unlabelled section* — **fixed.** `FeatureCards.tsx:225` now carries `aria-labelledby="features-heading"` and
      passes the matching `id` to `SpatialSectionHeader` (which already renders `id` on its `h2` —
      `SpatialPrimitives.tsx:306`). The run went from `unlabelled sections=1` to `unlabelled sections=0`,
      `broken aria-labelledby=0`, all 7 `main section` elements now resolve to a real heading.
    - *Duplicated `h3`s* — **reclassified, no fix needed.** The strip renders `STEPS` twice: the desktop chain at
      `SpatialWorkflowStrip.tsx:163` (`hidden lg:flex`) and the mobile stacked list at `:204` (`lg:hidden`,
      commented "Mobile: vertical stacked list"). `probe18` ran at 1440×900, where the mobile copy is
      `display:none`, and marked exactly those five headings unrendered. A heading that is not rendered is not in
      the accessibility tree, so this is not a WCAG 1.3.1 or 2.4.6 defect — and only one set is ever exposed, at
      any width. The probe's `duplicate headings=5` counter counts the DOM, not what assistive tech sees; treat
      that number as an instrument artefact, not a finding.
    - *Adjacent `h2`s* — **still open, and the quoted headings are stale.** The probe still reports 2 adjacent-h2
      pairs, but the hero heading has since changed to "Cape Town, mapped." (an `h1`), so the two titles named
      above no longer describe what is on the page. Same-level neighbours are not a conformance breach; this is a
      copy-architecture question for the section-owner pass, and needs re-identification before anyone acts.
17. `?plan=analyst|studio` is sent by the pricing CTAs and never read by `RegisterTenantPage`.
    **CLOSED AS ALREADY-ABSENT 2026-10-10.** The premise failed on re-check: `grep -rn "plan=" src/ server.ts`
    and `grep -rn "erf=" src/` both returned zero matches, and `grep -rl "plan=\|erf=" dist-landing-b5/assets/`
    (the built bundle) also returned nothing — so no landing CTA sends either parameter and none ships. The only
    reader of map query state is `src/hooks/useMapFilters.ts:58-64`, which reads `location`, `priceMin`, `priceMax`,
    `type`, `bedrooms`, `feature`, `status` — not `plan` or `erf`. Nothing to fix; the finding had gone stale
    between discovery (2026-10-09) and now. Recorded rather than silently dropped, because the same class of
    drift is why §10 requires re-verification before acting.
18. ~32 K of orphan modules plus a dead barrel; three stale header/doc claims (`HeroSection.tsx:23,65`,
    `maplibreConfig.ts:17-18`, `heroInspectPoints.ts:39`).
    **PARTIALLY CLOSED 2026-10-10 (Batch 5) — 2 of 3 header claims corrected, comment-only diffs:**
    - `maplibreConfig.ts` ARCHITECTURE ROLE named `SpatialStoryMap` and `LandingMiniMap` as consumers. Neither
      imports it. The header now names the six verified importers (`MapPage`, `MapCanvasZone`, `Map3DPage`,
      `OverviewMiniMap`, `MapFlythrough`, `TerrainHeroMap`) and states explicitly that `SpatialStoryMap` is not a
      consumer, because it renders stylised SVG and deliberately never pulls in maplibre-gl.
    - `heroInspectPoints.ts` cited "AGENTS.md Sec.2" twice (`:39`, `:59`); the EPSG:4326 / null-island mandate is
      §3 in the current handbook. Both pointers now read §3.
    - `HeroSection.tsx:23,65` **NOT touched** — that file is modified in the working tree by the concurrent
      landing agent (AGENTS.md §18.4 collision rule: one owner per edited file).
    - The orphan modules and dead barrel remain. Deleting ~32 K of unreferenced code is unrelated-debt cleanup,
      which §9 classifies as **Opportunistic — do NOT implement without explicit request**. It stays a
      recommendation, not this campaign's edit.
19. `xl:` appears twice and `2xl:` zero times across the tree (74 `sm:` / 23 `md:` / 20 `lg:`) — large-screen
    layout is largely untuned. **INFERENCE** — only `max-width:767px` and `(min-width:768px)` are explicit.
20. Landing uses raw `text-4xl/6xl` and raw `z-[1]/[2]/[3]/[50]` instead of the `text-display-*` and `--z-*`
    tokens defined at `index.css:123-144,174-184`.

**P3 — polish**

21. GIS jargon throughout: "Hartebeesthoek94 (Lo19/Lo27) reproject on the fly", "null-island guardrails",
    "SR1, GR2-GR5, GB1-GB7, MU1-MU3", "coctFY2025() Statutory Engine", "POC 6".
22. Token-count drift: 108 raw hex values, 46 `surface-950`, 64 `text-white` + 1 `bg-white` in the landing tree
    (0 `slate-*`, 0 `zinc-*`, 0 `indigo-*`) — see the unresolved instruction conflict in §8.

23. **P1 — two WCAG 1.4.3 failures, found during whole-page contrast measurement and fixed the same batch
    (2026-10-10).** The 11px `ctaNote` under the pricing cards measured **3.37:1** ("Self-service setup. Billing
    is not enabled yet.") and **3.48:1** ("No access yet? Ask your administrator.") against the 4.5:1 required for
    text under 18.66px. Cause is compositing, not the token: `surface-500` is light in dark mode, but the note sits
    over the card's `primary-500/10` glow, which lifts the local background. Fixed by `text-surface-500` →
    `text-surface-700` on that one element. Evidence, the 244/246 result, and the fact that the post-fix ratio is
    **predicted (≈5.4:1) but not yet re-measured**: `02-VERIFICATION.md` A8. IDs here are append-only, so #23 is
    P1 despite its number — severity is stated in the entry, not encoded in the ordering.

## 8. Unresolved instruction conflict (owner decision)

`AGENTS.md` §7 and `src/components/AGENTS.md` §1 both state `surface-950` is **not sanctioned for surface use**.
`src/index.css:350-401` states the opposite for exactly these routes — "Public routes render dark editorial
(`bg-surface-950` = #020617, light text)" — and implements a `.dark .public-editorial` re-pin of all twelve
surface literals that 46 landing usages depend on; `index.css:377` further says "Landing tokens: surface-* …
shades 50-950 only". As written the rules are irreconcilable, and §20.5's "stricter rule wins" would require
rewriting the entire landing surface scale. **Recommendation:** codify the public-editorial carve-out upstream in
`AGENTS.md` §7 so the rule matches the sanctioned mechanism, and keep the pin untouched (A11Y-006 depends on it).
Awaiting decision — not applied.

## 9. Design constraints that must not change

- `src/index.css` is the single token source; `primary-500` = `#0e98d9`; no raw hex in new code; never `indigo-*`.
- `.dark .public-editorial` re-pin (`index.css:384-401`) is load-bearing for A11Y-006 — do not remove or refactor.
- The `absolute!` on the map container is a validated CLS fix (PERF-021: 0.2696 of the 0.2707 shift) — do not tidy.
- Hero readiness must not be re-gated on `map.on('load')` / `isStyleLoaded()` (PERF-029: never fires on the
  deployed origin).
- Single-WebGL-context budget is an enforced invariant across four file headers.
- `Button` (81 non-landing consumers) must not change; `SkeletonBlock` is safe.
- Interaction floors: ≥44 px targets, ≥48 px hero CTAs, viewport persistence ≥2000 ms debounce, never debounce
  instant-feedback inputs.
- Fynbos accents `#15803d` / `#ca8a04` (`index.css:81-82`) are used twice today and are a real differentiator.
- Voice: evidence-led, advisory-only, never "Approved/Compliant/Guaranteed" (`DESIGN.md` §3, `PRODUCT.md:16-20`).
- Attribution obligations are live: Esri World_Imagery, CARTO basemaps and OSM data all require attribution
  (`index.css:379-381`).

## 10. Decision Register

| ID | Question | Recommendation | Answer | Status | Areas affected |
|---|---|---|---|---|---|
| LPD-001 | Single successful visitor action | (a) Try the live map, now | **(a)** | APPROVED | `HeroSection`, `CTASection`, `PricingSection`, `FeatureCards`, CTA hierarchy |
| LPD-002 | How aggressively to strip contradicted claims | (a) Remove all unsubstantiated claims | **(a)** | APPROVED | §6 ledger, `index.html`, `PricingSection`, `CustomerSolutionsSection`, `heroInspectPoints` |
| LPD-003 | Hero visual: replace or fix the WebGL canvas | (a) Static 2D hero, opt-in interactivity | **(a)** | APPROVED | `HeroSection`, `TerrainHeroMap`, `ReducedMotionFallback`, `heroSceneData` |
| LPD-004 | How much of the 11,647 px page survives | (a) Cut to ~4 sections | **(d) Full redesign including new sections** | **OVERRIDE** | `pages/Landing.tsx`, all sections, `PublicLayout`, possibly `src/components/ui/` |
| LPD-005 | `surface-950` instruction conflict | Codify the public-editorial carve-out in §7 | — | OPEN | `AGENTS.md` §7, `src/components/AGENTS.md` §1, 46 usages |
| LPD-006 | New sections must not require new claims | Propose sections built from verified material + methodology | — | OPEN | `pages/Landing.tsx`, copy |
| LPD-007 | Prerender (OPT-062) and canonical host (#70) | Out of this campaign; owner decisions | — | DEFERRED | `index.html`, hosting |
| LPD-008 | Does the approved scope include the `/app/map` onboarding modal, which contradicts LPD-002? | Extend Batch 0 to `OnboardingFlow.tsx:90,197,206` (shared surface, small copy-only diff) | — | OPEN — needs your scope call | `src/components/ui/OnboardingFlow.tsx` |
| LPD-009 | Which general-valuation year is actually loaded — 2023 or 2025? | Do not resolve in copy; get a data answer, then align every label | — | OPEN — needs owner/data knowledge | `capeTownMunicipalSearch.ts:293`, `CadastreDataTableModal.tsx:689,917,946`, landing copy |
| LPD-010 | Who owns `src/components/landing/*` while two agents are on it? (a) one owner per file, the other reads; (b) both edit, reconcile later; (c) freeze one agent | **(a)** — `17d9d11` and the WP1 working-tree edits came from a concurrent agent on this same branch; collision is real and §18.4 forbids two writers per file. I therefore restricted myself to files that were clean in `git status` and left `CTASection`/`CustomerSolutionsSection`/`FeatureCards`/`LiveMvpGisCard`/`PricingSection`/`index.html` untouched | (a) by default, in force | ENFORCED (self) | `HeroSection.tsx`, `pages/Landing.tsx` (mine); the five dirty section files + `index.html` (theirs) |
| LPD-011 | Batch 1 acceptance: what number proves the body-starvation defect is gone? | No canvas on first paint, and all seven sections present with **zero interaction** by ~2 s at 360/768/1440 (the `reduce`-control target from §4e), plus opt-in mount/unmount with a built-in positive control | — | IMPLEMENTED + VERIFIED 18/18 (local build, `verify-b1.mjs`) — NOT deployed | `HeroSection.tsx`, `pages/Landing.tsx` |
| LPD-012 | The hero's own CTA at 360 sits below a 5-line H1 (the surviving part of retracted P0 #5) | Tighten hero type scale at the narrowest width in Batch 2; do not treat as a blocker since the header `LIVE MAP` link works | — | CLOSED — REJECTED BY MEASUREMENT (CTA already above fold at 320/360/390; a 32 px trial cut height 187→166 but left 5 lines, so reverted — `probe7.mjs`) | `HeroSection.tsx` H1 classes |
| LPD-013 | Do the landing scroll reveals honour `prefers-reduced-motion`? | Gate every `whileInView` reveal on `useReducedMotion()`, and prove it with a positive control rather than a code read | **CLOSED — IMPLEMENTED + VERIFIED 2026-10-10** (control 6 hidden → reduce 0 hidden, `probe8.mjs`) | `spatial/SpatialPrimitives.tsx`, `spatial/SpatialCard.tsx`, `CTASection.tsx`, `SpatialStorySection.tsx` |
| LPD-014 | Is the header brand link's accessible name right? | (a) leave it, (b) add `aria-label="CapeWise"` to the link | **OPEN — PROPOSED, NOT IMPLEMENTED 2026-10-10.** Measured (`probe16.mjs`, 4 viewports): no `aria-label`, no `title`, computed name = `"CapeWise GIS Beta Urban Property Intelligence"`. Not a WCAG violation (purpose is clear; over-informative, not ambiguous) → **P3**. Not implemented because the fix sits in `src/layouts/PublicLayout.tsx:71`, outside this task's declared scope and the shared header for every public route (`src/App.tsx:206`) — AGENTS.md §18.2 opportunistic-scope rule | `src/layouts/PublicLayout.tsx:71` (out of scope) |
| LPD-015 | Should the mobile header show the brand wordmark at all? | (a) accept glyph-only, (b) show "CapeWise" and drop the tagline below `sm`, (c) show wordmark + badge only | **OPEN — NEEDS YOUR DECISION 2026-10-10.** FACT: below the `sm` breakpoint the header paints only the pin glyph, "Get Started", "LIVE MAP", "CATALOG" — the wordmark, "Beta" and tagline are `sr-only` (`probe15.mjs` ancestor chain: 1×1 `overflow:hidden` clip; screenshot `c15-header-390x844.png`). INFERENCE: a first-time mobile visitor sees no product name anywhere in the header chrome. **Recommendation (b)** — brand recognition on the smallest screen is the weakest link in the LPD-001 goal (get visitors to try the map), and it is a one-line class change. Reversible, no dependency, no data risk | `src/layouts/PublicLayout.tsx:71` (out of scope — needs your authorisation to touch) |

## 11. What is still unknown

**Resolved by §4b:** whether `/app/map` guest mode renders a useful map for an anonymous visitor — it does
(MapLibre canvas, 44 interactive targets, no auth or tenant wall, working at 360 px with live attribution); and
whether `?erf=` does anything — it does not, proven both statically (`useMapFilters.ts:58-64`) and at runtime
(byte-identical render to plain `/app/map`).

**Still unknown:** real-device GPU behaviour (headless software WebGL is not representative); any field/CrUX
metric; whether the hero HUD **layer/mode** buttons are inert on the mobile fallback scene (only a waypoint chip
was clicked, and it did change the DOM — the specific claim remains untested); horizontal overflow at 360/768 on
the landing route (first probe's JSON was truncated by my own `tail -140`; screenshots exist, numbers do not);
why `/sources` still shows a spinner 12 s after load; whether the deployed build matches the working tree for
the six lazy sections; reachability of the tile hosts beyond what the page itself requested; anything behind
authentication (no fixture credential — task #17).
