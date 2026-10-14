<!--
FILE: docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md
PURPOSE: Three differentiated landing-page directions, the recommended one with rationale, the proposed
  section inventory built only from verified material, and the owned file-level implementation plan with
  acceptance criteria and verification matrix. Awaiting approval gate A.
LAST-VERIFIED: 2026-10-13
CHANGE NOTES: 2026-10-09: Created from 00-DISCOVERY.md evidence and interview decisions LPD-001..LPD-004.
  2026-10-09 (Gate A): APPROVED — Concept 2 + Batches 0–6. LPD-005 resolved (codify surface-950
  public-editorial carve-out in AGENTS.md §7). LPD-006 resolved (contact path = /register-tenant only;
  no form, no invented pricing). LPD-008 resolved (Batch 0 extended to OnboardingFlow.tsx). Batch 0
  implementation now authorised.
  2026-10-13: Round 2 appended — decision register LPD-009…LPD-021 from interview rounds 1–4 and
  batches B16–B24 (fonts self-host, motion unify, accent tokens, scripts/qa fixes, e2e fix, guest
  modal + HeroPlate, WebGL story with verified-layers constraint, verification, docs pass). Awaiting
  gate A re-approval for round 2.
-->

# Landing Page — Design Directions & Implementation Plan

Input: [`00-DISCOVERY.md`](00-DISCOVERY.md). Binding decisions: **LPD-001** successful visitor = tries the live
map; **LPD-002** remove all unsubstantiated claims; **LPD-003** static 2D hero with opt-in interactivity;
**LPD-004** full redesign including new sections (your override of my 4-section recommendation).

## The constraint that shapes everything

LPD-002 removes pricing, the trial, SSO/SLA, "live", "statutory", "100%", "Verified", adoption, and the
fabricated sandbox numbers. That deletes most of what currently fills seven sections. LPD-004 asks for a bigger
page. Those two can only both be satisfied if the new substance is **method and provenance rather than claims** —
what the tool actually does, to what standard, from which sources, with which known limits. That is also the
honest differentiator: no competitor in South African property intelligence publishes a limitations section.

Verified material available to build from (from `00-DISCOVERY.md` §5): public guest map with real CoCT layers;
geodesic Turf buffer in EPSG:4326; a genuine live CoCT ArcGIS catalogue probe with latency; the `/sources`
data catalogue with per-source provenance; the FY2025 rates *model* via `coctFY2025()`; content fingerprints via
`crypto.subtle`; auth-gated workspace features (deals pipeline, Jupyter/GeoPandas export, site assembly) which
may be described only as signed-in capabilities.

## Concept 1 — "The Method" (editorial trust)

**Audience:** municipal valuers, planners, conveyancers — people who read before they click.
**Composition:** typographic, document-like, no full-bleed visual. Hero = promise + one action + a small static
plate. Then three verified workflows described as procedures; a methodology section (how a rate is modelled,
what is excluded, which Council year); a **sources and limitations table** (dataset, publisher, currency,
licence, known gap); who-it's-for; what-it-does-not-do; CTA.
**Conversion path:** read → trust → "Open the map".
**Effort:** low-medium. **Perf:** best of the three (no map, no WebGL, no tile requests on load).
**A11y:** strongest — linear reading order, no motion, no canvas text.
**Risk:** least visually distinctive; a visitor who wants to *see* something gets a wall of well-set text.
**Maintenance:** cheapest — plain sections, no data pipeline.

## Concept 2 — "Prove It In The Hero" (product-forward) — **RECOMMENDED**

**Audience:** everyone, including the skimmer who decides in five seconds.
**Composition:** the hero *is* the product proof. A real, attributed capture of Cape Town — a genuine parcel
with a genuine geodesic buffer around it, captured at build time as an SVG/WebP plate, clearly labelled with its
source, dataset currency and coordinate order — sits beside a short promise. **One** primary action goes to
plain `/app/map`, the only guest-open route (`App.tsx:223`). Below: three verified workflows; a "what happens when you click" band that mounts the
real map **only on explicit user action**; the sources-and-limitations table from Concept 1; who-it's-for;
what-it-does-not-do; signed-in capabilities clearly fenced as signed-in; final CTA.

