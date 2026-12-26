/**
 * ============================================================
 * FILE: src/pages/app/ProjectDetailPage.tsx
 * PURPOSE:
 *   Project-Centric Spatial Intelligence Workbench for GeoVerity / CapeWise.
 *   Provides unified navigation across Project Overview, Evidence Workbench,
 *   persisted uploaded evidence, and explicit unavailable states for findings,
 *   report publication, and agent verification without a verified parcel context.
 *
 * RESPONSIBILITIES:
 *   - Resolve current project from route params
 *   - Manage multi-tab workspace (Overview, Evidence, Findings, Reports)
 *   - Display persisted uploaded evidence without promoting it to verified data
 *   - Keep findings, reports, and agent verification unavailable without real inputs
 *
 * ARCHITECTURE ROLE:
 *   Core workspace page under /app/projects/:projectId implementing ADR-0005.
 *
 * KEY ELEMENTS:
 *   - ProjectDetailPage component
 *   - Tab switcher (overview, evidence, findings, reports)
 *   - Persisted evidence library and unavailable-state messages
 *
 * DEPENDENCIES:
 *   - @/hooks/useProjects, useBookmarks, useDrawings, useAnnotations, useProjectEvidence, useStorage
 *   - @/components/ui (Button, Skeleton, Card, DataStatusBanner)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     projectId route param; Firestore/PostgreSQL project entities
 *   Output:
 *     Project assets, unverified uploads, and explicit verification limitations
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Added useAppTitleOverride to refine document.title with the
 *     resolved project name once loaded.
 *   - 2026-10-17: Removed invented verified evidence, findings, parcel reports,
 *     and automatic verification success. Existing uploads remain available.
 *     Project navigation and deletion icons expose accessible names.
 *     Header actions wrap on narrow screens instead of clipping off-screen.
 *     Project deletion requires confirmation, waits for persistence, and stays
 *     on the current project when deletion fails.
 *   - Upgraded for Antigravity 3.0 Project-Centric Spatial Workbench (ADR-0005)
 *   - 2026-09-04 UI/UX: card actions meet 44px; type badge minimum 11px.
 *   - 2026-09-07: Replaced hardcoded bg-white with canonical bg-surface-50 token.
 *
 * AI AGENT NOTES:
 *   - Conforms strictly to Tailwind CSS v4 design tokens and EPSG invariants
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import { 
  ArrowLeft, 
  Map, 
  Bookmark as BookmarkIcon, 
  Link as LinkIcon, 
  Trash2, 
  ShieldCheck, 
  Pencil, 
  Camera, 
  Plus, 
  Loader2, 
  ImageIcon, 
  FileCheck, 
  Bot, 
  Sparkles, 
  Layers,
  Printer
} from 'lucide-react';
import { Button, Skeleton, Card, ErrorState, CollectionStateView } from '@/components/ui';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { useProjects, SavedProject } from '@/hooks/useProjects';
import { useBookmarks } from '@/hooks/useBookmarks';
import { useDrawings } from '@/hooks/useDrawings';
import { useAnnotations } from '@/hooks/useAnnotations';
import { useProjectEvidence } from '@/hooks/useProjectEvidence';
import { useStorage } from '@/hooks/useStorage';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { listStatutoryDossiers } from '@/services/statutoryDossierClient';
import type { StatutoryDossierRecord } from '@/types/statutoryDossier';

const verificationUnavailableMessage = 'Verification and reports are unavailable until this project has a matched parcel and persisted verification records. Uploaded files are not verified property evidence.';

export const ProjectDetailPage: React.FC = () => {
   const { projectId } = useParams<{ projectId: string }>();
   const navigate = useNavigate();
   const { toast } = useToast();
   const { projects, isLoading, error: projectsError, fetchProjects, deleteProject } = useProjects();
   const { bookmarks, isLoading: isLoadingBookmarks, error: bookmarksError, fetchBookmarks } = useBookmarks(projectId);
   const { drawings, isLoading: isLoadingDrawings, error: drawingsError, fetchDrawings } = useDrawings(projectId);
   const { annotations, isLoading: isLoadingAnnotations, error: annotationsError, fetchAnnotations } = useAnnotations(projectId);
   const { evidence: rawEvidence, isLoading: isLoadingEvidence, error: evidenceError, fetchEvidence, addEvidence } = useProjectEvidence(projectId);
   const { uploadImage, isUploading } = useStorage();

   const [project, setProject] = useState<SavedProject | null>(null);
   useRouteMeta({
      title: project?.title ? `${project.title} — CapeWise GIS` : 'Project Detail — CapeWise GIS',
   });
   const [activeTab, setActiveTab] = useState<'overview' | 'evidence' | 'findings' | 'reports'>('overview');

   useAppTitleOverride(project?.title?.trim() || null);
   const [isDeleteOpen, setIsDeleteOpen] = useState(false);
   const [isDeleting, setIsDeleting] = useState(false);
   const [statutoryDossiers, setStatutoryDossiers] = useState<StatutoryDossierRecord[]>([]);
   const [isLoadingDossiers, setIsLoadingDossiers] = useState(false);
   const [dossiersError, setDossiersError] = useState<string | null>(null);
   const deleteInFlightRef = useRef(false);
   const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
   const bookmarkIds = useActionLabelIds('project-bookmark');
   const drawingIds = useActionLabelIds('project-drawing');
   const annotationIds = useActionLabelIds('project-annotation');
   const scrollContainerRef = useRef<HTMLDivElement | null>(null);
   const stickyHeaderRef = useRef<HTMLDivElement | null>(null);

   useScrollPaddingOffset({
      targetRef: scrollContainerRef,
      top: {
         refs: stickyHeaderRef,
      },
      enabled: Boolean(project),
      deps: [project?.id, project?.title],
   });

   const fetchStatutoryDossiers = React.useCallback(async () => {
      if (!projectId) return;
      setIsLoadingDossiers(true);
      setDossiersError(null);
      try {
         const records = await listStatutoryDossiers(projectId);
         setStatutoryDossiers(records);
      } catch (err: unknown) {
         const msg = err instanceof Error ? err.message : 'Unable to load statutory dossiers.';
         setDossiersError(msg);
      } finally {
         setIsLoadingDossiers(false);
      }
   }, [projectId]);

   useEffect(() => {
      void fetchStatutoryDossiers();
   }, [fetchStatutoryDossiers]);

   const handleDeleteProject = async () => {
      if (!project || deleteInFlightRef.current) return;
      deleteInFlightRef.current = true;
      setIsDeleting(true);
      try {
         await deleteProject(project.id);
         setIsDeleteOpen(false);
         navigate('/app/projects');
      } catch {
         toast({
            title: 'Project could not be deleted',
            description: 'The deletion was not confirmed. Check your connection and try again.',
            variant: 'destructive',
         });
      } finally {
         deleteInFlightRef.current = false;
         setIsDeleting(false);
      }
   };

   useEffect(() => {
      if (projects.length > 0 && projectId) {
         setProject(projects.find(p => p.id === projectId) || null);
      }
   }, [projects, projectId]);

   if (isLoading) {
      return (
         <div className="p-8 max-w-5xl mx-auto space-y-8">
            <Skeleton className="h-8 w-48 mb-4" />
            <Skeleton className="h-64 w-full" />
         </div>
      );
   }

   if (projectsError) {
      return (
         <div className="p-8 max-w-2xl mx-auto flex flex-col items-center justify-center h-full">
            <ErrorState
               title="Failed to load project"
               error={projectsError}
               onRetry={() => { void fetchProjects(); }}
               className="w-full"
            />
         </div>
      );
   }

   if (!project) {
      return (
         <div className="p-8 flex flex-col items-center justify-center h-full text-center">
            <h1 className="text-xl font-semibold mb-2">Project not found</h1>
            <Button onClick={() => navigate('/app/projects')} variant="secondary">Go back to projects</Button>
         </div>
      );
   }

   return (
      <Tabs
         ref={scrollContainerRef}
         data-scroll-padding-container="true"
         value={activeTab}
         onValueChange={(value) => setActiveTab(value as 'overview' | 'evidence' | 'findings' | 'reports')}
         className="flex flex-col h-full bg-surface-50 dark:bg-surface-900 overflow-y-auto scroll-pad-project-header"
      >
         {/* Detail Header & Navigation */}
         <div ref={stickyHeaderRef} className="bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 shrink-0 sticky top-0 z-10">
            <div className="max-w-6xl mx-auto px-6 py-4 border-b border-surface-100 dark:border-surface-800 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
               <div className="flex min-w-0 items-start gap-3">
                  <Button variant="ghost" size="icon" aria-label="Back to projects" onClick={() => navigate('/app/projects')} className="mt-1 text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 shrink-0">
                     <ArrowLeft className="h-5 w-5" />
                  </Button>
                  <div className="min-w-0">
                     <div className="flex flex-wrap items-center gap-3 mb-1">
                        <h1 className="min-w-0 break-words text-xl font-bold text-surface-900 dark:text-surface-100 tracking-tight">{project.title}</h1>
                        <span className="text-[10px] uppercase font-bold tracking-wider text-surface-500 bg-surface-100 dark:bg-surface-800 px-2 py-0.5 rounded border border-surface-200 dark:border-surface-700">
                           {project.privacy}
                        </span>
                     </div>
                     <p className="text-surface-500 text-xs">{project.description || 'Spatial Intelligence & Due Diligence Workspace'}</p>
                  </div>
               </div>

               <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button 
                     disabled
                     aria-describedby="project-verification-unavailable"
                     className="bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs flex items-center gap-1.5"
                  >
                     <Bot className="h-4 w-4" /> Agent Inspector
                  </Button>
                  <Button 
                     variant="outline" 
                     className="text-xs text-surface-600 dark:text-surface-300"
                     disabled
                     aria-describedby="project-verification-unavailable"
                  >
                     <FileCheck className="h-4 w-4 mr-1.5 text-primary-500" />
                     Preflight Gate
                  </Button>
                  <Button 
                     variant="outline" 
                     aria-label="Delete project"
                     ref={deleteTriggerRef}
                     className="text-xs text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg" 
                     onClick={() => setIsDeleteOpen(true)}
                  >
                     <Trash2 className="h-3.5 w-3.5" />
                  </Button>
               </div>
            </div>

            {/* Navigation Tabs */}
            <TabsList
               variant="underline"
               aria-label="Project detail sections"
               className="max-w-6xl mx-auto px-6 border-b-0 text-xs font-semibold"
            >
               <TabsTrigger
                  variant="underline"
                  value="overview"
                  className="px-4 py-3 text-xs font-semibold"
               >
                  <Layers aria-hidden="true" className="w-3.5 h-3.5" /> Overview & Assets
               </TabsTrigger>
               <TabsTrigger
                  variant="underline"
                  value="evidence"
                  className="px-4 py-3 text-xs font-semibold"
               >
                  <ShieldCheck aria-hidden="true" className="w-3.5 h-3.5" /> Evidence Workbench ({rawEvidence.length})
               </TabsTrigger>
               <TabsTrigger
                  variant="underline"
                  value="findings"
                  className="px-4 py-3 text-xs font-semibold"
               >
                  <Sparkles aria-hidden="true" className="w-3.5 h-3.5" /> Spatial Findings (0)
               </TabsTrigger>
               <TabsTrigger
                  variant="underline"
                  value="reports"
                  className="px-4 py-3 text-xs font-semibold"
               >
                  <Printer aria-hidden="true" className="w-3.5 h-3.5" /> Reports & Preflight
               </TabsTrigger>
            </TabsList>
         </div>

         {/* Tab Content Body */}
         <div className="max-w-6xl mx-auto px-6 py-8 w-full">
            <div id="project-verification-unavailable" className="mb-6">
               <DataStatusBanner variant="warning" title="Project verification unavailable" description={verificationUnavailableMessage} />
            </div>
            <TabsContent value="overview" className="mt-0 flex flex-col md:flex-row gap-8">
                  {/* Left Column: Content */}
                  <div className="flex-1 space-y-8 min-w-0">
                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <FileCheck className="h-5 w-5 text-surface-400" aria-hidden="true" />
                              Statutory Dossiers ({statutoryDossiers.length})
                           </h2>
                           <div className="flex items-center gap-2">
                              <Button variant="outline" size="sm" className="text-xs" onClick={() => navigate(`/app/planning/wizard?projectId=${encodeURIComponent(project.id)}`)}>
                                 New Rezoning
                              </Button>
                              <Button variant="outline" size="sm" className="text-xs" onClick={() => navigate(`/app/heritage?projectId=${encodeURIComponent(project.id)}`)}>
                                 Heritage Check
                              </Button>
                           </div>
                        </div>

                        <CollectionStateView
                           isLoading={isLoadingDossiers}
                           error={dossiersError}
                           isEmpty={statutoryDossiers.length === 0}
                           onRetry={() => { void fetchStatutoryDossiers(); }}
                           errorTitle="Failed to load statutory dossiers"
                           loadingFallback={<Skeleton className="h-24 w-full" />}
                           emptyFallback={
                              <div className="bg-surface-50 dark:bg-surface-900 border text-center border-surface-200 dark:border-surface-800 rounded-xl p-6">
                                 <p className="text-surface-500 text-xs italic">No rezoning dossiers, heritage screenings, or valuation appeals saved to this project yet.</p>
                              </div>
                           }
                        >
                           <div className="grid gap-3">
                              {statutoryDossiers.map((dossier) => {
                                 const targetRoute =
                                    dossier.dossierType === 'rezoning'
                                       ? '/app/planning/wizard'
                                       : dossier.dossierType === 'heritage'
                                          ? '/app/heritage'
                                          : '/app/appeals';
                                 const reopenUrl = `${targetRoute}?erf=${encodeURIComponent(dossier.erfNumber)}&projectId=${encodeURIComponent(dossier.projectId)}&dossierId=${encodeURIComponent(dossier.id)}`;
                                 return (
                                    <Card key={dossier.id} className="p-3 flex items-center justify-between gap-3">
                                       <div className="min-w-0 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-2">
                                             <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100 truncate">
                                                {dossier.title}
                                             </h4>
                                             <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300">
                                                {dossier.dossierType.replace('_', ' ')} v{dossier.version}
                                             </span>
                                             <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-700 dark:text-primary-300">
                                                {dossier.provenance?.parcelSource || 'live-cadastre'}
                                             </span>
                                          </div>
                                          <p className="text-[11px] text-surface-500">
                                             Erf {dossier.erfNumber} · {dossier.suburb} · Updated {dossier.updatedAt?.slice(0, 10)}
                                          </p>
                                       </div>
                                       <Button
                                          variant="ghost"
                                          size="sm"
                                          className="min-h-[44px] text-xs font-bold uppercase shrink-0"
                                          onClick={() => navigate(reopenUrl)}
                                       >
                                          Reopen
                                       </Button>
                                    </Card>
                                 );
                              })}
                           </div>
                        </CollectionStateView>
                     </section>

                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <Map className="h-5 w-5 text-surface-400" />
                              Linked Maps
                           </h2>
                           <Button variant="outline" size="sm" className="text-xs" onClick={() => navigate('/app/map')}>
                              <LinkIcon className="h-3.5 w-3.5 mr-1.5" />
                              Open in Map
                           </Button>
                        </div>
                        
                        {project.linkedSavedMapIds.length === 0 ? (
                           <div className="bg-surface-50 dark:bg-surface-900 border-2 border-dashed border-surface-200 dark:border-surface-800 rounded-xl p-6 text-center">
                              <p className="text-surface-500 font-medium mb-1 text-xs">No saved maps linked yet.</p>
                              <p className="text-surface-400 text-xs">Attach an existing saved map to start building spatial contexts.</p>
                           </div>
                        ) : (
                           <div className="grid gap-3">
                              {project.linkedSavedMapIds.map(mapId => (
                                 <Card key={mapId} className="p-3 flex items-center gap-3">
                                    <div className="h-10 w-10 bg-surface-100 dark:bg-surface-800 rounded flex items-center justify-center shrink-0">
                                       <Map className="h-5 w-5 text-surface-400" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                       <h3 className="font-medium text-surface-900 dark:text-surface-100 text-xs truncate">Saved Map Reference</h3>
                                       <p className="text-[11px] text-surface-500 font-mono">{mapId}</p>
                                    </div>
                                    <Button variant="ghost" size="sm" className="text-xs text-surface-400 hover:text-state-error">Unlink</Button>
                                 </Card>
                              ))}
                           </div>
                        )}
                     </section>

                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <BookmarkIcon className="h-5 w-5 text-surface-400" />
                              Bookmarks
                           </h2>
                           <Button asChild variant="outline" size="sm" className="text-xs">
                             <Link to="/app/map">Go to Map</Link>
                           </Button>
                        </div>
                        
                        <CollectionStateView
                           isLoading={isLoadingBookmarks}
                           error={bookmarksError}
                           isEmpty={bookmarks.length === 0}
                           onRetry={fetchBookmarks}
                           errorTitle="Failed to load bookmarks"
                           loadingFallback={<Skeleton className="h-24 w-full" />}
                           emptyFallback={
                              <div className="bg-surface-50 dark:bg-surface-900 border text-center border-surface-200 dark:border-surface-800 rounded-xl p-6">
                                 <p className="text-surface-500 text-xs mb-2">No bookmarks specifically saved to this project.</p>
                                 <DataStatusBanner variant="info" title="No project bookmarks" description="Save a bookmark to this project from the map. A saved bookmark does not verify property data." className="inline-flex text-left max-w-sm mt-2" />
                              </div>
                           }
                        >
                           <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {bookmarks.map(bk => {
                                 const itemIds = bookmarkIds.forItem(bk.id);
                                 const viewAction = itemIds.action('view');
                                 return (
                                 <Card key={bk.id} className="p-3 flex flex-col gap-1.5">
                                    <div className="flex items-start justify-between">
                                       <h3 id={itemIds.headingId} className="font-semibold text-surface-900 dark:text-surface-100 text-xs line-clamp-1">{bk.label}</h3>
                                       <span className="text-[11px] uppercase font-bold text-surface-400 bg-surface-100 dark:bg-surface-800 px-1.5 py-0.5 rounded">{bk.type}</span>
                                    </div>
                                    {bk.notes && <p className="text-[11px] text-surface-500 line-clamp-2">{bk.notes}</p>}
                                    
                                    <div className="mt-auto pt-1 flex items-center justify-between">
                                       <div className="flex items-center gap-1 text-[10px] font-bold text-state-success bg-state-success-bg px-1.5 py-0.5 rounded">
                                          <BookmarkIcon className="h-3 w-3" /> Saved bookmark
                                       </div>
                                       <Button variant="ghost" size="sm" className="min-h-[44px] text-xs px-2 text-surface-500 hover:text-surface-900" aria-labelledby={viewAction.labelledBy} itemContext={bk.label}><span id={viewAction.labelId}>View</span></Button>
                                    </div>
                                 </Card>
                                 );
                              })}
                           </div>
                        </CollectionStateView>
                     </section>

                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <Pencil className="h-5 w-5 text-surface-400" />
                              Drawings
                           </h2>
                           <Button variant="outline" size="sm" className="text-xs" onClick={() => navigate('/app/map')}>
                              Draw on Map
                           </Button>
                        </div>
                        
                        <CollectionStateView
                           isLoading={isLoadingDrawings}
                           error={drawingsError}
                           isEmpty={drawings.length === 0}
                           onRetry={fetchDrawings}
                           errorTitle="Failed to load drawings"
                           loadingFallback={<Skeleton className="h-24 w-full" />}
                           emptyFallback={
                              <div className="bg-surface-50 dark:bg-surface-900 border text-center border-surface-200 dark:border-surface-800 rounded-xl p-6">
                                 <p className="text-surface-500 text-xs italic">No custom drawings attached to this project.</p>
                              </div>
                           }
                        >
                           <div className="grid gap-3">
                              {drawings.map(d => {
                                 const itemIds = drawingIds.forItem(d.id);
                                 const viewAction = itemIds.action('view');
                                 return (
                                 <Card key={d.id} className="p-3 flex items-center justify-between hover:border-surface-300 transition-all">
                                    <div className="flex items-center gap-3">
                                       <div className="p-2 bg-surface-50 dark:bg-surface-800 rounded border border-surface-100 dark:border-surface-700">
                                          <Pencil className="h-4 w-4 text-surface-400" />
                                       </div>
                                       <div>
                                          <h3 id={itemIds.headingId} className="text-xs font-semibold text-surface-900 dark:text-surface-100">{d.title}</h3>
                                          <p className="text-[10px] text-surface-500 uppercase font-bold tracking-tight">{d.geometryType}</p>
                                       </div>
                                    </div>
                                    <Button variant="ghost" size="sm" className="min-h-[44px] text-xs font-bold uppercase" onClick={() => navigate('/app/map', { state: { focusDrawing: d } })} aria-labelledby={viewAction.labelledBy} itemContext={d.title}><span id={viewAction.labelId}>View</span></Button>
                                 </Card>
                                 );
                              })}
                           </div>
                        </CollectionStateView>
                     </section>

                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <FileCheck className="h-5 w-5 text-surface-400" />
                              Annotations
                           </h2>
                           <Button variant="outline" size="sm" className="text-xs" onClick={() => navigate('/app/annotations')}>
                              Manage Annotations
                           </Button>
                        </div>

                        <CollectionStateView
                           isLoading={isLoadingAnnotations}
                           error={annotationsError}
                           isEmpty={annotations.length === 0}
                           onRetry={fetchAnnotations}
                           errorTitle="Failed to load annotations"
                           loadingFallback={<Skeleton className="h-24 w-full" />}
                           emptyFallback={
                              <div className="bg-surface-50 dark:bg-surface-900 border text-center border-surface-200 dark:border-surface-800 rounded-xl p-6">
                                 <p className="text-surface-500 text-xs italic">No annotations attached to this project.</p>
                              </div>
                           }
                        >
                           <div className="grid gap-3">
                              {annotations.map(note => {
                                 const itemIds = annotationIds.forItem(note.id);
                                 const viewAction = itemIds.action('view');
                                 return (
                                 <Card key={note.id} className="p-3 flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                       <h3 id={itemIds.headingId} className="text-xs font-semibold text-surface-900 dark:text-surface-100 truncate">{note.title}</h3>
                                       <p className="text-[11px] text-surface-500 line-clamp-2">{note.body}</p>
                                    </div>
                                    <Button variant="ghost" size="sm" className="min-h-[44px] text-xs font-bold uppercase shrink-0" onClick={() => navigate('/app/map', { state: { focusAnnotation: note } })} aria-labelledby={viewAction.labelledBy} itemContext={note.title}><span id={viewAction.labelId}>View</span></Button>
                                 </Card>
                                 );
                              })}
                           </div>
                        </CollectionStateView>
                     </section>

                     <section>
                        <div className="flex items-center justify-between mb-4">
                           <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                              <Camera className="h-5 w-5 text-surface-400" />
                              Field Photos
                           </h2>
                           <div className="flex items-center gap-2">
                             <input
                               type="file"
                               id="evidence-upload"
                               className="hidden"
                               accept="image/*"
                               onChange={async (e) => {
                                 const file = e.target.files?.[0];
                                 if (file && projectId) {
                                   const url = await uploadImage(file, `projects/${projectId}/evidence`);
                                   if (url) {
                                     await addEvidence({
                                       type: 'image',
                                       url,
                                       caption: file.name
                                     });
                                   }
                                 }
                               }}
                             />
                             <Button 
                               variant="outline" 
                               size="sm" 
                               className="text-xs"
                               onClick={() => document.getElementById('evidence-upload')?.click()}
                               disabled={isUploading}
                             >
                                {isUploading ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Plus className="h-3.5 w-3.5 mr-1.5" />}
                                Upload Photo
                             </Button>
                           </div>
                        </div>
                        
                        <CollectionStateView
                           isLoading={isLoadingEvidence}
                           error={evidenceError}
                           isEmpty={rawEvidence.length === 0}
                           onRetry={fetchEvidence}
                           errorTitle="Evidence unavailable"
                           errorDescription="Uploaded evidence could not be loaded. Check your connection and retry before relying on this project."
                           loadingFallback={
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                {[1, 2, 3].map(i => <Skeleton key={i} className="aspect-square w-full rounded-xl" />)}
                              </div>
                           }
                           emptyFallback={
                              <div className="bg-surface-50 dark:bg-surface-900 border text-center border-surface-200 dark:border-surface-800 rounded-xl p-6">
                                 <div className="h-10 w-10 bg-surface-100 dark:bg-surface-800 rounded-full flex items-center justify-center mx-auto mb-2">
                                   <ImageIcon className="h-5 w-5 text-surface-400" />
                                 </div>
                                 <p className="text-surface-500 font-medium text-xs mb-1">No field photos uploaded yet.</p>
                                 <p className="text-surface-400 text-[11px]">Collect site photos to enrich field evidence records.</p>
                              </div>
                           }
                        >
                           <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                              {rawEvidence.map(item => (
                                 <div key={item.id} className="group relative aspect-square rounded-xl overflow-hidden border border-surface-200 dark:border-surface-800 bg-surface-100 shadow-xs transition-all hover:shadow-md">
                                    <img 
                                      src={item.url} 
                                      alt={item.caption} 
                                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                    />
                                    <div className="absolute inset-0 bg-linear-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5">
                                       <p className="text-white text-[10px] font-bold uppercase tracking-wider truncate">{item.caption}</p>
                                    </div>
                                 </div>
                              ))}
                           </div>
                        </CollectionStateView>
                     </section>
                  </div>

                  {/* Right Column: Metadata Sidebar */}
                  <div className="w-full md:w-72 shrink-0 space-y-6">
                     <Card className="p-4 space-y-4 shadow-xs border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-surface-400 mb-2">Workspace Metadata</h2>
                        <div className="space-y-3 text-xs">
                           <div className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-surface-500 uppercase tracking-wide">Status</span>
                              <div className="flex items-center gap-1.5 font-semibold text-surface-900 dark:text-surface-100">
                                 <div className="w-2 h-2 rounded-full bg-state-info"></div> {project.status === 'archived' ? 'Archived' : 'Active'}
                              </div>
                           </div>
                           <div className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-surface-500 uppercase tracking-wide">Spatial Datum</span>
                              <span className="font-mono text-surface-800 dark:text-surface-200">EPSG:4326 (WGS84)</span>
                           </div>
                           <div className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-surface-500 uppercase tracking-wide">Evidence Items</span>
                              <span className="font-semibold text-surface-700 dark:text-surface-300">{isLoadingEvidence ? 'Loading uploads…' : evidenceError ? 'Unavailable' : `${rawEvidence.length} uploaded · not verified`}</span>
                           </div>
                           <div className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-surface-500 uppercase tracking-wide">Compiled Findings</span>
                              <span className="font-semibold text-surface-700 dark:text-surface-300">0 · awaiting verified evidence</span>
                           </div>
                        </div>
                     </Card>
                     
                     <DataStatusBanner variant="info" title="Evidence limitations" description="Uploaded files, saved maps, and bookmarks do not establish verified parcel identity, zoning, or valuation." />
                  </div>
            </TabsContent>

            {/* Evidence Workbench Tab */}
            <TabsContent value="evidence" className="mt-0">
               <Card className="p-6 space-y-4">
                  <h2 className="text-base font-semibold">Uploaded project evidence</h2>
                  <p className="text-sm text-surface-600 dark:text-surface-400">Files are loaded from this project's evidence library. Uploading a file does not verify its contents. Use Upload Photo in Overview &amp; Assets to add field photos.</p>
                  <CollectionStateView
                     isLoading={isLoadingEvidence}
                     error={evidenceError}
                     isEmpty={rawEvidence.length === 0}
                     onRetry={fetchEvidence}
                     errorTitle="Evidence unavailable"
                     errorDescription="Uploaded evidence could not be loaded. Check your connection and retry."
                     loadingFallback={<Skeleton className="h-24 w-full" />}
                     emptyFallback={<p className="text-sm text-surface-500">No evidence has been uploaded to this project.</p>}
                  >
                     <ul className="space-y-3">
                        {rawEvidence.map(item => (
                           <li key={item.id} className="rounded-lg border border-surface-200 dark:border-surface-700 p-3">
                              <p className="font-medium text-sm">{item.caption || 'Untitled uploaded file'}</p>
                              <p className="text-xs text-surface-500 mt-1">{item.type} · uploaded · not verified</p>
                           </li>
                        ))}
                     </ul>
                  </CollectionStateView>
               </Card>
            </TabsContent>

            {/* Spatial Findings Tab */}
            <TabsContent value="findings" className="mt-0">
               <Card className="p-6 space-y-4">
                  <h2 className="text-base font-semibold">Spatial findings unavailable</h2>
                  <p className="text-sm text-surface-600 dark:text-surface-400">{verificationUnavailableMessage}</p>
                  <Button disabled aria-describedby="project-verification-unavailable">Synthesize Deterministic Findings</Button>
               </Card>
            </TabsContent>

            {/* Reports & Preflight Tab */}
            <TabsContent value="reports" className="mt-0 space-y-6">
                  <div className="flex items-center justify-between p-4 bg-surface-100 dark:bg-surface-800/60 rounded-xl border border-surface-200 dark:border-surface-700">
                     <div>
                        <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                           <FileCheck className="w-4 h-4 text-primary-500" /> Due Diligence Publication Pipeline
                        </h2>
                        <p className="text-xs text-surface-500 mt-0.5">
                           {verificationUnavailableMessage}
                        </p>
                     </div>

                     <Button 
                        disabled
                        aria-describedby="project-verification-unavailable"
                        className="bg-primary-500 hover:bg-primary-600 text-white text-xs flex items-center gap-1.5"
                     >
                        <ShieldCheck className="w-4 h-4" /> Run Publication Preflight
                     </Button>
                  </div>

                  <DataStatusBanner variant="warning" title="Report preview unavailable" description="No property report is generated from sample parcel values. A matched parcel and persisted verification records are required before preview or sealing." />
            </TabsContent>
         </div>

         <ConfirmDialog
            open={isDeleteOpen}
            onOpenChange={(open) => {
               if (!deleteInFlightRef.current) setIsDeleteOpen(open);
            }}
            title="Delete project?"
            description={`Delete “${project.title}”? The project cannot be restored through this action.`}
            confirmText="Delete project"
            variant="destructive"
            isLoading={isDeleting}
            onConfirm={handleDeleteProject}
            onCloseAutoFocus={(event) => {
               event.preventDefault();
               deleteTriggerRef.current?.focus();
            }}
         />
      </Tabs>
   );
};
