<!--
  FILE: docs/ai/landing-page-audit.md
  PURPOSE: Evidence-based audit of the CapeWise public landing page ("/"),
           its components, claims, pricing, tokens, animation and 3D/map
           infrastructure. Source of truth for the redesign.
  Last verified: 2026-10-02 (branch feat/landing-page-redesign)
  Evidence basis: direct source inspection + grep verification.
-->

# CapeWise Landing Page Audit

**Scope:** route `/` → `src/pages/Landing.tsx` → `src/components/landing/**` + `src/layouts/PublicLayout.tsx`
**Method:** prefer `package.json`, `README.md`, `AGENTS.md`, `docs/product/*` and current source over historical docs. Every claim carries `path:line` evidence.

---

## 1. Current architecture

### 1.1 Rendered section order on `/` (`src/pages/Landing.tsx:61-101`)

| # | Section | File | Lines |
|---|---------|------|-------|
| 1 | Hero (split narrative + canvas + HUD + sandbox) | `HeroSection.tsx` | 698 |
| 2 | `SectionDivider` "Industry Solutions" | `spatial/SpatialPrimitives` | — |
| 3 | Persona solutions | `CustomerSolutionsSection.tsx` | 418 |
| 4 | `SectionDivider` "Platform Architecture" | — | — |
| 5 | Feature grid | `FeatureCards.tsx` | 265 |
| 6 | `SectionDivider` "Telemetry" | — | — |
| 7 | Metrics strip | `SpatialMetricsStrip.tsx` | 169 |
| 8 | `SectionDivider` "Spatial Story" | — | — |
| 9 | Scroll-driven story | `SpatialStorySection.tsx` | 316 |
| 10 | `SectionDivider` "Compute Chain" | — | — |
| 11 | Workflow pipeline | `SpatialWorkflowStrip.tsx` | 252 |
| 12 | Closing CTA | `CTASection.tsx` | 199 |

Nav/footer/skip-link: `src/layouts/PublicLayout.tsx` (sticky header `:62`, mobile nav `:112`, footer `:133`, skip link `:56`).

### 1.2 Landing file inventory (22 files)

Largest: `HeroSection` 698, `LiveMvpGisCard` 659, `TerrainHeroMap` 590, `CustomerSolutionsSection` 418, `SpatialStorySection` 316, `PricingSection` 297.

---

## 2. Structural defects

| # | Finding | Evidence |
|---|---------|----------|
| S1 | **Pricing is orphaned.** Removed from `Landing.tsx` on 2026-10-01 ("moved to dedicated `/pricing` route") but **no `/pricing` route exists** and no file imports `PricingSection` → pricing is absent from the site. | `Landing.tsx:34`; `grep pricing src/App.tsx` → none |
| S2 | Pricing CTAs `?plan=` are **dead** — `RegisterTenantPage` and `SignUpPage` never read `searchParams`. | grep `plan`/`searchParams` → no match |
| S3 | Pricing **Enterprise CTA routes to `/sources`** (a data catalog), not a contact path. | `PricingSection.tsx:127` |
| S4 | **Stale headers** (AGENTS.md §10): `FeatureCards.tsx:19` says "before PricingSection"; `SpatialStorySection.tsx:5-10,23-25` still describes "a pinned MapLibre canvas" it no longer uses. | as cited |
| S5 | `HeroSection` (698 lines) = orchestrator + HUD + inspect cards + `LiveFiguresButton` — over the §28 400-line threshold. | `HeroSection.tsx` |
| S6 | `HeroCopy.tsx` renders H1 "Cape Town, mapped." but has **no importers** (its own header says `HeroSection` carries its own H1) → dead file + duplicate-H1 risk. | `HeroCopy.tsx:23`; grep → no importers |
| S7 | `SandboxPanel.tsx` (266 lines) has **no importers** → dead code. | grep → no importers |

**Verdict:** `HeroCopy`, `SandboxPanel`, `PricingSection` are unreachable today → dead code *and* a missing conversion section.

---

## 3. Single-WebGL-canvas invariant — ALREADY ENFORCED (docs stale)

- Only one `new maplibregl.Map(` exists under `src/components/landing/`: `TerrainHeroMap.tsx:301`.
- `SpatialStoryMap.tsx:6,19,42` declares: *"Replaces secondary WebGL MapLibre contexts below the fold"*, *"completely eliminates second WebGL MapLibre instance"*, *"Single-WebGL budget invariant: DO NOT import maplibre-gl in this file."*
- Fallbacks: `HeroSceneFallback.tsx` + `ReducedMotionFallback.tsx` (static SVG, `role="img"`, deterministic, EPSG guard), resolved by `decideScene()`.
- Hero is `React.lazy` behind a ~1500 ms size-stable skeleton so the MapLibre chunk never contends with LCP (`HeroSection.tsx:68`).

