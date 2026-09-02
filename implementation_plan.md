# CapeWise UI/UX, Accessibility & Performance Remediation Plan

## Objectives
1. **Live Playwright Verification**: Autonomous browser navigation across all routes and interactive GIS widgets.
2. **UI/UX Polish (Modern Web & Pro Max)**: Refine micro-interactions, responsive dock layout, elevation hierarchy, and touch targets.
3. **WCAG 2.2 AA Accessibility**: Guarantee aria attributes, focus-visible states, keyboard traversal (⌘K, arrow keys, Esc), and contrast compliance.
4. **Performance Tuning**: Improve First Contentful Paint (FCP) and Time to Interactive (TTI) across map and analytics suites.
5. **Zero Console Messages**: Continuous enforcement of 0 console errors/warnings in production builds.

## Proposed Strategy
- **Phase 1**: Audit interactive widgets (OmniSearch, Map HUD, Detail Drawer, Filter Chips) with Playwright.
- **Phase 2**: Apply Tailwind v4 / index.css design token enhancements (focus-ring, surface contrasts, glassmorphic HUD).
- **Phase 3**: Run Lighthouse & performance micro-optimizations (code splitting, preloading, passive event listeners).
- **Phase 4**: Replay Playwright E2E journey for "5 Retreat Road, Cafda Village" and verify zero regressions.
