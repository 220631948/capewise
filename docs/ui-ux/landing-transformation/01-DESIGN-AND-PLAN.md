<!--
FILE: docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md
PURPOSE: Three differentiated landing-page directions, the recommended one with rationale, the proposed
  section inventory built only from verified material, and the owned file-level implementation plan with
  acceptance criteria and verification matrix. Awaiting approval gate A.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: 2026-10-09: Created from 00-DISCOVERY.md evidence and interview decisions LPD-001..LPD-004.
  2026-10-09 (Gate A): APPROVED — Concept 2 + Batches 0–6. LPD-005 resolved (codify surface-950
  public-editorial carve-out in AGENTS.md §7). LPD-006 resolved (contact path = /register-tenant only;
  no form, no invented pricing). LPD-008 resolved (Batch 0 extended to OnboardingFlow.tsx). Batch 0
  implementation now authorised.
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
