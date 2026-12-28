/**
 * ============================================================
 * FILE: src/components/planning/planningWorkflow.ts
 * PURPOSE:
 *   Canonical workflow pillar grouping, studio metadata, URL tab validation,
 *   and inline availability badge derivation for /app/planning.
 *
 * RESPONSIBILITIES:
 *   - Group the 11 planning studios into 4 planner workflow pillars:
 *       1. Overview & Briefings (observatory, reports)
 *       2. Site & Zoning (housing, infrastructure, screening, tax_udz)
 *       3. Field & Community (change, community)
 *       4. Spatial Layers & Resilience (accessibility, climate, hotspots)
 *   - Validate ?tab= query parameter values and derive the active pillar
 *   - Derive inline 'Gated' or 'Preview' availability badges from workspace
 *     studio provenance before users click into a studio
 *
 * ARCHITECTURE ROLE:
 *   Shared pure navigation model consumed by usePlanningWorkspace.ts,
 *   PlanningPage.tsx, and planning unit tests.
 *
 * KEY ELEMENTS:
 *   - StudioTab, PlanningPillarId, StudioBadgeKind
 *   - PLANNING_WORKFLOW_PILLARS, DEFAULT_STUDIO_TAB
 *   - isValidStudioTab, getPillarForStudio, getPillarDefinition,
 *     getDefaultStudioForPillar, getStudioAvailabilityBadge
 *
 * DEPENDENCIES:
 *   - @/types/planning (PlanningWorkspaceResponse, StudioProvenance)
 *
 * DATA FLOW:
 *   Input: URL ?tab= string and PlanningWorkspaceResponse payload
 *   Output: validated StudioTab, derived PlanningPillarId, and StudioBadgeKind
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace the 11-item flat tab bar on /app/planning
 *     with 4 workflow pillars and inline clearance badges.
 * ============================================================
 */

import type { PlanningWorkspaceResponse, StudioProvenance } from '@/types/planning';

export type StudioTab =
  | 'observatory'
  | 'housing'
  | 'infrastructure'
  | 'accessibility'
  | 'change'
  | 'hotspots'
  | 'climate'
  | 'community'
  | 'screening'
  | 'reports'
  | 'tax_udz';

export type PlanningPillarId =
  | 'overview'
  | 'site_zoning'
  | 'field_community'
  | 'spatial_resilience';

export type StudioBadgeKind = 'Gated' | 'Preview' | null;

export interface PlanningStudioDefinition {
  id: StudioTab;
  label: string;
  pillarId: PlanningPillarId;
}

export interface PlanningPillarDefinition {
  id: PlanningPillarId;
  label: string;
  description: string;
  studios: readonly PlanningStudioDefinition[];
}

export const DEFAULT_STUDIO_TAB: StudioTab = 'observatory';

export const PLANNING_WORKFLOW_PILLARS: readonly PlanningPillarDefinition[] = [
  {
    id: 'overview',
    label: 'Overview & Briefings',
    description: 'Suburb indicators and compiled advisory dossiers',
    studios: [
      { id: 'observatory', label: 'Observatory', pillarId: 'overview' },
      { id: 'reports', label: 'Automated Reports', pillarId: 'overview' },
    ],
  },
  {
    id: 'site_zoning',
    label: 'Site & Zoning',
    description: 'Parcel suitability, bulk utility demand, MPBL pre-screening, and UDZ tax',
    studios: [
      { id: 'housing', label: 'Housing MCDA', pillarId: 'site_zoning' },
      { id: 'infrastructure', label: 'Infra Digital Twin', pillarId: 'site_zoning' },
      { id: 'screening', label: 'Pre-Screening', pillarId: 'site_zoning' },
      { id: 'tax_udz', label: 'SARS UDZ Tax Studio', pillarId: 'site_zoning' },
    ],
  },
  {
    id: 'field_community',
    label: 'Field & Community',
    description: 'Urban growth verification and participatory civic inputs',
    studios: [
      { id: 'change', label: 'Urban Change', pillarId: 'field_community' },
      { id: 'community', label: 'Civic Voice', pillarId: 'field_community' },
    ],
  },
  {
    id: 'spatial_resilience',
    label: 'Spatial Layers & Resilience',
    description: '15-minute accessibility, climate hazards, and service hotspots',
    studios: [
      { id: 'accessibility', label: '15-Min City', pillarId: 'spatial_resilience' },
      { id: 'climate', label: 'Climate Resilience', pillarId: 'spatial_resilience' },
      { id: 'hotspots', label: 'Service Hotspots', pillarId: 'spatial_resilience' },
    ],
  },
] as const;

const STUDIO_TO_PILLAR_MAP: Record<StudioTab, PlanningPillarId> = {
  observatory: 'overview',
  reports: 'overview',
  housing: 'site_zoning',
  infrastructure: 'site_zoning',
  screening: 'site_zoning',
  tax_udz: 'site_zoning',
  change: 'field_community',
  community: 'field_community',
  accessibility: 'spatial_resilience',
  climate: 'spatial_resilience',
  hotspots: 'spatial_resilience',
};

const VALID_STUDIO_TABS = new Set<string>(Object.keys(STUDIO_TO_PILLAR_MAP));

export function isValidStudioTab(value: string | null | undefined): value is StudioTab {
  return typeof value === 'string' && VALID_STUDIO_TABS.has(value);
}

export function getPillarForStudio(tab: StudioTab): PlanningPillarId {
  return STUDIO_TO_PILLAR_MAP[tab] ?? 'overview';
}

export function getPillarDefinition(pillarId: PlanningPillarId): PlanningPillarDefinition {
  return (
    PLANNING_WORKFLOW_PILLARS.find((pillar) => pillar.id === pillarId) ??
    PLANNING_WORKFLOW_PILLARS[0]
  );
}

export function getDefaultStudioForPillar(pillarId: PlanningPillarId): StudioTab {
  return getPillarDefinition(pillarId).studios[0].id;
}

export function getStudioProvenance(
  tab: StudioTab,
  workspace: PlanningWorkspaceResponse | null,
): StudioProvenance | undefined {
  if (!workspace) return undefined;
  switch (tab) {
    case 'observatory':
      return workspace.studios.observatory.provenance;
    case 'housing':
      return workspace.studios.housing.provenance;
    case 'infrastructure':
      return workspace.studios.infrastructure.provenance;
    case 'accessibility':
      return workspace.studios.accessibility.provenance;
    case 'change':
      return workspace.studios.change.provenance;
    case 'hotspots':
      return workspace.studios.hotspots.provenance;
    case 'climate':
      return workspace.studios.climate.provenance;
    case 'community':
      return workspace.studios.community.provenance;
    case 'screening':
      return workspace.studios.screening.provenance;
    case 'reports':
      return workspace.studios.reports.provenance;
    case 'tax_udz':
      return workspace.studios.taxUdz.provenance;
  }
}

export function getStudioAvailabilityBadge(
  tab: StudioTab,
  workspace: PlanningWorkspaceResponse | null,
): StudioBadgeKind {
  if (!workspace) return null;

  const provenance = getStudioProvenance(tab, workspace);
  if (provenance?.availability === 'gated') {
    return 'Gated';
  }

  if (tab === 'hotspots') {
    const hasLiveClusters = workspace.studios.hotspots.clusters.length > 0;
    if (!hasLiveClusters && provenance?.availability !== 'live') {
      return 'Preview';
    }
  }

  return null;
}
