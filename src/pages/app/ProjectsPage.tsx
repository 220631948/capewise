/**
 * ============================================================
 * FILE: src/pages/app/ProjectsPage.tsx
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
 *   - @/components/ui (Button, ErrorState)
 *   - lucide-react icons; react-router Link/useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore projects via useProjects; create form input
 *   Output:
 *     Project cards UI; project creation write; navigation
 *
 * CHANGE NOTES:
 *   - Project source verification count shown from project.sourceRefs
 *   - Accessibility: hierarchical h1->h2 heading order, text contrast tokens updated to text-surface-600, and aria-labels on inputs.
 *
 * AI AGENT NOTES:
 *   - SavedProject shape comes from useProjects
 * ============================================================
 */
import React, { useState } from 'react';
import { Plus, FolderKanban, Search, Bookmark, MapPin, ShieldCheck } from 'lucide-react';
import { Button, ErrorState } from '@/components/ui';
import { useProjects } from '@/hooks/useProjects';
import { Link, useNavigate } from 'react-router';

export const ProjectsPage = () => {
   const { projects, isLoading, error, createProject } = useProjects();
   const [searchQuery, setSearchQuery] = useState('');
   const [isCreating, setIsCreating] = useState(false);
   const [newTitle, setNewTitle] = useState('');
   const navigate = useNavigate();

   const filteredProjects = projects.filter(p => p.title.toLowerCase().includes(searchQuery.toLowerCase()));

   const handleCreate = async () => {
      if (!newTitle.trim()) return;
      setIsCreating(true);
      try {
         const id = await createProject(newTitle.trim());
         setNewTitle('');
         navigate(`/app/projects/${id}`);
      } catch (err: any) {
         console.error(err);
      } finally {
         setIsCreating(false);
      }
   };

   if (error) {
      return (
         <div className="p-8 max-w-4xl mx-auto flex justify-center">
            <ErrorState title="Failed to load projects" description={error} />
         </div>
      );
   }

   return (
      <div className="p-6 md:p-10 max-w-7xl mx-auto flex flex-col gap-8 h-full overflow-y-auto">
         <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
               <h1 className="text-2xl font-semibold text-surface-900 tracking-tight">Saved Projects</h1>
               <p className="text-surface-600 text-sm mt-1">Organize your saved maps, bookmarks, and property analysis.</p>
            </div>
         </div>

         <div className="flex flex-col md:flex-row gap-4 items-center bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm">
            <div className="relative flex-1 w-full">
               <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
               <input 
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
               <input 
                  type="text" 
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                  placeholder="New project name"
                  aria-label="New project name"
                  className="w-full md:w-48 px-3 py-2 bg-surface-50 border border-surface-200 rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-surface-400 text-surface-800"
               />
               <Button onClick={handleCreate} disabled={!newTitle.trim() || isCreating} className="shrink-0 bg-surface-900 text-white hover:bg-surface-800">
                  <Plus className="h-4 w-4 mr-2" />
                  {isCreating ? 'Creating...' : 'Create'}
               </Button>
            </div>
         </div>

         {filteredProjects.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-12 bg-surface-50 rounded-xl border border-dashed border-surface-300 relative overflow-hidden">
               {isLoading && (
                 <div className="absolute top-0 inset-x-0 h-0.5 bg-primary-500/20">
                    <div className="h-full bg-primary-500 w-1/3 animate-pulse" />
                 </div>
               )}
               <div className="h-16 w-16 bg-surface-100 rounded-full flex items-center justify-center mb-4">
                  <FolderKanban className="h-8 w-8 text-surface-400" />
               </div>
               <h2 className="text-lg font-semibold text-surface-900 mb-2">
                  {searchQuery ? 'No projects match your filter' : 'No projects yet'}
               </h2>
               <p className="text-surface-600 text-balance max-w-sm">
                  {searchQuery ? '' : 'Create a project to organize saved maps and bookmarks.'}
               </p>
            </div>
         ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
               {filteredProjects.map((project) => (
                  <Link key={project.id} to={`/app/projects/${project.id}`} className="group bg-surface-50 rounded-xl border border-surface-200 shadow-sm p-6 hover:shadow-md transition-shadow relative flex flex-col h-full">
                     <div className="flex justify-between items-start mb-2">
                        <div className="flex items-center gap-2">
                           <FolderKanban className="h-5 w-5 text-surface-400" />
                           <h2 className="font-semibold text-surface-900 group-hover:text-rose-600 transition-colors line-clamp-1">{project.title}</h2>
                        </div>
                     </div>
                     <p className="text-sm text-surface-600 line-clamp-2 mb-4 flex-1">
                        {project.description || 'No description.'}
                     </p>
                     
                     {/* Data freshness/source indicator */}
                     {project.sourceRefs && project.sourceRefs.length > 0 ? (
                        <div className="mb-4 inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">
                           <ShieldCheck className="h-3 w-3" />
                           {project.sourceRefs.length} Verified Sources
                        </div>
                     ) : (
                        <div className="mb-4 inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border bg-amber-50 text-amber-700 border-amber-200">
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
         )}
      </div>
   );
};
