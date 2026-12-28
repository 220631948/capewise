/**
 * ============================================================
 * FILE: src/components/dashboard/TriPanelDashboard.tsx
 * PURPOSE:
 *   Tri-Panel Intelligence Dashboard for GeoVerity / CapeWise.
 *   Implements ADR-0006 by providing:
 *     1. System Health KPIs & Quality Metrics (Top)
 *     2. 'Needs Attention' Work Queue (Middle)
 *     3. Active & Recent Projects Grid (Bottom)
 *
 * RESPONSIBILITIES:
 *   - Render high-level spatial intelligence metrics
 *   - Highlight actionable items (blocked briefs, pending preflights)
 *   - Display active project cards with evidence and finding indicators
 *   - Provide quick shortcuts to new project creation and map explore mode
 *
 * ARCHITECTURE ROLE:
 *   Primary dashboard component rendered at /app (Slice 01-02).
 *
 * KEY ELEMENTS:
 *   - TriPanelDashboard component
 *   - SystemHealthPanel, WorkQueuePanel, ActiveProjectsGrid
 *
 * DEPENDENCIES:
 *   - @/components/ui (Button, Card)
 *   - @/hooks/useProjects (SavedProject)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     projects list, user profile, onCreateProject trigger
 *   Output:
 *     Rendered dashboard view and navigation events
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced static SEED DATA KPIs and fake workQueueItems with live
 *     metrics from useProjects, useTasks, useWatchlists, and useBookmarks; added
 *     a 3-step first-run onboarding checklist and shared Cape Town starter templates
 *     to the zero-projects empty state.
 *   - 2026-11-08: Deep linked Needs Attention work queue items directly to /app/map?erf={erf} for instant parcel context inspection (FUNC-006).
 *   - 2026-10-28: Upgraded "New Project" CTA to bg-primary-600 (4.68:1 AA contrast per user choice A1).
 *     Removed inline text-surface-700 from Explore Map to allow Button outline variant to invert cleanly.
 *     Upgraded status and urgency badge texts to emerald-700, red-700, and amber-800 for >=4.5:1 contrast.
 *   - 2026-10-28: Replaced redundant dark: surface overrides with canonical surface-50/100/200/900
 *     tokens per AGENTS.md to leverage CSS variable inversion and eliminate contrast violations.
 *   - Initial implementation of the Tri-Panel Dashboard (ADR-0006)
 *
 * AI AGENT NOTES:
 *   - Adheres strictly to Tailwind CSS v4 design tokens and surface-* scales
 * ============================================================
 */

import React from 'react';
import { Link, useNavigate } from 'react-router';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Bell,
  ListTodo,
  Plus,
  ArrowRight,
  Map as MapIcon,
  Layers,
  Clock,
  Sparkles,
  TrendingUp,
  FolderKanban,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { SavedProject } from '@/hooks/useProjects';
import type { Task } from '@/hooks/useTasks';
import type { MatchLog, Watchlist } from '@/hooks/useWatchlists';
import type { Bookmark } from '@/hooks/useBookmarks';
import { STARTER_PROJECT_TEMPLATES } from '@/data/starterProjectTemplates';

export interface TriPanelDashboardProps {
  projects: SavedProject[];
  tasks?: Task[];
  watchlists?: Watchlist[];
  matchLogs?: MatchLog[];
  bookmarks?: Bookmark[];
  tasksError?: string | null;
  watchlistsError?: string | null;
  bookmarksError?: string | null;
  onCreateProject?: () => void;
  onCreateFromTemplate?: (title: string) => void | Promise<void>;
  isCreatingProject?: boolean;
}

export interface DashboardKpiMetric {
  id: 'active-workspaces' | 'evidence-coverage' | 'open-tasks' | 'unread-alerts';
  title: string;
  value: string;
  subtitle: string;
  status: 'optimal' | 'attention' | 'degraded';
}

export interface AttentionQueueItem {
  id: string;
  title: string;
  badgeLabel: string;
  urgency: 'HIGH' | 'MEDIUM';
  description: string;
  actionLabel: string;
  actionPath: string;
}

/**
 * Dashboard preview cap. The component header ("Active & Recent Projects Grid")
 * is a summary surface; the full list lives at /app/projects behind
 * "View All Projects". Without a cap, one tenant with 1169 workspaces
 * rendered ~105k characters of DOM text (~1169 cards) and unmounted nothing but
 * rendered everything. The heading still reports projects.length so the total
 * stays honest. Virtualization is unnecessary here: this grid is inside an
 * already-scrolling page, so a display cap is the cheaper correct fix.
 */
const DASHBOARD_PROJECT_LIMIT = 12;
const ATTENTION_QUEUE_LIMIT = 6;

