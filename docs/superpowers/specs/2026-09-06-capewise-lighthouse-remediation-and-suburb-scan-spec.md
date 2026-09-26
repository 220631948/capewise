<!--
 * ============================================================
 * FILE: docs/superpowers/specs/2026-09-06-capewise-lighthouse-remediation-and-suburb-scan-spec.md
 * PURPOSE:
 *   Authoritative architectural and implementation specification resulting
 *   from the /grill-me multi-dimensional interview for CapeWise /app/map
 *   remediation, 100% Lighthouse target, and Track B Suburb Scan integration.
 *
 * RESPONSIBILITIES:
 *   - Document architectural decisions across all 8 probed dimensions
 *   - Define code-splitting and bundle partitioning boundaries
 *   - Specify runtime diagnostic stabilization in mapsDiagnostics.ts
 *   - Define GitHub Actions CI/CD secret scanning and Firebase Hosting release
 *   - Detail MapLibre Track B Suburb Scan & Valuation Anomaly layer specs
 *
 * ARCHITECTURE ROLE:
 *   Design contract and execution blueprint for the CapeWise engineering team.
 * ============================================================
 -->

# CapeWise \`/app/map\` 100% Lighthouse, Viewport Zero-Occlusion & Suburb Scan Spec

**Date:** 2026-09-06  
**Status:** Approved via \`/grill-me\` Architectural Interview  
**Target Surface:** \`/app/map\` (Authenticated WebGIS Workspace), \`/\` (Landing Page)  
**Deployment Target:** Firebase Hosting (\`https://capewise-fd-dev.web.app\`)  

---

## 1. Architectural Decisions Across 8 Dimensions

### Dimension 1: Architecture & Boundaries (Viewport & Zero-Occlusion)
* **Docked Collapsible Architecture:** Floating panels (FilterPanel, LayerPanel, DrawToolbar, PropertyDrawer) are unified into a sliding docked layout (left/bottom) that automatically minimizes into a collapsed state whenever the user initiates spatial drawing or clicks into the map canvas.
* **Modal Decoupling (\`React.lazy\` + \`Suspense\`):** All secondary analytical monoliths:
  - \`CadastreDataTableModal\`
  - \`OpenDataPortalExplorerModal\`
  - \`SiteAssemblyStudio\`
  - \`MCDASuitabilityStudio\`
  - \`BatchValuationAnomalyModal\`
  are converted to dynamic lazy imports. They will not be parsed or evaluated during initial map bootup.

### Dimension 2: Data & State Lifecycle
* **Algolia Search Graceful Fallback:** Suppress \`Index properties_index does not exist\` console errors in dev/staging. If the Algolia index is missing or throws, fallback silently to local property search without spraying red/yellow warnings into the browser console.
* **Spatial Interchange Invariants:** All stored/interchange geometries strictly adhere to standard EPSG:4326 WGS84 \`[longitude, latitude]\`. Visual rendering reprojects via MapLibre to Spherical Mercator EPSG:3857 on-the-fly.

### Dimension 3: Failure & Recovery (Diagnostics Stabilization)
* **Idle & Guarded Execution:** In \`src/utils/mapsDiagnostics.ts\` (and any related diagnostics hooks):
  - Probes run inside \`requestIdleCallback\` (with a 2000ms \`setTimeout\` fallback).
  - Diagnostic state updates are guarded by \`isMounted\` checks and an \`AbortController\`.
  - Recursive state calls are removed, eliminating the \`Maximum update depth exceeded\` loop and reducing bootup Total Blocking Time (TBT) from 33,990ms to < 200ms.

### Dimension 4: UX, Interaction & Accessibility (Target 100 A11y)
* **Accessible Name Calculation:** Search trigger buttons in \`MapPage.tsx\`, \`OmniSearchPalette.tsx\`, and headers include their visible \`kbd\` text ("⌘ K") inside their \`aria-label\`:  
  \`aria-label="Search address, erf, AI spatial query, layers. Command K."\`
* **WCAG 2.5.8 Touch Target Compliance:** All interactive controls (e.g. range sliders for layer opacity, zoom triggers, icon buttons) maintain a minimum hit target bounding box of 24x24px (standard 44x44px for primary buttons).
* **Focus & Reduced Motion:** Respect \`prefers-reduced-motion\` via \`MotionConfig\` and enforce clear \`focus-ring\` CSS variables across all interactive map elements.

### Dimension 5: Performance & Bundle Partitioning (Target 100 Performance)
* **Vite \`manualChunks\` Partitioning (\`vite.config.ts\`):**
  - \`vendor-gis\`: \`maplibre-gl\`, \`@vis.gl/*\`, \`deck.gl/*\`, \`@turf/*\`
  - \`vendor-charts\`: \`recharts\`, \`d3\` (loaded strictly on-demand)
  - \`vendor-firebase\`: \`firebase/app\`, \`firebase/auth\`, \`firebase/firestore\`, \`firebase/storage\`
  - \`vendor-ui\`: \`@radix-ui/*\`, \`lucide-react\`, \`class-variance-authority\`, \`clsx\`, \`tailwind-merge\`
  - \`vendor-react\`: \`react\`, \`react-dom\`, \`react-router\`
* **Asset Caching in \`firebase.json\`:** Ensure \`/assets/**\` is served with \`Cache-Control: public, max-age=31536000, immutable\`.

### Dimension 6: Security, Trust & Secret Scanning
* **Git Hygiene:** Update \`.gitignore\` to explicitly exclude:
  - \`.agents/\`
  - \`.omg/\`
  - \`.ai-memory/\`
  - \`.claude/\`
  - \`*.env*\` (except \`.env.example\`)
  - \`secure_vault/\`
  - \`seeded_credentials.json\`
* **Secret Scanning Gate:** Gitleaks action running on all PRs and pushes to block any commit containing AWS, Firebase, or Google API secret keys.

### Dimension 7: Ops & Observability (GitHub Actions CI/CD)
* **Pipeline Configuration (\`.github/workflows/ci.yml\`):**
  1. **Secret Scanning:** \`gitleaks/gitleaks-action\`
  2. **Code Quality:** \`npm run lint\` (\`eslint --quiet "src/"\`)
  3. **Type Integrity:** \`npx tsc --noEmit\`
  4. **Production Build:** \`npm run build\`
  5. **Automated Deployment:** Deploy to Firebase Hosting (\`capewise-fd-dev\`) on pushes to \`master\`.

### Dimension 8: Product Feature — Track B Suburb Scan Map Overlay
* **MapLibre Layer Specification:**
  - **Source ID:** \`suburb-valuation-anomaly-source\` (GeoJSON FeatureCollection representing City of Cape Town sub-councils and high-anomaly parcel clusters).
  - **Visual Hierarchy:** Choropleth fill based on anomaly density (GV2022 vs GV2025 >30% jump) with color-coded severity:
    - Amber/Orange: 30% - 50% jump
    - Crimson/Red: >50% jump
  - **Interaction:** Clicking an anomaly cluster opens the **Valuation Anomaly & MPRA Appeal Packet Drawer**, allowing 1-click generation of statutory objection packets.

---

## 2. Implementation Checklist

- [ ] **Phase 1 — Git Hygiene & Security Baseline**
  - [ ] Update \`.gitignore\` with \`.agents/\`, \`.omg/\`, \`.ai-memory/\`, \`.claude/\`.
  - [ ] Create \`.github/workflows/ci.yml\` with Gitleaks, lint, tsc, and Firebase deploy.
- [ ] **Phase 2 — Diagnostics & Console Zero-Warning Hardening**
  - [ ] Refactor \`src/utils/mapsDiagnostics.ts\` with \`requestIdleCallback\` and \`isMounted\` checks.
  - [ ] Gracefully catch Algolia search index exceptions without console errors.
- [ ] **Phase 3 — Code-Splitting & Zero-Occlusion Layout**
  - [ ] Wrap \`CadastreDataTableModal\`, \`OpenDataPortalExplorerModal\`, \`SiteAssemblyStudio\`, \`BatchValuationAnomalyModal\` in \`React.lazy\` and \`Suspense\`.
  - [ ] Ensure sidebar and control panels auto-collapse during active drawing or canvas interaction.
- [ ] **Phase 4 — Vite Bundle Partitioning**
  - [ ] Update \`vite.config.ts\` \`rollupOptions.output.manualChunks\` to split \`vendor-gis\`, \`vendor-charts\`, \`vendor-firebase\`, \`vendor-ui\`.
  - [ ] Verify \`npm run build\` outputs clean, isolated chunks without multi-megabyte monoliths.
- [ ] **Phase 5 — Track B: Suburb Scan & Anomaly Map Layer**
  - [ ] Add \`SuburbScanLayer.tsx\` under \`src/components/map/\`.
  - [ ] Connect click events to MPRA objection packet launcher.
- [ ] **Phase 6 — Live Verification & Deployment**
  - [ ] Run dev server, inspect \`/app/map\` via Chrome DevTools MCP (verify 0 console errors/warnings).
  - [ ] Run Lighthouse audit on desktop/mobile for \`/app/map\` and verify 100% across all 4 categories.
  - [ ] Deploy to Firebase Hosting (\`firebase deploy --only hosting\`) and verify live site.
