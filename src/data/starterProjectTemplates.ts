/**
 * ============================================================
 * FILE: src/data/starterProjectTemplates.ts
 * PURPOSE:
 *   Shared Cape Town starter project templates used in zero-project empty
 *   states across /app/projects and /app/dashboard for one-click workspace
 *   creation.
 *
 * RESPONSIBILITIES:
 *   - Define the StarterProjectTemplate contract
 *   - Export canonical Cape Town starter project templates
 *
 * ARCHITECTURE ROLE:
 *   Shared static onboarding catalog consumed by ProjectsPage and
 *   TriPanelDashboard without duplicating template definitions.
 *
 * KEY ELEMENTS:
 *   - StarterProjectTemplate interface
 *   - STARTER_PROJECT_TEMPLATES constant
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data module)
 *
 * DATA FLOW:
 *   Input:
 *     Imported by ProjectsPage and TriPanelDashboard
 *   Output:
 *     Readonly list of starter template titles and subtitles
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted from src/pages/app/ProjectsPage.tsx so both
 *     /app/projects and /app/dashboard share the same one-click templates.
 *
 * AI AGENT NOTES:
 *   - Keep titles and subtitles concise and free of internal jargon.
 * ============================================================
 */

export interface StarterProjectTemplate {
  readonly title: string;
  readonly subtitle: string;
}

export const STARTER_PROJECT_TEMPLATES: readonly StarterProjectTemplate[] = [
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