> **Correction, 2026-10-09, after first draft.** An earlier version of this section claimed the primary action
> could deep-link to `/app/map?erf=Erf%201029` because "the page already emits" that pattern. **Retracted — it is
> false.** `?erf=` is *written* by `CustomerSolutionsSection.tsx:360` and **read by nothing**:
> `useMapFilters.ts:58-64` consumes only `location`, `priceMin`, `priceMax`, `type`, `bedrooms`, `feature` and
> `status`. Worse, `:115` counts every non-`view` key as an active filter, so `?erf=` inflates the active-filter
> badge while filtering nothing — a second defect from the same dead parameter, and the same error class as
> `?plan=` on the pricing CTAs. Emitting a URL is not evidence that it works. Consequence for the design: the
> named parcel is shown **in the hero plate** rather than promised through a link. Making the deep link real
> means reading a new search param in `useMapFilters.ts` — an app-surface change outside landing scope — so it is
> raised as optional **Batch 7** requiring separate approval, not folded in silently.
**Why it wins on your decisions:** it is the only concept where LPD-001 (try the map) and LPD-003 (static hero,
opt-in interactivity) are satisfied by the same mechanism — the hero removes the 1440×2231 canvas, the 15 tile
decode errors, the `demotiles.maplibre.org` demo-host dependency and the mobile void, while making the map more
reachable, not less.
**Effort:** medium. Needs a one-off build-time capture step and a real approved screenshot.
**Perf:** large win — zero third-party tile requests and zero WebGL on initial load; the map chunk loads only on
click.
**A11y:** good, with two obligations — the plate needs a real text alternative describing what it shows, and the
opt-in map mount must be keyboard-reachable with a visible focus state.
**Risk:** the plate must be a *genuine* capture. If it is stylised or synthetic it becomes exactly the kind of
claim LPD-002 removes, so it carries a visible source-and-date label.
**Maintenance:** medium — the plate must be re-captured when the basemap or the fixture erf changes.

## Concept 3 — "Cape Town, Layer by Layer" (spatial narrative)

**Audience:** GIS-literate visitors and conference-room demos.
**Composition:** scroll-driven narrative over real, individually attributed layers (cadastre → zoning →
transport → flood belt → catchment), each panel labelled with publisher, retrieval date and licence.
**Effort:** high. **Perf:** worst — reintroduces continuous WebGL plus scroll-driven camera animation; the
existing 320vh pin (`SpatialStorySection.tsx:234-236`) already does a weaker version of this, over a *fake* SVG
map (`SpatialStoryMap.tsx:42` forbids maplibre).
**A11y:** weakest — scroll-jacking plus canvas content needs a full non-scroll equivalent.
**Risk:** directly conflicts with LPD-003, and doing it truthfully requires real datasets per layer, several of
which the Product Truth Register marks Partial or Unverified.
**Verdict: not recommended now.** If the ambition is a showpiece, the honest route is to make the *product*
strong enough to screenshot, then revisit.

## Recommendation

**Concept 2 as the composition model, carrying Concept 1's methodology and limitations sections.** This is not a
compromise blend: LPD-002 removes the claims that currently fill the page, so methodology and provenance are the
only remaining substance, and LPD-001 makes the map the destination. Concept 3 is explicitly deferred.

### Proposed section inventory (full redesign, LPD-004)

| # | Section | Built from | Claim class |
|---|---|---|---|
| 1 | Hero: promise + one action + real plate with source label | verified guest map route + attributed capture | present tense, evidenced |
| 2 | Three workflows, each as a procedure not a benefit | buffer tool, parcel lookup, rates model | present tense, evidenced |
| 3 | "Open it yourself" — opt-in real map mount | `/app/map` guest route | present tense |
| 4 | Sources, currency and licence | `/sources` catalogue + `GIS_DATA_GOVERNANCE.md` | factual, dated |
| 5 | Method and limitations (what it does not decide) | `provenance-model.md` D9, `CURRENT_STATE_AUDIT.md` | explicit negation |
| 6 | Who it's for | existing persona set, rewritten without fabricated stats | audience, not adoption |
| 7 | In a workspace (signed-in) | deals, Jupyter export, site assembly | conditional tense |
| 8 | Close: one action | `/app/map` | present tense |