> **Correction during audit:** I initially flagged `SpatialStorySection` as mounting a second MapLibre canvas. Verification disproved it — the *code* is correct, the *documentation* is stale. The fix is header truth, not architecture.


---

## 4. Fabricated / unverifiable claims (blocking — task §12/§14)

| Location | Claim | Verdict |
|---|---|---|
| `SpatialMetricsStrip.tsx:107` | "340K+ Properties Indexed" | FAIL — contradicts `docs/product/property-intelligence-walkthrough.md:19` "**700k+** Cape Town parcel database" |
| `SpatialMetricsStrip.tsx:110` | "6 Municipal Districts" | FAIL — unverified |
| `SpatialMetricsStrip.tsx:109` | "<2s Spatial Query Response" | FAIL — unverifiable absolute |
| `SpatialMetricsStrip.tsx:125` | "**Real-time** … **every** Cape Town parcel" | FAIL — absolute + unverifiable |
| `CustomerSolutionsSection.tsx:137` | "99.8% CoCT Parcel Match" | FAIL — fabricated metric |
| `CustomerSolutionsSection.tsx:165` | "100% Provenance Trail" | FAIL — fabricated metric |
| `CustomerSolutionsSection.tsx:197` | "<10ms Local Query Latency" | FAIL — fabricated metric |
| `CustomerSolutionsSection.tsx:190,195` | Hartebeesthoek94 Lo19/Lo27 reprojection; **Python/GeoPandas/Jupyter** generation | FAIL — no such code in repo |
| `CustomerSolutionsSection.tsx:193` | "**OGC WFS** feature streaming" | FAIL — not implemented |
| `CustomerSolutionsSection.tsx:163` | "Official **Surveyor-General** erf diagram cross-referencing" | FAIL — unverified |
| `FeatureCards.tsx:85` | "**ArcGIS Pro** Spatial Geoprocessing" | FAIL — actual engine is Turf.js + MapLibre |
| `FeatureCards.tsx:190,128` | "**Salesforce** Acquisition CRM" / "Salesforce-Grade 10-Stage Pipeline" | FAIL — no Salesforce integration anywhere |
| `FeatureCards.tsx:104` | "Sentinel-2 multispectral feeds" live proxy | WARN — STAC-first Earth Observation is architecture decision **D11**, not a shipped landing feature |
| `FeatureCards.tsx:162` | "100% auditable provenance chain from **Surveyor-General** extracts" | FAIL — unverified |
| `CTASection.tsx:115` | "**Join leading** property developers, municipal valuers…" | FAIL — implies existing customers/testimonials |
| `CTASection.tsx:192` | "MapLibre GL **6.6**" | FAIL — stale, `package.json` = `^6.9.0` |
| `CTASection.tsx:133` | "EPSG:4326 · **MPBL Observatory**" | WARN — unverified |

**Genuinely verifiable positives (keep):** SHA-256 via `crypto.subtle.digest` (`LiveMvpGisCard.tsx:148`), Turf geodesic buffer, `coctFY2025()` statutory engine (`CW-VAL-001`), CoCT ArcGIS REST (`CW-DAT-001`), Algolia cadastre search (`CW-PAR-001`), and the POC-6 compute chain (`SpatialWorkflowStrip` mirrors agent-core tool names).

---

## 5. Design-token violations (AGENTS.md §9 — `slate-*` / `white` forbidden)

| File | Offenders |
|---|---|
| `Landing.tsx:62` | `bg-slate-950`, `text-white` (page root) |
| `PricingSection.tsx:137,161,171,222-236` | `border-slate-800`, `bg-slate-800`, `text-slate-300/400`, `text-white` |
| `FeatureCards.tsx:221,226,229` | `bg-slate-800`, `border-slate-700`, `text-slate-300`, `text-white` |
| `SpatialMetricsStrip.tsx:93` | `text-white` |


---

## 6. Pricing audit

**Current (`PricingSection.tsx:69-130`)**

| Tier | Monthly | Annual (per month) | Stated saving |
|---|---|---|---|
| Analyst Pro | R1 450 | R1 190 | "Save 20%" |
| Studio Team | R4 850 | R3 950 | "Save 20%" |
| Enterprise / Municipal | custom | — | — |

