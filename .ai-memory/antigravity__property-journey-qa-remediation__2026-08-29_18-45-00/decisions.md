# Key Decisions & Invariants
1. **Production Build Benchmark**: Audited optimized static/server bundles via `npm run build` with granular vendor chunking in `vite.config.ts` (`vendor-gis`, `vendor-charts`).
2. **Complete SEO & PWA Metadata**: Added full OpenGraph, Twitter card, theme-color, canonical URL, and font preconnect tags to `index.html`.
3. **Unified OmniSearch**: Consolidated all competing embedded search bars into the global `Cmd/Ctrl+K` Omni-Search palette. Left navigation retains an accessible trigger button.
4. **Developer Telemetry Gated**: Developer diagnostics (`SpatialDiagnosticsOverlay`) are strictly gated behind `super_admin` role or `Ctrl+Shift+D` debug mode, ensuring clean production HUDs.
5. **Canvas Ergonomics**: Maintained >=75% map canvas visibility on standard desktop viewports and active drawer auto-minimization for secondary tools.