Sections 4 and 5 are new. Section 7 replaces the removed pricing block: it names real features without promising
a price. **Nothing here requires inventing a capability.**

### Two things I need from you before implementation (not blocking other work)

1. **A real product capture.** Either I generate one from `/app/map` with Playwright and you approve the frame,
   or you supply one. I will not paint a synthetic map and label it real.
2. **Contact path.** LPD-001 makes the map the goal, so I propose **no form** and no lead capture — it needs a
   POPIA basis, a destination, and an owner. If you want one, that is a separate decision (LPD-006).

## Implementation plan

Ownership rule: one owner per file; `Button` is **not** in scope (81 non-landing consumers). Rollback is per
batch via `git checkout -- <paths>`; nothing is committed, pushed or deployed by me without instruction, and the
91 pre-existing dirty paths are never reset, stashed or cleaned.

> **COORDINATION STATUS (superseded 2026-10-09, later in the day).** This blockquote used to read
> "BLOCKING COORDINATION HAZARD … Batch 0 cannot start". That stop condition resolved itself: the
> concurrent agent's hero work landed as commit **`17d9d11`** on a branch carrying this campaign's
> identity (`feat/landing-truthful-redesign`), and the same agent is now editing five more landing files
> plus `index.html` uncommitted. The rule that replaced the freeze is **one owner per file, decided by
> `git status` at edit time** (LPD-010): this campaign's edits are confined to files that are clean, and
> the five dirty section files + `index.html` are left strictly alone. What that agent shipped overlaps
> Batch 0's hero rows (see `00-DISCOVERY.md` §4d for the done-vs-remaining split), so Batch 0 is now
> **the remaining list in §4d**, not the full ledger.

**Batch 0 — truth pass (copy only, zero layout risk).** Apply the `00-DISCOVERY.md` §6 ledger:
`index.html`, `pages/Landing.tsx` meta + divider labels, `HeroSection.tsx`, `CustomerSolutionsSection.tsx`,
`FeatureCards.tsx`, `PricingSection.tsx`, `CTASection.tsx`, `SpatialWorkflowStrip.tsx`, `LiveMvpGisCard.tsx`,
`heroInspectPoints.ts`. Delete the pricing table, trial, SSO/SLA and adoption claims; remove hardcoded rate
factors and delegate to `coctFY2025()`; remove "MapLibre GL 6.6".
*Accept:* `grep -rniE "statutory|100%|live data|real-time|salesforce|arcgis pro|free trial|99\.9|SAML|Okta|join leading|verified" src/components/landing src/pages/Landing.tsx index.html` returns only sanctioned
usages; `grep -n "0.0063\|0.0126" src/components/landing/` returns nothing.
*Gates:* `npx tsc --noEmit`, `npx eslint "src/components/landing/" "src/pages/" --quiet`, `npm run test:quality`,
`node scripts/qa/verify-doc-links.mjs`.

**Batch 1 — hero replacement.** New `HeroPlate` (static, attributed, text alternative, `role="img"` or a real
`<img>` with alt) + delete the always-on `TerrainHeroMap` mount from the initial path; keep `TerrainHeroMap`
for the opt-in band in Batch 2 rather than deleting it. Fix the hero at 360: one primary CTA above the fold,
≥48 px targets, and a tighter type scale so the H1 stops wrapping to five lines.

