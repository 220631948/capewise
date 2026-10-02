<!--
  FILE: docs/ai/landing-page-implementation-plan.md
  PURPOSE: Approved implementation plan for the CapeWise landing-page
           redesign: architecture, section IA, file ownership, animation/
           map/3D/dependency/pricing/responsive/a11y/perf/testing strategy.
  Last verified: 2026-10-02 | Status: APPROVED (full scope, pricing on "/")
-->

# Landing Page Implementation Plan

**Goal:** turn `/` into a credible Cape Town geospatial-intelligence gateway that demonstrates the real product, tells the truth, and stays fast.
**Architecture:** single-page section composition (unchanged) + one canonical pricing module + truth-corrected copy + token-clean styling. **No new runtime dependency.**

---

## 0. Global constraints (binding on every task)

- **One primary WebGL canvas** — only `TerrainHeroMap` may construct a MapLibre map. Never import `maplibre-gl` in another landing file.
- **No fabricated claims** — every factual line maps to `docs/product/feature-registry.md` or verified source.
- **Tokens only** — `primary-*`, `surface-*`, `state-*`, `focus-ring`, `fynbos-green`, `fynbos-gold`. No raw hex / `white` / `black` / `slate-*` / `zinc-*`.
- **Never hardcode CoCT rate factors** (0.0063 / 0.0126) — delegate to `coctFY2025()`.
- **No new runtime dependency** without re-approval.
- **FILE: header required** on every create/edit (AGENTS.md §10); existing headers must be updated to stay truthful.
- **Reduced motion is first-class**; static fallback stays equal-information.
- Stage **only** files I authored (the 204 unrelated staged entries stay untouched).

---

## 1. Target section IA

```
1  Navigation              PublicLayout + section anchors (desktop), mobile row kept
2  Hero / Living Cape Town HeroSection (TerrainHeroMap — sole WebGL canvas)
3  Proposition band        NEW PropositionStrip (one idea, no fake numbers)
4  Interactive showcase    HeroSection sandbox → LiveMvpGisCard (lazy)
5  Property intelligence   CustomerSolutions "property" half (metrics removed)
6  Spatial analysis        SpatialWorkflowStrip (POC-6 chain, real)
7  Planning / zoning       CustomerSolutions "planning" half + FeatureCards card
8  Environmental           only where registry-backed
9  Terrain / urban context SpatialStorySection (SVG, zero-WebGL — keep)
10 Data provenance         NEW DataSourcesStrip → /sources (real catalog)
11 Parcel → decision       SpatialWorkflowStrip (5-stage, mirrors agent-core)
12 Feature ecosystem       FeatureCards (claims corrected)
13 Pricing                 PricingSection RESTORED onto "/" from src/data/pricing.ts
14 FAQ                     NEW FaqSection (registry-backed)
15 Final CTA               CTASection (customer claim removed, version corrected)
16 Footer                  PublicLayout
```

Cut: fabricated persona metrics, fake telemetry stats, decorative shimmer/scan/marquee.

---

## 2. File ownership matrix (§28)

| FILE | CURRENT | PROPOSED | WHY IT CHANGES | NEW STATE | REMOVED STATE | VISUAL RESPONSIBILITY | NON-RESPONSIBILITIES |
|---|---|---|---|---|---|---|---|
| `src/pages/Landing.tsx` | section orchestration | + mounts `PricingSection`, `FaqSection`, `PropositionStrip`; token-clean root | restore pricing, honest IA | — | `slate-950` root | page rhythm | no map logic, no copy |
| `src/data/pricing.ts` | (new) | **single source of truth**: tiers + computed savings | §19 forbids contradictory prices | `PricingTier[]`, `computeAnnualSaving()` | — | none | no rendering |
| `landing/PricingSection.tsx` | orphaned 3-tier table, false claims | render-only consumer of `pricing.ts`, token-clean, verified features, fixed CTAs | accuracy + tokens + a11y | reads data module | hardcoded `PLANS`, `slate-*`, "Save 20%" | card layout | no pricing model |
| `landing/SpatialMetricsStrip.tsx` | animated fake stats | honest capability counters, marquee CSS to `index.css` | fabricated stats | derived counts | `340K+`, inline `<style>` | counters | no network |
| `landing/FeatureCards.tsx` | 6 cards w/ ArcGIS Pro + Salesforce | 6 cards, all registry-backed | truth | — | fabricated brand claims | grid | no data fetch |
| `landing/CustomerSolutionsSection.tsx` | 4 personas w/ 99.8 %/100 %/<10 ms | personas only, metrics removed, real capabilities | truth + length | — | fabricated metrics | persona cards | no WebGL inflation |
| `landing/CTASection.tsx` | closing CTA | corrected copy (no customer claim, MapLibre 6.9) | truth | — | fake social proof | closing CTA | no data |
| `landing/HeroSection.tsx` | 698-line orchestrator | orchestrator; extract `LiveFiguresButton` + `SpatialCommandHUD` | §28 monster guard | 2 extracted files | — | hero | no new canvas |
| `landing/FaqSection.tsx` | (new) | verified FAQ accordion (a11y) | required IA item | new | — | accordion | no pricing |
| `landing/PropositionStrip.tsx` | (new) | single value-proposition band | §4 item 3 | new | — | band | no stats |
| `landing/DataSourcesStrip.tsx` | (new) | provenance → `/sources` | §15 | new | — | strip | no logos/partners |
| `src/index.css` | tokens + landing utilities | + marquee keyframe, RM-gated `scroll-behavior` | single stylesheet | marquee | inline `<style>` | tokens only | — |