export function computeDashboardKpis({
  projects,
  tasks = [],
  watchlists = [],
  matchLogs = [],
  tasksError = null,
  watchlistsError = null,
}: {
  projects: SavedProject[];
  tasks?: Task[];
  watchlists?: Watchlist[];
  matchLogs?: MatchLog[];
  tasksError?: string | null;
  watchlistsError?: string | null;
}): DashboardKpiMetric[] {
  const activeWorkspacesCount = projects.filter((p) => p.status !== 'archived').length;
  const sourcedProjectsCount = projects.filter(
    (p) => Array.isArray(p.sourceRefs) && p.sourceRefs.length > 0,
  ).length;
  const evidenceCoveragePct =
    projects.length === 0 ? 0 : Math.round((sourcedProjectsCount / projects.length) * 100);

  const openTasks = tasks.filter((t) => t.status !== 'done');
  const highPriorityOpenTasks = openTasks.filter((t) => t.priority === 'high').length;
  const unreadAlertsCount = matchLogs.filter((m) => !m.read).length;

  return [
    {
      id: 'active-workspaces',
      title: 'Active Workspaces',
      value: String(activeWorkspacesCount),
      subtitle:
        activeWorkspacesCount === 0
          ? 'Launch a starter template below'
          : projects.length >= 50
            ? 'Showing latest 50 workspaces'
            : `${activeWorkspacesCount} active in workspace`,
      status: activeWorkspacesCount > 0 ? 'optimal' : 'attention',
    },
    {
      id: 'evidence-coverage',
      title: 'Evidence Coverage',
      value: `${evidenceCoveragePct}%`,
      subtitle:
        projects.length === 0
          ? 'No projects yet'
          : `${sourcedProjectsCount} of ${projects.length} projects sourced`,
      status: evidenceCoveragePct >= 50 || projects.length === 0 ? 'optimal' : 'attention',
    },
    {
      id: 'open-tasks',
      title: 'Open Tasks',
      value: tasksError ? '—' : String(openTasks.length),
      subtitle: tasksError
        ? 'Tasks unavailable'
        : highPriorityOpenTasks > 0
          ? `${highPriorityOpenTasks} high priority`
          : openTasks.length === 0
            ? 'All tasks completed'
            : 'No high-priority blockers',
      status: tasksError ? 'degraded' : highPriorityOpenTasks > 0 ? 'attention' : 'optimal',
    },
    {
      id: 'unread-alerts',
      title: 'Unread Watchlist Alerts',
      value: watchlistsError ? '—' : String(unreadAlertsCount),
      subtitle: watchlistsError
        ? 'Alerts unavailable'
        : watchlists.length === 0
          ? 'No watchlists configured'
          : `${watchlists.length} active ${watchlists.length === 1 ? 'watchlist' : 'watchlists'}`,
      status: watchlistsError ? 'degraded' : unreadAlertsCount > 0 ? 'attention' : 'optimal',
    },
  ];
}

export function buildAttentionQueue({
  projects,
  tasks = [],
  watchlists = [],
  matchLogs = [],
}: {
  projects: SavedProject[];
  tasks?: Task[];
  watchlists?: Watchlist[];
  matchLogs?: MatchLog[];
}): AttentionQueueItem[] {
  const watchlistNameById = new Map(watchlists.map((w) => [w.id, w.name]));
  const items: AttentionQueueItem[] = [];

  for (const log of matchLogs) {
    if (log.read) continue;
    const watchlistName = watchlistNameById.get(log.watchlistId);
    const areaSuffix = log.allotmentArea ? `, ${log.allotmentArea}` : '';
    items.push({
      id: `match-${log.id}`,
      title: `Erf ${log.erfNumber}${areaSuffix}`,
      badgeLabel: 'WATCHLIST MATCH',
      urgency: 'HIGH',
      description: watchlistName
        ? `Unread parcel match from watchlist "${watchlistName}".`
        : 'Unread parcel watchlist match ready for map inspection.',
      actionLabel: 'Inspect on Map',
      actionPath: `/app/map?erf=${encodeURIComponent(log.erfNumber)}`,
    });
  }

  for (const task of tasks) {
    if (task.status === 'done' || task.priority !== 'high') continue;
    items.push({
      id: `task-${task.id}`,
      title: task.title,
      badgeLabel: 'HIGH PRIORITY TASK',
      urgency: 'HIGH',
      description:
        task.description?.trim() ||
        (task.dueDate ? `Due ${task.dueDate}` : 'High-priority open task requires attention.'),
      actionLabel: 'Open Tasks',
      actionPath: '/app/tasks',
    });
  }

  for (const project of projects) {
    if (Array.isArray(project.sourceRefs) && project.sourceRefs.length > 0) continue;
    items.push({
      id: `project-${project.id}`,
      title: project.title,
      badgeLabel: 'MISSING SOURCES',
      urgency: 'MEDIUM',
      description: 'No verified statutory sources attached yet.',
      actionLabel: 'Open Project',
      actionPath: `/app/projects/${project.id}`,
    });
  }

  return items;
}

