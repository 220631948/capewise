/**
 * ============================================================
 * FILE: eslint-jsx-a11y-legacy-allowlist.mjs
 * PURPOSE:
 *   Tracks legacy TSX files in src/ with pre-existing eslint-plugin-jsx-a11y
 *   violations so eslint.config.js can enforce error-level JSX accessibility
 *   rules on all new and clean files while reporting warnings on legacy debt
 *   until each file is remediated and removed from this list.
 *
 * RESPONSIBILITIES:
 *   - Export JSX_A11Y_LEGACY_ALLOWLIST consumed by eslint.config.js.
 *   - Prevent silent expansion of accessibility lint debt: do not add new
 *     files here; fix jsx-a11y errors in new/modified code instead.
 *
 * ARCHITECTURE ROLE:
 *   Ratcheting baseline for static JSX accessibility linting (WCAG 2.2
 *   SC 2.1.1 Keyboard, SC 4.1.2 Name, Role, Value).
 *
 * KEY ELEMENTS:
 *   - JSX_A11Y_LEGACY_ALLOWLIST: sorted repo-relative paths in src/
 *
 * DEPENDENCIES:
 *   - None (consumed by eslint.config.js)
 *
 * DATA FLOW:
 *   Input:  Static allowlist of legacy src/ paths
 *   Output: File glob list for eslint.config.js warning downgrade block
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initialized with legacy files during eslint-plugin-jsx-a11y
 *     rollout (synced with master: 61 files) so npx eslint "src/" --quiet fails
 *     on any new or clean-file accessibility regression while surfacing warnings
 *     on untouched debt.
 *
 * AI AGENT NOTES:
 *   - Never add newly created files to this allowlist.
 *   - When remediating a file listed below, remove its entry in the same PR.
 * ============================================================
 */

export const JSX_A11Y_LEGACY_ALLOWLIST = [
  'src/components/3d/MassingSimulator.tsx',
  'src/components/TenantSwitcher.tsx',
  'src/components/agent/UnifiedIntelligenceRail.tsx',
  'src/components/ai/AiProviderBadge.tsx',
  'src/components/ai/GisAgentPanel.tsx',
  'src/components/annotations/AnnotationEditor.tsx',
  'src/components/deals/kanban/KanbanCard.tsx',
  'src/components/evidence/EvidenceWorkbench.tsx',
  'src/components/gis/DataAttributionModal.tsx',
  'src/components/map/AddBookmarkDialog.tsx',
  'src/components/map/AddLayerDialog.tsx',
  'src/components/map/ArcGisSpatialGeoprocessingHUD.tsx',
  'src/components/map/CadastreDataTableModal.tsx',
  'src/components/map/DrawingStyleEditor.tsx',
  'src/components/map/ExportDataModal.tsx',
  'src/components/map/FeaturePopup.tsx',
  'src/components/map/FilterPanel.tsx',
  'src/components/map/LayerAttributionBar.tsx',
  'src/components/map/LayerPanel.tsx',
  'src/components/map/MapPresetSelector.tsx',
  'src/components/map/MunicipalitySelector.tsx',
  'src/components/map/OsintVerificationModal.tsx',
  'src/components/map/OverviewMiniMap.tsx',
  'src/components/map/PMTilesLayerToggle.tsx',
  'src/components/map/RecentActivityPanel.tsx',
  'src/components/map/SaveMapDialog.tsx',
  'src/components/map/SiteAssemblyStudio.tsx',
  'src/components/map/SpatialQueryBuilder.tsx',
  'src/components/map/analysis/BufferAnalysisTool.tsx',
  'src/components/map/buffer/ParametricBufferPanel.tsx',
  'src/components/map/drawer/ParcelStatutoryBadgeBar.tsx',
  'src/components/map/openData/CuratedTab.tsx',
  'src/components/map/openData/LiveSearchTab.tsx',
  'src/components/map/rail/RailBookmarksPanel.tsx',
  'src/components/map/rail/RailProjectsPanel.tsx',
  'src/components/map/selection/MultiParcelPortfolioSummary.tsx',
  'src/components/neighborhood/AmenityCategory.tsx',
  'src/components/planning/DevelopmentRightsCard.tsx',
  'src/components/planning/permitwise/OpportunityScoreCard.tsx',
  'src/components/property/TariffEstimator.tsx',
  'src/components/report/ReportPreflightModal.tsx',
  'src/components/search/OmniSearchErrorBoundary.tsx',
  'src/components/search/OmniSearchPalette.tsx',
  'src/components/solar/InsightsTab.tsx',
  'src/components/tax/UdzTaxSimulatorStudio.tsx',
  'src/components/ui/Card.tsx',
  'src/components/valuation/ComparableSalesPanel.tsx',
  'src/components/valuation/ValuationAppealStudioDrawer.tsx',
  'src/components/workspace/PropertyWorkspacePanel.tsx',
  'src/pages/PilotInterestPage.tsx',
  'src/pages/VerifyReportPage.tsx',
  'src/pages/app/ComparePage.tsx',
  'src/pages/app/DashboardPage.tsx',
  'src/pages/app/ProfilePage.tsx',
  'src/pages/app/SuperAdminDashboard.tsx',
  'src/pages/app/SuperAdminUsersPage.tsx',
  'src/pages/app/TasksPage.tsx',
  'src/pages/app/TenantAddUserPage.tsx',
  'src/pages/app/TenantRoleEditPage.tsx',
  'src/pages/app/TenantSettingsPage.tsx',
  'src/pages/app/ValuationAppealsPage.tsx',
];
