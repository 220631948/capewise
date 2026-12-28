/**
 * ============================================================
 * FILE: src/pages/app/PlanningPage.tsx
 * PURPOSE:
 *   Comprehensive authenticated Urban Planning Intelligence workspace
 *   at /app/planning. Unifies all eleven production GIS, urban-planning,
 *   automation, and bounded AI capabilities across parcel, neighborhood,
 *   and district scales under a single server-backed API, design system,
 *   and tenancy boundary.
 *
 * RESPONSIBILITIES:
 *   - Load all studio summaries from a single abortable GET /api/planning/workspace
 *     request keyed by suburb and optional erfId via usePlanningWorkspace
 *   - Provide live Cape Town Erf search (useErfSearch) and dynamic suburb
 *     selection (useSuburbDirectory) synchronized with URL query parameters
 *   - Render explicit per-studio provenance metadata and honest gated/empty states
 *   - Persist civic pins, upvotes, and urban change verifications via
 *     authenticated server-side planning endpoints
 *   - Maintain seamless bidirectional state sync with /app/map (EPSG:4326)
 *   - Fully comply with WCAG 2.2 AA and Tailwind CSS 4 design tokens
 *
 * ARCHITECTURE ROLE:
 *   Primary authenticated planning workspace route mounted at /app/planning.
 *
 * KEY ELEMENTS:
 *   - PlanningPage (exported React.FC)
 *   - Active studio tabs (observatory, housing, infrastructure, accessibility,
 *     change, hotspots, climate, community, screening, reports, tax_udz)
 *   - Live Erf search combobox, dynamic suburb selector, provenance banners
 *
 * DEPENDENCIES:
 *   - @/hooks/usePlanningWorkspace
 *   - @/hooks/useErfSearch
 *   - @/hooks/useSuburbDirectory
 *   - @/services/planning/HousingSuitabilityService
 *   - @/types/planning
 *   - lucide-react, @/components/ui/Button, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input:
 *     URL query params (?suburb=, ?erf=), optional location.state.selectedErf,
 *     and user studio parameters
 *   Output:
 *     Server-backed planning studios, persisted civic/change mutations,
 *     and compiled advisory briefings
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-09-14 (UDZ Tax Evolution): Added Studio 11: SARS Section 13quat UDZ Tax Incentive Studio.
 *   - 2026-10-28 (B5 perf/CLS): Rendered dimension-stable skeleton cards during loading.
 *   - 2026-12-27: Migrated from client-side mock waterfall and hardcoded Retreat/Cafda
 *     fixtures to unified GET /api/planning/workspace hook with live Erf search,
 *     dynamic /api/suburbs directory, provenance badges, Firestore civic/change
 *     persistence, and working Retry recovery.
 *   - 2026-12-28: Partitioned gated and empty-only studios into Clearance-Gated Modules
 *     menu, synced active studio with ?tab= URL param, and auto-opened Automated Reports
 *     when compiling an advisory planning brief from Observatory.
 *
 * AI AGENT NOTES:
 *   - All spatial references adhere to EPSG:4326 [lng, lat] with Null Island rejected.
 *   - Never reintroduce synthetic Retreat fixtures as default fallbacks.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import { usePlanningWorkspace } from '@/hooks/usePlanningWorkspace';
import { useErfSearch } from '@/hooks/useErfSearch';
import { useSuburbDirectory } from '@/hooks/useSuburbDirectory';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
} from '@/services/planning/HousingSuitabilityService';
import type {
  AutomatedPlanningReport,
  CivicFeedbackCategory,
  HousingSuitabilityScore,
  HousingSuitabilityWeights,
  PlanningWorkspaceResponse,
  StudioProvenance,
  StudioTab,
} from '@/types/planning';
import {
  LayoutDashboard,
  Building2,
  Clock,
  Home,
  Cpu,
  Waves,
  AlertOctagon,
  Users,
  FileSpreadsheet,
  Map as MapIcon,
  Sparkles,
  CheckCircle2,
  RefreshCw,
  ThumbsUp,
  Download,
  Layers,
  Percent,
  Search,
  X,
  ShieldAlert,
  Plus,
  ChevronDown,
} from 'lucide-react';
import {
  buildCameraHandoff,
  buildParcelFocusHandoff,
  extractValidLngLat,
} from '@/lib/mapNavigationState';
import { type ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface PlanningStudioDefinition {
  id: StudioTab;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

export const PLANNING_STUDIO_DEFINITIONS: readonly PlanningStudioDefinition[] = [
  { id: 'observatory', label: 'Observatory', icon: LayoutDashboard },
  { id: 'housing', label: 'Housing MCDA', icon: Home },
  { id: 'infrastructure', label: 'Infra Digital Twin', icon: Cpu },
  { id: 'accessibility', label: '15-Min City', icon: Clock },
  { id: 'change', label: 'Urban Change', icon: Layers },
  { id: 'hotspots', label: 'Service Hotspots', icon: AlertOctagon },
  { id: 'climate', label: 'Climate Resilience', icon: Waves },
  { id: 'community', label: 'Civic Voice', icon: Users },
  { id: 'screening', label: 'Pre-Screening', icon: Building2 },
  { id: 'reports', label: 'Automated Reports', icon: FileSpreadsheet },
  { id: 'tax_udz', label: 'SARS UDZ Tax Studio', icon: Percent },
] as const;

const DEFAULT_GATED_STUDIO_IDS: ReadonlySet<StudioTab> = new Set([
  'accessibility',
  'hotspots',
  'climate',
]);

export function getStudioProvenance(
  workspace: PlanningWorkspaceResponse | null,
  tabId: StudioTab,
): StudioProvenance | undefined {
  if (!workspace) return undefined;
  switch (tabId) {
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

export interface GatedPlanningStudio extends PlanningStudioDefinition {
  provenance?: StudioProvenance;
}

export interface PartitionedPlanningStudios {
  primaryStudios: PlanningStudioDefinition[];
  gatedStudios: GatedPlanningStudio[];
}

export function partitionPlanningStudios(
  workspace: PlanningWorkspaceResponse | null,
): PartitionedPlanningStudios {
  const primaryStudios: PlanningStudioDefinition[] = [];
  const gatedStudios: GatedPlanningStudio[] = [];

  for (const studio of PLANNING_STUDIO_DEFINITIONS) {
    if (!workspace) {
      if (DEFAULT_GATED_STUDIO_IDS.has(studio.id)) {
        gatedStudios.push({ ...studio });
      } else {
        primaryStudios.push(studio);
      }
      continue;
    }

    const provenance = getStudioProvenance(workspace, studio.id);
    const isGatedAvailability = provenance?.availability === 'gated';
    const isEmptyOnlyHotspots =
      studio.id === 'hotspots' && workspace.studios.hotspots.clusters.length === 0;

    if (isGatedAvailability || isEmptyOnlyHotspots) {
      gatedStudios.push(provenance ? { ...studio, provenance } : { ...studio });
    } else {
      primaryStudios.push(studio);
    }
  }

  return { primaryStudios, gatedStudios };
}

const CAPE_TOWN_FALLBACK_CENTER: [number, number] = [18.4241, -33.9249];

const CIVIC_CATEGORY_OPTIONS: Array<{ value: CivicFeedbackCategory; label: string }> = [
  { value: 'dangerous_pedestrian_crossing', label: 'Dangerous Pedestrian Crossing' },
  { value: 'missing_sidewalk_cycleway', label: 'Missing Sidewalk / Cycleway' },
  { value: 'desired_park_recreation', label: 'Desired Park / Recreation' },
  { value: 'public_lighting_concern', label: 'Public Lighting Concern' },
  { value: 'flooding_drainage_issue', label: 'Flooding / Drainage Issue' },
  { value: 'illegal_dumping_spot', label: 'Illegal Dumping Spot' },
  { value: 'community_facility_need', label: 'Community Facility Need' },
  { value: 'informal_public_pathway', label: 'Informal Public Pathway' },
];

function StudioProvenanceBar({ provenance }: { provenance?: StudioProvenance }) {
  if (!provenance) return null;

  const badgeTone =
    provenance.availability === 'live'
      ? 'bg-state-success/10 text-state-success border-state-success/20'
      : provenance.availability === 'derived'
        ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/20'
        : provenance.availability === 'gated'
          ? 'bg-state-warning/10 text-state-warning border-state-warning/20'
          : 'bg-muted text-fg-secondary border-border-default';

  return (
    <div className="px-3.5 py-2 rounded-lg border border-border-default bg-elevated flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-secondary">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('text-[10px] font-bold uppercase font-mono px-2 py-0.5 rounded border', badgeTone)}>
          {provenance.availability}
        </span>
        <span className="font-semibold text-fg-primary">{provenance.source}</span>
        <span className="text-surface-400">•</span>
        <span>Custodian: {provenance.custodian}</span>
      </div>
      <div className="flex items-center gap-2 font-mono text-[10px] text-surface-400">
        <span>Version: {provenance.version}</span>
        <span>•</span>
        <span>Updated: {provenance.lastUpdated}</span>
      </div>
      {provenance.note && (
        <p className="w-full text-[11px] text-surface-500 pt-1 border-t border-border-default">
          {provenance.note}
        </p>
      )}
    </div>
  );
}

export const PlanningPage: React.FC = () => {
  useRouteMeta({ title: 'Urban Planning Intelligence — CapeWise GIS' });
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();

  const incomingErf = (location.state as { selectedErf?: ParcelRecord } | null)?.selectedErf;

  const [infraUnitsInput, setInfraUnitsInput] = useState<number>(120);
  const [appliedInfraUnits, setAppliedInfraUnits] = useState<number>(120);
  const [housingWeights, setHousingWeights] = useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);

  // Unified server-backed planning workspace hook
  const {
    workspace,
    isLoading: isLoadingStudios,
    error: studiosError,
    suburb: selectedGeography,
    erfId: selectedErfId,
    activeTab,
    setSuburb: setSelectedGeography,
    setErfId: setSelectedErfId,
    setActiveTab,
    retry,
    submitCommunityPin,
    upvoteCommunityPin,
    verifyChangeObservation,
    generateReport,
  } = usePlanningWorkspace({
    initialSuburb: incomingErf?.suburb || incomingErf?.allotmentArea || undefined,
    initialErfId: incomingErf?.id || null,
    infraUnits: appliedInfraUnits,
  });

  const { primaryStudios, gatedStudios } = useMemo(
    () => partitionPlanningStudios(workspace),
    [workspace],
  );
  const primaryStudioIds = useMemo(
    () => new Set(primaryStudios.map((studio) => studio.id)),
    [primaryStudios],
  );
  const activeGatedStudio = useMemo(
    () => gatedStudios.find((studio) => studio.id === activeTab) ?? null,
    [gatedStudios, activeTab],
  );
  const [isGatedMenuOpen, setIsGatedMenuOpen] = useState<boolean>(false);
  const gatedMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const gatedMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const gatedMenuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const primaryTabRefs = useRef<Partial<Record<StudioTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (gatedStudios.length === 0 && isGatedMenuOpen) {
      setIsGatedMenuOpen(false);
    }
  }, [gatedStudios.length, isGatedMenuOpen]);

  useEffect(() => {
    if (!isGatedMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        gatedMenuContainerRef.current &&
        !gatedMenuContainerRef.current.contains(event.target as Node)
      ) {
        setIsGatedMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsGatedMenuOpen(false);
        gatedMenuTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isGatedMenuOpen]);

  // Dynamic suburb directory from live GET /api/suburbs
  const {
    suburbs: directorySuburbs,
    isLoading: isLoadingSuburbs,
  } = useSuburbDirectory({
    pageSize: 100,
    initialSortBy: 'suburb',
    initialSortDir: 'asc',
  });

  // Live Erf search combobox state (debounced >= 300ms)
  const {
    results: erfSearchResults,
    isSearching: isSearchingErf,
    searchSuggestions,
    clearResults: clearErfResults,
  } = useErfSearch();
  const [erfQuery, setErfQuery] = useState<string>('');
  const [isErfDropdownOpen, setIsErfDropdownOpen] = useState<boolean>(false);
  const [selectedParcelOverride, setSelectedParcelOverride] = useState<ParcelRecord | null>(
    incomingErf ?? null,
  );
  const erfSearchTimerRef = useRef<number | null>(null);
  const erfSearchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (erfSearchTimerRef.current !== null) {
      window.clearTimeout(erfSearchTimerRef.current);
    }
    if (erfSearchAbortRef.current) {
      erfSearchAbortRef.current.abort();
    }

    const trimmed = erfQuery.trim();
    if (trimmed.length < 2) {
      clearErfResults();
      return;
    }

    erfSearchTimerRef.current = window.setTimeout(() => {
      const controller = new AbortController();
      erfSearchAbortRef.current = controller;
      void searchSuggestions(trimmed, undefined, { signal: controller.signal });
    }, 320);

    return () => {
      if (erfSearchTimerRef.current !== null) {
        window.clearTimeout(erfSearchTimerRef.current);
      }
      if (erfSearchAbortRef.current) {
        erfSearchAbortRef.current.abort();
      }
    };
  }, [erfQuery, searchSuggestions, clearErfResults]);

  // Resolved active parcel (server cadastre lookup first, then user-selected search record)
  const activeParcel: ParcelRecord | null = workspace?.activeParcel ?? selectedParcelOverride;
  const workspaceCenter: [number, number] = useMemo(() => {
    if (workspace?.center) return workspace.center;
    const parcelCoord = activeParcel ? extractValidLngLat(activeParcel) : null;
    return parcelCoord ?? CAPE_TOWN_FALLBACK_CENTER;
  }, [workspace?.center, activeParcel]);

  // Suburb options from live directory (always includes current selectedGeography)
  const suburbOptions = useMemo(() => {
    const names = directorySuburbs.map((s) => s.suburb).filter(Boolean);
    const seen = new Set(names.map((n) => n.toLowerCase()));
    if (selectedGeography && !seen.has(selectedGeography.toLowerCase())) {
      return [selectedGeography, ...names];
    }
    return names.length > 0 ? names : [selectedGeography || 'Cape Town'];
  }, [directorySuburbs, selectedGeography]);

  // Studio data derived from unified server workspace payload
  const metrics = workspace?.studios.observatory.metrics ?? [];
  const infraResult = workspace?.studios.infrastructure.result ?? null;
  const hotspots = workspace?.studios.hotspots.clusters ?? [];
  const changes = workspace?.studios.change.observations ?? [];
  const communityPosts = workspace?.studios.community.submissions ?? [];
  const accessProfile = workspace?.studios.accessibility.profile ?? null;
  const climateProfile = workspace?.studios.climate.profile ?? null;
  const screeningResult = workspace?.studios.screening.assessment ?? null;
  const agentActivities = workspace?.agentActivities ?? [];

  // Housing MCDA scores: re-weight resolved active parcel locally without synthetic demo store
  const housingScores: HousingSuitabilityScore[] = useMemo(() => {
    if (activeParcel) {
      return [
        HousingSuitabilityService.evaluateParcelSuitability(activeParcel as any, housingWeights),
      ];
    }
    return workspace?.studios.housing.scores ?? [];
  }, [activeParcel, housingWeights, workspace?.studios.housing.scores]);

  // Civic pin submission form state
  const [civicCategory, setCivicCategory] = useState<CivicFeedbackCategory>('dangerous_pedestrian_crossing');
  const [civicTitle, setCivicTitle] = useState<string>('');
  const [civicDescription, setCivicDescription] = useState<string>('');
  const [isSubmittingPin, setIsSubmittingPin] = useState<boolean>(false);

  // Report generation state
  const [activeReport, setActiveReport] = useState<AutomatedPlanningReport | null>(null);
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [isExportingReportPdf, setIsExportingReportPdf] = useState<boolean>(false);
  const [reportPdfError, setReportPdfError] = useState<string | null>(null);
  const [reportProgressPct, setReportProgressPct] = useState<number>(0);
  const [reportError, setReportError] = useState<string | null>(null);
  const reportAbortRef = useRef<AbortController | null>(null);

  const handleSelectErf = (record: ParcelRecord) => {
    setSelectedParcelOverride(record);
    const nextSuburb = record.suburb || record.allotmentArea || selectedGeography;
    setSelectedErfId(record.id, nextSuburb);
    setErfQuery(record.erfNumber ? `Erf ${record.erfNumber} (${nextSuburb})` : record.address || record.id);
    setIsErfDropdownOpen(false);
    clearErfResults();
    toast({
      title: 'Parcel Selected',
      description: `Loaded planning workspace for Erf ${record.erfNumber || record.id} in ${nextSuburb}.`,
    });
  };

  const handleClearErf = () => {
    setSelectedParcelOverride(null);
    setErfQuery('');
    setSelectedErfId(null);
    clearErfResults();
  };

  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    setHousingWeights((prev) => ({ ...prev, [key]: val }));
  };

  const handleRunInfraSimulation = () => {
    const clamped = Math.max(1, Math.min(50000, Math.round(Number(infraUnitsInput) || 120)));
    setInfraUnitsInput(clamped);
    setAppliedInfraUnits(clamped);
    toast({
      title: 'Simulation Updated',
      description: `Recalculating infrastructure demand for +${clamped} units in ${selectedGeography}.`,
    });
  };

  const handleSubmitCommunityPin = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!civicTitle.trim() || !civicDescription.trim()) {
      toast({
        title: 'Missing fields',
        description: 'Enter a title and description for the civic observation.',
        variant: 'destructive',
      });
      return;
    }
    setIsSubmittingPin(true);
    try {
      await submitCommunityPin({
        category: civicCategory,
        title: civicTitle.trim(),
        description: civicDescription.trim(),
        geometryType: 'Point',
        coordinates: workspaceCenter,
        suburb: selectedGeography,
      });
      setCivicTitle('');
      setCivicDescription('');
      toast({
        title: 'Civic Pin Recorded',
        description: 'Saved to your tenant workspace with POPIA anonymisation.',
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Submission Failed',
        description: err instanceof Error ? err.message : 'Unable to save civic submission.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmittingPin(false);
    }
  };

  const handleUpvote = async (id: string) => {
    try {
      await upvoteCommunityPin(id);
      toast({ title: 'Upvoted', description: 'Your civic endorsement was saved.' });
    } catch (err) {
      toast({
        title: 'Upvote Failed',
        description: err instanceof Error ? err.message : 'Could not save upvote.',
        variant: 'destructive',
      });
    }
  };

  const handleVerifyObservation = async (id: string) => {
    try {
      await verifyChangeObservation(id, 'confirmed_by_planner');
      toast({
        title: 'Observation Verified',
        description: 'Saved planner confirmation and audit timestamp.',
        variant: 'success',
      });
    } catch (err) {
      toast({
        title: 'Verification Failed',
        description: err instanceof Error ? err.message : 'Could not update observation.',
        variant: 'destructive',
      });
    }
  };

  const handleGenerateReport = async () => {
    setActiveTab('reports');
    reportAbortRef.current?.abort();
    const controller = new AbortController();
    reportAbortRef.current = controller;

    setIsGeneratingReport(true);
    setReportError(null);
    setReportProgressPct(15);
    const progressTimer = window.setInterval(() => {
      setReportProgressPct((prev) => Math.min(90, prev + 15));
    }, 250);

    try {
      const report = await generateReport('suburb_resilience_audit', controller.signal);
      if (controller.signal.aborted) return;
      setReportProgressPct(100);
      setActiveReport(report);
      toast({
        title: 'Advisory briefing ready',
        description: `Compiled advisory briefing for ${selectedGeography}. Not a statutory approval.`,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        setReportProgressPct(0);
        toast({ title: 'Report cancelled', description: 'Advisory briefing generation was cancelled.' });
        return;
      }
      setReportError(err instanceof Error ? err.message : 'Report compilation failed.');
    } finally {
      window.clearInterval(progressTimer);
      setIsGeneratingReport(false);
    }
  };

  const handleCancelReport = () => {
    reportAbortRef.current?.abort();
  };

  return (
    <div className="flex flex-col h-full w-full bg-elevated text-fg-primary overflow-hidden">
      {/* Top Application Header */}
      <header className="px-6 py-4 bg-elevated border-b border-border-default flex flex-wrap items-center justify-between gap-4 shrink-0 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-500/10 border border-primary-500/30 flex items-center justify-center text-primary-600 dark:text-primary-400 shadow-inner">
            <Sparkles className="w-5 h-5" aria-hidden />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold tracking-tight">Urban Planning Intelligence</h1>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-state-success/10 text-state-success border border-state-success/20 uppercase font-mono">
                BOUNDED ADVISORY AGENT
              </span>
            </div>
            <p className="text-xs text-surface-500">
              Server-backed district and parcel scenario studios for the City of Cape Town. Pre-screening aid only — not municipal approval.
            </p>
          </div>
        </div>

        {/* Live Erf Search Combobox, Dynamic Suburb Selector & Return to Map */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Live Erf Search Combobox */}
          <div className="relative min-w-[220px] sm:min-w-[260px]">
            <label htmlFor="planning-erf-search" className="sr-only">
              Search Cape Town Erf or address
            </label>
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-surface-400 absolute left-3 pointer-events-none" aria-hidden />
              <input
                id="planning-erf-search"
                type="text"
                role="combobox"
                aria-expanded={isErfDropdownOpen && (erfSearchResults.length > 0 || isSearchingErf)}
                aria-controls="planning-erf-listbox"
                aria-autocomplete="list"
                value={erfQuery}
                onFocus={() => setIsErfDropdownOpen(true)}
                onBlur={() => {
                  window.setTimeout(() => setIsErfDropdownOpen(false), 180);
                }}
                onChange={(e) => {
                  setErfQuery(e.target.value);
                  setIsErfDropdownOpen(true);
                }}
                placeholder="Search Cape Town Erf or address…"
                className="w-full pl-8 pr-8 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              {(erfQuery || selectedErfId) && (
                <button
                  type="button"
                  onClick={handleClearErf}
                  aria-label="Clear selected Erf"
                  className="absolute right-1.5 p-2 rounded text-surface-400 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <X className="w-3.5 h-3.5" aria-hidden />
                </button>
              )}
            </div>

            {isErfDropdownOpen && (erfSearchResults.length > 0 || isSearchingErf) && (
              <ul
                id="planning-erf-listbox"
                role="listbox"
                aria-label="Erf search suggestions"
                className="absolute z-tool-strip mt-1 w-full max-h-64 overflow-y-auto rounded-xl border border-border-default bg-elevated shadow-lg divide-y divide-border-default text-xs"
              >
                {isSearchingErf && erfSearchResults.length === 0 && (
                  <li className="px-3 py-2.5 text-surface-500">Searching Cape Town parcels…</li>
                )}
                {erfSearchResults.slice(0, 8).map((item) => (
                  <li key={item.id} role="option" aria-selected={selectedErfId === item.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectErf(item);
                      }}
                      className="w-full text-left px-3 py-2.5 min-h-[44px] hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex flex-col gap-0.5"
                    >
                      <span className="font-semibold text-fg-primary">
                        Erf {item.erfNumber} {item.suburb ? `— ${item.suburb}` : ''}
                      </span>
                      <span className="text-[11px] text-surface-500 truncate">
                        {item.address || item.allotmentArea || 'City of Cape Town'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Dynamic Suburb Directory Selector */}
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="planning-district-select" className="text-surface-500 font-medium">
              Suburb:
            </label>
            <select
              id="planning-district-select"
              value={selectedGeography}
              onChange={(e) => setSelectedGeography(e.target.value)}
              disabled={isLoadingSuburbs && suburbOptions.length === 0}
              className="px-3 py-1.5 min-h-[44px] max-w-[220px] rounded-lg border border-border-control bg-elevated text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {suburbOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (activeParcel) {
                navigate('/app/map', {
                  state: buildParcelFocusHandoff({
                    parcel: activeParcel,
                    isVerifiedDemoFixture: false,
                  }),
                });
              } else {
                navigate('/app/map', {
                  state: buildCameraHandoff({
                    center: workspaceCenter,
                    zoom: 14,
                  }),
                });
              }
            }}
            className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden />
            <span>Return to Map Workspace</span>
          </Button>
        </div>
      </header>

      {/* Navigation Sub-Tabs Bar (Active Studios + Secondary Clearance-Gated Modules Menu) */}
      <div className="px-6 bg-elevated border-b border-border-default flex items-center justify-between gap-3 shrink-0">
        <div
          role="tablist"
          aria-label="Planning studios"
          className="flex items-center gap-1 overflow-x-auto scrollbar-hide min-w-0 flex-1"
        >
          {primaryStudios.map((tab, idx) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const isFocusable = isActive || (!primaryStudioIds.has(activeTab) && idx === 0);
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  primaryTabRefs.current[tab.id] = el;
                }}
                id={`studio-tab-${tab.id}`}
                type="button"
                role="tab"
                tabIndex={isFocusable ? 0 : -1}
                aria-selected={isActive}
                aria-controls={`studio-panel-${tab.id}`}
                onClick={() => {
                  setIsGatedMenuOpen(false);
                  setActiveTab(tab.id);
                }}
                onKeyDown={(e) => {
                  if (
                    e.key !== 'ArrowRight' &&
                    e.key !== 'ArrowLeft' &&
                    e.key !== 'Home' &&
                    e.key !== 'End'
                  ) {
                    return;
                  }
                  if (primaryStudios.length === 0) return;
                  e.preventDefault();
                  const currentIdx = primaryStudios.findIndex((s) => s.id === tab.id);
                  const baseIdx = currentIdx === -1 ? 0 : currentIdx;
                  let nextIdx = baseIdx;
                  if (e.key === 'ArrowRight') {
                    nextIdx = (baseIdx + 1) % primaryStudios.length;
                  } else if (e.key === 'ArrowLeft') {
                    nextIdx = (baseIdx - 1 + primaryStudios.length) % primaryStudios.length;
                  } else if (e.key === 'Home') {
                    nextIdx = 0;
                  } else if (e.key === 'End') {
                    nextIdx = primaryStudios.length - 1;
                  }
                  const nextStudio = primaryStudios[nextIdx];
                  if (nextStudio) {
                    setActiveTab(nextStudio.id);
                    primaryTabRefs.current[nextStudio.id]?.focus();
                  }
                }}
                className={cn(
                  'px-3 py-2.5 min-h-[44px] text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isActive
                    ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-primary-500/5 font-bold'
                    : 'border-transparent text-surface-500 hover:text-fg-primary hover:bg-muted/50',
                )}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {gatedStudios.length > 0 && (
          <div ref={gatedMenuContainerRef} className="relative shrink-0 py-1">
            <button
              ref={gatedMenuTriggerRef}
              id="planning-gated-modules-trigger"
              type="button"
              aria-haspopup="menu"
              aria-expanded={isGatedMenuOpen}
              aria-controls="planning-gated-modules-menu"
              onClick={() => setIsGatedMenuOpen((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && !isGatedMenuOpen) {
                  e.preventDefault();
                  setIsGatedMenuOpen(true);
                  window.setTimeout(() => {
                    gatedMenuItemRefs.current[0]?.focus();
                  }, 0);
                }
              }}
              className={cn(
                'px-3 py-1.5 min-h-[44px] rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                activeGatedStudio
                  ? 'border-state-warning/40 bg-state-warning/10 text-fg-primary'
                  : 'border-border-default bg-elevated text-fg-secondary hover:text-fg-primary hover:bg-muted/50',
              )}
            >
              <ShieldAlert className="w-3.5 h-3.5 text-state-warning shrink-0" aria-hidden />
              <span>Clearance-Gated Modules</span>
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-muted text-fg-secondary">
                {gatedStudios.length}
              </span>
              <ChevronDown
                className={cn('w-3.5 h-3.5 transition-transform', isGatedMenuOpen && 'rotate-180')}
                aria-hidden
              />
            </button>

            {isGatedMenuOpen && (
              <div
                id="planning-gated-modules-menu"
                role="menu"
                aria-labelledby="planning-gated-modules-trigger"
                className="absolute right-0 top-full mt-1 z-tool-strip w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border-default bg-elevated shadow-elevation-2 p-1.5 space-y-1"
              >
                <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-surface-400">
                  Requires Municipal Clearance or Live Feed
                </p>
                {gatedStudios.map((studio, idx) => {
                  const Icon = studio.icon;
                  const isActive = activeTab === studio.id;
                  const availabilityLabel = studio.provenance?.availability ?? 'gated';
                  return (
                    <button
                      key={studio.id}
                      ref={(el) => {
                        gatedMenuItemRefs.current[idx] = el;
                      }}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab(studio.id);
                        setIsGatedMenuOpen(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          gatedMenuItemRefs.current[(idx + 1) % gatedStudios.length]?.focus();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          gatedMenuItemRefs.current[
                            (idx - 1 + gatedStudios.length) % gatedStudios.length
                          ]?.focus();
                        } else if (e.key === 'Home') {
                          e.preventDefault();
                          gatedMenuItemRefs.current[0]?.focus();
                        } else if (e.key === 'End') {
                          e.preventDefault();
                          gatedMenuItemRefs.current[gatedStudios.length - 1]?.focus();
                        }
                      }}
                      className={cn(
                        'w-full text-left px-3 py-2 min-h-[44px] rounded-lg transition-colors flex flex-col gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                        isActive ? 'bg-primary-500/10 text-fg-primary' : 'hover:bg-muted/70 text-fg-primary',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span className="text-xs font-semibold flex items-center gap-1.5">
                          <Icon className="w-3.5 h-3.5 text-surface-500 shrink-0" aria-hidden />
                          <span>{studio.label}</span>
                        </span>
                        <span className="text-[10px] font-bold uppercase font-mono px-1.5 py-0.5 rounded border border-state-warning/20 bg-state-warning/10 text-state-warning">
                          {availabilityLabel}
                        </span>
                      </div>
                      {studio.provenance?.note && (
                        <span className="text-[11px] text-fg-secondary leading-snug">
                          {studio.provenance.note}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Workspace Body */}
      <div className="flex-1 p-6 overflow-y-auto space-y-6">
        {isLoadingStudios && (
          <div role="status" aria-live="polite" className="p-4 rounded-xl border border-border-default bg-elevated text-xs text-fg-secondary">
            Loading planning studios for {selectedGeography}
            {selectedErfId ? ` (Erf ${activeParcel?.erfNumber ?? selectedErfId})` : ''}…
          </div>
        )}
        {studiosError && !isLoadingStudios && (
          <div role="alert" className="p-4 rounded-xl border border-state-error/30 bg-elevated text-xs space-y-2">
            <p className="font-bold text-fg-primary">Planning studios failed to load: {studiosError}</p>
            <Button size="sm" variant="secondary" onClick={retry} className="min-h-[44px] text-xs font-semibold cursor-pointer">
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry loading studios
            </Button>
          </div>
        )}

        {/* STUDIO 1: URBAN DATA OBSERVATORY */}
        {activeTab === 'observatory' && (
          <div id="studio-panel-observatory" role="tabpanel" aria-labelledby="studio-tab-observatory" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Cape Town Urban Data Observatory
                </h2>
                <p className="text-xs text-surface-500">
                  Live municipal valuation and spatial indicators synthesized for {selectedGeography}.
                </p>
              </div>
              <Button size="sm" onClick={handleGenerateReport} disabled={isGeneratingReport} className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden />
                <span>{isGeneratingReport ? `Compiling… ${reportProgressPct}%` : 'Generate Advisory Planning Brief'}</span>
              </Button>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.observatory.provenance} />

            {metrics.length === 0 && !isLoadingStudios && (
              <div role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No observatory metrics available for {selectedGeography} yet. Select a suburb from the directory or retry.
              </div>
            )}

            {/* Metrics Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {isLoadingStudios ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <div key={`metrics-skeleton-${i}`} className="p-4 rounded-xl border border-border-default bg-elevated shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-3 w-16" />
                      <Skeleton className="h-3.5 w-20 rounded" />
                    </div>
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-7 w-28" />
                    <div className="pt-2 border-t border-border-default flex items-center justify-between">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  </div>
                ))
              ) : (
                metrics.map((m) => (
                  <div key={m.id} className="p-4 rounded-xl border border-border-default bg-elevated shadow-xs space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary font-mono">
                        {m.category}
                      </span>
                      <span title={m.confidenceRating === 'Authoritative' ? 'Authoritative municipal source' : 'Derived model or community sample — advisory only, not authoritative'} className="text-[10px] font-bold text-state-success bg-state-success/15 px-1.5 py-0.5 rounded">
                        {m.confidenceRating}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-fg-primary">{m.title}</h3>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl font-black font-mono text-fg-primary">{m.currentValue.toLocaleString()}</span>
                      <span className="text-xs text-fg-secondary font-medium">{m.unit}</span>
                    </div>
                    <div className="pt-2 border-t border-border-default flex items-center justify-between text-[10px] text-fg-secondary">
                      <span>Source: {m.sourceCustodian}</span>
                      <span>Updated: {m.lastUpdated}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Bounded agent activity panel */}
            <section aria-label="Planning agent activity" className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Agent Activity (bounded allowlist, advisory only)
              </h3>
              {agentActivities.length === 0 ? (
                <p role="status" className="text-xs text-surface-500">No agent runs yet in this session.</p>
              ) : (
                <ul className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                  {agentActivities.slice(0, 10).map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 text-[11px] text-fg-secondary">
                      <span className="font-mono text-surface-400">{a.timestamp}</span>
                      <span className="font-semibold text-fg-primary">{a.toolInvoked}</span>
                      <span className="px-1.5 py-0.5 rounded bg-muted font-mono">{a.status}</span>
                      <span className="truncate max-w-full">{a.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {/* STUDIO 2: HOUSING SUITABILITY MCDA */}
        {activeTab === 'housing' && (
          <div id="studio-panel-housing" role="tabpanel" aria-labelledby="studio-tab-housing" className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Affordable Housing Land Suitability Studio (MCDA)
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-Criteria Decision Analysis for evaluating live Cape Town parcels in {selectedGeography}.
                </p>
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.housing.provenance} />

            {/* Configurable Weights Grid */}
            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Criteria Weights & Optimization Parameters
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                {Object.entries(housingWeights).map(([key, weight]) => (
                  <div key={key} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <label htmlFor={`mcda-${key}`} className="text-surface-500 capitalize">{key.replace(/([A-Z])/g, ' $1')}</label>
                      <span className="font-bold text-primary-600 font-mono">{weight}</span>
                    </div>
                    <input
                      id={`mcda-${key}`}
                      type="range"
                      min="1"
                      max="10"
                      value={weight}
                      aria-label={`${key} weight, ${weight} of 10`}
                      onChange={(e) => handleWeightChange(key as keyof HousingSuitabilityWeights, Number(e.target.value))}
                      className="w-full accent-primary-500 h-1.5 cursor-pointer"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Ranked Candidate Parcels Table */}
            <div className="rounded-xl border border-border-default bg-elevated overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Evaluated Parcels ({housingScores.length})
                </span>
                <span className="text-[10px] text-surface-400">Bounded parcel-scoped evaluation only.</span>
              </div>
              {housingScores.length === 0 ? (
                <p role="status" className="p-4 text-xs text-surface-500">
                  No parcel selected for MCDA scoring yet. Use the Erf search box in the header to evaluate any live Cape Town parcel.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[720px]">
                    <caption className="sr-only">Evaluated affordable-housing candidate parcels with MCDA score, tier, and estimated yield</caption>
                    <thead className="bg-elevated/60 border-b border-border-default text-[10px] uppercase font-bold text-surface-400">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">Erf / Address</th>
                        <th scope="col" className="px-4 py-2.5">Extent (m²)</th>
                        <th scope="col" className="px-4 py-2.5">MCDA Score</th>
                        <th scope="col" className="px-4 py-2.5">Priority Tier</th>
                        <th scope="col" className="px-4 py-2.5">Est. Housing Units</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-default">
                      {housingScores.map((score) => (
                        <tr key={score.parcelId} className="hover:bg-muted/80 transition-colors">
                          <td className="px-4 py-3 font-semibold text-fg-primary">{score.address}</td>
                          <td className="px-4 py-3 font-mono">{score.extentM2.toLocaleString()} m²</td>
                          <td className="px-4 py-3 font-bold font-mono text-primary-600 dark:text-primary-400">
                            {score.compositeScore}/100
                          </td>
                          <td className="px-4 py-3">
                            <span className={cn(
                              'text-[10px] font-bold px-2 py-0.5 rounded',
                              score.tier === 'High Priority' ? 'bg-state-success/10 text-state-success' : 'bg-state-warning/10 text-state-warning',
                            )}>
                              {score.tier}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-semibold font-mono text-state-success">
                            ~{score.estimatedHousingYieldUnits} units (estimate)
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                navigate('/app/map', {
                                  state: buildParcelFocusHandoff({
                                    parcel: {
                                      id: score.parcelId,
                                      erfNumber: score.erfNumber,
                                      allotmentArea: score.suburb,
                                      suburb: score.suburb,
                                      address: score.address,
                                      center: { lng: score.coordinates[0], lat: score.coordinates[1] },
                                    },
                                    isVerifiedDemoFixture: false,
                                  }),
                                })
                              }
                              className="min-h-[44px] text-xs text-primary-600 hover:text-primary-700 px-2 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              View Map
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STUDIO 3: PREDICTIVE INFRASTRUCTURE-DEMAND DIGITAL TWIN */}
        {activeTab === 'infrastructure' && (
          <div id="studio-panel-infrastructure" role="tabpanel" aria-labelledby="studio-tab-infrastructure" className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Predictive Infrastructure-Demand Digital Twin
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-sector utility capacity scenario modeling for {selectedGeography} (water, power, sanitation, schools, clinics).
                </p>
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.infrastructure.provenance} />

            {/* Scenario Configuration Controls */}
            <div className="p-4 rounded-xl border border-border-default bg-elevated flex flex-wrap items-center gap-4 text-xs">
              <div>
                <label htmlFor="infra-units-input" className="block text-[10px] font-semibold text-surface-500 mb-1">Projected New Housing Units</label>
                <input
                  id="infra-units-input"
                  type="number"
                  min={1}
                  max={50000}
                  value={infraUnitsInput}
                  onChange={(e) => setInfraUnitsInput(Number(e.target.value))}
                  className="px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated font-mono text-xs w-32 focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div className="pt-4">
                <Button size="sm" onClick={handleRunInfraSimulation} className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                  Run Scenario Simulation
                </Button>
              </div>

              {infraResult && (
                <div className="ml-auto text-right">
                  <span className="text-[10px] text-surface-400 block">Model Confidence</span>
                  <span className="text-xs font-bold text-state-success font-mono">{infraResult.confidenceScore}% Advisory</span>
                </div>
              )}
            </div>

            {infraResult && (
              <>
                {/* Impact Metric Cards */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-[10px] uppercase font-bold text-surface-400 block">Daily Water Demand</span>
                    <div className="text-xl font-bold text-fg-primary font-mono mt-1">
                      +{infraResult.projected.waterDailyDemandKilolitres} kL/day
                    </div>
                    <span className="text-[10px] font-semibold text-state-warning mt-1 block">
                      +{infraResult.projected.waterBaselineComparisonDeltaPct}% Suburb Baseline
                    </span>
                  </div>

                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-[10px] uppercase font-bold text-surface-400 block">Peak Power Grid Demand</span>
                    <div className="text-xl font-bold text-fg-primary font-mono mt-1">
                      +{infraResult.projected.peakElectricityDemandMva} MVA
                    </div>
                    <span className="text-[10px] font-semibold text-primary-600 mt-1 block">ADMD 3.5 kVA/unit</span>
                  </div>

                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-[10px] uppercase font-bold text-surface-400 block">Required Classrooms</span>
                    <div className="text-xl font-bold text-fg-primary font-mono mt-1">
                      {infraResult.projected.requiredSchoolClassrooms} Classrooms
                    </div>
                    <span className="text-[10px] font-semibold text-surface-500 mt-1 block">Primary & Secondary</span>
                  </div>

                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-[10px] uppercase font-bold text-surface-400 block">Weekly Primary Healthcare</span>
                    <div className="text-xl font-bold text-fg-primary font-mono mt-1">
                      +{infraResult.projected.requiredPrimaryHealthCareHoursWeekly} hrs/week
                    </div>
                    <span className="text-[10px] font-semibold text-surface-500 mt-1 block">
                      {selectedGeography} primary healthcare catchment
                    </span>
                  </div>
                </div>

                {/* Identified Bottlenecks & Capital Projects */}
                <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                    Identified Infrastructure Bottlenecks & Capital Interventions
                  </h3>
                  {infraResult.projected.bottlenecksIdentified.length === 0 ? (
                    <p role="status" className="text-xs text-surface-500">
                      No threshold bottlenecks triggered for +{infraResult.input.projectedNewUnits} units in {selectedGeography}. Increase proposed units to stress-test bulk capacity.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {infraResult.projected.bottlenecksIdentified.map((b, i) => (
                        <div key={i} className="p-3 rounded-lg bg-elevated border border-border-default text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-fg-primary uppercase tracking-wider">
                              {b.network.replace('_', ' ')}
                            </span>
                            <span className={cn(
                              'text-[10px] font-bold px-2 py-0.5 rounded',
                              b.severity === 'critical' ? 'bg-state-error/10 text-state-error' : 'bg-state-warning/10 text-state-warning',
                            )}>
                              {b.severity.toUpperCase()} BOTTLENECK
                            </span>
                          </div>
                          <p className="text-[11px] text-fg-secondary mt-1">{b.description}</p>
                          <p className="text-[10px] font-semibold text-primary-600 dark:text-primary-400 mt-1">
                            Capital Project: {b.suggestedCapitalProject}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* STUDIO 4: 15-MINUTE-CITY ACCESSIBILITY */}
        {activeTab === 'accessibility' && (
          <div
            id="studio-panel-accessibility"
            role="tabpanel"
            aria-labelledby={
              primaryStudioIds.has('accessibility')
                ? 'studio-tab-accessibility'
                : 'studio-heading-accessibility'
            }
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="studio-heading-accessibility" className="text-base font-bold text-fg-primary">
                  15-Minute-City Accessibility Studio
                </h2>
                <p className="text-xs text-surface-500">
                  Straight-line radial catchment evaluation for {selectedGeography}.
                </p>
              </div>
              <div className="flex items-center gap-4">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    navigate('/app/map', {
                      state: buildCameraHandoff({
                        activateLayers: ['planning_isochrones'],
                        center: workspaceCenter,
                        zoom: 15,
                      }),
                    })
                  }
                  className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" aria-hidden />
                  <span>Overlay Catchment on Map</span>
                </Button>
                {accessProfile && (
                  <div className="text-right">
                    <span className="text-2xl font-black text-state-success font-mono">{accessProfile.overallScore}/100</span>
                    <span className="text-[10px] block text-surface-400">Overall Accessibility Index</span>
                  </div>
                )}
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.accessibility.provenance} />

            {!accessProfile ? (
              <div role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-state-warning shrink-0" aria-hidden />
                <span>
                  {workspace?.studios.accessibility.provenance.note ||
                    'Accessibility layers are currently gated or unavailable for this geography.'}
                </span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-xs text-surface-500">Walking Accessibility</span>
                    <div className="text-2xl font-bold text-primary-600 font-mono mt-1">{accessProfile.walkingScore}%</div>
                  </div>
                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-xs text-surface-500">Cycling Range</span>
                    <div className="text-2xl font-bold text-primary-600 font-mono mt-1">{accessProfile.cyclingScore}%</div>
                  </div>
                  <div className="p-4 rounded-xl border border-border-default bg-elevated">
                    <span className="text-xs text-surface-500">Public Transit Priority</span>
                    <div className="text-2xl font-bold text-state-success font-mono mt-1">{accessProfile.transitScore}%</div>
                  </div>
                </div>
                {accessProfile.keyRecommendations.length > 0 && (
                  <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                    <h3 className="font-bold uppercase tracking-wider text-fg-primary">Advisory Notes</h3>
                    <ul className="list-disc pl-5 space-y-1 text-fg-secondary">
                      {accessProfile.keyRecommendations.map((rec, idx) => (
                        <li key={idx}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* STUDIO 5: URBAN CHANGE DETECTION */}
        {activeTab === 'change' && (
          <div id="studio-panel-change" role="tabpanel" aria-labelledby="studio-tab-change" className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Urban Growth & Settlement Change Verification
                </h2>
                <p className="text-xs text-surface-500">
                  Tenant-scoped planner verification log for {selectedGeography}.
                </p>
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.change.provenance} />

            {changes.length === 0 && !isLoadingStudios && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No change observations recorded for {selectedGeography} in your tenant workspace.
              </p>
            )}
            <div className="space-y-3">
              {changes.map((c) => (
                <div key={c.id} className="p-4 rounded-xl border border-border-default bg-elevated flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-fg-primary uppercase tracking-wider">
                        {c.changeCategory.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded">
                        Confidence: {(c.confidence * 100).toFixed(0)}%
                      </span>
                      <span className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded',
                        c.verificationStatus === 'confirmed_by_planner' ? 'bg-state-success/10 text-state-success' : 'bg-state-warning/10 text-state-warning',
                      )}>
                        {c.verificationStatus.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    {c.notes && <p className="text-[11px] text-fg-secondary">{c.notes}</p>}
                    <span className="text-[10px] text-surface-400 block font-mono">
                      Shift: +{c.areaChangeM2}m² footprint • {c.baselineDate} to {c.observationDate}
                    </span>
                  </div>

                  {c.verificationStatus === 'unverified' && (
                    <Button
                      size="sm"
                      onClick={() => void handleVerifyObservation(c.id)}
                      className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" aria-hidden />
                      Verify Observation
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 6: SERVICE REQUEST HOTSPOTS */}
        {activeTab === 'hotspots' && (
          <div
            id="studio-panel-hotspots"
            role="tabpanel"
            aria-labelledby={
              primaryStudioIds.has('hotspots')
                ? 'studio-tab-hotspots'
                : 'studio-heading-hotspots'
            }
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="studio-heading-hotspots" className="text-base font-bold text-fg-primary">
                  Municipal Maintenance & C3 Service Hotspots
                </h2>
                <p className="text-xs text-surface-500">
                  Anonymised spatial grid aggregation of recurring service delivery nodes for {selectedGeography}.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  navigate('/app/map', {
                    state: buildCameraHandoff({
                      activateLayers: ['planning_hotspots'],
                      center: workspaceCenter,
                      zoom: 14,
                    }),
                  })
                }
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden />
                <span>View Area on Map</span>
              </Button>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.hotspots.provenance} />

            {hotspots.length === 0 && !isLoadingStudios && (
              <div role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-state-warning shrink-0" aria-hidden />
                <span>
                  {workspace?.studios.hotspots.provenance.availability === 'gated'
                    ? 'Municipal C3 service hotspot layers are gated pending commercial redistribution clearance.'
                    : `No C3 hotspot clusters recorded for ${selectedGeography} in the active window.`}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {hotspots.map((h) => (
                <div key={h.id} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-fg-primary uppercase tracking-wider">
                      {h.category.replace(/_/g, ' ')}
                    </span>
                    <span className={cn(
                      'text-[10px] font-bold px-2 py-0.5 rounded',
                      h.maintenancePriority.includes('Emergency') ? 'bg-state-error/10 text-state-error' : 'bg-state-warning/10 text-state-warning',
                    )}>
                      {h.maintenancePriority.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-secondary">{h.anonymisedDescription}</p>
                  <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono pt-2 border-t border-border-default">
                    <span>30d Volume: {h.requestCount30Days} logs</span>
                    <span className="text-state-error">Velocity: +{h.trendVelocityPct}%</span>
                    <span>Recurrence: {h.recurrenceScore}/100</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 7: CLIMATE RESILIENCE */}
        {activeTab === 'climate' && (
          <div
            id="studio-panel-climate"
            role="tabpanel"
            aria-labelledby={
              primaryStudioIds.has('climate')
                ? 'studio-tab-climate'
                : 'studio-heading-climate'
            }
            className="space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="studio-heading-climate" className="text-base font-bold text-fg-primary">
                  Multi-Hazard Climate & Environmental Resilience
                </h2>
                <p className="text-xs text-surface-500">
                  Catchment flood lines, wildfire interface, and stormwater attenuation for {selectedGeography}.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    navigate('/app/map', {
                      state: buildCameraHandoff({
                        activateLayers: ['planning_floodlines'],
                        center: workspaceCenter,
                        zoom: 14,
                      }),
                    })
                  }
                  className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" aria-hidden />
                  <span>Inspect Floodlines on Map</span>
                </Button>
                {climateProfile && (
                  <span className="text-xs font-bold px-3 py-1 rounded-full bg-primary-500/10 text-primary-600 border border-primary-500/20 font-mono">
                    RATING: {climateProfile.resilienceRating.toUpperCase()}
                  </span>
                )}
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.climate.provenance} />

            {!climateProfile ? (
              <div role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-state-warning shrink-0" aria-hidden />
                <span>
                  {workspace?.studios.climate.provenance.note ||
                    'Municipal climate and floodline overlays are gated pending commercial clearance.'}
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                {climateProfile.hazards.map((hazard, i) => (
                  <div key={i} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-fg-primary uppercase tracking-wider">
                        {hazard.hazard.replace(/_/g, ' ')}
                      </span>
                      <span className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded',
                        hazard.exposureRating === 'Severe' || hazard.exposureRating === 'Critical'
                          ? 'bg-state-error/10 text-state-error'
                          : 'bg-state-success/10 text-state-success',
                      )}>
                        {hazard.exposureRating} Exposure
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{hazard.regulatoryConstraintNote}</p>
                    <p className="text-[10px] font-semibold text-primary-600 dark:text-primary-400">
                      Mandatory Mitigation: {hazard.mitigationRequirement}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STUDIO 8: CIVIC VOICE & PARTICIPATORY MAPPING */}
        {activeTab === 'community' && (
          <div id="studio-panel-community" role="tabpanel" aria-labelledby="studio-tab-community" className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Participatory Planning & Civic Mapping
                </h2>
                <p className="text-xs text-surface-500">
                  Tenant-scoped citizen geo-contributions and safety priorities for {selectedGeography}.
                </p>
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.community.provenance} />

            <p className="p-3 rounded-lg bg-muted/60 border border-border-default text-[10px] text-surface-400 italic">
              Community submissions are POPIA-anonymised derived inputs — advisory only, never authoritative for statutory decisions.
            </p>

            {/* New Civic Pin Form */}
            <form onSubmit={handleSubmitCommunityPin} className="p-4 rounded-xl border border-border-default bg-elevated space-y-3 text-xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Add Civic Observation Pin ({selectedGeography})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="civic-category-select" className="block text-[11px] font-semibold text-surface-500 mb-1">
                    Category
                  </label>
                  <select
                    id="civic-category-select"
                    value={civicCategory}
                    onChange={(e) => setCivicCategory(e.target.value as CivicFeedbackCategory)}
                    className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {CIVIC_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="civic-title-input" className="block text-[11px] font-semibold text-surface-500 mb-1">
                    Title
                  </label>
                  <input
                    id="civic-title-input"
                    type="text"
                    maxLength={140}
                    value={civicTitle}
                    onChange={(e) => setCivicTitle(e.target.value)}
                    placeholder={`e.g. Pedestrian safety near ${selectedGeography} transit stop`}
                    className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="civic-desc-input" className="block text-[11px] font-semibold text-surface-500 mb-1">
                  Description (personal emails and phone numbers are automatically redacted)
                </label>
                <textarea
                  id="civic-desc-input"
                  rows={2}
                  maxLength={2000}
                  value={civicDescription}
                  onChange={(e) => setCivicDescription(e.target.value)}
                  placeholder="Describe the local planning or public-realm observation…"
                  className="w-full px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono text-surface-400">
                  Location: [{workspaceCenter[0].toFixed(4)}, {workspaceCenter[1].toFixed(4)}] (EPSG:4326)
                </span>
                <Button type="submit" size="sm" disabled={isSubmittingPin} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  <Plus className="w-3.5 h-3.5 mr-1" aria-hidden />
                  {isSubmittingPin ? 'Saving Pin…' : 'Submit Civic Pin'}
                </Button>
              </div>
            </form>

            {communityPosts.length === 0 && !isLoadingStudios && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No community submissions yet for {selectedGeography} in this tenant scope.
              </p>
            )}
            <div className="space-y-3">
              {communityPosts.map((post) => (
                <div key={post.id} className="p-4 rounded-xl border border-border-default bg-elevated flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-fg-primary">{post.title}</span>
                      <span className="text-[10px] font-semibold text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded capitalize">
                        {post.category.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-surface-400 font-mono">by {post.anonymisedAuthorTag}</span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{post.description}</p>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleUpvote(post.id)}
                      className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <ThumbsUp className="w-3.5 h-3.5 text-primary-500" aria-hidden />
                      <span>{post.upvotes}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 9: PRE-SCREENING */}
        {activeTab === 'screening' && (
          <div id="studio-panel-screening" role="tabpanel" aria-labelledby="studio-tab-screening" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Advisory Development Pre-Screening (Not Approval)
                </h2>
                <p className="text-xs text-surface-500">
                  {activeParcel
                    ? `Rule check for Erf ${activeParcel.erfNumber || activeParcel.id} (${selectedGeography}) against CoCT Municipal Planning By-Law parameters.`
                    : `Select a live Cape Town Erf in the header search box to run advisory MPBL pre-screening for ${selectedGeography}.`}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (activeParcel) {
                    const activeCenter = extractValidLngLat(activeParcel);
                    navigate('/app/map', {
                      state: buildParcelFocusHandoff({
                        parcel: activeParcel,
                        isVerifiedDemoFixture: false,
                        activateLayers: ['zonation_overlay'],
                        ...(activeCenter ? { targetCoordinates: activeCenter, targetZoom: 17 } : {}),
                      }),
                    });
                  } else {
                    navigate('/app/map', {
                      state: buildCameraHandoff({
                        activateLayers: ['zonation_overlay'],
                        center: workspaceCenter,
                        zoom: 15,
                      }),
                    });
                  }
                }}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden />
                <span>Inspect Zoning on Map</span>
              </Button>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.screening.provenance} />

            {!screeningResult ? (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No parcel selected for pre-screening. Search and select a Cape Town Erf in the workspace header.
              </p>
            ) : (
              <div className="space-y-3">
                {screeningResult.ruleEvaluations.map((rule) => (
                  <div key={rule.ruleId} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-fg-primary">{rule.ruleName}</span>
                      <span className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded',
                        rule.status === 'clear' ? 'bg-state-success/10 text-state-success' : 'bg-state-warning/10 text-state-warning',
                      )}>
                        {rule.status.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{rule.message}</p>
                    <p className="text-[10px] text-surface-400 font-mono">
                      Threshold: {String(rule.thresholdValue)} • Proposed: {String(rule.proposedValue)} • Policy: {rule.policyReference}
                    </p>
                    <p className="text-[10px] font-semibold text-primary-600">{rule.recommendedFollowUp}</p>
                  </div>
                ))}
                <p className="p-3 rounded-lg bg-muted/60 border border-border-default text-[10px] text-surface-400 italic">
                  {screeningResult.advisoryDisclaimer}
                </p>
              </div>
            )}
          </div>
        )}

        {/* STUDIO 10: AUTOMATED REPORTS */}
        {activeTab === 'reports' && (
          <div id="studio-panel-reports" role="tabpanel" aria-labelledby="studio-tab-reports" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Advisory Planning Briefings (Not Statutory Reports)
                </h2>
                <p className="text-xs text-surface-500">
                  Server-compiled advisory briefing with evidence citations for {selectedGeography}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isGeneratingReport && (
                  <Button size="sm" variant="secondary" onClick={handleCancelReport} className="text-xs font-semibold min-h-[44px] cursor-pointer">
                    Cancel
                  </Button>
                )}
                <Button size="sm" onClick={handleGenerateReport} disabled={isGeneratingReport} className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                  <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                  <span>{isGeneratingReport ? `Compiling… ${reportProgressPct}%` : 'Compile New Advisory Brief'}</span>
                </Button>
              </div>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.reports.provenance} />

            {isGeneratingReport && (
              <div role="status" aria-live="polite" className="p-4 rounded-xl border border-border-default bg-elevated text-xs space-y-2">
                <div className="flex justify-between text-[11px] text-surface-500">
                  <span>Compiling advisory briefing…</span>
                  <span className="font-mono">{reportProgressPct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-primary-500 transition-all" style={{ width: `${reportProgressPct}%` }} />
                </div>
              </div>
            )}
            {reportError && !isGeneratingReport && (
              <div role="alert" className="p-4 rounded-xl border border-state-error/30 bg-elevated text-xs space-y-2">
                <p className="font-bold">Briefing failed: {reportError}</p>
                <Button size="sm" variant="secondary" onClick={handleGenerateReport} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry compilation
                </Button>
              </div>
            )}
            {!activeReport && !isGeneratingReport && !reportError && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No briefing compiled yet. Compile to generate an advisory dossier with sources, timestamps, and confidence.
              </p>
            )}

            {activeReport && (
              <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-default pb-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 font-mono">
                      Advisory Planning Dossier — Not Statutory Approval
                    </span>
                    <h3 className="text-base font-bold text-fg-primary mt-0.5">{activeReport.title}</h3>
                    <p className="text-xs text-surface-400 mt-0.5">Generated: {activeReport.createdAt}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isExportingReportPdf}
                    onClick={async () => {
                      if (!activeReport) return;
                      setIsExportingReportPdf(true);
                      setReportPdfError(null);
                      try {
                        const [branding, { composePlanningDossierPdf }] = await Promise.all([
                          fetchActiveTenantBranding(),
                          import('@/services/cartographicPrintService'),
                        ]);
                        const result = await composePlanningDossierPdf({
                          report: activeReport,
                          parcelErf: activeParcel?.erfNumber ? String(activeParcel.erfNumber) : undefined,
                          parcelSuburb: activeParcel?.suburb || selectedGeography,
                          parcelZoning: activeParcel?.zoning || undefined,
                          center: workspaceCenter,
                          branding,
                        });
                        const blob = new Blob([result.bytes.slice().buffer], { type: 'application/pdf' });
                        downloadBlob(blob, result.filename);
                        toast({
                          title: 'Planning dossier exported',
                          description: `Downloaded ${result.filename}`,
                          variant: 'success',
                        });
                      } catch (err) {
                        const message =
                          err instanceof Error && err.message
                            ? err.message
                            : 'Could not generate the planning dossier PDF.';
                        setReportPdfError(message);
                        toast({
                          title: 'PDF export failed',
                          description: message,
                          variant: 'destructive',
                        });
                      } finally {
                        setIsExportingReportPdf(false);
                      }
                    }}
                    className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                    {isExportingReportPdf ? 'Exporting PDF...' : 'Print / Export PDF'}
                  </Button>
                </div>

                {reportPdfError && (
                  <div role="alert" className="rounded-xl border border-state-error/40 bg-state-error-bg px-3.5 py-2.5 text-xs text-state-error">
                    PDF export failed: {reportPdfError}
                  </div>
                )}

                <div className="space-y-3 text-xs leading-relaxed">
                  <h4 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                    Executive Planning Summary (Advisory)
                  </h4>
                  <p className="text-fg-secondary bg-elevated p-4 rounded-xl border border-border-default">
                    {activeReport.executiveSummary}
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <h4 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                    Spatial Findings & Policy Recommendations
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-fg-secondary">
                    {activeReport.spatialFindings.map((finding, idx) => (
                      <li key={idx}>{finding}</li>
                    ))}
                  </ul>
                </div>

                <details className="rounded-xl border border-border-default bg-elevated p-4 text-xs">
                  <summary className="cursor-pointer font-bold text-fg-primary min-h-[44px] flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
                    Evidence drawer: sources, confidence, timestamps ({activeReport.evidenceCitations.length})
                  </summary>
                  <ul className="mt-2 space-y-1.5 text-[11px] text-fg-secondary">
                    {activeReport.evidenceCitations.map((cit, idx) => (
                      <li key={idx}>
                        Source: {cit.sourceName} • Custodian: {cit.custodian} • Date: {cit.date} • License: {cit.license}
                      </li>
                    ))}
                    <li className="text-surface-400">
                      Compiled: {activeReport.createdAt} • Derived/community inputs are advisory only, never authoritative.
                    </li>
                  </ul>
                </details>
              </div>
            )}
          </div>
        )}

        {/* STUDIO 11: SARS SECTION 13QUAT UDZ TAX STUDIO */}
        {activeTab === 'tax_udz' && (
          <div id="studio-panel-tax_udz" role="tabpanel" aria-labelledby="studio-tab-tax_udz" className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-elevated p-4 rounded-xl border border-border-default">
              <div>
                <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
                  <Percent className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
                  SARS Section 13quat UDZ Tax Incentive Studio
                </h2>
                <p className="text-xs text-surface-500 mt-0.5">
                  Simulate accelerated depreciation write-offs, tax cash flow savings, and spatial eligibility across Cape Town&apos;s 3 promulgated Urban Development Zones.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5 text-primary-600" aria-hidden />
                <span>View UDZ Zones on Map</span>
              </Button>
            </div>

            <StudioProvenanceBar provenance={workspace?.studios.taxUdz.provenance} />

            <div className="p-6 rounded-xl border border-border-default bg-elevated shadow-sm">
              <UdzTaxSimulatorStudio
                feature={activeParcel}
                coord={workspaceCenter}
                onNavigateMapZone={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PlanningPage;
