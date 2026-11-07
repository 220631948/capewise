<!--
FILE: docs/qa/performance-audit.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Performance Audit — Measured Bottlenecks + Deferral Plan (2026-09-05)

Baselines (project runner, 2026-09-05, pre-change): landing P33 / map P58
(A100/BP100/SEO100 both; map BP96). Bottleneck ranking from static
import-graph + init-timing forensics (file:line verified; INFERRED = needs
field measurement).

## Bottlenecks (ranked)

- B1 — Landing chunk contained the authenticated shell (`AppLayout` →
  `OmniSearchPalette` → algolia + firebase/ai + turf) + 6 non-landing public
  pages (all eager in `App.tsx:61-76`). Highest LCP/TBT leverage.
- B2 — Six public pages eager (same anchor). Pure dead weight on `/`.
- B3 — Firebase/Auth/Firestore/seed/health boot on every route incl. `/`
  (`firebase.ts:54-57`, `AuthContext:184-260`, `App.tsx:147-176`).
- B4 — `motion/react` in initial chunk via 8 eager landing sections +
  scroll-linked 200vw 3D backdrop; hero entrance JS-gated.
- B5 — Map chunk: full `d3` star-import, full `turf` namespace, eager draw
  stack + `@vis.gl` + command bar inside `MapPage`.
- B6 — Google Fonts: 12 faces, correct non-blocking pattern, swap cost remains.
- B7 — Remote texture + zero tile-origin hints.
- B8 — `#map-canvas` CSS filter + backdrop-blur + no content-visibility.
- B9 — Diagnostics + `/api/health` on every route.

## Deferral plan disposition (P1–P9)

- P1 DONE: `AppLayout` + SignIn/SignUp/Register/Sources/SourceDetail/Onboard
  → `React.lazy` (`App.tsx`). Build proof: `AppLayout-*.js`,
  `SignInPage-*.js`, … exist as separate chunks; landing entry
  `index-*.js` 117KB (36KB gzip).
- P2 REVERTED (evidence-driven): `OmniSearchPalette` lazy split delayed the
  header trigger past e2e 03's 8s cold-dev budget (failure screenshot proved
  full render, trigger hydrating late). Palette is primary /app chrome — back
  to eager. Landing win unaffected (AppLayout route-split intact).
- P3 PARTIAL: diagnostics + `/api/health` gated to `/app/*` (`App.tsx`
  useEffect). Firebase/Auth/Firestore boot NOT deferred — auth state drives
  the public header (sign-in/workbench); deferring would flip header state
  and shift layout. Documented residual (also source of the NID cookie, §BP).
- P4 PARTIAL: `ThreeDMapBackground` lazy (`Suspense fallback={null}`,
  `ThreeDMapBackground-*.js` separate chunk). Section-level IO-gating NOT
  applied (complexity/risk; below-fold sections already hydrate post-LCP;
  hero itself untouched for LCP safety).
- P5 PARTIAL: d3 full-star → named `d3-scale`/`d3-scale-chromatic` imports
  (2 call sites, build-verified). Turf namespace kept: Rollup statically
  resolves `turf.X` member access in prod; rewriting 16 fns across the
  6368-line orchestrator was judged risk > benefit. Draw/AI/3D tool-gating
  NOT applied (tools must mount listeners at canvas init; lazy-mounting
  them risks tool-state races).
- P6 NOT APPLIED: font weights trimmed nowhere — global families serve the
  whole app; subsetting is a design-system decision for owners.
- P7 DONE: preconnect (Esri) + dns-prefetch (CARTO/demotiles) in
  `index.html`; landing noise inlined (zero third-party image origins on `/`).
- P8 PARTIAL: no `content-visibility` added (sticky-positioned descendants
  make it unsafe); map canvas filter left (visual identity).
- P9 PREVENTIVE: `public/` has no raster media; policy recorded for future
  imagery (AVIF/WebP + dimensions + lazy below fold, never lazy LCP).

## Blockers (honest-max documentation)

- Google Map Tiles session 404 (Map Tiles API/billing disabled) + CoCT
  ArcGIS MapServer 500 (upstream down): external, evidenced by client
  graceful-degradation + error toast in live screenshot; not code-fixable.
- Firebase Auth `usegapi=1` iframe pulls `apis.google.com/js/api.js` (NID
  third-party cookie): fails newer-Lighthouse BP audits; removing auth from
  public routes would regress header behavior — rejected with rationale.
- Perf category not computable in this dev environment (audit time-limit
  exceeded on the heavy GIS page); verdicts rest on chunk-structure proof +
  dev smoke, not a post-change P-score. No score invented.
