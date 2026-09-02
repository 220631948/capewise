/**
 * ============================================================
 * FILE: src/pages/app/DashboardPage.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - @/components/dashboard/TriPanelDashboard
 *   - @/components/ui (Skeleton, ErrorState)
 *   - react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore projects via useProjects
 *   Output:
 *     Rendered TriPanelDashboard UI; project creation write; navigation
 *
 * CHANGE NOTES:
 *   - Created for Antigravity 3.0 Dashboard Architecture (ADR-0006)
 *
 * AI AGENT NOTES:
 *   - Conforms strictly to Tailwind CSS v4 design tokens from src/index.css
 * ============================================================
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { useProjects } from '@/hooks/useProjects';
import { TriPanelDashboard } from '@/components/dashboard/TriPanelDashboard';
import { Skeleton, ErrorState } from '@/components/ui';

export const DashboardPage: React.FC = () => {
  const { projects, isLoading, error, createProject } = useProjects();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const navigate = useNavigate();

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setIsCreating(true);
    try {
      const id = await createProject(newTitle.trim());
      setNewTitle('');
      setIsModalOpen(false);
      navigate(`/app/projects/${id}`);
    } catch (err: any) {
      console.error(err);
    } finally {
      setIsCreating(false);
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-10 w-64 mb-4" />
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
        </div>
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 max-w-4xl mx-auto flex justify-center">
        <ErrorState title="Failed to load dashboard" description={error} />
      </div>
    );
  }

  return (
    <div className="h-full bg-surface-50 dark:bg-surface-950 overflow-y-auto">
      <TriPanelDashboard 
        projects={projects}
        onCreateProject={() => setIsModalOpen(true)}
      />

      {/* Quick Create Project Modal */}
      {isModalOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setIsModalOpen(false)}
        >
          <div 
            className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-surface-900 dark:text-surface-100">
                Create New Project
              </h3>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="text-surface-400 hover:text-surface-600 text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4 text-xs">
              <div>
                <label className="block text-surface-700 dark:text-surface-300 font-medium mb-1">
                  Project Title
                </label>
                <input 
                  type="text" 
                  required
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Erf 1029 Cafda Village Due Diligence"
                  className="w-full px-3 py-2 bg-surface-100 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100 focus:outline-hidden focus:ring-1 focus:ring-primary-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newTitle.trim() || isCreating}
                  className="px-4 py-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 text-white font-medium disabled:opacity-50"
                >
                  {isCreating ? 'Creating...' : 'Create & Open'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
