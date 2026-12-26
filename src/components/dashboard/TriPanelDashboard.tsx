/**
 * ============================================================
 * FILE: src/components/dashboard/TriPanelDashboard.tsx
 * PURPOSE:
 *   Tri-Panel Intelligence Dashboard for GeoVerity / CapeWise.
 *   Implements ADR-0006 by providing:
 *     1. Live Workspace Health KPIs & Quality Metrics (Top)
 *     2. Persisted Cross-Device Onboarding Checklist (when active)
 *     3. Live 'Needs Attention' Work Queue (Middle)
 *     4. Active & Recent Projects Grid with Cape Town Starter Templates (Bottom)
 *
 * RESPONSIBILITIES:
 *   - Render authoritative tenant-wide spatial telemetry metrics from backend
 *   - Guide new analysts with a dismissible, persisted onboarding checklist
 *   - Highlight live actionable items (open tasks, projects awaiting sources)
 *     with direct /app/map?erf={erf} deep links
 *   - Display active project cards (capped at DASHBOARD_PROJECT_LIMIT) and
 *     one-click Cape Town starter templates in the zero-projects empty state
 *
 * ARCHITECTURE ROLE:
 *   Primary dashboard component rendered at /app/dashboard (Slice 01-02).
 *
 * KEY ELEMENTS:
 *   - TriPanelDashboard component
 *   - DASHBOARD_PROJECT_LIMIT
 *   - OnboardingChecklistPanel, SystemHealthPanel, WorkQueuePanel, ActiveProjectsGrid
 *
 * DEPENDENCIES:
 *   - @/components/ui (Button, Card, Skeleton)
 *   - @/hooks/useProjects (SavedProject)
 *   - @/types/tenantTelemetry (TenantTelemetrySummary, OnboardingState)
 *   - @/constants/starterProjectTemplates (STARTER_PROJECT_TEMPLATES)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     projects list, backend TenantTelemetrySummary, persisted OnboardingState,
 *     onCreateProject, onLaunchStarterTemplate, onDismissOnboarding callbacks
 *   Output:
 *     Rendered dashboard view, onboarding mutations, and navigation events
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced hardcoded healthKpis, fake workQueueItems, and
 *     SEED DATA — DEMO banners with live backend telemetry summary, persisted
 *     onboarding checklist, and shared Cape Town starter project templates.
 *   - 2026-11-08: Deep linked Needs Attention work queue items directly to /app/map?erf={erf} for instant parcel context inspection (FUNC-006).
 *   - 2026-10-28: Upgraded "New Project" CTA to bg-primary-600 and canonical surface-* tokens.
 *
 * AI AGENT NOTES:
 *   - Adheres strictly to Tailwind CSS v4 design tokens and surface-* scales.
 *   - Keeps DASHBOARD_PROJECT_LIMIT preview cap while reporting exact tenant totals.
 * ============================================================
 */

import React from 'react';
import { useNavigate } from 'react-router';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Plus,
  ArrowRight,
  Map,
  Layers,
  Clock,
  Sparkles,
  TrendingUp,
  FolderKanban,
  ClipboardList,
  PenTool,
  X,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import type { SavedProject } from '@/hooks/useProjects';
import type {
  OnboardingState,
  OnboardingStepKey,
  TenantAttentionItem,
  TenantTelemetrySummary,
} from '@/types/tenantTelemetry';
import { STARTER_PROJECT_TEMPLATES } from '@/constants/starterProjectTemplates';

export interface TriPanelDashboardProps {
  projects: SavedProject[];
  telemetry?: TenantTelemetrySummary | null;
  isTelemetryLoading?: boolean;
  telemetryError?: string | null;
  onRetryTelemetry?: () => void;
  onboarding?: OnboardingState | null;
  isOnboardingLoading?: boolean;
  onDismissOnboarding?: () => void;
  onCreateProject?: () => void;
  onLaunchStarterTemplate?: (title: string) => void;
  isLaunchingTemplate?: boolean;
}

/**
 * Dashboard preview cap. The component header ("Active Spatial Workspaces")
 * is a summary surface; the full list lives at /app/projects behind
 * "View All Projects". Without a cap, one tenant with 1169 workspaces
 * rendered ~105k characters of DOM text (~1169 cards). The heading reports
 * the authoritative backend total when available (falling back to
 * projects.length so the total stays honest).
 */
