/**
 * ============================================================
 * FILE: src/constants/starterProjectTemplates.ts
 * PURPOSE:
 *   Canonical Cape Town starter project templates shared across the
 *   /app/projects and /app/dashboard empty states.
 *
 * RESPONSIBILITIES:
 *   - Export STARTER_PROJECT_TEMPLATES with title and subtitle metadata
 *   - Provide StarterProjectTemplate type for dashboard and projects UI
 *
 * ARCHITECTURE ROLE:
 *   Shared presentation constant consumed by ProjectsPage and TriPanelDashboard.
 *
 * KEY ELEMENTS:
 *   - STARTER_PROJECT_TEMPLATES
 *   - StarterProjectTemplate
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input:  Static template definitions
 *   Output: One-click starter project cards in empty states
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted from ProjectsPage.tsx so /app/dashboard and
 *     /app/projects share one authoritative template catalog.
 *
 * AI AGENT NOTES:
 *   - ProjectsPage.tsx re-exports STARTER_PROJECT_TEMPLATES for backwards
 *     compatibility with existing imports and unit tests.
 * ============================================================
 */

export const STARTER_PROJECT_TEMPLATES = [
  {
    title: 'Sea Point Infill Feasibility',
    subtitle: 'GR4 zoning, bulk & height checks along the Atlantic Seaboard',
  },
  {
    title: 'Camps Bay Residential Comps',
    subtitle: 'Municipal valuation benchmarks and SR1 parcel comparisons',
  },
  {
    title: 'Woodstock Mixed-Use Rezoning',
    subtitle: 'UDZ boundary, transit proximity, and development precedents',
  },
] as const;

export type StarterProjectTemplate = (typeof STARTER_PROJECT_TEMPLATES)[number];
