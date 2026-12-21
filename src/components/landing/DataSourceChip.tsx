/**
 * ============================================================
 * FILE: src/components/landing/DataSourceChip.tsx
 * PURPOSE:
 *   The provenance pill naming the two geospatial sources CapeWise reads:
 *   City of Cape Town open data and an Esri ArcGIS FeatureServer endpoint.
 *   It is a static, props-free string, so it says the same thing wherever it
 *   is mounted; it does not and cannot describe the content next to it. The
 *   pill names where map layers came from; it asserts no statutory
 *   authority, which the sources themselves do not carry.
 *
 * RESPONSIBILITIES:
 *   - Render the CoCT Open Data / ArcGIS FeatureServer provenance pill
 *   - Provide one shared implementation to kill inline duplication
 *
 * ARCHITECTURE ROLE:
 *   Landing marketing asset. Correct only where the adjacent content is
 *   actually derived from those two sources — the layer-bearing headers in
 *   FeatureCards and SpatialWorkflowStrip. Three of its five mount points sit
 *   beside prose that is derived from neither (CTASection,
 *   CustomerSolutionsSection, PricingSection), which is an open finding in
 *   docs/ui-ux/landing-transformation/02-VERIFICATION.md section A21, not a
 *   behaviour this file claims.
 *
 * KEY ELEMENTS:
 *   - DataSourceChip (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *
 * DATA FLOW:
 *   Input:
 *     None (static provenance string, no props)
 *   Output:
 *     Rendered provenance pill (inline-flex div)
 *
 * CHANGE NOTES:
 *   - 2026-09-09: Extracted from 5 inline copies
 *     (CustomerSolutionsSection, CTASection, FeatureCards,
 *     PricingSection, WorkflowSection) under the section
 *     restructure plan (hero-unified-canvas.md v2.0 section 6.3).
 *   - 2026-10-10: PURPOSE called the labelled layers a "statutory origin".
 *     CoCT open data and an ArcGIS FeatureServer endpoint are a *source*,
 *     not a statutory determination (AGENTS.md §14 advisory-only). The
 *     rendered pill text was already correct and is unchanged; only the
 *     header claim was wrong.
 *   - 2026-10-11: PURPOSE and ARCHITECTURE ROLE claimed this pill "labels
 *     computed/aggregated outputs with their source" and is consumed by
 *     sections that "surface empirical GIS results". Verified all five mount
 *     points: three render it beside marketing prose with no data at all, and
 *     FeatureCards now renders it three lines under a subtitle that says its
 *     rate figures are computed from the product's own FY2025 band table. A
 *     props-free component cannot label anything per-site, so the header no
 *     longer claims it does. Rendered output is unchanged.
 *
 * AI AGENT NOTES:
 *   - Keep Tailwind surface and primary token families only
 *   - Do not re-inline this component in section files; import it
 *   - Do not mount this pill in a section that displays no layer or figure
 *     derived from those two sources. It has no props, so it will silently
 *     attribute that section's prose to CoCT open data and ArcGIS.
 *   - If it must describe different content per section, give it props first;
 *     never widen this string to cover every case.
 * ============================================================
 */

import React from 'react';

export const DataSourceChip: React.FC = () => {
  return (
    <div className="flex items-center gap-1 text-xs font-mono bg-surface-900/50 px-2 py-0.5 rounded-full border border-surface-800/50 backdrop-blur">
      <span className="text-primary-400">CoCT Open Data</span>
      <span className="text-surface-400">/</span>
      <span className="text-primary-400">ArcGIS FeatureServer</span>
    </div>
  );
};
