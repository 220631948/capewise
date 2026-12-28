/**
 * ============================================================
 * FILE: src/pages/app/ProjectDetailPage.tsx
 * PURPOSE:
 *   Project-Centric Spatial Intelligence Workbench for GeoVerity / CapeWise.
 *   Provides unified navigation across Project Overview, Linked Parcel management,
 *   Evidence Workbench, deterministic parcel-backed Spatial Findings, and
 *   publication Reports & Preflight readiness checks.
 *
 * RESPONSIBILITIES:
 *   - Resolve current project from route params
 *   - Link/unlink Cape Town parcels via live cadastre erf lookup or dossier promotion
 *   - Wire Linked Maps (Open / Unlink), Bookmarks (View), and hardened field photo uploads
 *   - Aggregate deterministic Spatial Findings from persisted statutory dossiers
 *   - Evaluate deterministic Reports & Preflight checklist while keeping uploaded
 *     field photos explicitly labeled `uploaded · not verified`
 *
 * ARCHITECTURE ROLE:
 *   Core workspace page under /app/projects/:projectId implementing ADR-0005.
 *
 * KEY ELEMENTS:
 *   - ProjectDetailPage component
 *   - Tab switcher (overview, evidence, findings, reports)
 *   - Linked Parcel card, deterministic findings view, and preflight readiness gate
 *
 * DEPENDENCIES:
 *   - @/hooks/useProjects, useBookmarks, useDrawings, useAnnotations, useProjectEvidence, useStorage
 *   - @/source_connectors/cctOpenDataClient (resolveParcelByErf)
 *   - @/services/statutoryDossierClient (listStatutoryDossiers)
 *   - @/lib/projectVerification (bookmark navigation, findings summary, preflight checklist)
 *   - @/components/ui (Button, Skeleton, Card, DataStatusBanner, ConfirmDialog, useToast)
 *   - lucide-react icons; react-router
 *
 * DATA FLOW:
 *   Input:
 *     projectId route param; Firestore/PostgreSQL project entities; CoCT cadastre lookup
 *   Output:
 *     Project assets, linked parcel persistence, deterministic findings, preflight checks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added Conveyancing & s137 tab with ConveyancingRegisterPanel
 *     (Title-Deed & Servitude Register, MPBL s42(g) clauses, MPBL s137 clearance
 *     milestones, POPIA-safe pack export) and SubdivisionYieldPanel persisted to
 *     SavedProject.conveyancingRegister.
 *   - 2026-12-26: Wired Linked Maps Open/Unlink, Bookmark View, and shared hardened
 *     field photo uploads across Overview & Evidence Workbench; added Linked Parcel
 *     card (erf lookup + dossier promotion); replaced disabled Spatial Findings and
 *     Reports & Preflight tabs with deterministic views; wired Preflight Gate header
 *     button; removed unbacked Agent Inspector stub; made top warning banner conditional.
 *   - 2026-12-21: Added useAppTitleOverride to refine document.title with the
 *     resolved project name once loaded.
 *   - 2026-10-17: Removed invented verified evidence, findings, parcel reports,
 *     and automatic verification success. Existing uploads remain available.
 *   - 2026-09-04 UI/UX: card actions meet 44px; type badge minimum 11px.
 *   - 2026-09-07: Replaced hardcoded bg-white with canonical bg-surface-50 token.
 *
 * AI AGENT NOTES:
 *   - Conforms strictly to Tailwind CSS v4 design tokens and EPSG invariants
 *   - Never promote uploaded field photos or bookmarks to verified parcel evidence
 *   - Never fall back to synthetic demo parcels when a live cadastre lookup misses
 * ============================================================
 */

import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import {
  ArrowLeft,
  Map,
  MapPin,
  Bookmark as BookmarkIcon,
  Link as LinkIcon,
  Unlink,
  Trash2,
  ShieldCheck,
  Pencil,
  Camera,
  Plus,
  Loader2,
  ImageIcon,
  FileCheck,
  Sparkles,
  Layers,
  Printer,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ExternalLink,
  Landmark,
} from 'lucide-react';
import { Button, Skeleton, Card, ErrorState, CollectionStateView } from '@/components/ui';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { useProjects, type SavedProject, type LinkedProjectParcel } from '@/hooks/useProjects';
import { useBookmarks, type Bookmark } from '@/hooks/useBookmarks';
import { useDrawings } from '@/hooks/useDrawings';
import { useAnnotations } from '@/hooks/useAnnotations';
import { useProjectEvidence } from '@/hooks/useProjectEvidence';
import { useStorage } from '@/hooks/useStorage';
import { MAX_UPLOAD_BYTES } from '@/types/storage';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { listStatutoryDossiers } from '@/services/statutoryDossierClient';
import {
  resolveParcelByErf,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  buildSpatialFindingsSummary,
  buildStatutoryDossierReopenUrl,
  evaluateProjectPreflight,
  extractAdoptableDossierParcels,
  resolveBookmarkNavigation,
} from '@/lib/projectVerification';
import type { StatutoryDossierRecord } from '@/types/statutoryDossier';
import {
  summarizeConveyancingClearance,
  type ConveyancingRegister,
} from '@/types/conveyancing';
import type { SubdivisionYieldResult } from '@/types/subdivisionYield';

const SubdivisionYieldPanel = lazy(() =>
  import('@/components/planning/permitwise/SubdivisionYieldPanel').then((m) => ({
    default: m.SubdivisionYieldPanel,
  }))
);
const ConveyancingRegisterPanel = lazy(() =>
  import('@/components/planning/permitwise/ConveyancingRegisterPanel').then((m) => ({
    default: m.ConveyancingRegisterPanel,
  }))
);

