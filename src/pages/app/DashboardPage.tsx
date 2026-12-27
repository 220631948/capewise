/**
 * ============================================================
 * FILE: src/pages/app/DashboardPage.tsx
 * PURPOSE:
 *   Main Application Dashboard page for GeoVerity / CapeWise.
 *   Hosts the TriPanelDashboard component implementing ADR-0006.
 *
 * RESPONSIBILITIES:
 *   - Fetch tenant projects via useProjects hook
 *   - Handle project quick-creation flow
 *   - Render TriPanelDashboard with system health, work queue, and project grid
 *
 * ARCHITECTURE ROLE:
 *   Route page at /app/dashboard (Slice 01-02).
 *
 * KEY ELEMENTS:
 *   - DashboardPage component (named export)
 *   - handleCreateProject handler
 *
 * DEPENDENCIES:
 *   - @/hooks/useProjects
 *   - @/hooks/useAsyncAction
 *   - @/components/dashboard/TriPanelDashboard
 *   - @/components/ui (Skeleton, CollectionStateView, Dialog)
 *   - react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore projects via useProjects
 *   Output:
 *     Rendered TriPanelDashboard UI; project creation write; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Migrated loading/error handling to CollectionStateView with fetchProjects retry
 *     and migrated project creation to useAsyncAction with destructive toast and inline role="alert".
 *   - Created for Antigravity 3.0 Dashboard Architecture (ADR-0006)
 *   - 2026-10-28: Replaced non-compliant dark:bg-surface-950 with dark:bg-surface-900 per AGENTS.md §7 to guarantee dark mode contrast.
 *   - 2026-10-28: Quick-create modal moved from a hand-rolled fixed div overlay to the
 *     shared Radix Dialog primitive (focus trap, Escape, dialog semantics, ARIA title).
 *
 * AI AGENT NOTES:
 *   - Conforms strictly to Tailwind CSS v4 design tokens from src/index.css
 * ============================================================
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { useProjects } from '@/hooks/useProjects';
import { useTenantTelemetry } from '@/hooks/useTenantTelemetry';
import { useOnboardingState } from '@/hooks/useOnboardingState';
import { useTasks } from '@/hooks/useTasks';
import { useWatchlists } from '@/hooks/useWatchlists';
import { useBookmarks } from '@/hooks/useBookmarks';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { TriPanelDashboard } from '@/components/dashboard/TriPanelDashboard';
import { Skeleton, CollectionStateView, ErrorState, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface DashboardPageProps {
  projectsHook?: typeof useProjects;
  useProjectsHook?: typeof useProjects;
  telemetryHook?: typeof useTenantTelemetry;
  onboardingHook?: typeof useOnboardingState;
  tasksHook?: typeof useTasks;
  watchlistsHook?: typeof useWatchlists;
  bookmarksHook?: typeof useBookmarks;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  projectsHook,
  useProjectsHook,
  telemetryHook,
  onboardingHook,
  tasksHook,
  watchlistsHook,
  bookmarksHook,
} = {}) => {
  useRouteMeta({ title: 'Dashboard — CapeWise GIS' });
  const resolvedUseProjects = projectsHook ?? useProjectsHook ?? useProjects;
  const resolvedUseTelemetry = telemetryHook ?? useTenantTelemetry;
  const resolvedUseOnboarding = onboardingHook ?? useOnboardingState;
  const resolvedUseTasks = tasksHook ?? useTasks;
  const resolvedUseWatchlists = watchlistsHook ?? useWatchlists;
  const resolvedUseBookmarks = bookmarksHook ?? useBookmarks;

  const { projects, isLoading, error, fetchProjects, createProject } = resolvedUseProjects();
  const {
    telemetry,
    isLoading: isTelemetryLoading,
    error: telemetryError,
    refresh: refreshTelemetry,
  } = resolvedUseTelemetry();
  const {
    onboarding,
    isLoading: isOnboardingLoading,
    completeStep,
    dismissOnboarding,
  } = resolvedUseOnboarding();
  const { rawTasks, tasks, error: tasksError } = resolvedUseTasks();
  const { watchlists, matchLogs, error: watchlistsError } = resolvedUseWatchlists();
  const { bookmarks, error: bookmarksError } = resolvedUseBookmarks();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const navigate = useNavigate();

  const {
    execute: executeCreateProject,
    isPending: isCreating,
    error: createError,
    reset: resetCreateError,
  } = useAsyncAction(
    async (title: string, starterTemplate?: string) => {
      const id = await createProject(title);
      void completeStep('project_created', starterTemplate ? { starterTemplate } : undefined);
      void refreshTelemetry(true);
      return id;
    },
    {
      errorTitle: 'Failed to create project',
      onSuccess: (id, _title, starterTemplate) => {
        if (!starterTemplate) {
          setNewTitle('');
          setIsModalOpen(false);
        }
        navigate(`/app/projects/${id}`);
      },
    },
  );

  const handleCreate = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    await executeCreateProject(trimmed);
  };

  const handleLaunchStarterTemplate = async (templateTitle: string) => {
    const trimmed = templateTitle.trim();
    if (!trimmed) return;
    await executeCreateProject(trimmed, trimmed);
  };

  const handleModalOpenChange = (open: boolean) => {
    setIsModalOpen(open);
    if (!open) {
      resetCreateError();
    }
  };

  const loadingFallback = (
    <div className="p-8 max-w-6xl mx-auto space-y-6">
      <Skeleton className="h-10 w-64 mb-4" />
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
      </div>
    </div>
  );

  if (error) {
    return (
      <div className="p-8 max-w-4xl mx-auto flex justify-center">
        <ErrorState
          title="Failed to load dashboard"
          description={error}
          onRetry={() => void fetchProjects()}
        />
      </div>
    );
  }

  return (
    <CollectionStateView
      isLoading={isLoading}
      error={error}
      onRetry={() => void fetchProjects()}
      errorTitle="Failed to load dashboard"
      loadingFallback={loadingFallback}
      className="my-8 mx-auto max-w-4xl"
    >
      <div className="h-full bg-surface-50 overflow-y-auto">
        <TriPanelDashboard
          projects={projects}
          telemetry={telemetry}
          isTelemetryLoading={isTelemetryLoading}
          telemetryError={telemetryError}
          onRetryTelemetry={() => void refreshTelemetry(true)}
          onboarding={onboarding}
          isOnboardingLoading={isOnboardingLoading}
          onDismissOnboarding={() => void dismissOnboarding()}
          onLaunchStarterTemplate={(title) => void handleLaunchStarterTemplate(title)}
          isLaunchingTemplate={isCreating}
          tasks={rawTasks ?? tasks}
          watchlists={watchlists}
          matchLogs={matchLogs}
          bookmarks={bookmarks}
          tasksError={tasksError ?? null}
          watchlistsError={watchlistsError ?? null}
          bookmarksError={bookmarksError ?? null}
          onCreateProject={() => {
            resetCreateError();
            setIsModalOpen(true);
          }}
          onCreateFromTemplate={handleLaunchStarterTemplate}
          isCreatingProject={isCreating}
        />

        {/* Quick Create Project Modal */}
        <Dialog open={isModalOpen} onOpenChange={handleModalOpenChange}>
          <DialogContent className="max-w-md text-xs">
            <DialogHeader>
              <DialogTitle className="text-base">Create New Project</DialogTitle>
              <DialogDescription className="sr-only">
                Enter a title to create and open a new project.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreate} className="space-y-4 text-xs">
              <div>
                <label htmlFor="dashboard-new-project-title" className="block text-surface-700 font-medium mb-1">
                  Project Title
                </label>
                <input 
                  id="dashboard-new-project-title"
                  type="text" 
                  required
                  value={newTitle}
                  onChange={(e) => {
                    setNewTitle(e.target.value);
                    if (createError) resetCreateError();
                  }}
                  placeholder="e.g. Erf 1029 Cafda Village Due Diligence"
                  className="w-full px-3 py-2 bg-surface-100 border border-border-control rounded-lg text-surface-900 focus:outline-hidden focus:ring-2 focus:ring-focus-ring"
                />
              </div>

              {createError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-state-error/10 border border-state-error/20 text-state-error text-xs"
                >
                  {createError.message}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => handleModalOpenChange(false)}
                  className="px-3 py-1.5 min-h-[44px] rounded-lg border border-surface-300 text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newTitle.trim() || isCreating}
                  className="px-4 py-1.5 min-h-[44px] rounded-lg bg-primary-500 hover:bg-primary-600 text-white font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isCreating ? 'Creating...' : 'Create & Open'}
                </button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </CollectionStateView>
  );
};