const DASHBOARD_PROJECT_LIMIT = 12;

interface ChecklistStepDefinition {
  key: OnboardingStepKey;
  label: string;
  description: string;
  actionLabel: string;
  onAction: (handlers: { navigate: ReturnType<typeof useNavigate>; onCreateProject?: () => void }) => void;
}

const ONBOARDING_STEPS: readonly ChecklistStepDefinition[] = [
  {
    key: 'project_created',
    label: 'Create your first spatial project',
    description: 'Start a blank project or launch a Cape Town starter template below.',
    actionLabel: 'New Project',
    onAction: ({ onCreateProject, navigate }) => {
      if (onCreateProject) {
        onCreateProject();
      } else {
        navigate('/app/projects?create=1');
      }
    },
  },
  {
    key: 'parcel_inspected',
    label: 'Inspect a parcel on the map',
    description: 'Open the live map and select any erf to review zoning, valuation, and overlays.',
    actionLabel: 'Open Map',
    onAction: ({ navigate }) => navigate('/app/map'),
  },
  {
    key: 'bookmark_or_watchlist_saved',
    label: 'Save a bookmark or watchlist',
    description: 'Pin a parcel view or configure a suburb alert watchlist for ongoing monitoring.',
    actionLabel: 'Open Watchlists',
    onAction: ({ navigate }) => navigate('/app/watchlists'),
  },
];

