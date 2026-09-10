/**
 * ============================================================
 * FILE: src/components/landing/DataSourceChip.tsx
 * PURPOSE:
 *   Single canonical data-source provenance pill used across all
 *   CapeWise landing sections. Labels computed/aggregated outputs
 *   with their statutory origin (CoCT open data / ArcGIS
 *   FeatureServer) to reinforce the platform's evidence-led
 *   provenance contract.
 *
 * RESPONSIBILITIES:
 *   - Render the CoCT Open Data / ArcGIS FeatureServer provenance pill
 *   - Provide one shared implementation to kill inline duplication
 *
 * ARCHITECTURE ROLE:
 *   Landing marketing asset consumed by section components that
 *   surface empirical GIS results; keeps provenance labeling
 *   consistent and token-correct (surface and primary families only).
 *
 * KEY ELEMENTS:
 *   - DataSourceChip (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing provenance)
 *   Output:
 *     Rendered provenance pill (inline-flex div)
 *
 * CHANGE NOTES:
 *   - 2026-09-09: Extracted from 5 inline copies
 *     (CustomerSolutionsSection, CTASection, FeatureCards,
 *     PricingSection, WorkflowSection) under the section
 *     restructure plan (hero-unified-canvas.md v2.0 §6.3).
 *
 * AI AGENT NOTES:
 *   - Keep Tailwind surface and primary token families only
 *   - Do not re-inline this component in section files; import it
 * ============================================================
 */

import React from "react";

export const DataSourceChip: React.FC = () => {
  return (
    <div className="flex items-center gap-1 text-xs font-mono bg-surface-900/50 px-2 py-0.5 rounded-full border border-surface-800/50 backdrop-blur">
      <span className="text-primary-400">CoCT Open Data</span>
      <span className="text-surface-400">/</span>
      <span className="text-primary-400">ArcGIS FeatureServer</span>
    </div>
  );
};