**Defects**

1. **"Save 20%" is false.** Analyst 1450→1190 = **17.9 %**; Studio 4850→3950 = **18.6 %**. Annual totals R17 400→R14 280 and R58 200→R47 400.
2. **No canonical pricing model** exists (grep `priceMonthly|tier|plan|entitlement|subscription|quota` in `src/` → only `PricingSection`).
3. **No backend entitlement enforcement** found → every "unlimited" claim is unsupported.
4. **Unverifiable features:** "Unlimited Seats", "Dedicated Private Firestore DB Partition", "Direct ArcGIS REST / OGC WFS API Streaming", "Custom SSO (SAML/Okta)", "99.9% SLA & Dedicated Account Engineer", "Offline Python/GeoPandas Notebook Generation", "Unlimited Custom Layer & Shapefile Uploads", "Cryptographic SHA-256 Sealed Due Diligence PDFs".
5. **Token violations** throughout (§5).
6. **Positioning:** R1 450 / R4 850 per seat far exceeds verified SA comparables for a Beta-stage product → not credible (see `landing-page-pricing-research.md`).

---

## 7. Animation & scroll infrastructure

- **Present:** `motion@13`, `framer-motion@13`, `@react-spring/web@10`, `d3`, `recharts`.
- **Absent:** `three`, `lenis`, `animejs`, `gsap`, `splitting` — no dependency, no CDN, no dynamic import (grep across `src/`, `index.html`, `vite.config.ts`, `package.json`).
- **Pattern:** `whileInView` + `viewport={{ once: true }}` + `useReducedMotion` is used consistently and correctly (e.g. `SpatialWorkflowStrip.tsx:200-203`).
- **Motion-hierarchy violations (decoration only, compete with the Level-4 hero):** `.layer-shimmer` (`index.css:488`), `.spatial-scan-line` (`:440`), `.spatial-pulse-beacon` (`:469`), inline marquee (`SpatialMetricsStrip.tsx:157`) — all infinite. They pause under reduced motion (`index.css:515`) but still run while visible.
- **Smooth scrolling:** none — no Lenis, no `scroll-behavior`, **and no anchor navigation in `PublicLayout`** → a scroll library would solve a problem that does not exist yet.

---

## 8. SEO

- `index.html`: static title/description/canonical `https://capewise.co.za/`, OG + Twitter, **no JSON-LD**.
- Canonical domain ≠ deployed domain (`capewise-fd-dev.web.app`, AGENTS.md §8) → needs an explicit decision.
- Heading hierarchy is untrustworthy until the orphan `HeroCopy` H1 is resolved.

---

## 9. Performance risks

1. `HeroSection` correctly `React.lazy`-loads heavy canvases — keep.
2. Infinite CSS animations run whenever visible (§7).
3. `dangerouslySetInnerHTML` style injection on render.
4. `LandingMiniMap` can mount twice (`CustomerSolutionsSection.tsx:348`, `LiveMvpGisCard.tsx:260`) **in addition to** the hero canvas — must be viewport-gated so the single-canvas *intent* holds even though the hero remains unique.

---

## 10. Dependency verdict (§29)

**Net new runtime dependencies: ZERO.**

| Library | Verdict | Why existing deps suffice |
|---|---|---|
| Three.js | REJECT | MapLibre already does terrain + `fill-extrusion`; ~150 KB, second render path, context-loss surface, no non-map 3D need identified |
| Lenis | REJECT | no anchor-scroll problem; native + `motion` `useScroll` suffice |
| Anime.js | REJECT | Motion covers counters (`useInView` + rAF), entrances, scroll reveals |
| GSAP / Splitting.js / Iconify | REJECT | lucide + Motion cover; text-splitting is fragile for a11y |
| Any CDN script | REJECT | CSP/SSR risk with zero benefit |

---

*Last verified: 2026-10-02 — branch `feat/landing-page-redesign`*

`src/index.css:523-537` `.landing-dark-editorial` pins surface tokens to the dark-editorial palette — so `surface-950` is the correct root token, **not** `slate-950`. `ReducedMotionFallback.tsx` uses raw hex **inside SVG only** and documents it as a deliberate exception (`:49`) — acceptable.

Also `SpatialMetricsStrip.tsx:157-165` injects `<style dangerouslySetInnerHTML>` for a marquee keyframe — it belongs in `index.css` (single-stylesheet discipline, `index.css:16`).