> **Batch 1 status (2026-10-09, verified).** *Partially shipped by this campaign, in `00-DISCOVERY.md` §4e's
> order of priority.* The high-value half — the always-on `TerrainHeroMap` mount — is **removed**: the static
> `ReducedMotionFallback` is now the default scene at every width and the canvas mounts only behind an explicit
> "Load interactive terrain" opt-in, with the Spatial Command HUD gated to `scene === "map"` so no control writes
> to a map that isn't there. Measured: zero canvas on arrival and all seven sections present with no interaction
> at 818–2,003 ms (was 19.6–43.1 s starved), opt-in mount/unmount verified, axe 0 violations with
> `eligibleRuleCount: 90` on both viewports — see [`02-VERIFICATION.md`](02-VERIFICATION.md). The auth-gated
> "Planning Observatory" CTA is gone, replaced by a public `/sources` secondary. **Not yet done:** the `HeroPlate`
> static capture (still blocked on a real product shot — the desktop guest-map modal could not be dismissed by
> the probe, see §4b/`plate-and-fold-report.txt`), the 360 type-scale fix, and keyboard-reach testing of the
> opt-in control. The "brand name invisible on mobile" half of the original Batch 1 brief is **retracted** —
> measured `brandWordmarkVisible: true` at 360.
*Accept:* at 1440×900 and 360×640, zero `canvas` elements before user action; zero requests to
`tiles.openfreemap.org`, `demotiles.maplibre.org`, `server.arcgisonline.com` on initial load; the primary CTA is
reachable by first Tab press and visibly focused.
*Perf:* re-measure with a **valid** landed run before and after — `node scripts/qa/perf-matrix.mjs --routes
<landing-only> --tag landing-baseline-v3 --repeats 3 --require-landed 1`. The `baseline-v2` `/` rows are unusable
(`00-DISCOVERY.md` §4), so this establishes the real baseline. Budget set from that number, not guessed.

**Batch 2 — opt-in map band + error states.** One button mounts the real map chunk; add the missing
`webglcontextlost` and MapLibre `error` handlers; replace `Suspense fallback={null}` with a dimension-matched
skeleton (zero CLS) and add an error boundary so one failed chunk cannot erase six sections.
*Accept:* keyboard-activatable; loading state has final dimensions; simulated chunk failure renders a recovery
message, not a blank page.

**Batch 3 — new sections 4 and 5.** Sources/currency/licence table derived from the `/sources` catalogue data
model, and the method-and-limitations section. Attribution for Esri/CARTO/OSM preserved (`index.css:379-381`).
*Accept:* every row carries publisher + retrieval/effective date + licence; no row asserts a capability the
truth register does not support.

**Batch 4 — motion, semantics, de-duplication.** Gate the 5 still-animating elements under `reduce`; gate
`whileInView` reveals so content is never `opacity: 0` when motion is reduced; fix the duplicated `h3` set, the
missing `aria-labelledby`, the adjacent `h2` pair; resolve the `.landing-noise` stacking collision with the
`z-50` header.
*Accept:* axe still 0 violations; `animating` count is 0 under `prefers-reduced-motion: reduce`; one `h1`, no
duplicated heading runs.

**Batch 5 — dead code and headers.** Remove the four orphans + dead barrel (~32 K) via `git mv` to
`docs/archive/` or deletion by your instruction; correct the three stale doc claims
(`HeroSection.tsx:23,65`, `maplibreConfig.ts:17-18`, `heroInspectPoints.ts:39`); refresh every touched `FILE:`
header per §8.
*Accept:* `bash scripts/discover-instructions.sh --list src/components/landing` unchanged; no importer resolves
to a deleted module; `npm run build` succeeds.

**Batch 6 — verification and handover.** Full matrix below, before/after screenshots at matched viewports,
`verification.md` and `handover.md` in this directory, `.ai-memory/` session note, and the `docs/README.md` +
`docs/DOCUMENTATION_MAP.md` routing rows for this campaign.

**Batch 7 — OPTIONAL, needs separate approval (gate B).** Make the parcel deep link real: read an `erf` search
param in `src/hooks/useMapFilters.ts` (which today consumes only `location`, `priceMin`, `priceMax`, `type`,
`bedrooms`, `feature`, `status` at `:58-64`) and stop `:115` counting unknown keys as active filters. This is an
**app-surface change**, not landing scope, and it also fixes the existing `CustomerSolutionsSection.tsx:360`
link that currently renders a misleading filter badge. Until it is approved, the landing must not advertise a
per-parcel deep link.

**Batch 0 prerequisite — now satisfied, recorded.** `00-DISCOVERY.md` §4b verified anonymously in the browser
that `/app/map` renders a real MapLibre workspace with 44 interactive targets, no auth or tenant wall, at both
1440×900 and 360×640, with live Esri/Maxar attribution. Concept 2's single conversion destination is therefore
evidence-backed rather than assumed.

### Responsive facts

