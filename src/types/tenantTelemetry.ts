/**
 * ============================================================
 * FILE: src/types/tenantTelemetry.ts
 * PURPOSE:
 *   Shared TypeScript contracts for backend-aggregated tenant telemetry
 *   summaries and persisted cross-device onboarding state.
 *
 * RESPONSIBILITIES:
 *   - Define TenantTelemetrySummary, TenantTelemetryTotals, TenantTelemetryKpis,
 *     and TenantAttentionItem returned by GET /api/tenant/telemetry
 *   - Define OnboardingStepKey, OnboardingStepRecord, and OnboardingState
 *     returned and updated by GET/PATCH /api/onboarding/state
 *
 * ARCHITECTURE ROLE:
 *   Shared contract between Express server routes (src/server/routes/) and
 *   React client hooks/components (src/hooks/, src/components/dashboard/,
 *   src/pages/app/). Pure types only; zero runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - TenantTelemetrySummary
 *   - TenantAttentionItem
 *   - OnboardingStepKey, OnboardingState
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript type definitions)
 *
 * DATA FLOW:
 *   Input:  Backend API JSON payloads
 *   Output: Strongly typed telemetry & onboarding models for UI rendering
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for authoritative tenant telemetry and persisted onboarding.
 *
 * AI AGENT NOTES:
 *   - Keep this module side-effect-free with zero runtime imports.
 * ============================================================
 */

export interface TenantTelemetryTotals {
  userProfiles: number;
  savedProjects: number;
  drawings: number;
  bookmarks: number;
  tasks: number;
  openTasks: number;
}

export interface TenantTelemetryKpis {
  evidenceCoveragePct: number;
  verifiedProjectsCount: number;
  sampledProjectsCount: number;
  activeTasksCount: number;
  drawingsCount: number;
  bookmarksCount: number;
}

export type AttentionUrgency = 'HIGH' | 'MEDIUM' | 'LOW';

export interface TenantAttentionItem {
  id: string;
  title: string;
  type: string;
  urgency: AttentionUrgency;
  description: string;
  projectId: string | null;
  taskId?: string;
  erf?: string;
}

export interface TenantTelemetrySummary {
  tenantId: string;
  totals: TenantTelemetryTotals;
  kpis: TenantTelemetryKpis;
  attentionItems: TenantAttentionItem[];
  updatedAt: string;
  source: 'live' | 'cached';
}

export type OnboardingStepKey =
  | 'project_created'
  | 'parcel_inspected'
  | 'bookmark_or_watchlist_saved';

export interface OnboardingStepRecord {
  completed: boolean;
  completedAt: string | null;
  metadata?: Record<string, string>;
}

export interface OnboardingState {
  uid: string;
  tenantId: string;
  steps: Record<OnboardingStepKey, OnboardingStepRecord>;
  starterTemplatesLaunched: string[];
  dismissedAt: string | null;
  updatedAt: string | null;
}

export const ONBOARDING_STEP_KEYS: readonly OnboardingStepKey[] = [
  'project_created',
  'parcel_inspected',
  'bookmark_or_watchlist_saved',
] as const;

export function createEmptyOnboardingState(uid: string, tenantId: string): OnboardingState {
  return {
    uid,
    tenantId,
    steps: {
      project_created: { completed: false, completedAt: null },
      parcel_inspected: { completed: false, completedAt: null },
      bookmark_or_watchlist_saved: { completed: false, completedAt: null },
    },
    starterTemplatesLaunched: [],
    dismissedAt: null,
    updatedAt: null,
  };
}