export interface ProjectDetailPageProps {
  useProjectsHook?: typeof useProjects;
  useBookmarksHook?: typeof useBookmarks;
  useDrawingsHook?: typeof useDrawings;
  useAnnotationsHook?: typeof useAnnotations;
  useProjectEvidenceHook?: typeof useProjectEvidence;
  useStorageHook?: typeof useStorage;
  listDossiersFn?: typeof listStatutoryDossiers;
  resolveParcelByErfFn?: typeof resolveParcelByErf;
}

export const ProjectDetailPage: React.FC<ProjectDetailPageProps> = ({
  useProjectsHook = useProjects,
  useBookmarksHook = useBookmarks,
  useDrawingsHook = useDrawings,
  useAnnotationsHook = useAnnotations,
  useProjectEvidenceHook = useProjectEvidence,
  useStorageHook = useStorage,
  listDossiersFn = listStatutoryDossiers,
  resolveParcelByErfFn = resolveParcelByErf,
} = {}) => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    projects,
    isLoading,
    error: projectsError,
    fetchProjects,
    deleteProject,
    updateProject,
    unlinkSavedMap,
    linkProjectParcel,
    unlinkProjectParcel,
    updateConveyancingRegister,
  } = useProjectsHook();
  const { bookmarks, isLoading: isLoadingBookmarks, error: bookmarksError, fetchBookmarks } = useBookmarksHook(projectId);
  const { drawings, isLoading: isLoadingDrawings, error: drawingsError, fetchDrawings } = useDrawingsHook(projectId);
  const { annotations, isLoading: isLoadingAnnotations, error: annotationsError, fetchAnnotations } = useAnnotationsHook(projectId);
  const { evidence: rawEvidence, isLoading: isLoadingEvidence, error: evidenceError, fetchEvidence, addEvidence } = useProjectEvidenceHook(projectId);
  const { uploadImage, isUploading, uploadError } = useStorageHook();

  const [project, setProject] = useState<SavedProject | null>(null);
  useRouteMeta({
    title: project?.title ? `${project.title} — CapeWise GIS` : 'Project Detail — CapeWise GIS',
  });
  const [activeTab, setActiveTab] = useState<'overview' | 'evidence' | 'findings' | 'conveyancing' | 'reports'>('overview');
  const [subdivisionResult, setSubdivisionResult] = useState<SubdivisionYieldResult | null>(null);

  useAppTitleOverride(project?.title?.trim() || null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [statutoryDossiers, setStatutoryDossiers] = useState<StatutoryDossierRecord[]>([]);
  const [isLoadingDossiers, setIsLoadingDossiers] = useState(false);
  const [dossiersError, setDossiersError] = useState<string | null>(null);
  const bookmarkIds = useActionLabelIds('project-bookmark');
  const drawingIds = useActionLabelIds('project-drawing');
  const annotationIds = useActionLabelIds('project-annotation');

  // Control states
  const [unlinkingMapId, setUnlinkingMapId] = useState<string | null>(null);
  const [evidenceUploadError, setEvidenceUploadError] = useState<string | null>(null);
  const [isSavingEvidence, setIsSavingEvidence] = useState(false);

  // Parcel linking states
  const [erfSearchInput, setErfSearchInput] = useState('');
  const [isSearchingParcel, setIsSearchingParcel] = useState(false);
  const [parcelLookupError, setParcelLookupError] = useState<string | null>(null);
  const [parcelCandidate, setParcelCandidate] = useState<ResolvedStatutoryParcel | null>(null);
  const [isSavingParcel, setIsSavingParcel] = useState(false);

  const deleteInFlightRef = useRef(false);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stickyHeaderRef = useRef<HTMLDivElement | null>(null);
  const evidenceFileInputRef = useRef<HTMLInputElement | null>(null);
  const linkedParcelSectionRef = useRef<HTMLElement | null>(null);
  const erfInputRef = useRef<HTMLInputElement | null>(null);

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
      const records = await listDossiersFn(projectId);
      setStatutoryDossiers(records);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load statutory dossiers.';
      setDossiersError(msg);
    } finally {
      setIsLoadingDossiers(false);
    }
  }, [projectId, listDossiersFn]);

  useEffect(() => {
    void fetchStatutoryDossiers();
  }, [fetchStatutoryDossiers]);

  useEffect(() => {
    if (projects.length > 0 && projectId) {
      setProject(projects.find(p => p.id === projectId) || null);
    }
  }, [projects, projectId]);

  const adoptableDossierParcels = useMemo(
    () => extractAdoptableDossierParcels(statutoryDossiers),
    [statutoryDossiers]
  );

  const findingsSummary = useMemo(
    () => buildSpatialFindingsSummary(project?.linkedParcel ?? null, statutoryDossiers),
    [project?.linkedParcel, statutoryDossiers]
  );

  const preflight = useMemo(
    () => evaluateProjectPreflight({ linkedParcel: project?.linkedParcel ?? null }, statutoryDossiers, rawEvidence),
    [project?.linkedParcel, statutoryDossiers, rawEvidence]
  );

  const activeUploadError = evidenceUploadError || uploadError;

  const focusLinkedParcelSection = () => {
    setActiveTab('overview');
    requestAnimationFrame(() => {
      linkedParcelSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      erfInputRef.current?.focus();
    });
  };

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

  const handleUnlinkMap = async (mapId: string) => {
    if (!project || unlinkingMapId) return;
    setUnlinkingMapId(mapId);
    try {
      await unlinkSavedMap(project.id, mapId);
      setProject((prev) =>
        prev
          ? { ...prev, linkedSavedMapIds: prev.linkedSavedMapIds.filter((id) => id !== mapId) }
          : prev
      );
      toast({
        title: 'Map unlinked',
        description: `Saved map ${mapId} was unlinked from this project.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not unlink the saved map. Please try again.';
      toast({
        title: 'Failed to unlink map',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setUnlinkingMapId(null);
    }
  };

  const handleViewBookmark = (bookmark: Bookmark) => {
    const target = resolveBookmarkNavigation(bookmark);
    if (target.state) {
      navigate(target.to, { state: target.state });
    } else {
      navigate(target.to);
    }
  };

  const handleEvidenceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !projectId) {
      e.target.value = '';
      return;
    }

    setEvidenceUploadError(null);
    setIsSavingEvidence(true);
    try {
      const url = await uploadImage(file, `projects/${projectId}/evidence`);
      if (!url) {
        const msg =
          file.size > MAX_UPLOAD_BYTES
            ? 'File exceeds maximum allowed size of 100MB.'
            : uploadError ||
              'Field photo could not be uploaded. Check your connection, file size, or sign-in status and try again.';
        setEvidenceUploadError(msg);
        toast({
          title: 'Photo upload failed',
          description: msg,
          variant: 'destructive',
        });
        return;
      }

      await addEvidence({
        type: 'image',
        url,
        caption: file.name,
      });
      toast({
        title: 'Field photo uploaded',
        description: `${file.name} added to project evidence (uploaded · not verified).`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to save uploaded field photo metadata.';
      setEvidenceUploadError(msg);
      toast({
        title: 'Failed to save field photo',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSavingEvidence(false);
      e.target.value = '';
    }
  };

  const handleParcelSearch = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const trimmed = erfSearchInput.trim();
    if (!trimmed) {
      setParcelLookupError('Enter an erf number to look up a Cape Town parcel.');
      setParcelCandidate(null);
      return;
    }

    setIsSearchingParcel(true);
    setParcelLookupError(null);
    setParcelCandidate(null);

    try {
      const resolved = await resolveParcelByErfFn(trimmed);
      if (!resolved) {
        setParcelLookupError(
          `No parcel matching Erf "${trimmed}" was found in the City of Cape Town cadastre.`
        );
        return;
      }
      setParcelCandidate(resolved);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to query the City of Cape Town cadastre right now.';
      setParcelLookupError(msg);
    } finally {
      setIsSearchingParcel(false);
    }
  };

  const handleLinkParcel = async (parcel: Omit<LinkedProjectParcel, 'linkedAt'>) => {
    if (!project || isSavingParcel) return;
    setIsSavingParcel(true);
    setParcelLookupError(null);
    try {
      const saved = await linkProjectParcel(project.id, parcel);
      setProject((prev) =>
        prev
          ? {
              ...prev,
              linkedParcel: saved ?? {
                ...parcel,
                linkedAt: new Date().toISOString(),
              },
            }
          : prev
      );
      setParcelCandidate(null);
      setErfSearchInput('');
      toast({
        title: 'Parcel linked to project',
        description: `Erf ${parcel.erfNumber} (${parcel.suburb}) is now linked to ${project.title}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to link parcel to this project.';
      setParcelLookupError(msg);
      toast({
        title: 'Failed to link parcel',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSavingParcel(false);
    }
  };

  const handleUnlinkParcel = async () => {
    if (!project || !project.linkedParcel || isSavingParcel) return;
    setIsSavingParcel(true);
    setParcelLookupError(null);
    try {
      await unlinkProjectParcel(project.id);
      setProject((prev) => (prev ? { ...prev, linkedParcel: null } : prev));
      toast({
        title: 'Parcel unlinked',
        description: `Parcel link removed from ${project.title}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to unlink parcel from this project.';
      toast({
        title: 'Failed to unlink parcel',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsSavingParcel(false);
    }
  };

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

  const linkedParcel = project.linkedParcel ?? null;
  const linkedParcelErfQuery = linkedParcel ? `&erf=${encodeURIComponent(linkedParcel.erfNumber)}` : '';

  return (
    <Tabs
      ref={scrollContainerRef}
      data-scroll-padding-container="true"
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as 'overview' | 'evidence' | 'findings' | 'reports')}
      className="flex flex-col h-full bg-elevated overflow-y-auto scroll-pad-project-header"
    >
      {/* Shared hidden file input for Field Photos (Overview & Evidence Workbench) */}
      <input
        ref={evidenceFileInputRef}
        type="file"
        id="evidence-upload"
        className="hidden"
        accept="image/*"
        onChange={handleEvidenceUpload}
      />

      {/* Detail Header & Navigation */}
      <div ref={stickyHeaderRef} className="bg-elevated border-b border-border-default shrink-0 sticky top-0 z-status">
        <div className="max-w-6xl mx-auto px-6 py-4 border-b border-border-default flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Button variant="ghost" size="icon" aria-label="Back to projects" onClick={() => navigate('/app/projects')} className="mt-1 text-surface-400 hover:text-fg-primary shrink-0">
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3 mb-1">
                <h1 className="min-w-0 break-words text-xl font-bold text-fg-primary tracking-tight">{project.title}</h1>
                <span className="text-[11px] uppercase font-bold tracking-wider text-surface-500 bg-muted px-2 py-0.5 rounded border border-border-default">
                  {project.privacy}
                </span>
              </div>
              <p className="text-surface-500 text-xs">{project.description || 'Spatial Intelligence & Due Diligence Workspace'}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="outline"
              className="min-h-[44px] text-xs text-fg-secondary"
              onClick={() => setActiveTab('reports')}
            >
              <FileCheck className="h-4 w-4 mr-1.5 text-primary-500" aria-hidden="true" />
              Preflight Gate
            </Button>
            <Button
              variant="outline"
              aria-label="Delete project"
              ref={deleteTriggerRef}
              className="min-h-[44px] text-xs text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg"
              onClick={() => setIsDeleteOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
            <Sparkles aria-hidden="true" className="w-3.5 h-3.5" /> Spatial Findings ({findingsSummary.totalCount})
          </TabsTrigger>
          <TabsTrigger
            variant="underline"
            value="conveyancing"
            className="px-4 py-3 text-xs font-semibold"
          >
            <Landmark aria-hidden="true" className="w-3.5 h-3.5" /> Conveyancing &amp; s137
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
        {!linkedParcel && (
          <div id="project-parcel-unlinked-banner" className="mb-6 flex flex-col gap-3">
            <DataStatusBanner
              variant="warning"
              title="Link a parcel to enable findings and preflight"
              description="Link a Cape Town parcel by erf number or promote a parcel from a saved statutory dossier to unlock deterministic spatial findings and publication preflight checks. Uploaded files are not verified property evidence."
            />
          </div>
        )}

        <TabsContent value="overview" className="mt-0 flex flex-col md:flex-row gap-8">
          {/* Left Column: Content */}
          <div className="flex-1 space-y-8 min-w-0">
            {/* Linked Parcel Section */}
            <section ref={linkedParcelSectionRef}>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <MapPin className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Linked Parcel
                </h2>
              </div>

              {linkedParcel ? (
                <Card className="p-4 space-y-3 border-border-default">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-fg-primary">
                          Erf {linkedParcel.erfNumber} · {linkedParcel.suburb}
                        </h3>
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded ${
                            linkedParcel.source === 'live-cadastre'
                              ? 'bg-state-success-bg text-state-success'
                              : 'bg-state-warning-bg text-state-warning'
                          }`}
                        >
                          {linkedParcel.source}
                        </span>
                      </div>
                      <p className="text-xs text-surface-500 font-mono">
                        Parcel ID: {linkedParcel.parcelId} · Linked {linkedParcel.linkedAt.slice(0, 10)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs"
                        onClick={() => setActiveTab('conveyancing')}
                      >
                        <Landmark className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        Conveyancing &amp; s137
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs"
                        onClick={() => navigate(`/app/parcel/${encodeURIComponent(linkedParcel.parcelId)}`)}
                      >
                        <ExternalLink className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        Open Parcel
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-[44px] text-xs text-state-error hover:bg-state-error/15"
                        disabled={isSavingParcel}
                        onClick={() => { void handleUnlinkParcel(); }}
                      >
                        {isSavingParcel ? (
                          <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Unlink className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        )}
                        Unlink Parcel
                      </Button>
                    </div>
                  </div>
                </Card>
              ) : (
                <Card className="p-4 space-y-4 border-border-default">
                  <form onSubmit={handleParcelSearch} className="space-y-3">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex-1 min-w-0">
                        <label
                          htmlFor="project-erf-search"
                          className="block text-xs font-medium text-fg-secondary mb-1"
                        >
                          Search City of Cape Town cadastre by Erf number
                        </label>
                        <input
                          ref={erfInputRef}
                          id="project-erf-search"
                          type="text"
                          value={erfSearchInput}
                          onChange={(e) => {
                            setErfSearchInput(e.target.value);
                            if (parcelLookupError) setParcelLookupError(null);
                          }}
                          placeholder="e.g. 14289"
                          className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                      </div>
                      <div className="flex items-end">
                        <Button
                          type="submit"
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] text-xs w-full sm:w-auto"
                          disabled={isSearchingParcel || isSavingParcel}
                        >
                          {isSearchingParcel ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Search className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                          )}
                          Lookup Erf
                        </Button>
                      </div>
                    </div>
                  </form>

                  {parcelLookupError && (
                    <DataStatusBanner
                      variant="error"
                      title="Parcel not found"
                      description={parcelLookupError}
                    />
                  )}

                  {parcelCandidate && (
                    <div className="rounded-lg border border-border-default bg-muted/60 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-semibold text-fg-primary">
                            Erf {parcelCandidate.erfNumber} · {parcelCandidate.suburb}
                          </p>
                          <span
                            className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                              parcelCandidate.provenance === 'live-cadastre'
                                ? 'bg-state-success-bg text-state-success'
                                : 'bg-state-warning-bg text-state-warning'
                            }`}
                          >
                            {parcelCandidate.provenance}
                          </span>
                        </div>
                        <p className="text-[11px] text-surface-500">
                          {parcelCandidate.address} · Parcel ID {parcelCandidate.parcelId}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          className="min-h-[44px] text-xs"
                          disabled={isSavingParcel}
                          onClick={() => {
                            void handleLinkParcel({
                              parcelId: parcelCandidate.parcelId,
                              erfNumber: parcelCandidate.erfNumber,
                              suburb: parcelCandidate.suburb,
                              source: parcelCandidate.provenance,
                            });
                          }}
                        >
                          {isSavingParcel ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <LinkIcon className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                          )}
                          Link Parcel
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-[44px] text-xs"
                          onClick={() => setParcelCandidate(null)}
                        >
                          Clear
                        </Button>
                      </div>
                    </div>
                  )}

                  {adoptableDossierParcels.length > 0 && (
                    <div className="pt-2 border-t border-border-default space-y-2">
                      <p className="text-xs font-medium text-fg-secondary">
                        Or promote a parcel from saved statutory dossiers:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {adoptableDossierParcels.map((candidate) => (
                          <Button
                            key={`${candidate.parcelId}-${candidate.erfNumber}`}
                            variant="outline"
                            size="sm"
                            className="min-h-[44px] text-xs"
                            disabled={isSavingParcel}
                            onClick={() => {
                              void handleLinkParcel({
                                parcelId: candidate.parcelId,
                                erfNumber: candidate.erfNumber,
                                suburb: candidate.suburb,
                                source: candidate.source,
                              });
                            }}
                          >
                            <LinkIcon className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Link Erf {candidate.erfNumber} ({candidate.suburb})
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              )}
            </section>

            {/* Statutory Dossiers */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <FileCheck className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Statutory Dossiers ({statutoryDossiers.length})
                </h2>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] text-xs"
                    onClick={() => navigate(`/app/planning/wizard?projectId=${encodeURIComponent(project.id)}${linkedParcelErfQuery}`)}
                  >
                    New Rezoning
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] text-xs"
                    onClick={() => navigate(`/app/heritage?projectId=${encodeURIComponent(project.id)}${linkedParcelErfQuery}`)}
                  >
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
                  <div className="bg-elevated border text-center border-border-default rounded-xl p-6">
                    <p className="text-surface-500 text-xs italic">No rezoning dossiers, heritage screenings, or valuation appeals saved to this project yet.</p>
                  </div>
                }
              >
                <div className="grid gap-3">
                  {statutoryDossiers.map((dossier) => {
                    const reopenUrl = buildStatutoryDossierReopenUrl(dossier);
                    return (
                      <Card key={dossier.id} className="p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-xs font-semibold text-fg-primary truncate">
                              {dossier.title}
                            </h3>
                            <span className="text-[11px] uppercase font-bold px-1.5 py-0.5 rounded bg-muted text-fg-secondary">
                              {dossier.dossierType.replace('_', ' ')} v{dossier.version}
                            </span>
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-700 dark:text-primary-300">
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

            {/* Linked Maps */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <Map className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Linked Maps
                </h2>
                <Button variant="outline" size="sm" className="min-h-[44px] text-xs" onClick={() => navigate('/app/map')}>
                  <LinkIcon className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Open in Map
                </Button>
              </div>

              {project.linkedSavedMapIds.length === 0 ? (
                <div className="bg-elevated border-2 border-dashed border-border-default rounded-xl p-6 text-center">
                  <p className="text-surface-500 font-medium mb-1 text-xs">No saved maps linked yet.</p>
                  <p className="text-surface-400 text-xs">Attach an existing saved map to start building spatial contexts.</p>
                </div>
              ) : (
                <div className="grid gap-3">
                  {project.linkedSavedMapIds.map(mapId => (
                    <Card key={mapId} className="p-3 flex items-center gap-3">
                      <div className="h-10 w-10 bg-muted rounded flex items-center justify-center shrink-0">
                        <Map className="h-5 w-5 text-surface-400" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-medium text-fg-primary text-xs truncate">Saved Map Reference</h3>
                        <p className="text-[11px] text-surface-500 font-mono truncate">{mapId}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] text-xs"
                          onClick={() => navigate('/app/map', { state: { savedMapId: mapId } })}
                          itemContext={mapId}
                        >
                          Open
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-[44px] text-xs text-surface-500 hover:text-state-error"
                          disabled={unlinkingMapId === mapId}
                          onClick={() => { void handleUnlinkMap(mapId); }}
                          itemContext={mapId}
                        >
                          {unlinkingMapId === mapId ? 'Unlinking…' : 'Unlink'}
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Bookmarks */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <BookmarkIcon className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Bookmarks
                </h2>
                <Button asChild variant="outline" size="sm" className="min-h-[44px] text-xs">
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
                  <div className="bg-elevated border text-center border-border-default rounded-xl p-6">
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
                        <h3 id={itemIds.headingId} className="font-semibold text-fg-primary text-xs line-clamp-1">{bk.label}</h3>
                        <span className="text-[11px] uppercase font-bold text-surface-400 bg-muted px-1.5 py-0.5 rounded">{bk.type}</span>
                      </div>
                      {bk.notes && <p className="text-[11px] text-surface-500 line-clamp-2">{bk.notes}</p>}

                      <div className="mt-auto pt-1 flex items-center justify-between">
                        <div className="flex items-center gap-1 text-[11px] font-bold text-state-success bg-state-success-bg px-1.5 py-0.5 rounded">
                          <BookmarkIcon className="h-3 w-3" aria-hidden="true" /> Saved bookmark
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-[44px] text-xs px-2 text-surface-500 hover:text-surface-900"
                          onClick={() => handleViewBookmark(bk)}
                          aria-labelledby={viewAction.labelledBy}
                          itemContext={bk.label}><span id={viewAction.labelId}>View</span></Button>
                      </div>
                    </Card>
                    );
                  })}
                </div>
              </CollectionStateView>
            </section>

            {/* Drawings */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <Pencil className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Drawings
                </h2>
                <Button variant="outline" size="sm" className="min-h-[44px] text-xs" onClick={() => navigate('/app/map')}>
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
                  <div className="bg-elevated border text-center border-border-default rounded-xl p-6">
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
                        <div className="p-2 bg-elevated rounded border border-border-default">
                          <Pencil className="h-4 w-4 text-surface-400" aria-hidden="true" />
                        </div>
                        <div>
                          <h3 id={itemIds.headingId} className="text-xs font-semibold text-fg-primary">{d.title}</h3>
                          <p className="text-[11px] text-surface-500 uppercase font-bold tracking-tight">{d.geometryType}</p>
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" className="min-h-[44px] text-xs font-bold uppercase" onClick={() => navigate('/app/map', { state: { focusDrawing: d } })} aria-labelledby={viewAction.labelledBy} itemContext={d.title}><span id={viewAction.labelId}>View</span></Button>
                    </Card>
                    );
                  })}
                </div>
              </CollectionStateView>
            </section>

            {/* Annotations */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <FileCheck className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Annotations
                </h2>
                <Button variant="outline" size="sm" className="min-h-[44px] text-xs" onClick={() => navigate('/app/annotations')}>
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
                  <div className="bg-elevated border text-center border-border-default rounded-xl p-6">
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
                        <h3 id={itemIds.headingId} className="text-xs font-semibold text-fg-primary truncate">{note.title}</h3>
                        <p className="text-[11px] text-surface-500 line-clamp-2">{note.body}</p>
                      </div>
                      <Button variant="ghost" size="sm" className="min-h-[44px] text-xs font-bold uppercase shrink-0" onClick={() => navigate('/app/map', { state: { focusAnnotation: note } })} aria-labelledby={viewAction.labelledBy} itemContext={note.title}><span id={viewAction.labelId}>View</span></Button>
                    </Card>
                    );
                  })}
                </div>
              </CollectionStateView>
            </section>

            {/* Field Photos */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
                  <Camera className="h-5 w-5 text-surface-400" aria-hidden="true" />
                  Field Photos
                </h2>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] text-xs"
                    onClick={() => evidenceFileInputRef.current?.click()}
                    disabled={isUploading || isSavingEvidence}
                  >
                    {isUploading || isSavingEvidence ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    )}
                    Upload Photo
                  </Button>
                </div>
              </div>

              {activeUploadError && (
                <DataStatusBanner
                  variant="error"
                  title="Field photo upload failed"
                  description={activeUploadError}
                  className="mb-4"
                />
              )}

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
                  <div className="bg-elevated border text-center border-border-default rounded-xl p-6">
                    <div className="h-10 w-10 bg-muted rounded-full flex items-center justify-center mx-auto mb-2">
                      <ImageIcon className="h-5 w-5 text-surface-400" aria-hidden="true" />
                    </div>
                    <p className="text-surface-500 font-medium text-xs mb-1">No field photos uploaded yet.</p>
                    <p className="text-surface-400 text-[11px]">Collect site photos to enrich field evidence records.</p>
                  </div>
                }
              >
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {rawEvidence.map(item => (
                    <div key={item.id} className="group relative aspect-square rounded-xl overflow-hidden border border-border-default bg-surface-100 shadow-xs transition-all hover:shadow-md">
                      <img
                        src={item.url}
                        alt={item.caption}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-linear-to-t from-surface-900/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5">
                        <p className="text-surface-50 text-[11px] font-bold uppercase tracking-wider truncate">{item.caption}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CollectionStateView>
            </section>
          </div>

          {/* Right Column: Metadata Sidebar */}
          <div className="w-full md:w-72 shrink-0 space-y-6">
            <Card className="p-4 space-y-4 shadow-xs border-border-default bg-elevated">
              <h2 className="text-xs font-bold uppercase tracking-wider text-surface-400 mb-2">Workspace Metadata</h2>
              <div className="space-y-3 text-xs">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-surface-500 uppercase tracking-wide">Status</span>
                  <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                    <div className="w-2 h-2 rounded-full bg-state-info" /> {project.status === 'archived' ? 'Archived' : 'Active'}
                  </div>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-surface-500 uppercase tracking-wide">Linked Parcel</span>
                  <span className="font-semibold text-fg-primary">
                    {linkedParcel ? `Erf ${linkedParcel.erfNumber} · ${linkedParcel.suburb}` : 'Not linked'}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-surface-500 uppercase tracking-wide">Spatial Datum</span>
                  <span className="font-mono text-fg-primary">EPSG:4326 (WGS84)</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-surface-500 uppercase tracking-wide">Evidence Items</span>
                  <span className="font-semibold text-fg-secondary">
                    {isLoadingEvidence ? 'Loading uploads…' : evidenceError ? 'Unavailable' : `${rawEvidence.length} uploaded · not verified`}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-surface-500 uppercase tracking-wide">Statutory Findings</span>
                  <span className="font-semibold text-fg-secondary">
                    {findingsSummary.totalCount > 0
                      ? `${findingsSummary.totalCount} persisted ${findingsSummary.totalCount === 1 ? 'dossier' : 'dossiers'}`
                      : '0 · awaiting statutory dossiers'}
                  </span>
                </div>
              </div>
            </Card>

            <DataStatusBanner variant="info" title="Evidence limitations" description="Uploaded files, saved maps, and bookmarks do not establish verified parcel identity, zoning, or valuation." />
          </div>
        </TabsContent>

        {/* Evidence Workbench Tab */}
        <TabsContent value="evidence" className="mt-0">
          <Card className="p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-fg-primary">Uploaded project evidence</h2>
                <p className="text-sm text-fg-secondary">
                  Files are loaded from this project&apos;s evidence library. Uploading a file does not verify its contents.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] text-xs shrink-0"
                onClick={() => evidenceFileInputRef.current?.click()}
                disabled={isUploading || isSavingEvidence}
              >
                {isUploading || isSavingEvidence ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                )}
                Upload Photo
              </Button>
            </div>

            {activeUploadError && (
              <DataStatusBanner
                variant="error"
                title="Field photo upload failed"
                description={activeUploadError}
              />
            )}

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
                  <li key={item.id} className="rounded-lg border border-border-default p-3">
                    <p className="font-medium text-sm text-fg-primary">{item.caption || 'Untitled uploaded file'}</p>
                    <p className="text-xs text-surface-500 mt-1">{item.type} · uploaded · not verified</p>
                  </li>
                ))}
              </ul>
            </CollectionStateView>
          </Card>
        </TabsContent>

        {/* Spatial Findings Tab */}
        <TabsContent value="findings" className="mt-0 space-y-6">
          {!linkedParcel ? (
            <Card className="p-6 space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-fg-primary">Link a parcel to view spatial findings</h2>
                <p className="text-sm text-fg-secondary">
                  Spatial findings aggregate persisted statutory dossiers anchored to this project&apos;s linked Cape Town parcel.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="min-h-[44px] text-xs" onClick={focusLinkedParcelSection}>
                  <MapPin className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Link Parcel
                </Button>
                {adoptableDossierParcels.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] text-xs"
                    disabled={isSavingParcel}
                    onClick={() => {
                      const first = adoptableDossierParcels[0];
                      void handleLinkParcel({
                        parcelId: first.parcelId,
                        erfNumber: first.erfNumber,
                        suburb: first.suburb,
                        source: first.source,
                      });
                    }}
                  >
                    <LinkIcon className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    Link Erf {adoptableDossierParcels[0].erfNumber} from Dossier
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            <>
              <Card className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-fg-primary">
                      Erf {linkedParcel.erfNumber} · {linkedParcel.suburb}
                    </h2>
                    <span
                      className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded ${
                        linkedParcel.source === 'live-cadastre'
                          ? 'bg-state-success-bg text-state-success'
                          : 'bg-state-warning-bg text-state-warning'
                      }`}
                    >
                      {linkedParcel.source}
                    </span>
                  </div>
                  <p className="text-xs text-surface-500">
                    Parcel ID {linkedParcel.parcelId} · {findingsSummary.totalCount} persisted statutory {findingsSummary.totalCount === 1 ? 'dossier' : 'dossiers'} ({findingsSummary.matchingLinkedParcelCount} matching linked parcel)
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] text-xs shrink-0"
                  onClick={() => navigate(`/app/parcel/${encodeURIComponent(linkedParcel.parcelId)}`)}
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Open Parcel
                </Button>
              </Card>

              <CollectionStateView
                isLoading={isLoadingDossiers}
                error={dossiersError}
                isEmpty={findingsSummary.findings.length === 0}
                onRetry={() => { void fetchStatutoryDossiers(); }}
                errorTitle="Failed to load statutory findings"
                loadingFallback={<Skeleton className="h-24 w-full" />}
                emptyFallback={
                  <Card className="p-6 space-y-4">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-fg-primary">No persisted statutory findings yet</h3>
                      <p className="text-xs text-surface-500">
                        Run a rezoning assessment, heritage screening, or valuation appeal for Erf {linkedParcel.erfNumber} and save it to this project.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs"
                        onClick={() => navigate(`/app/planning/wizard?projectId=${encodeURIComponent(project.id)}${linkedParcelErfQuery}`)}
                      >
                        New Rezoning
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs"
                        onClick={() => navigate(`/app/heritage?projectId=${encodeURIComponent(project.id)}${linkedParcelErfQuery}`)}
                      >
                        Heritage Check
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs"
                        onClick={() => navigate(`/app/appeals?projectId=${encodeURIComponent(project.id)}${linkedParcelErfQuery}`)}
                      >
                        Valuation Appeal
                      </Button>
                    </div>
                  </Card>
                }
              >
                <div className="grid gap-3">
                  {findingsSummary.findings.map((finding) => (
                    <Card key={finding.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-fg-primary">
                            {finding.title}
                          </h3>
                          <span className="text-[11px] uppercase font-bold px-1.5 py-0.5 rounded bg-muted text-fg-secondary">
                            {finding.dossierType.replace('_', ' ')} v{finding.version}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                              finding.matchesLinkedParcel
                                ? 'bg-state-success-bg text-state-success'
                                : 'bg-state-warning-bg text-state-warning'
                            }`}
                          >
                            {finding.matchesLinkedParcel ? 'Matches linked parcel' : `Erf ${finding.erfNumber}`}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-surface-500 font-mono">
                          <span>parcelSource: {finding.parcelSource}</span>
                          <span>heritageSource: {finding.heritageSource ?? 'none'}</span>
                          <span>retrievedAt: {finding.retrievedAt}</span>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] text-xs shrink-0"
                        onClick={() => navigate(finding.reopenUrl)}
                      >
                        Reopen Dossier
                      </Button>
                    </Card>
                  ))}
                </div>
              </CollectionStateView>
            </>
          )}
        </TabsContent>

        <TabsContent value="conveyancing" className="mt-0 space-y-6">
          <Suspense
            fallback={
              <Card className="p-6 space-y-4 border-border-default">
                <Skeleton className="h-6 w-1/3" />
                <Skeleton className="h-64 w-full" />
              </Card>
            }
          >
            <ConveyancingRegisterPanel
              parcel={{
                parcelId: linkedParcel?.parcelId,
                erfNumber: linkedParcel?.erfNumber || project.conveyancingRegister?.erfNumber || 'Unlinked',
                sg26Code: project.conveyancingRegister?.sg26Code,
                suburb: linkedParcel?.suburb || 'Cape Town',
                municipality: 'City of Cape Town',
              }}
              projectTitle={project.title}
              initialRegister={project.conveyancingRegister ?? null}
              subdivisionResult={subdivisionResult}
              automatedBlocker={{
                verdict: 'INSUFFICIENT_EVIDENCE',
                hasUnverifiedCoreLayers: true,
              }}
              onSaveRegister={async (nextReg: ConveyancingRegister) => {
                if (!project.id) return;
                if (typeof updateConveyancingRegister === 'function') {
                  const saved = await updateConveyancingRegister(project.id, nextReg);
                  setProject((prev) => (prev ? { ...prev, conveyancingRegister: saved } : prev));
                } else if (typeof updateProject === 'function') {
                  await updateProject(project.id, { conveyancingRegister: nextReg });
                  setProject((prev) => (prev ? { ...prev, conveyancingRegister: nextReg } : prev));
                }
              }}
            />
            <SubdivisionYieldPanel
              erfNumber={linkedParcel?.erfNumber || project.conveyancingRegister?.erfNumber}
              sg26Code={project.conveyancingRegister?.sg26Code}
              zoningCode={
                typeof statutoryDossiers[0]?.payload?.zoningCode === 'string'
                  ? statutoryDossiers[0].payload.zoningCode
                  : typeof statutoryDossiers[0]?.payload?.currentZoning === 'string'
                    ? statutoryDossiers[0].payload.currentZoning
                    : null
              }
              erfAreaSqm={
                typeof statutoryDossiers[0]?.payload?.areaSqm === 'number'
                  ? statutoryDossiers[0].payload.areaSqm
                  : typeof statutoryDossiers[0]?.payload?.erfAreaSqm === 'number'
                    ? statutoryDossiers[0].payload.erfAreaSqm
                    : null
              }
              hasRestrictiveSubdivisionClause={
                summarizeConveyancingClearance(project.conveyancingRegister).hasSubdivisionBanClause
              }
              onResultChange={setSubdivisionResult}
            />
          </Suspense>
        </TabsContent>

        {/* Reports & Preflight Tab */}
        <TabsContent value="reports" className="mt-0 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 bg-muted/60 rounded-xl border border-border-default">
            <div>
              <h2 className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-primary-500" aria-hidden="true" /> Due Diligence Publication Preflight
              </h2>
              <p className="text-xs text-surface-500 mt-0.5">
                {preflight.passedRequiredCount} of {preflight.totalRequiredCount} required checks passed.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!linkedParcel && (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] text-xs"
                  onClick={focusLinkedParcelSection}
                >
                  <MapPin className="w-4 h-4 mr-1.5" aria-hidden="true" />
                  Link Parcel
                </Button>
              )}
              <Button
                size="sm"
                className="min-h-[44px] text-xs flex items-center gap-1.5"
                disabled={!preflight.isReadyForPrint}
                onClick={() => {
                  if (typeof window !== 'undefined' && typeof window.print === 'function') {
                    window.print();
                  }
                }}
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                Print Summary
              </Button>
            </div>
          </div>

          <DataStatusBanner
            variant={preflight.isReadyForPrint ? 'success' : 'warning'}
            title={preflight.isReadyForPrint ? 'Preflight checks passed' : 'Preflight checks incomplete'}
            description={
              preflight.isReadyForPrint
                ? 'This project has a live-cadastre linked parcel and persisted statutory dossier records ready for print review. Uploaded field photos remain separated as unverified.'
                : 'Complete the remaining required checklist items below before printing or exporting a due-diligence summary.'
            }
          />

          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold text-fg-primary">Deterministic Preflight Checklist</h3>
            <ul className="space-y-3">
              {preflight.checks.map((check) => {
                const badgeClass =
                  check.status === 'pass'
                    ? 'bg-state-success-bg text-state-success'
                    : check.status === 'warn'
                      ? 'bg-state-warning-bg text-state-warning'
                      : 'bg-state-error-bg text-state-error';
                const badgeLabel =
                  check.status === 'pass' ? 'Pass' : check.status === 'warn' ? 'Warning' : 'Required';

                return (
                  <li
                    key={check.id}
                    className="rounded-lg border border-border-default p-3 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {check.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-state-success mt-0.5 shrink-0" aria-hidden="true" />
                      ) : check.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-state-warning mt-0.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-4 h-4 text-state-error mt-0.5 shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-fg-primary">{check.label}</p>
                        <p className="text-xs text-fg-secondary mt-0.5">{check.detail}</p>
                      </div>
                    </div>
                    <span className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded shrink-0 self-start ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>

          {rawEvidence.length > 0 && (
            <Card className="p-5 space-y-2 border-border-default">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-500">
                Separated Field Photos ({rawEvidence.length} · uploaded · not verified)
              </h3>
              <p className="text-xs text-fg-secondary">
                Uploaded field photos are listed separately from statutory dossier records and are not verified property evidence.
              </p>
            </Card>
          )}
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