---

## 3. Animation strategy (existing `motion/react` only)

- **Level 4 (hero/spatial):** the *only* continuous motion — camera sweep, story camera. Everything else stops.
- **Level 3 (section reveals):** `whileInView` + `once` + `useReducedMotion` (already the codebase pattern, e.g. `SpatialWorkflowStrip.tsx:200-203`).
- **Level 2/1:** CTA/card hover transitions only; no infinite decoration.
- **Remove:** `.layer-shimmer`, `.spatial-scan-line`, inline marquee → one RM-gated keyframe in `index.css`.
- **Counters:** keep `useInView` + rAF (already cancelled on unmount, `SpatialMetricsStrip.tsx:76-79`) but back them with verifiable numbers.
- **Smooth scroll:** native `scroll-behavior: smooth` inside `@media (prefers-reduced-motion: no-preference)` — **no Lenis**.

## 4. Map strategy

- `TerrainHeroMap` remains the sole map; `HeroCanvasBridge` remains the only imperative surface.
- Layer toggles / mode switch / inspect cards unchanged (they work).
- `SpatialStorySection` stays zero-WebGL (SVG) — **fix its stale header**, do not reintroduce a canvas.
- Below-fold `LandingMiniMap` instances stay `React.lazy` and viewport-gated.

## 5. 3D strategy

**No Three.js.** MapLibre already provides terrain DEM, pitch/bearing and `fill-extrusion`. Three.js would add a second render path, ~150 KB, context-loss handling and duplicate geospatial responsibility for zero storytelling gain. The "3D/terrain" IA slot is served by the pitched hero + the SVG story section.

## 6. Dependency strategy

**Zero new runtime dependencies.** Rejections and reasons: `landing-page-audit.md` §10.

## 7. Responsive strategy

| Width | Behaviour |
|---|---|
| 390 × 844 | hero → static `ReducedMotionFallback` composition or reduced-DPR canvas; stacked sections; pricing 1-col; nav → mobile row; no marquee |
| 768 × 1024 | 2-col grids; story renders static parity cards |
| 1024 × 768 | hero split begins |
| 1280+ | full split hero + HUD |
| 1600 / 1920 | capped at `max-w-7xl`, no stretched measure |

Rule: **mobile is a designed layout, not a squeeze** — expensive WebGL, pulse/marquee animation and complex interactions collapse while the product story survives.

## 8. Accessibility

- exactly one `h1`; `h2` per section; `h3` within — verified after `HeroCopy` resolution.
- keep skip link, `focus-visible` outlines, ≥44 px targets, `role=switch` + `aria-checked` on the billing toggle (never revert).
- `prefers-reduced-motion` respected everywhere; no un-gated infinite animation.
- Escape/focus order for accordion + toggles; decorative icons `aria-hidden`.

## 9. Performance

- no new deps → no bundle growth; keep `React.lazy` for canvases; defer `FaqSection`/`PricingSection` with `whileInView`.
- kill infinite decorative CSS animations.
- no `requestAnimationFrame` for off-screen sections.
- record LCP / CLS / INP in the visual-QA doc.

## 10. Testing

`npx eslint --quiet "src/"` · `npx tsc --noEmit` · `npm run build` · `npm run test:security` · `npm run test:planning` · browser QA at 7 viewports + reduced-motion with screenshots → `docs/ai/landing-page-visual-qa.md`.

---

*Status: APPROVED — execution on `feat/landing-page-redesign`.*

| `src/layouts/PublicLayout.tsx` | header/footer | + section anchors & nav labels | wayfinding | anchors | — | nav | no map |
| `index.html` | SEO head | + JSON-LD, corrected title/desc | §25 | JSON-LD | — | — | no inline scripts |

**Splits, not rewrites:** `HeroSection` → `hero/SpatialCommandHUD.tsx` + `hero/LiveFiguresButton.tsx`, preserving the single-canvas contract.
