/**
 * ============================================================
 * FILE: src/pages/app/ProjectsPage.tsx
 * PURPOSE:
 *   Saved projects list and creation page. Displays project cards with
 *   source verification badges, supports search filtering, and creates new
 *   projects, navigating to the new project detail on success.
 *
 * RESPONSIBILITIES:
 *   - List projects from useProjects with search filtering
 *   - Create new projects and navigate to their detail page
 *   - Show verified-sources indicator per project
 *
 * ARCHITECTURE ROLE:
 *   Route-level index page under /app/projects; thin UI over useProjects.
 *
 * KEY ELEMENTS:
 *   - ProjectsPage component (named export)
 *   - filteredProjects search derivation
 *   - handleCreate create + navigate flow
 *
 * DEPENDENCIES:
 *   - @/hooks/useProjects
 *   - @/hooks/useAsyncAction
 *   - @/components/ui (Button, CollectionStateView, Skeleton)
 *   - lucide-react icons; react-router Link/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore projects via useProjects; create form input
 *   Output:
 *     Project cards UI; project creation write; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Migrated collection rendering to CollectionStateView wired to fetchProjects
 *     and project creation to useAsyncAction with destructive toast and inline role="alert".
 *   - 2026-12-24: Added ?create=1 search parameter handling to auto-focus the
 *     new project name input when redirected from /app/projects/new.
 *   - 2026-12-21: Added one-click Cape Town starter project templates to the
 *     zero-projects empty state when searchQuery is empty.
 *   - Project source verification count shown from project.sourceRefs
 *   - Accessibility: hierarchical h1->h2 heading order, text contrast tokens updated to text-surface-600, and aria-labels on inputs.
 *
 * AI AGENT NOTES:
 *   - SavedProject shape comes from useProjects
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { Plus, FolderKanban, Search, Bookmark, MapPin, ShieldCheck } from 'lucide-react';
import { Button, CollectionStateView, Skeleton } from '@/components/ui';
import { useProjects } from '@/hooks/useProjects';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';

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

export interface ProjectsPageProps {
   createProjectOverride?: (title: string) => Promise<string>;
   projectsStateOverride?: Partial<ReturnType<typeof useProjects>>;
   projectsHook?: typeof useProjects;
   useProjectsHook?: typeof useProjects;
}

export const ProjectsPage = ({
   createProjectOverride,
   projectsStateOverride,
   projectsHook,
   useProjectsHook,
}: ProjectsPageProps = {}) => {
   useRouteMeta({ title: 'Projects — CapeWise GIS' });
   const resolvedUseProjects = projectsHook ?? useProjectsHook ?? useProjects;
   const hookState = resolvedUseProjects();
   const projects = projectsStateOverride?.projects ?? hookState.projects;
   const isLoading = projectsStateOverride?.isLoading ?? hookState.isLoading;
   const error = projectsStateOverride?.error !== undefined ? projectsStateOverride.error : hookState.error;
   const fetchProjects = projectsStateOverride?.fetchProjects ?? hookState.fetchProjects;
   const createProject = createProjectOverride ?? projectsStateOverride?.createProject ?? hookState.createProject;
   const [searchQuery, setSearchQuery] = useState('');
   const [newTitle, setNewTitle] = useState('');
   const newTitleInputRef = useRef<HTMLInputElement | null>(null);
   const navigate = useNavigate();
   const [searchParams] = useSearchParams();

   useEffect(() => {
      if (searchParams.get('create') === '1') {
         newTitleInputRef.current?.focus();
      }
   }, [searchParams]);

   const filteredProjects = projects.filter(p => p.title.toLowerCase().includes(searchQuery.toLowerCase()));

   const {
      execute: executeCreateProject,
      isPending: isCreating,
      error: createError,
      reset: resetCreateError,
   } = useAsyncAction(
      async (targetTitle: string, isFromTemplate: boolean) => {
         const id = await createProject(targetTitle);
         return { id, isFromTemplate };
      },
      {
         errorTitle: 'Failed to create project',
         onSuccess: ({ id, isFromTemplate }) => {
            if (!isFromTemplate) {
               setNewTitle('');
            }
            navigate(`/app/projects/${id}`);
         },
      },
   );

   const handleCreate = async (titleOverride?: string) => {
      const targetTitle = (titleOverride ?? newTitle).trim();
      if (!targetTitle) return;
      await executeCreateProject(targetTitle, Boolean(titleOverride));
   };

   const loadingFallback = (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" role="status" aria-label="Loading projects">
         {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
         ))}
      </div>
   );

   const emptyFallback = (
      <div className="flex-1 flex flex-col items-center justify-center text-center p-12 bg-surface-50 rounded-xl border border-dashed border-surface-300 relative overflow-hidden">
         <div className="h-16 w-16 bg-surface-100 rounded-full flex items-center justify-center mb-4">
            <FolderKanban className="h-8 w-8 text-surface-400" />
         </div>
         <h2 className="text-lg font-semibold text-surface-900 mb-2">
            {searchQuery ? 'No projects match your filter' : 'No projects yet'}
         </h2>
         <p className="text-surface-600 text-balance max-w-sm">
            {searchQuery ? '' : 'Create a project to organize saved maps and bookmarks, or start from a Cape Town template.'}
         </p>
         {!searchQuery && (
            <div className="mt-6 w-full max-w-2xl">
               <p className="text-xs font-semibold uppercase tracking-wider text-surface-600 mb-3">
                  Starter templates
               </p>
               <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                  {STARTER_PROJECT_TEMPLATES.map((template) => (
                     <button
                        key={template.title}
                        type="button"
                        disabled={isCreating}
                        onClick={() => handleCreate(template.title)}
                        className="flex flex-col items-start gap-1 rounded-xl border border-surface-200 bg-surface-50 hover:bg-surface-100 p-3.5 text-left transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px]"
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
         )}
      </div>
   );

   return (
      <div className="p-6 md:p-10 max-w-7xl mx-auto flex flex-col gap-8 h-full overflow-y-auto">
         <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
               <h1 className="text-2xl font-semibold text-surface-900 tracking-tight">Projects & Tasks</h1>
               <p className="text-surface-600 text-sm mt-1">Organize your saved maps, bookmarks, and property analysis.</p>
            </div>
         </div>

         <div className="flex flex-col gap-3 bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm">
            <div className="flex flex-col md:flex-row gap-4 items-center">
               <div className="relative flex-1 w-full">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
                  <label htmlFor="filter-projects-input" className="sr-only">Filter projects</label>
                  <input 
                     id="filter-projects-input"
                     name="searchQuery"
                     type="text" 
                     value={searchQuery}
                     onChange={(e) => setSearchQuery(e.target.value)}
                     placeholder="Filter projects..."
                     aria-label="Filter projects"
                     className="w-full pl-9 pr-4 py-2 bg-surface-50 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400 text-surface-800"
                  />
               </div>
               <div className="h-8 w-px bg-surface-200 hidden md:block" />
               <div className="flex gap-2 w-full md:w-auto">
                  <label htmlFor="new-project-name-input" className="sr-only">New project name</label>
                  <input 
                     ref={newTitleInputRef}
                     id="new-project-name-input"
                     name="newProjectName"
                     type="text" 
                     value={newTitle}
                     onChange={(e) => {
                        setNewTitle(e.target.value);
                        if (createError) resetCreateError();
                     }}
                     onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                     placeholder="New project name"
                     aria-label="New project name"
                     className="w-full md:w-48 px-3 py-2 bg-surface-50 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400 text-surface-800"
                  />
                  <Button onClick={() => handleCreate()} disabled={!newTitle.trim() || isCreating} aria-label="Create Project" className="shrink-0 bg-surface-900 text-white hover:bg-surface-800">
                     <Plus className="h-4 w-4 mr-2" />
                     {isCreating ? 'Creating...' : 'Create'}
                  </Button>
               </div>
            </div>

            {createError && (
               <div
                  role="alert"
                  aria-live="assertive"
                  className="rounded-lg bg-state-error/10 border border-state-error/20 px-3 py-2 text-xs text-state-error"
               >
                  {createError.message}
               </div>
            )}
         </div>

         <CollectionStateView
            isLoading={isLoading}
            error={error}
            isEmpty={filteredProjects.length === 0}
            onRetry={() => void fetchProjects()}
            errorTitle="Failed to load projects"
            loadingFallback={loadingFallback}
            emptyFallback={emptyFallback}
         >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
               {filteredProjects.map((project) => (
                  <Link key={project.id} to={`/app/projects/${project.id}`} className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-6 hover:shadow-md transition-shadow relative flex flex-col h-full">
                     <div className="flex justify-between items-start mb-2">
                        <div className="flex items-center gap-2">
                           <FolderKanban className="h-5 w-5 text-surface-400" />
                           <h2 className="font-semibold text-surface-900 group-hover:text-state-error transition-colors line-clamp-1">{project.title}</h2>
                        </div>
                     </div>
                     <p className="text-sm text-surface-600 line-clamp-2 mb-4 flex-1">
                        {project.description || 'No description.'}
                     </p>
                     
                     {/* Data freshness/source indicator */}
                     {project.sourceRefs && project.sourceRefs.length > 0 ? (
                        <div className="mb-4 inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-state-success-bg text-state-success border-state-success-border">
                           <ShieldCheck className="h-3 w-3" />
                           {project.sourceRefs.length} Verified Sources
                        </div>
                     ) : (
                        <div className="mb-4 inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-state-warning-bg text-state-warning border-state-warning-border">
                           <ShieldCheck className="h-3 w-3 opacity-50" />
                           No Sources Attached
                        </div>
                     )}

                     <div className="flex items-center justify-between text-xs font-medium border-t border-surface-100 pt-4 mt-auto">
                        <div className="flex gap-4 text-surface-600">
                           <span className="flex items-center gap-1.5" title="Linked Maps">
                              <MapPin className="h-3.5 w-3.5" />
                              {project.linkedSavedMapIds?.length || 0}
                           </span>
                           <span className="flex items-center gap-1.5" title="Bookmarks">
                              <Bookmark className="h-3.5 w-3.5" />
                              {/* Wait, bookmark logic needs to count them, we'll keep it 0 here until fetched or store counter */}
                              <span className="opacity-50">#</span>
                           </span>
                        </div>
                        <div className="text-[10px] uppercase font-bold tracking-wider text-surface-600 bg-surface-100 px-2 py-0.5 rounded">
                           {project.privacy}
                        </div>
                     </div>
                  </Link>
               ))}
            </div>
         </CollectionStateView>
      </div>
   );
};