const KPI_ICONS: Record<DashboardKpiMetric['id'], React.ReactNode> = {
  'active-workspaces': <FolderKanban className="w-5 h-5 text-primary-500" aria-hidden="true" />,
  'evidence-coverage': <ShieldCheck className="w-5 h-5 text-state-success" aria-hidden="true" />,
  'open-tasks': <ListTodo className="w-5 h-5 text-primary-500" aria-hidden="true" />,
  'unread-alerts': <Bell className="w-5 h-5 text-state-warning" aria-hidden="true" />,
};

export const TriPanelDashboard: React.FC<TriPanelDashboardProps> = ({
  projects,
  tasks = [],
  watchlists = [],
  matchLogs = [],
  bookmarks = [],
  tasksError = null,
  watchlistsError = null,
  bookmarksError = null,
  onCreateProject,
  onCreateFromTemplate,
  isCreatingProject = false,
}) => {
  const navigate = useNavigate();

  const healthKpis = computeDashboardKpis({
    projects,
    tasks,
    watchlists,
    matchLogs,
    tasksError,
    watchlistsError,
  });

  const attentionItems = buildAttentionQueue({
    projects,
    tasks,
    watchlists,
    matchLogs,
  });

  const partialFailureNotices = [
    tasksError ? 'Tasks' : null,
    watchlistsError ? 'Watchlist alerts' : null,
    bookmarksError ? 'Bookmarks' : null,
  ].filter(Boolean) as string[];

  const onboardingSteps = [
    {
      id: 'create-project',
      label: 'Create or launch a starter project',
      done: projects.length > 0,
      actionType: 'modal' as const,
      actionLabel: 'New Project',
    },
    {
      id: 'save-bookmark',
      label: 'Save a map bookmark',
      done: bookmarks.length > 0,
      actionType: 'link' as const,
      actionLabel: 'Open Map',
      to: '/app/map',
    },
    {
      id: 'create-watchlist',
      label: 'Create a parcel watchlist',
      done: watchlists.length > 0,
      actionType: 'link' as const,
      actionLabel: 'Open Watchlists',
      to: '/app/watchlists',
    },
  ];

  const completedStepsCount = onboardingSteps.filter((step) => step.done).length;

  return (
    <div className="space-y-8 max-w-6xl mx-auto px-6 py-8">
      {/* Top Welcome & Quick Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-surface-200 pb-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-primary-500" aria-hidden="true" /> Spatial Intelligence Command Center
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
            <MapIcon className="w-4 h-4 text-primary-500" aria-hidden="true" /> Explore Map
          </Button>
          <Button
            onClick={onCreateProject}
            className="bg-primary-600 hover:bg-primary-700 text-white text-xs flex items-center gap-1.5 shadow-sm font-semibold"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> New Project
          </Button>
        </div>
      </div>

      {/* PANEL 1: Live Workspace KPIs */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-primary-500" aria-hidden="true" /> Workspace Health & Activity
          </h2>
          {partialFailureNotices.length > 0 ? (
            <span className="text-[11px] font-medium text-state-warning flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              {partialFailureNotices.join(', ')} temporarily unavailable
            </span>
          ) : (
            <span className="text-[11px] font-mono text-state-success font-semibold flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-state-success" aria-hidden="true"></span> Live workspace data
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {healthKpis.map((kpi) => (
            <Card key={kpi.id} className="p-4 bg-surface-50 border border-surface-200 flex items-center gap-3.5 shadow-xs">
              <div className="p-2.5 bg-surface-100 rounded-xl">
                {KPI_ICONS[kpi.id]}
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-medium text-surface-600 block">{kpi.title}</span>
                <span className="text-lg font-bold text-surface-900 tabular-nums">{kpi.value}</span>
                <span className="text-[10px] text-surface-600 block truncate">{kpi.subtitle}</span>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* PANEL 2: Needs Attention Work Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-state-warning" aria-hidden="true" /> Needs Attention ({attentionItems.length})
          </h2>
        </div>

        {attentionItems.length === 0 ? (
          <Card className="p-5 bg-surface-50 border border-surface-200 flex items-center gap-3 shadow-xs">
            <CheckCircle2 className="w-5 h-5 text-state-success shrink-0" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-surface-900">All caught up</p>
              <p className="text-xs text-surface-600">
                No unread watchlist alerts, high-priority open tasks, or unsourced projects right now.
              </p>
            </div>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {attentionItems.slice(0, ATTENTION_QUEUE_LIMIT).map((item) => (
              <Card
                key={item.id}
                className="p-4 bg-surface-50 border border-surface-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:border-primary-500/40 transition-all shadow-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                        item.urgency === 'HIGH'
                          ? 'bg-state-error-bg text-state-error border-state-error-border'
                          : 'bg-state-warning-bg text-state-warning border-state-warning-border'
                      }`}
                    >
                      {item.badgeLabel}
                    </span>
                    <span className="text-xs font-semibold text-surface-900">{item.title}</span>
                  </div>
                  <p className="text-xs text-surface-600">{item.description}</p>
                </div>

                <Button
                  onClick={() => navigate(item.actionPath)}
                  className="bg-surface-200 hover:bg-primary-500 hover:text-white text-surface-900 text-xs flex items-center gap-1.5 shrink-0 transition-colors font-semibold"
                >
                  {item.actionLabel} <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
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
            <Layers className="w-4 h-4 text-primary-500" aria-hidden="true" /> Active Spatial Workspaces ({projects.length})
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
          <Card className="p-6 bg-surface-50 border border-surface-200 rounded-xl space-y-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-surface-200 pb-4">
              <div>
                <h3 className="text-base font-semibold text-surface-900">Get started with CapeWise</h3>
                <p className="text-xs text-surface-600 mt-1">
                  Launch a ready-to-use Cape Town starter template in one click or create a custom project.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/app/map"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg border border-surface-300 bg-surface-50 hover:bg-surface-100 text-xs font-semibold text-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <MapIcon className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                  Explore Map
                </Link>
                <Button
                  onClick={onCreateProject}
                  className="bg-primary-600 hover:bg-primary-700 text-white text-xs flex items-center gap-1.5 min-h-[44px] font-semibold"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" /> New Project
                </Button>
              </div>
            </div>

            {/* Compact First-Run Onboarding Checklist */}
            <div className="space-y-2.5" aria-label="First-run onboarding checklist">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                  Workspace setup checklist
                </p>
                <span className="text-[11px] font-mono text-surface-600 tabular-nums">
                  {completedStepsCount}/3 complete
                </span>
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {onboardingSteps.map((step) => (
                  <li
                    key={step.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-surface-200 bg-surface-100 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {step.done ? (
                        <CheckCircle2
                          className="w-4 h-4 text-state-success shrink-0"
                          aria-label="Completed"
                        />
                      ) : (
                        <Circle
                          className="w-4 h-4 text-surface-400 shrink-0"
                          aria-label="Pending"
                        />
                      )}
                      <span
                        className={`text-xs font-medium ${
                          step.done ? 'text-surface-600 line-through' : 'text-surface-900'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                    {step.actionType === 'modal' ? (
                      <button
                        type="button"
                        onClick={onCreateProject}
                        className="min-h-6 text-[11px] font-semibold text-primary-600 hover:text-primary-700 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1.5 py-1"
                      >
                        {step.actionLabel}
                      </button>
                    ) : (
                      <Link
                        to={step.to}
                        className="text-[11px] font-semibold text-primary-600 hover:text-primary-700 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1.5 py-1"
                      >
                        {step.actionLabel}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* One-Click Cape Town Starter Templates */}
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Cape Town starter templates
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                {STARTER_PROJECT_TEMPLATES.map((template) => (
                  <button
                    key={template.title}
                    type="button"
                    disabled={isCreatingProject}
                    onClick={() => void onCreateFromTemplate?.(template.title)}
                    className="flex flex-col items-start gap-1 rounded-xl border border-surface-200 bg-surface-50 hover:bg-surface-100 hover:border-primary-500/40 p-3.5 text-left transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px]"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-surface-900">
                      <Plus className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-500" aria-hidden="true" />
                      {template.title}
                    </span>
                    <span className="text-xs text-surface-600 leading-snug">
                      {template.subtitle}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.slice(0, DASHBOARD_PROJECT_LIMIT).map((proj) => {
              const hasSources = Array.isArray(proj.sourceRefs) && proj.sourceRefs.length > 0;
              return (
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
                      {hasSources ? (
                        <span className="text-[11px] font-medium text-state-success flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {proj.sourceRefs.length} Verified
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-state-warning flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> No Sources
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
                      <Sparkles className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" /> Evidence & Findings
                    </span>
                    <span className="flex items-center gap-1 font-mono text-[10px]">
                      <Clock className="w-3 h-3" aria-hidden="true" /> Recent
                    </span>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