export const TriPanelDashboard: React.FC<TriPanelDashboardProps> = ({
  projects,
  telemetry = null,
  isTelemetryLoading = false,
  telemetryError = null,
  onRetryTelemetry,
  onboarding = null,
  isOnboardingLoading = false,
  onDismissOnboarding,
  onCreateProject,
  onLaunchStarterTemplate,
  isLaunchingTemplate = false,
}) => {
  const navigate = useNavigate();

  const totalProjectsCount = telemetry?.totals.savedProjects ?? projects.length;
  const workQueueItems: TenantAttentionItem[] = telemetry?.attentionItems ?? [];

  const healthKpis = [
    {
      title: 'Evidence Coverage',
      value: telemetry ? `${telemetry.kpis.evidenceCoveragePct}%` : '—',
      subtitle: telemetry
        ? telemetry.kpis.sampledProjectsCount > 0
          ? `${telemetry.kpis.verifiedProjectsCount} of ${telemetry.kpis.sampledProjectsCount} sampled projects verified`
          : 'Attach verified sources to projects'
        : 'Awaiting workspace summary',
      icon: <ShieldCheck className="w-5 h-5 text-state-success" />,
    },
    {
      title: 'Active Workspaces',
      value: telemetry ? String(telemetry.totals.savedProjects) : String(projects.length),
      subtitle: telemetry
        ? `${telemetry.totals.userProfiles} organization ${telemetry.totals.userProfiles === 1 ? 'member' : 'members'}`
        : 'Saved spatial projects',
      icon: <Layers className="w-5 h-5 text-primary-500" />,
    },
    {
      title: 'Drawings & Bookmarks',
      value: telemetry ? String(telemetry.totals.drawings) : '—',
      subtitle: telemetry
        ? `${telemetry.totals.bookmarks} saved ${telemetry.totals.bookmarks === 1 ? 'bookmark' : 'bookmarks'}`
        : 'Map layers and annotations',
      icon: <PenTool className="w-5 h-5 text-primary-500" />,
    },
    {
      title: 'Open Tasks',
      value: telemetry ? String(telemetry.totals.openTasks) : '—',
      subtitle: telemetry
        ? `${telemetry.totals.tasks} total workspace ${telemetry.totals.tasks === 1 ? 'task' : 'tasks'}`
        : 'Team checklists tracked',
      icon: <ClipboardList className="w-5 h-5 text-primary-500" />,
    },
  ];

  const showOnboardingChecklist = Boolean(
    !isOnboardingLoading &&
    onboarding &&
    !onboarding.dismissedAt
  );

  const completedStepsCount = onboarding
    ? ONBOARDING_STEPS.filter((step) => onboarding.steps[step.key]?.completed).length
    : 0;

  const handleAttentionAction = (item: TenantAttentionItem) => {
    if (item.erf) {
      navigate(`/app/map?erf=${encodeURIComponent(item.erf)}`);
      return;
    }
    if (item.projectId) {
      navigate(`/app/projects/${item.projectId}`);
      return;
    }
    navigate('/app/tasks');
  };

  return (
    <div className="space-y-8 max-w-6xl mx-auto px-6 py-8">
      {/* Top Welcome & Quick Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-surface-200 pb-6">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-primary-500" /> Spatial Intelligence Command Center
          </h1>
          <p className="text-xs text-surface-600 mt-1">
            Evidence-led spatial decision platform for the City of Cape Town statutory data pack.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            onClick={() => navigate('/app/map')}
            className="text-xs flex items-center gap-1.5"
          >
            <Map className="w-4 h-4 text-primary-500" /> Explore Map
          </Button>
          <Button
            onClick={onCreateProject}
            className="bg-primary-600 hover:bg-primary-700 text-white text-xs flex items-center gap-1.5 shadow-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> New Project
          </Button>
        </div>
      </div>

      {/* Guided Onboarding Checklist (Persisted across sessions & devices) */}
      {showOnboardingChecklist && onboarding && (
        <section aria-label="Workspace onboarding checklist" className="space-y-3">
          <Card className="p-5 bg-surface-50 border border-primary-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary-500" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-surface-900">
                    Get started with your workspace
                  </h2>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-primary-50 text-primary-700 border border-primary-200">
                    {completedStepsCount} of {ONBOARDING_STEPS.length} complete
                  </span>
                </div>
                <p className="text-xs text-surface-600 mt-1">
                  Complete these steps to launch your first Cape Town parcel workspace. Progress is saved across sessions.
                </p>
              </div>
              {onDismissOnboarding && (
                <button
                  type="button"
                  onClick={onDismissOnboarding}
                  className="inline-flex items-center gap-1 self-start sm:self-center px-2.5 py-1.5 min-h-[36px] rounded-lg border border-surface-200 bg-surface-100 hover:bg-surface-200 text-xs font-medium text-surface-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Dismiss checklist
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {ONBOARDING_STEPS.map((step) => {
                const isDone = Boolean(onboarding.steps[step.key]?.completed);
                return (
                  <div
                    key={step.key}
                    className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                      isDone
                        ? 'bg-state-success-bg/60 border-state-success-border'
                        : 'bg-surface-100/70 border-surface-200'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Circle className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div>
                        <p className={`text-xs font-semibold ${isDone ? 'text-state-success line-through' : 'text-surface-900'}`}>
                          {step.label}
                        </p>
                        <p className="text-[11px] text-surface-600 mt-0.5 leading-snug">
                          {step.description}
                        </p>
                      </div>
                    </div>
                    {!isDone && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => step.onAction({ navigate, onCreateProject })}
                        className="text-xs self-start"
                      >
                        {step.actionLabel}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </section>
      )}

      {/* PANEL 1: Live System Health & Workspace Telemetry KPIs */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-primary-500" /> Workspace Health & Quality KPIs
          </h2>
          {telemetry && (
            <span className="text-[11px] font-mono text-state-success font-semibold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-state-success"></span> Live workspace metrics
            </span>
          )}
        </div>

        {telemetryError && (
          <div
            role="alert"
            className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error flex items-center justify-between gap-3"
          >
            <span>{telemetryError}</span>
            {onRetryTelemetry && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRetryTelemetry}
                className="text-xs shrink-0 flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Retry
              </Button>
            )}
          </div>
        )}

        {isTelemetryLoading && !telemetry ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {healthKpis.map((kpi) => (
              <Card key={kpi.title} className="p-4 bg-surface-50 border border-surface-200 flex items-center gap-3.5 shadow-xs">
                <div className="p-2.5 bg-surface-100 rounded-xl">
                  {kpi.icon}
                </div>
                <div>
                  <span className="text-[11px] font-medium text-surface-600 block">{kpi.title}</span>
                  <span className="text-lg font-bold text-surface-900 tabular-nums">{kpi.value}</span>
                  <span className="text-[10px] text-surface-600 block">{kpi.subtitle}</span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* PANEL 2: Live Needs Attention Work Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-state-warning" /> Needs Attention ({workQueueItems.length})
          </h2>
        </div>

        {isTelemetryLoading && !telemetry ? (
          <div className="space-y-2.5">
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : workQueueItems.length === 0 ? (
          <Card className="p-5 bg-surface-50 border border-surface-200 text-xs text-surface-600 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
              <span>All clear — no open tasks or unverified projects currently require attention.</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/app/map')}
              className="text-xs shrink-0"
            >
              Open Map
            </Button>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {workQueueItems.map((item) => (
              <Card
                key={item.id}
                className="p-4 bg-surface-50 border border-surface-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:border-primary-500/40 transition-all shadow-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                      item.urgency === 'HIGH'
                        ? 'bg-state-error/10 text-state-error border border-state-error/30'
                        : item.urgency === 'MEDIUM'
                          ? 'bg-state-warning/10 text-state-warning border border-state-warning/30'
                          : 'bg-surface-100 text-surface-700 border border-surface-200'
                    }`}>
                      {item.urgency} PRIORITY
                    </span>
                    <span className="text-xs font-semibold text-surface-900">{item.title}</span>
                  </div>
                  <p className="text-xs text-surface-600">{item.description}</p>
                </div>

                <Button
                  onClick={() => handleAttentionAction(item)}
                  className="bg-surface-200 hover:bg-primary-500 hover:text-white text-surface-900 text-xs flex items-center gap-1.5 shrink-0 transition-colors font-semibold"
                >
                  {item.erf ? 'Inspect on Map' : item.projectId ? 'Open Project' : 'View Task'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* PANEL 3: Active & Recent Projects Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary-500" /> Active Spatial Workspaces ({totalProjectsCount})
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/app/projects')}
            className="text-xs text-primary-600 dark:text-primary-400"
          >
            View All Projects
          </Button>
        </div>

        {projects.length === 0 ? (
          <div className="text-center py-10 px-6 border-2 border-dashed border-surface-200 rounded-xl bg-surface-50 space-y-6">
            <div>
              <Layers className="w-10 h-10 text-surface-400 mx-auto mb-2 opacity-60" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-surface-900">No active projects yet</h3>
              <p className="text-xs text-surface-600 mt-1 max-w-md mx-auto">
                Create your first due diligence project or launch one of our Cape Town starter templates below.
              </p>
              {onCreateProject && (
                <div className="mt-4">
                  <Button
                    onClick={onCreateProject}
                    className="bg-primary-600 hover:bg-primary-700 text-white text-xs inline-flex items-center gap-1.5 font-semibold"
                  >
                    <Plus className="w-4 h-4" /> Create Blank Project
                  </Button>
                </div>
              )}
            </div>

            <div className="max-w-3xl mx-auto text-left">
              <p className="text-xs font-semibold uppercase tracking-wider text-surface-600 mb-3 text-center">
                Cape Town Starter Templates
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {STARTER_PROJECT_TEMPLATES.map((template) => (
                  <button
                    key={template.title}
                    type="button"
                    disabled={isLaunchingTemplate}
                    onClick={() => onLaunchStarterTemplate?.(template.title)}
                    className="flex flex-col items-start gap-1 rounded-xl border border-surface-200 bg-surface-100/60 hover:bg-surface-100 p-3.5 text-left transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px]"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-surface-900">
                      <Plus className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      {template.title}
                    </span>
                    <span className="text-xs text-surface-600 leading-snug">
                      {template.subtitle}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.slice(0, DASHBOARD_PROJECT_LIMIT).map((proj) => (
              <Card
                key={proj.id}
                onClick={() => navigate(`/app/projects/${proj.id}`)}
                className="p-5 bg-surface-50 border border-surface-200 hover:border-primary-500/50 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-surface-600 bg-surface-100 px-2 py-0.5 rounded border border-surface-200">
                      {proj.privacy}
                    </span>
                    {proj.sourceRefs && proj.sourceRefs.length > 0 ? (
                      <span className="text-[11px] font-medium text-state-success flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" /> {proj.sourceRefs.length} Verified
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-state-warning flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Needs Sources
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-bold text-surface-900 line-clamp-1 mb-1">{proj.title}</h3>
                  <p className="text-xs text-surface-600 line-clamp-2 mb-4">
                    {proj.description || 'Spatial Due Diligence & Statutory Valuation Project'}
                  </p>
                </div>

                <div className="pt-3 border-t border-surface-200 flex items-center justify-between text-[11px] text-surface-600">
                  <span className="flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-primary-500" /> Evidence & Findings
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px]">
                    <Clock className="w-3 h-3" /> Recent
                  </span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