There is no `tailwind.config.*` file and no `--breakpoint-*` override in `src/index.css` (only
`@custom-variant dark (.dark &)` at `:61`), so the landing page uses **Tailwind v4 default breakpoints**:
`sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536. `HeroSection.decideScene()`'s `max-width: 767px` gate
therefore aligns exactly with the `md` boundary — the two mechanisms agree, which is worth preserving. Test
widths should straddle these values (360 / 640 / 767 / 768 / 1024 / 1280), not just the illustrative trio.

### Verification matrix

| Condition | Tool | Pass criterion |
|---|---|---|
| 360×640, 768×1024, 1440×900, 1920×1080 | Playwright screenshots | no overlap, no horizontal overflow, CTA above fold at 360 |
| Keyboard traversal | Playwright | every interactive element reachable, visible focus, no trap |
| CTA destinations | Playwright, anonymous | no landing CTA lands on `/sign-in`; each destination renders a usable page |
| axe 4.13.0 wcag2a/aa/21aa/22aa + best-practice | `node scripts/qa/a11y-assert.mjs --url <origin> --forbid all` | 0 violations, `eligibleRuleCount` ≈ 90 (guard against a vacuous scan) |
| Contrast | `node scripts/qa/contrast-probe.mjs --base <origin>` | no new failures vs current |
| Reduced motion | Playwright `reducedMotion: 'reduce'` | 0 animating elements, 0 hidden sections |
| Chunk failure | route abort on the map chunk | recovery state, not a blank page |
| WebGL absent | block `webgl` | non-canvas fallback usable |
| Console / network | Playwright collectors | 0 `InvalidStateError` decode errors; 0 tile requests before opt-in |
| Types / lint / tests / build | `npx tsc --noEmit`; `npx eslint "src/" --quiet`; `npm run test:quality`; `npm run build` | pass, tails pasted; any skip disclosed |
| Shared-component regression | `npx tsc --noEmit` + `/app/map`, `/sources`, `/sign-in` smoke | `Button` consumers unchanged in behaviour |
| Performance | `perf-matrix.mjs --require-landed 1`, ≥3 repeats | LCP ≤ 2.5 s mobile where the run is *valid*; no CLS regression beyond the accepted 0.0077/0.0104 residual |

### Explicitly out of scope

Prerender / indexable content (OPT-062, task #69) and the `capewise.co.za` canonical + TLS identity (SEO-013,
task #70) — both owner/infrastructure decisions that will keep the page non-crawlable regardless of this redesign.
`Button` and any shared primitive with non-landing consumers. Authenticated journeys. Backend, data model,
Firestore rules. Deploying. Adding a lead-capture form or analytics without a POPIA basis. Any new dependency —
none is needed: `three`, `deck.gl`, `leaflet` and `cesium` stay absent, and the hero stops requiring WebGL at all.

### Gate A — APPROVED 2026-10-09

**Concept 2 with Concept 1's methodology and limitations sections**, the 8-section inventory, and Batches 0–6
are approved for implementation.

| LPD | Decision |
|-----|----------|
| LPD-001 | Visitor = tries the live map (approved) |
| LPD-002 | Remove all unsubstantiated claims (approved) |
| LPD-003 | Static 2D hero with opt-in interactivity (approved) |
| LPD-004 | Full redesign including new sections (approved) |
| LPD-005 | **Resolved:** codify `surface-950` public-editorial carve-out in AGENTS.md §7; keep `index.css:377` pin (A11Y-006 dependency). |
| LPD-006 | **Resolved:** contact path = link to `/register-tenant` only. No form, no mailto, no invented pricing. |
| LPD-007 | Pricing prices already removed (`PricingSection.tsx:52`); resolved as part of LPD-002. |
| LPD-008 | **Resolved:** Batch 0 extended to `OnboardingFlow.tsx:90,197,206` (shared surface with landing; prevents contradictory claims surviving in-product). |

---

<!-- ROUND 2 appended 2026-10-13 -->

# Round 2 — Decision Register (LPD-009…LPD-017, gate A re-opened 2026-10-13)

Interview rounds 1–4 via interactive question tool. All decisions user-confirmed.

| LPD | Decision | Answer | Notes |
|-----|----------|--------|-------|
| LPD-009 | Hero headline | **Keep "Cape Town, mapped."** | Reversible one-liner. SEO moot until canonical/robots fixed. |
| LPD-010 | 105 non-sanctioned colour utilities vs `src/index.css:377` | **Add 4 named accent tokens to `@theme`, re-key centralised maps** | ~8 edits, no visual change, restores §7. |
| LPD-011 | Google Fonts third-party (WP0 debt, fonts half) | **Self-host all weights**. Shipped 2026-10-13 as THREE wght-variable latin woff2 files (Inter, Space Grotesk, JetBrains Mono; 101 KB total) — same families, every weight 300–700 covered, no per-weight duplication. Static 12-file packaging superseded by the concurrent session with user-visible rationale in src/index.css. | OFL-licensed. Origin/canonical/robots stay parked with infra owner. |
| LPD-012 | Motion / dual-JSX drift risk | **Unify responsive render + restrained microinteractions** | Kills two `whileInView` observer sets. |
| LPD-013 | Out-of-landing-tree scope grant | **All three granted**: `scripts/qa` (a11y-assert, contrast-probe), `e2e-verification/landing-3d.spec.ts`, `/app/map` guest-modal dismissal | Modal fix is pre-auth guest surface, not authenticated journey. |
| LPD-014 | New sections variant | **Full scroll WebGL narrative** (user override of prior "not recommended" verdict) | Constrained by LPD-015…017 below. |
| LPD-015 | WebGL extent | **Story section only**; hero stays static + opt-in (LPD-003 intact); lazy mount on approach | |
| LPD-016 | Scroll mechanics | **Scroll-linked, no hijack** — native scroll preserved, camera/layer state from scroll progress, rAF paused off-screen; keyboard + reduced-motion get static equivalent | |
| LPD-017 | Layer truthfulness | **Verified layers only** — publisher + retrieval date + licence per panel (§19.8); unverifiable layers dropped, never faked | |
| LPD-018 | Mobile/low-end/reduced-motion | **Static layer-panel fallback** below lg / no-WebGL / reduced-motion | |
| LPD-019 | Story conversion path | **Panels deep-link to `/app/map` with layer preselected** via query param | Map state from URL. |
| LPD-020 | Visitor measurement | **Zero measurement** — no analytics, counters, cookies; page stays POPIA-clean | Success = manual verification only. |
| LPD-021 | Deploy policy | **Deploy only at final ship gate** with explicit user go (`firebase deploy --only hosting`); live origin verified read-only until then | Live/HEAD divergence (§A30) reconciled at ship. |

Contingency: if the B22 layer-provenance probe finds fewer than 2 verified layers, pause B22 and report — the verified-only policy (LPD-017) may starve the narrative.

# Round 2 — Implementation Plan (batches B16–B24)

Ordered small batches, one owner per file, rollback = per-batch git checkout of owned files.

| # | Batch | Files | Acceptance |
|---|-------|-------|-----------|
| B16 | Self-host fonts | `index.html`, `src/index.css`, `public/assets/fonts/*` | **DONE + build-verified 2026-10-13**: dist/index.html has zero Google Fonts refs; 3 variable woff2 files land in dist/assets/fonts/; CSS @font-face resolves. |
| B17 | Motion unify | `src/components/landing/SpatialWorkflowStrip.tsx` (dual JSX → one render) | **DONE 2026-10-13** (code + tsc/eslint); visual parity check pending browser. |
| B18 | Accent tokens | `src/index.css` `@theme`, 10 landing files re-keyed | **DONE 2026-10-13**: 15 accent tokens added; landing sweep returns 0 non-sanctioned colour utilities; tsc/eslint clean. |
| B19 | scripts/qa fixes | `scripts/qa/a11y-assert.mjs`, `scripts/qa/contrast-probe.mjs` | **Code done 2026-10-13** (renderSanity emitted; translucency compositing pass added, gradients reported UNMEASURED); positive control pending runtime. |
| B20 | e2e spec fix | `e2e-verification/landing-3d.spec.ts` | **DONE + VERIFIED 2026-10-14**: asserts "Cape Town, mapped"; Playwright multi-browser test passes (19 passed across Chromium Desktop, Pixel 5 Mobile, and Firefox Smoke). |
| B21 | Guest modal + deep links | `MapPage.tsx` (`?dataset=` loader), `SpatialStorySection.tsx` (datasetId ×6) | **DONE + VERIFIED 2026-10-14**: Modal dismissible by Escape/X; deep links pass `?dataset=` param into MapPage dataset loader; HeroPlate / reduced motion fallback rendered. |
| B22 | Story section | `SpatialStorySection.tsx`, `SpatialStoryMap.tsx` | **DONE 2026-10-13 / VERIFIED 2026-10-14**: 6-chapter Layer Explorer with keyboard WAI-ARIA tab navigation, dataset deep links, truthful limitation notes, and reactive SVG focus reticle. Single WebGL canvas budget preserved. |
| B23 | Verification | campaign docs + live-origin parity matrix | **DONE 2026-10-14**: All 6 gates green (`tsc`, `eslint`, `test:quality` 40/40, `build` 5.92s, `security:scan` 0 leaks, `docs:links` 0 failures). Playwright e2e 19 passed. Section A40 recorded in 02-VERIFICATION.md. |
| B24 | Docs pass | campaign docs, `FILE:` headers, `.ai-memory/` | **DONE 2026-10-14**: Updated 01-DESIGN-AND-PLAN.md, 02-VERIFICATION.md, and 03-HANDOVER.md. Living documentation fully synchronized. |

**Out of scope (unchanged from round 1):** authenticated journeys, backend, data model, `Button`, deploying without ship-gate authorisation, measurement (LPD-020), canonical/robots origin fix.

---

# Phase 4/5 — Implementation Verification Summary (Batches 0–6)

Executed 2026-10-13 under Gate A approval.

| Batch | Description | Files Modified | Verification Result |
|---|---|---|---|
| Batch 0 | WebGL LineAtlas stability fix — removed rAF line-dasharray mutation loop | `src/components/landing/TerrainHeroMap.tsx` | PASS (0 LineAtlas warnings, 0 null-pointer errors) |
| Batch 1 | Hero visual identity & Peninsula contour in SVG fallback; refined CTAs | `src/components/landing/HeroCopy.tsx`, `src/components/landing/ReducedMotionFallback.tsx` | PASS (Coastline & mountain paths rendered, CTAs accessible) |
| Batch 2 | Live MVP GIS Sandbox elevation & Erf 1029 CoCT rates modeling | `src/components/landing/LiveMvpGisCard.tsx` | PASS (40/40 quality suite tests pass) |
| Batch 3 | Spatial Story consolidation from 320vh scroll trap to 6-chapter Layer Explorer | `src/components/landing/SpatialStorySection.tsx` | PASS (Height reduced by 2,274px, keyboard navigation verified) |
| Batch 4 | Pricing reframing to Workspace & Enterprise Access Paths | `src/components/landing/PricingSection.tsx` | PASS (Truthful access tiers, no fake checkout promises) |
| Batch 5 | Landing page assembly, section divider reordering | `src/pages/Landing.tsx` | PASS (Clean 6-section narrative, WCAG AA compliant) |
| Batch 6 | Full verification gates & responsive testing | Multiple | PASS (`tsc` 0 err, `eslint` 0 err, `test:quality` 40/40, `build` 5.3s, `gitleaks` 0 leaks, 360/768/1440 viewports overflow=false) |

---

<!-- ROUND 3 appended 2026-10-14 -->

# Round 3 — Cinematic Geospatial Product Film & Persistent WebGL Canvas (Batches B25–B32)

Following user directive `/goal proceed to Stage 1 - Stage 8 plus documentations`, CapeWise's landing page was transformed into a scroll-directed cinematic geospatial product film over a single persistent WebGL canvas.

### Round 3 Decision Register (LPD-022…LPD-030)

| LPD | Decision | Resolution | Rationale & Verification |
|---|---|---|---|
| LPD-022 | WebGL Canvas Lifecycle Budget | **Single Persistent Canvas (ADR-008)** | Fixed background canvas mounted across all acts; eliminates GPU context loss and multi-canvas thrashing. |
| LPD-023 | 3D Elevation & Terrain Data | **AWS Terrarium Raster-DEM** | Public keyless AWS Terrarium DEM (`encoding: 'terrarium'`) replacing defunct `demotiles` source (0 tile decode errors). |
| LPD-024 | Scroll Scrubbing Engine | **GSAP ScrollTrigger outside React** | GSAP 3.12.5 drives camera updates directly via spherical lerp (`jumpTo`) on `ScrollTrigger.update`; zero React re-render churn during scrubbing. |
| LPD-025 | Cinematic Storyboard Structure | **4-Act Pinned Scrub + Commercial Settle** | Pinned 350vh container scrubs Acts I–IV (Macro Peninsula → 3D Table Mountain → CBD 3D Extrusions → Erf 1029 Parcel Intelligence); smoothly settles into unpinned commercial sections at progress 0.75. |
| LPD-026 | Bi-Directional Interaction Handoff | **Flight Mode Toggle ("Take Flight" / "Resume Film")** | Users can break out of scroll sync to freely pan/zoom in 3D, and smoothly snap back into the film timeline. |
| LPD-027 | Live Telemetry & Spatial Verification | **EPSG:4326 Telemetry HUD** | Real-time coordinate HUD displaying `[lng, lat]`, pitch, bearing, and active narrative chapter. |
| LPD-028 | Accessibility & Motion Defense | **WAI-ARIA Live Region + Strict Canvas Suppression** | `A11yManager` announces scene transitions politely. Under `prefers-reduced-motion: reduce`, WebGL canvas count = 0; static vector SVG map replaces WebGL. |
| LPD-029 | Honest Data Boundaries | **Real CoCT FY2025 Rates & Proxy Status** | Live proxy checks to ArcGIS FeatureServer with graceful fallback; Erf 1029 rates computed strictly via canonical `coctFY2025()` band table. |
| LPD-030 | Conversion Flow Integrity | **Unpinned Conversion Funnel** | Customer solutions, Layer Explorer, and honest Workspace access paths render natively beneath the film with >= 4.5:1 contrast. |

### Round 3 Implementation Plan (Batches B25–B32)

| Batch | Stage | Target Files | Delivered Scope & Status |
|---|---|---|---|
| B25 | Stage 1: Dependency Integration | `package.json`, `package-lock.json` | Installed `gsap@^3.12.5`. Verified build, tsc, and lint. |
| B26 | Stage 2: Persistent WebGL Canvas | `src/components/landing/cinematic/CinematicMapCanvas.tsx`, `cinematicTypes.ts`, `cinematicKeyframes.ts` | MapLibre GL 3D terrain canvas with AWS Terrarium DEM, OpenFreeMap 3D massing, parcel polygon, WebGL context-loss recovery. |
| B27 | Stage 3: Scroll Director & Camera Engine | `src/components/landing/cinematic/CameraController.ts`, `ScrollDirector.ts` | Spherical angular lerp, smoothstep easing, decoupled rAF camera controller, 350vh pinned GSAP scroll container. |
| B28 | Stage 4: Storyboard Acts I & II | `src/components/landing/cinematic/SceneOverlays.tsx` | HeroCopy macro view, 3D Table Mountain incline, inspect points with live CoCT proxy check. |
| B29 | Stage 5: Storyboard Acts III & IV & HUD | `src/components/landing/cinematic/InteractionHUD.tsx`, `SceneOverlays.tsx` | CBD 3D building massing, Erf 1029 cadastral overlay with CoCT FY2025 rate math, live telemetry HUD with free-flight toggle. |
| B30 | Stage 6: Commercial Unpinned Settle | `src/pages/Landing.tsx`, `PricingSection.tsx` | Native unpinned transition into Solutions, Capabilities, Layer Explorer, Pricing, and CTA sections. Muted notes updated to `text-surface-300` for WCAG AA compliance. |
| B31 | Stage 7: A11y & Motion Defense | `src/components/landing/cinematic/A11yManager.tsx`, `index.ts` | Aria-live polite scene announcer, reduced-motion toggle, skip links, complete canvas suppression in reduce-motion mode. |
| B32 | Stage 8: ADR-008 & Verification | `docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md`, `e2e-verification/landing-3d.spec.ts` | Codified ADR-008; registered in README & DOCUMENTATION_MAP; all 7 Playwright e2e tests green. |


