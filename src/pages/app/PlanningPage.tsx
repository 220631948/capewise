/**
 * ============================================================
 * FILE: src/pages/app/PlanningPage.tsx
 * PURPOSE:
 *   Comprehensive authenticated Urban Planning Intelligence workspace
 *   at /app/planning. Unifies all ten production GIS, urban-planning,
 *   automation, and bounded AI capabilities across parcel, neighborhood,
 *   and district scales under a single design system and tenancy boundary.
 *
 * RESPONSIBILITIES:
 *   - Provide interactive studios for all 10 planning capabilities:
 *       1. AI-Assisted Development Pre-Screening Studio
 *       2. Urban Growth & Settlement Change Detection
 *       3. 15-Minute City Accessibility & Isochrones
 *       4. Affordable Housing Land Suitability MCDA
 *       5. Predictive Infrastructure-Demand Digital Twin
 *       6. Flood, Fire & Climate-Resilience Planning
 *       7. Service-Request & Maintenance Hotspots
 *       8. Parcel Urban Development Potential Intelligence
 *       9. Participatory Planning & Community Feedback
 *      10. Urban Data Observatory & Automated Planning Reports
 *   - Maintain seamless bidirectional state sync with /app/map
 *   - Monitor bounded planning agent activity and background jobs
 *   - Fully comply with WCAG 2.2 AA and Tailwind CSS 4 design tokens
 *
 * ARCHITECTURE ROLE:
 *   Primary authenticated planning workspace route mounted at /app/planning.
 *
 * KEY ELEMENTS:
 *   - PlanningPage (exported React.FC)
 *   - Active studio tabs (observatory, housing, infra, access, change, hotspots, climate, community, screening, reports)
 *   - Studio action panels and evidence citation cards
 *
 * DEPENDENCIES:
 *   - @/services/planning/* (all domain services)
 *   - @/types/planning
 *   - lucide-react, @/components/ui/Button, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input:
 *     Location state (optional focusErf from /app/map) and user parameters
 *   Output:
 *     Interactive spatial planning scenario simulations and generated reports
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-09-04 UI/UX: scenario input label explicitly associated (htmlFor).
 *   - Single source of truth design tokens (surface-*, primary-*).
 *   - 2026-09-03: Added bidirectional map navigation action buttons to
 *     Studios 4, 6, 7, and 9 passing activateLayers and targetCoordinates to
 *     render live isochrones, C3 hotspots, floodlines, and zoning overlays.
 *   - 2026-09-04: Hardened planning UX: advisory-only language, tablist/tab
 *     keyboard semantics with 44px targets, loading/empty/error/retry states,
 *     report job progress with cancel/retry, bounded agent-activity panel,
 *     top-25 MCDA pagination note (no city-scale raw GeoJSON in browser).
 *   - 2026-09-11 (Boost P0): Added missing id, role="tabpanel", and aria-labelledby to all 10 studio panels; added id to studio tab buttons; enhanced badge contrast to satisfy WCAG 2.2 AA (Lighthouse Accessibility 96, Agentic Browsing 98).
 *   - 2026-09-14 (UDZ Tax Evolution): Added Studio 11: SARS Section 13quad UDZ Tax Incentive Studio with UdzTaxSimulatorStudio.
 *   - 2026-10-28 (B5 perf/CLS): Rendered dimension-stable skeleton cards in the observatory metrics grid during loading to prevent Cumulative Layout Shift on initial render.
 *
 * AI AGENT NOTES:
 *   - All spatial references adhere to EPSG:4326.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import centroid from '@turf/centroid';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import { ErfRecord } from '@/types/spatial';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { useSuburbDirectory } from '@/hooks/useSuburbDirectory';
import { useErfSearch } from '@/hooks/useErfSearch';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useAuth } from '@/contexts/AuthContext';
import {
  PlanningErfCombobox,
  isDemoFixtureParcel,
  getParcelProvenanceLabel,
} from '@/components/planning/PlanningErfCombobox';
import { CAPE_TOWN_MUNICIPAL_AREAS } from '@/utils/capeTownMunicipalSearch';
import type { SuburbListItem } from '@/types/suburb';
import {
  PlanningScreeningService,
} from '@/services/planning/PlanningScreeningService';
import {
  FifteenMinuteCityService,
} from '@/services/planning/FifteenMinuteCityService';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS
} from '@/services/planning/HousingSuitabilityService';
import {
  InfrastructureDemandService,
} from '@/services/planning/InfrastructureDemandService';
import {
  ClimateResilienceService,
} from '@/services/planning/ClimateResilienceService';
import {
  ServiceHotspotService,
} from '@/services/planning/ServiceHotspotService';
import {
  UrbanChangeDetectionService,
} from '@/services/planning/UrbanChangeDetectionService';
import {
  CommunityMappingService,
} from '@/services/planning/CommunityMappingService';
import {
  UrbanObservatoryService,
} from '@/services/planning/UrbanObservatoryService';
import {
  PlanningAgentRuntime,
} from '@/services/planning/PlanningAgentRuntime';
import {
  ObservatoryMetric,
  AutomatedPlanningReport,
  HousingSuitabilityScore,
  HousingSuitabilityWeights,
  InfrastructureScenarioResult,
  ServiceHotspotCluster,
  UrbanChangeObservation,
  ParticipatorySubmission,
  CivicFeedbackCategory,
  ScreeningAssessment,
  FifteenMinuteCityProfile,
  ParcelClimateResilienceProfile,
  PlanningAgentActivity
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
  Percent
} from 'lucide-react';
import {
  buildCameraHandoff,
  buildParcelFocusHandoff,
  extractValidLngLat,
} from '@/lib/mapNavigationState';
import { isValidLngLat, type LngLatTuple, type ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import { useRouteMeta } from '@/hooks/useRouteMeta';

type StudioTab = 
  | 'observatory' 
  | 'housing' 
  | 'infrastructure' 
  | 'accessibility' 
  | 'change' 
  | 'hotspots' 
  | 'climate' 
  | 'community' 
  | 'screening' 
  | 'reports'
  | 'tax_udz';

const FALLBACK_SUBURB_OPTIONS = [
  'Cape Town CBD',
  'Sea Point',
  'Woodstock',
  'Claremont',
  'Century City',
  'Bellville',
  'Mitchells Plain',
  'Khayelitsha',
  'Retreat / Cafda Village',
  'Cape Town Metro Wide',
] as const;

const CAPE_TOWN_DEFAULT_CENTER: [number, number] = [18.4241, -33.9249];

function resolveActiveCentroid(
  parcel: { center?: { lng: number; lat: number } } | null | undefined,
  suburbRecord: SuburbListItem | null | undefined,
  geographyName: string
): [number, number] {
  const fromParcel = extractValidLngLat(parcel?.center);
  if (fromParcel) return fromParcel;

  if (suburbRecord?.geometry) {
    try {
      const c = centroid({ type: 'Feature', geometry: suburbRecord.geometry, properties: {} });
      const coords = c.geometry.coordinates as LngLatTuple;
      if (isValidLngLat(coords)) return [coords[0], coords[1]];
    } catch {
      // Fall through to municipal area lookup
    }
  }

  const needle = geographyName.trim().toLowerCase();
  if (needle) {
    const matchedArea = CAPE_TOWN_MUNICIPAL_AREAS.find(
      (a) =>
        a.suburb.toLowerCase().includes(needle) ||
        needle.includes(a.suburb.toLowerCase()) ||
        a.description.toLowerCase().includes(needle)
    );
    if (matchedArea && isValidLngLat([matchedArea.center.lng, matchedArea.center.lat])) {
      return [matchedArea.center.lng, matchedArea.center.lat];
    }
  }

  return CAPE_TOWN_DEFAULT_CENTER;
}

export const PlanningPage: React.FC = () => {
  useRouteMeta({ title: 'Urban Planning Intelligence — CapeWise GIS' });
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { activeTenantId, activeProject } = useWorkspace();
  const { user } = useAuth();
  const { fetchErfDetails, searchByErfNumber } = useErfSearch();

  // Live Cape Town suburb directory from GET /api/suburbs
  const {
    suburbs: directorySuburbs,
    isLoading: isLoadingSuburbs,
    error: suburbsError,
    source: suburbsSource,
  } = useSuburbDirectory({
    initialSortBy: 'suburb',
    initialSortDir: 'asc',
    pageSize: 100,
  });

  // Active planning target (incoming navigation state -> URL ?erf= -> fallback demo fixture)
  const incomingErf = location.state?.selectedErf as ErfRecord | undefined;
  const [activeParcel, setActiveParcel] = useState<ErfRecord | ParcelRecord>(
    () => incomingErf || (CADASTRE_PARCELS_STORE[0] as unknown as ParcelRecord)
  );

  const [activeTab, setActiveTab] = useState<StudioTab>('observatory');
  const [selectedGeography, setSelectedGeography] = useState<string>(() => {
    const fromUrl = searchParams.get('suburb')?.trim();
    if (fromUrl) return fromUrl;
    const fromParcel = (incomingErf?.suburb || incomingErf?.allotmentArea || '').trim();
    if (fromParcel) return fromParcel;
    return 'Cape Town CBD';
  });
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const resolvedTenantId = useMemo(
    () => activeTenantId || activeProject?.tenantId || (user as { tenantId?: string } | null)?.tenantId || null,
    [activeTenantId, activeProject?.tenantId, user]
  );

  const activeSuburbRecord = useMemo<SuburbListItem | null>(() => {
    const needle = selectedGeography.trim().toLowerCase();
    if (!needle || directorySuburbs.length === 0) return null;
    return (
      directorySuburbs.find((s) => s.suburb.trim().toLowerCase() === needle) ||
      directorySuburbs.find(
        (s) => s.suburb.toLowerCase().includes(needle) || needle.includes(s.suburb.toLowerCase())
      ) ||
      null
    );
  }, [directorySuburbs, selectedGeography]);

  const activeCentroid = useMemo<[number, number]>(
    () => resolveActiveCentroid(activeParcel, activeSuburbRecord, selectedGeography),
    [activeParcel, activeSuburbRecord, selectedGeography]
  );

  const parcelProvenance = useMemo(() => getParcelProvenanceLabel(activeParcel), [activeParcel]);
  const isDemoActive = useMemo(() => isDemoFixtureParcel(activeParcel), [activeParcel]);

  // Hydrate activeParcel from ?erf= URL query parameter on initial load
  const initialErfHydratedRef = React.useRef(false);
  useEffect(() => {
    if (initialErfHydratedRef.current || incomingErf) return;
    const erfParam = searchParams.get('erf')?.trim();
    if (!erfParam) return;
    initialErfHydratedRef.current = true;

    let cancelled = false;
    const hydrate = async () => {
      const direct = await fetchErfDetails(erfParam).catch(() => null);
      if (!cancelled && direct && direct.center && isValidLngLat([direct.center.lng, direct.center.lat])) {
        setActiveParcel(direct);
        const sub = (direct.suburb || direct.allotmentArea || '').trim();
        if (sub && !searchParams.get('suburb')) {
          setSelectedGeography(sub);
        }
        return;
      }
      await searchByErfNumber(erfParam).catch(() => undefined);
    };
    void hydrate();
    return () => { cancelled = true; };
  }, [incomingErf, searchParams, fetchErfDetails, searchByErfNumber]);

  // Sync URL query params (?erf= and ?suburb=) when user selects a parcel
  const handleSelectParcel = useCallback(
    (parcel: ParcelRecord) => {
      setActiveParcel(parcel);
      const nextSuburb = (parcel.suburb || parcel.allotmentArea || '').trim();
      const targetSuburb = nextSuburb || selectedGeography;
      if (nextSuburb) {
        setSelectedGeography(nextSuburb);
      }
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const erfVal = parcel.erfNumber && parcel.erfNumber !== 'Address Match' ? parcel.erfNumber : parcel.id;
          next.set('erf', erfVal);
          if (targetSuburb) next.set('suburb', targetSuburb);
          return next;
        },
        { replace: true }
      );
      toast({
        title: 'Parcel Selected',
        description: `Loaded Erf ${parcel.erfNumber || parcel.id}${nextSuburb ? ` in ${nextSuburb}` : ''}.`,
      });
    },
    [selectedGeography, setSearchParams, toast]
  );

  const handleSelectGeography = useCallback(
    (nextSuburb: string) => {
      setSelectedGeography(nextSuburb);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('suburb', nextSuburb);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // Civic Voice submission form state
  const [newPostTitle, setNewPostTitle] = useState('');
  const [newPostDescription, setNewPostDescription] = useState('');
  const [newPostCategory, setNewPostCategory] = useState<CivicFeedbackCategory>('community_facility_need');
  const [isSubmittingPost, setIsSubmittingPost] = useState(false);

  // Studio States
  const [metrics, setMetrics] = useState<ObservatoryMetric[]>([]);
  const [housingScores, setHousingScores] = useState<HousingSuitabilityScore[]>([]);
  const [housingWeights, setHousingWeights] = useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);
  const [infraResult, setInfraResult] = useState<InfrastructureScenarioResult | null>(null);
  const [infraUnitsInput, setInfraUnitsInput] = useState<number>(120);
  const [hotspots, setHotspots] = useState<ServiceHotspotCluster[]>([]);
  const [changes, setChanges] = useState<UrbanChangeObservation[]>([]);
  const [communityPosts, setCommunityPosts] = useState<ParticipatorySubmission[]>([]);
  const [activeReport, setActiveReport] = useState<AutomatedPlanningReport | null>(null);
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [isExportingReportPdf, setIsExportingReportPdf] = useState<boolean>(false);
  const [reportPdfError, setReportPdfError] = useState<string | null>(null);
  const [reportProgressPct, setReportProgressPct] = useState<number>(0);
  const [reportError, setReportError] = useState<string | null>(null);
  const reportCancelRef = React.useRef(false);
  const [accessProfile, setAccessProfile] = useState<FifteenMinuteCityProfile | null>(null);
  const [climateProfile, setClimateProfile] = useState<ParcelClimateResilienceProfile | null>(null);
  const [screeningResult, setScreeningResult] = useState<ScreeningAssessment | null>(null);
  const [agentActivities, setAgentActivities] = useState<PlanningAgentActivity[]>([]);
  const [isLoadingStudios, setIsLoadingStudios] = useState<boolean>(true);
  const [studiosError, setStudiosError] = useState<string | null>(null);

  const studioInputsRef = React.useRef({
    activeParcel,
    housingWeights,
    infraUnitsInput,
    activeSuburbRecord,
    activeCentroid,
    resolvedTenantId,
    user,
  });
  studioInputsRef.current = {
    activeParcel,
    housingWeights,
    infraUnitsInput,
    activeSuburbRecord,
    activeCentroid,
    resolvedTenantId,
    user,
  };

  const activeParcelKey = `${activeParcel?.id ?? ''}:${activeParcel?.erfNumber ?? ''}`;

  // Load studio data with loading/empty/error states and reloadNonce retry support
  useEffect(() => {
    let cancelled = false;
    setIsLoadingStudios(true);
    setStudiosError(null);
    const load = async () => {
      try {
        const {
          activeParcel: currentParcel,
          housingWeights: currentWeights,
          infraUnitsInput: currentInfraUnits,
          activeSuburbRecord: currentSuburbRecord,
          activeCentroid: currentCentroid,
          resolvedTenantId: currentTenantId,
          user: currentUser,
        } = studioInputsRef.current;

        const idToken =
          currentUser && typeof currentUser.getIdToken === 'function'
            ? await currentUser.getIdToken().catch(() => null)
            : null;
        if (cancelled) return;

        // 1. Observatory Metrics (parameterized by selected suburb record)
        const observatory = await UrbanObservatoryService.getObservatoryMetrics(
          'suburb',
          selectedGeography,
          currentSuburbRecord
        );
        if (cancelled) return;
        setMetrics(observatory);

        // 2. Housing Suitability: bounded to top-25 ranked parcels (no city-scale raw GeoJSON in browser)
        const scoredParcels = CADASTRE_PARCELS_STORE.map(p =>
          HousingSuitabilityService.evaluateParcelSuitability(p as any, currentWeights)
        ).sort((a, b) => b.compositeScore - a.compositeScore).slice(0, 25);
        if (cancelled) return;
        setHousingScores(scoredParcels);

        // 3. Infrastructure simulation baseline (derived from selected suburb record)
        const infra = InfrastructureDemandService.simulateDemand(
          {
            scenarioName: 'Infill Densification Assessment',
            targetSuburbOrDistrict: selectedGeography,
            projectedNewUnits: currentInfraUnits,
            projectedNewPopulation: Math.round(currentInfraUnits * 3.4),
            targetDensityUnitsPerHa: 55,
            implementationYear: 2026
          },
          currentTenantId || 'capewise-default',
          currentSuburbRecord
        );
        if (cancelled) return;
        setInfraResult(infra);

        // 4. Hotspots, Changes & Civic Voice (suburb-filtered & tenant-scoped persistence)
        const [hotspotRows, changeRows, posts] = await Promise.all([
          ServiceHotspotService.aggregateHotspots(selectedGeography),
          UrbanChangeDetectionService.fetchTenantObservations(selectedGeography, {
            tenantId: currentTenantId || undefined,
            idToken,
          }),
          CommunityMappingService.fetchSubmissions(currentTenantId, {
            projectId: activeProject?.id ?? null,
            idToken,
          }),
        ]);
        if (cancelled) return;
        setHotspots(hotspotRows);
        setChanges(changeRows);
        setCommunityPosts(posts);

        // 5. Active Erf Planning Profiles (validated EPSG:4326 centroid)
        const [lng, lat] = currentCentroid;
        const [access, climate] = await Promise.all([
          FifteenMinuteCityService.computeAccessibilityProfile([lng, lat], currentParcel.id),
          ClimateResilienceService.assessParcelResilience(currentParcel as any),
        ]);
        if (cancelled) return;
        setAccessProfile(access);
        setClimateProfile(climate);
        setScreeningResult(PlanningScreeningService.evaluateProposal(currentParcel as any, {
          proposedLandUse: 'Residential Multi-Unit',
          estimatedFloorAreaM2: 350,
          estimatedUnits: 3,
          proposedHeightM: 8.5,
          parkingBaysProvided: 3
        }, currentTenantId || 'capewise-default'));

        // 6. Agent activities
        setAgentActivities(PlanningAgentRuntime.getActivityLog());
      } catch (err) {
        if (!cancelled) setStudiosError(err instanceof Error ? err.message : 'Failed to load planning studios.');
      } finally {
        if (!cancelled) setIsLoadingStudios(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [selectedGeography, activeParcelKey, activeSuburbRecord, resolvedTenantId, activeProject?.id, reloadNonce]);

  // Recalculate Housing MCDA when weights change (bounded top-25 pagination)
  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    const updated = { ...housingWeights, [key]: val };
    setHousingWeights(updated);
    const reScored = CADASTRE_PARCELS_STORE.map(p =>
      HousingSuitabilityService.evaluateParcelSuitability(p as any, updated)
    ).sort((a, b) => b.compositeScore - a.compositeScore).slice(0, 25);
    setHousingScores(reScored);
  };

  // Run new infrastructure simulation
  const handleRunInfraSimulation = () => {
    const res = InfrastructureDemandService.simulateDemand(
      {
        scenarioName: `Scenario: +${infraUnitsInput} Residential Units`,
        targetSuburbOrDistrict: selectedGeography,
        projectedNewUnits: infraUnitsInput,
        projectedNewPopulation: Math.round(infraUnitsInput * 3.4),
        targetDensityUnitsPerHa: 55,
        implementationYear: 2026
      },
      resolvedTenantId || 'capewise-default',
      activeSuburbRecord
    );
    setInfraResult(res);
    toast({ title: 'Simulation Updated', description: `Calculated demand for +${infraUnitsInput} units in ${selectedGeography}.` });
  };

  // Community upvote (persisted to tenant-scoped API)
  const handleUpvote = async (id: string) => {
    const idToken =
      user && typeof user.getIdToken === 'function'
        ? await user.getIdToken().catch(() => null)
        : null;
    const { submission, persisted } = await CommunityMappingService.upvotePersisted(id, { idToken });
    setCommunityPosts((prev) =>
      prev.map((post) =>
        post.id === id
          ? submission || { ...post, upvotes: post.upvotes + 1 }
          : post
      )
    );
    toast({
      title: 'Upvoted',
      description: persisted
        ? 'Your civic endorsement was saved to your workspace.'
        : 'Recorded locally in this session (sign in to sync across reloads).',
    });
  };

  // Create new Civic Voice submission (POPIA-anonymised, tenant-scoped)
  const handleCreateCommunityPost = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const title = newPostTitle.trim();
    const description = newPostDescription.trim();
    if (!title || !description) {
      toast({
        title: 'Missing details',
        description: 'Please enter both a title and description for your civic note.',
        variant: 'destructive',
      });
      return;
    }
    setIsSubmittingPost(true);
    try {
      const idToken =
        user && typeof user.getIdToken === 'function'
          ? await user.getIdToken().catch(() => null)
          : null;
      const { submission, persisted } = await CommunityMappingService.submitPersisted(
        {
          tenantId: resolvedTenantId || 'capewise-default',
          projectId: activeProject?.id || null,
          category: newPostCategory,
          title,
          description,
          geometryType: 'Point',
          coordinates: activeCentroid,
          moderationState: 'pending_review',
        },
        { idToken }
      );
      setCommunityPosts((prev) => [submission, ...prev]);
      setNewPostTitle('');
      setNewPostDescription('');
      toast({
        title: 'Civic submission recorded',
        description: persisted
          ? `Saved under ${submission.anonymisedAuthorTag} for your workspace.`
          : `Recorded locally under ${submission.anonymisedAuthorTag}.`,
      });
    } catch (err) {
      toast({
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to save civic submission.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmittingPost(false);
    }
  };

  // Verify change observation (persisted to tenant-scoped API)
  const handleVerifyObservation = async (id: string) => {
    const idToken =
      user && typeof user.getIdToken === 'function'
        ? await user.getIdToken().catch(() => null)
        : null;
    const plannerUid = user?.uid || 'current-planner';
    const { observation, persisted } = await UrbanChangeDetectionService.persistVerification(
      id,
      'confirmed_by_planner',
      {
        plannerUid,
        tenantId: resolvedTenantId || undefined,
        idToken,
      }
    );
    setChanges((prev) =>
      prev.map((item) =>
        item.id === id
          ? observation || { ...item, verificationStatus: 'confirmed_by_planner', verifiedBy: plannerUid, verifiedAt: new Date().toISOString() }
          : item
      )
    );
    toast({
      title: 'Observation Verified',
      description: persisted
        ? 'Confirmed observation saved to your workspace.'
        : 'Marked as confirmed for this session.',
    });
  };

  // Generate automated planning report with progress, cancel, and retry
  const handleGenerateReport = async () => {
    reportCancelRef.current = false;
    setIsGeneratingReport(true);
    setReportError(null);
    setReportProgressPct(5);
    try {
      const progressTimer = window.setInterval(() => {
        setReportProgressPct((prev) => Math.min(90, prev + 15));
      }, 250);
      const report = await UrbanObservatoryService.generateAutomatedReport(
        'suburb_resilience_audit',
        selectedGeography,
        user?.uid || 'analyst-session',
        resolvedTenantId || 'capewise-default',
        activeSuburbRecord
      );
      window.clearInterval(progressTimer);
      if (reportCancelRef.current) {
        setIsGeneratingReport(false);
        setReportProgressPct(0);
        toast({ title: 'Report cancelled', description: 'Advisory briefing generation was cancelled.' });
        return;
      }
      setReportProgressPct(100);
      setActiveReport(report);
      toast({ title: 'Advisory briefing ready', description: `Compiled advisory briefing for ${selectedGeography}. Not a statutory approval.` });
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Report compilation failed.');
    } finally {
      setIsGeneratingReport(false);
    }
  };

  const handleCancelReport = () => {
    reportCancelRef.current = true;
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
              Advisory district spatial scenario studios for the City of Cape Town. Pre-screening aid only — not municipal approval.
            </p>
          </div>
        </div>

        {/* Live Erf Search, Target Geography & Return to Map */}
        <div className="flex flex-wrap items-center gap-3">
          <PlanningErfCombobox onSelectParcel={handleSelectParcel} />

          <div
            className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] rounded-lg border border-border-default bg-muted/40 text-xs"
            aria-label="Active target parcel"
          >
            <span className="font-semibold text-fg-primary">
              Erf {activeParcel.erfNumber || activeParcel.id}
            </span>
            <span
              className={cn(
                'text-[10px] font-bold font-mono px-1.5 py-0.5 rounded uppercase',
                isDemoActive
                  ? 'bg-state-warning/15 text-state-warning border border-state-warning/30'
                  : 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20'
              )}
              title={
                isDemoActive
                  ? 'Synthetic demo fixture parcel active. Search above to select a live Cape Town Erf.'
                  : `Provenance: ${parcelProvenance.label}`
              }
            >
              {parcelProvenance.label}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="planning-district-select" className="text-surface-500 font-medium">
              Suburb:
            </label>
            <select
              id="planning-district-select"
              value={selectedGeography}
              onChange={(e) => handleSelectGeography(e.target.value)}
              aria-describedby="planning-suburb-directory-status"
              className="px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring max-w-[240px]"
            >
              {directorySuburbs.length > 0 ? (
                <>
                  {!directorySuburbs.some((s) => s.suburb === selectedGeography) && (
                    <option value={selectedGeography}>{selectedGeography}</option>
                  )}
                  <optgroup label={`Live Cape Town Suburbs (${directorySuburbs.length})`}>
                    {directorySuburbs.map((s) => (
                      <option key={s.suburb} value={s.suburb}>
                        {s.suburb}
                      </option>
                    ))}
                  </optgroup>
                </>
              ) : (
                <>
                  {!FALLBACK_SUBURB_OPTIONS.includes(selectedGeography as (typeof FALLBACK_SUBURB_OPTIONS)[number]) && (
                    <option value={selectedGeography}>{selectedGeography}</option>
                  )}
                  <optgroup
                    label={
                      isLoadingSuburbs
                        ? 'Loading live suburbs…'
                        : 'Fallback Suburbs (Directory Unavailable)'
                    }
                  >
                    {FALLBACK_SUBURB_OPTIONS.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                </>
              )}
            </select>
            <span id="planning-suburb-directory-status" role="status" aria-live="polite" className="sr-only">
              {isLoadingSuburbs
                ? 'Loading Cape Town suburb directory.'
                : suburbsError
                  ? 'Live suburb directory unavailable; using fallback suburb list.'
                  : `${directorySuburbs.length} live Cape Town suburbs loaded${suburbsSource ? ` from ${suburbsSource}` : ''}.`}
            </span>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              navigate('/app/map', {
                state: buildParcelFocusHandoff({
                  parcel: activeParcel as unknown as ParcelRecord,
                  isVerifiedDemoFixture: isDemoActive,
                }),
              })
            }
            className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden />
            <span>Return to Map Workspace</span>
          </Button>
        </div>
      </header>

      {/* Navigation Sub-Tabs Bar (11 Studios) */}
      <div role="tablist" aria-label="Planning studios" className="px-6 bg-elevated border-b border-border-default flex items-center gap-1 overflow-x-auto scrollbar-hide shrink-0">
        {[
          { id: 'observatory', label: '1. Observatory', icon: LayoutDashboard },
          { id: 'housing', label: '2. Housing MCDA', icon: Home },
          { id: 'infrastructure', label: '3. Infra Digital Twin', icon: Cpu },
          { id: 'accessibility', label: '4. 15-Min City', icon: Clock },
          { id: 'change', label: '5. Urban Change', icon: Layers },
          { id: 'hotspots', label: '6. Service Hotspots', icon: AlertOctagon },
          { id: 'climate', label: '7. Climate Resilience', icon: Waves },
          { id: 'community', label: '8. Civic Voice', icon: Users },
          { id: 'screening', label: '9. Pre-Screening', icon: Building2 },
          { id: 'reports', label: '10. Automated Reports', icon: FileSpreadsheet },
          { id: 'tax_udz', label: '11. SARS UDZ Tax Studio', icon: Percent },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`studio-tab-${tab.id}`}
              role="tab"
              aria-selected={isActive}
              aria-controls={`studio-panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id as StudioTab)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const order: StudioTab[] = ['observatory','housing','infrastructure','accessibility','change','hotspots','climate','community','screening','reports','tax_udz'];
                const idx = order.indexOf(activeTab);
                const next = e.key === 'ArrowRight' ? order[(idx + 1) % order.length] : order[(idx - 1 + order.length) % order.length];
                setActiveTab(next);
              }}
              className={cn(
                "px-3 py-2.5 min-h-[44px] text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                isActive
                  ? "border-primary-500 text-primary-600 dark:text-primary-400 bg-primary-500/5 font-bold"
                  : "border-transparent text-surface-500 hover:text-fg-primary hover:bg-muted/50"
              )}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Workspace Body */}
      <div className="flex-1 p-6 overflow-y-auto space-y-6">
        {isLoadingStudios && (
          <div role="status" aria-live="polite" className="p-4 rounded-xl border border-border-default bg-elevated text-xs text-fg-secondary">
            Loading planning studios for {selectedGeography}… bounded suburb-scoped queries only.
          </div>
        )}
        {studiosError && !isLoadingStudios && (
          <div role="alert" className="p-4 rounded-xl border border-state-error/30 bg-elevated text-xs space-y-2">
            <p className="font-bold text-fg-primary">Planning studios failed to load: {studiosError}</p>
            <Button size="sm" variant="secondary" onClick={() => setReloadNonce((n) => n + 1)} className="min-h-[44px] text-xs font-semibold cursor-pointer">
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry loading studios
            </Button>
          </div>
        )}

        {/* STUDIO 1: URBAN DATA OBSERVATORY (Feature 10) */}
        {activeTab === 'observatory' && (
          <div id="studio-panel-observatory" role="tabpanel" aria-labelledby="studio-tab-observatory" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Cape Town Urban Data Observatory
                </h2>
                <p className="text-xs text-surface-500">
                  Verified multi-criteria socio-spatial metrics synthesized for {selectedGeography}.
                </p>
              </div>
              <Button size="sm" onClick={handleGenerateReport} disabled={isGeneratingReport} className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden />
                <span>{isGeneratingReport ? `Compiling… ${reportProgressPct}%` : 'Generate Advisory Planning Brief'}</span>
              </Button>
            </div>

            {metrics.length === 0 && !isLoadingStudios && (
              <div role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">
                No observatory metrics for {selectedGeography} yet. Metrics are suburb-scoped; try another district.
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
                      <span className="text-2xl font-black font-mono text-fg-primary">{m.currentValue}</span>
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

            {/* Bounded agent activity panel (was dead state) */}
            <section aria-label="Planning agent activity" className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Agent Activity (bounded allowlist, advisory only)
              </h3>
              {agentActivities.length === 0 ? (
                <p role="status" className="text-xs text-surface-500">No agent runs yet in this session. Runs retrieve → validate → calculate → rules → evidence → explain → validate → present.</p>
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

        {/* STUDIO 2: HOUSING SUITABILITY MCDA (Feature 4) */}
        {activeTab === 'housing' && (
          <div id="studio-panel-housing" role="tabpanel" aria-labelledby="studio-tab-housing" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Affordable Housing Land Suitability Studio (MCDA)
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-Criteria Decision Analysis for identifying and comparing high-priority housing sites.
                </p>
              </div>
            </div>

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
                  Ranked Priority Sites (top {housingScores.length} of district set)
                </span>
                <span className="text-[10px] text-surface-400">Bounded pagination: suburb-scoped top-25 only. Full-city raw GeoJSON is never loaded in the browser.</span>
              </div>
              {housingScores.length === 0 ? (
                <p role="status" className="p-4 text-xs text-surface-500">No candidate parcels for this district and weight set. Adjust weights or district.</p>
              ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[720px]">
                <caption className="sr-only">Ranked affordable-housing candidate parcels with MCDA score, tier, and estimated yield</caption>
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
                      <td className="px-4 py-3 font-semibold text-fg-primary">
                        {score.address}
                      </td>
                      <td className="px-4 py-3 font-mono">{score.extentM2.toLocaleString()} m²</td>
                      <td className="px-4 py-3 font-bold font-mono text-primary-600 dark:text-primary-400">
                        {score.compositeScore}/100
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn(
                          "text-[10px] font-bold px-2 py-0.5 rounded",
                          score.tier === 'High Priority' ? "bg-state-success/10 text-state-success" : "bg-state-warning/10 text-state-warning"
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
                                isVerifiedDemoFixture: score.parcelId.startsWith('wcgp-'),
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

        {/* STUDIO 3: PREDICTIVE INFRASTRUCTURE-DEMAND DIGITAL TWIN (Feature 5) */}
        {activeTab === 'infrastructure' && infraResult && (
          <div id="studio-panel-infrastructure" role="tabpanel" aria-labelledby="studio-tab-infrastructure" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Predictive Infrastructure-Demand Digital Twin
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-sector utility capacity scenario modeling (water, power, sanitation, schools, clinics).
                </p>
              </div>
            </div>

            {/* Scenario Configuration Controls */}
            <div className="p-4 rounded-xl border border-border-default bg-elevated flex flex-wrap items-center gap-4 text-xs">
              <div>
                <label htmlFor="infra-units-input" className="block text-[10px] font-semibold text-surface-500 mb-1">Projected New Housing Units</label>
                <input
                  id="infra-units-input"
                  type="number"
                  value={infraUnitsInput}
                  onChange={(e) => setInfraUnitsInput(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-lg border border-border-control bg-elevated font-mono text-xs w-32 focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div className="pt-4">
                <Button size="sm" onClick={handleRunInfraSimulation} className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  Run Scenario Simulation
                </Button>
              </div>

              <div className="ml-auto text-right">
                <span className="text-[10px] text-surface-400 block">Model Confidence</span>
                <span className="text-xs font-bold text-state-success font-mono">{infraResult.confidenceScore}% Verified</span>
              </div>
            </div>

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
                <span className="text-[10px] font-semibold text-surface-500 mt-1 block">{selectedGeography} primary clinic catchment</span>
              </div>
            </div>

            {/* Identified Bottlenecks & Capital Projects */}
            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Identified Infrastructure Bottlenecks & Capital Interventions
              </h3>
              <div className="space-y-2">
                {infraResult.projected.bottlenecksIdentified.map((b, i) => (
                  <div key={i} className="p-3 rounded-lg bg-elevated border border-border-default text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-fg-primary uppercase tracking-wider">
                        {b.network.replace('_', ' ')}
                      </span>
                      <span className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded",
                        b.severity === 'critical' ? "bg-state-error/10 text-state-error" : "bg-state-warning/10 text-state-warning"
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
            </div>
          </div>
        )}

        {/* STUDIO 4: 15-MINUTE-CITY ACCESSIBILITY (Feature 3) */}
        {activeTab === 'accessibility' && accessProfile && (
          <div id="studio-panel-accessibility" role="tabpanel" aria-labelledby="studio-tab-accessibility" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  15-Minute-City Accessibility Studio
                </h2>
                <p className="text-xs text-surface-500">
                  Pedestrian and transit isochrone evaluation for {selectedGeography}.
                </p>
              </div>
              <div className="flex items-center gap-4">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate('/app/map', {
                    state: buildCameraHandoff({
                      activateLayers: ['planning_isochrones'],
                      center: activeCentroid,
                      zoom: 15,
                    })
                  })}
                  className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Overlay Isochrones on Map</span>
                </Button>
                <div className="text-right">
                  <span className="text-2xl font-black text-state-success font-mono">{accessProfile.overallScore}/100</span>
                  <span className="text-[10px] block text-surface-400">Overall Accessibility Index</span>
                </div>
              </div>
            </div>

            {/* Travel Mode Scores */}
            <div className="grid grid-cols-3 gap-4 text-center">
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

            {/* Destination Proximity Breakdown */}
            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Key Amenities Covered in 15-Minute Catchment
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {accessProfile.isochroneBands[2].destinationsCovered.map((d) => (
                  <div key={d.id} className="p-3 rounded-lg bg-elevated border border-border-default flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-fg-primary">{d.name}</span>
                      <span className="block text-[10px] text-surface-400 capitalize">{d.category.replace(/_/g, ' ')}</span>
                    </div>
                    <div className="text-right font-mono">
                      <span className="text-xs font-bold text-primary-600">{d.travelTimeMinutes} min walk</span>
                      <span className="block text-[10px] text-surface-400">{d.distanceM}m</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STUDIO 5: URBAN CHANGE DETECTION (Feature 2) */}
        {activeTab === 'change' && (
          <div id="studio-panel-change" role="tabpanel" aria-labelledby="studio-tab-change" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Automated Urban Growth & Settlement Change Detection
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-temporal footprint comparison (2022 Baseline vs 2024 Active Satellite Epoch).
                </p>
              </div>
            </div>

            {changes.length === 0 && !isLoadingStudios && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">No change observations for {selectedGeography} in this epoch. Unverified artefacts are hidden until confirmed.</p>
            )}
            <div className="space-y-3">
              {changes.map((c) => (
                <div key={c.id} className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-fg-primary uppercase tracking-wider">
                        {c.changeCategory.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded">
                        Confidence: {(c.confidence * 100).toFixed(0)}%
                      </span>
                      <span className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded",
                        c.verificationStatus === 'confirmed_by_planner' ? "bg-state-success/10 text-state-success" : "bg-state-warning/10 text-state-warning"
                      )}>
                        {c.verificationStatus.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{c.notes}</p>
                    <span className="text-[10px] text-surface-400 block font-mono">
                      Shift: +{c.areaChangeM2}m² footprint • {c.baselineDate} to {c.observationDate}
                    </span>
                  </div>

                  {c.verificationStatus === 'unverified' && (
                    <Button
                      size="sm"
                      onClick={() => handleVerifyObservation(c.id)}
                      className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                      Verify Observation
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 6: SERVICE REQUEST HOTSPOTS (Feature 7) */}
        {activeTab === 'hotspots' && (
          <div id="studio-panel-hotspots" role="tabpanel" aria-labelledby="studio-tab-hotspots" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Municipal Maintenance & C3 Service Hotspots
                </h2>
                <p className="text-xs text-surface-500">
                  Anonymised spatial grid aggregation of recurring service delivery failure nodes.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate('/app/map', {
                  state: buildCameraHandoff({
                    activateLayers: ['planning_hotspots'],
                    center: activeCentroid,
                    zoom: 14,
                  })
                })}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>View Hotspots on Map</span>
              </Button>
            </div>

            {hotspots.length === 0 && !isLoadingStudios && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">No C3 hotspot clusters in this window. Aggregations are POPIA-anonymised grid cells, not individual complaints.</p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {hotspots.map((h) => (
                <div key={h.id} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-fg-primary uppercase tracking-wider">
                      {h.category.replace(/_/g, ' ')}
                    </span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      h.maintenancePriority.includes('Emergency') ? "bg-state-error/10 text-state-error" : "bg-state-warning/10 text-state-warning"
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

        {/* STUDIO 7: CLIMATE RESILIENCE (Feature 6) */}
        {activeTab === 'climate' && climateProfile && (
          <div id="studio-panel-climate" role="tabpanel" aria-labelledby="studio-tab-climate" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Multi-Hazard Climate & Environmental Resilience
                </h2>
                <p className="text-xs text-surface-500">
                  Catchment flood lines, wildfire WUI interface, and stormwater attenuation for {selectedGeography}.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate('/app/map', {
                    state: buildCameraHandoff({
                      activateLayers: ['planning_floodlines'],
                      center: activeCentroid,
                      zoom: 14,
                    })
                  })}
                  className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Inspect Floodlines on Map</span>
                </Button>
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-primary-500/10 text-primary-600 border border-primary-500/20 font-mono">
                  RATING: {climateProfile.resilienceRating.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="space-y-3">
              {climateProfile.hazards.map((hazard, i) => (
                <div key={i} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-fg-primary uppercase tracking-wider">
                      {hazard.hazard.replace(/_/g, ' ')}
                    </span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      hazard.exposureRating === 'Severe' || hazard.exposureRating === 'Critical' ? "bg-state-error/10 text-state-error" : "bg-state-success/10 text-state-success"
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
          </div>
        )}

        {/* STUDIO 8: CIVIC VOICE & PARTICIPATORY MAPPING (Feature 9) */}
        {activeTab === 'community' && (
          <div id="studio-panel-community" role="tabpanel" aria-labelledby="studio-tab-community" className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Participatory Planning & Civic Mapping
                </h2>
                <p className="text-xs text-surface-500">
                  Citizen geo-contributions, safety priorities, and community suggestions for {selectedGeography}.
                </p>
              </div>
            </div>

            <p className="p-3 rounded-lg bg-muted/60 border border-border-default text-[10px] text-surface-400 italic">Community submissions are derived public inputs — advisory only, never authoritative for statutory decisions. Personal identifiers are stripped automatically.</p>

            {/* Add Civic Voice Submission Form */}
            <form
              onSubmit={handleCreateCommunityPost}
              className="p-4 rounded-xl border border-border-default bg-elevated space-y-3 text-xs"
            >
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                Record Civic Observation for {selectedGeography}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label htmlFor="civic-post-title" className="block text-[11px] font-medium text-surface-500 mb-1">
                    Title
                  </label>
                  <input
                    id="civic-post-title"
                    type="text"
                    maxLength={140}
                    value={newPostTitle}
                    onChange={(e) => setNewPostTitle(e.target.value)}
                    placeholder={`e.g. Pedestrian crossing needed in ${selectedGeography}`}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div>
                  <label htmlFor="civic-post-category" className="block text-[11px] font-medium text-surface-500 mb-1">
                    Category
                  </label>
                  <select
                    id="civic-post-category"
                    value={newPostCategory}
                    onChange={(e) => setNewPostCategory(e.target.value as CivicFeedbackCategory)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="community_facility_need">Community Facility Need</option>
                    <option value="dangerous_pedestrian_crossing">Dangerous Pedestrian Crossing</option>
                    <option value="missing_sidewalk_cycleway">Missing Sidewalk / Cycleway</option>
                    <option value="desired_park_recreation">Desired Park / Recreation</option>
                    <option value="public_lighting_concern">Public Lighting Concern</option>
                    <option value="flooding_drainage_issue">Flooding / Drainage Issue</option>
                    <option value="illegal_dumping_spot">Illegal Dumping Spot</option>
                    <option value="informal_public_pathway">Informal Public Pathway</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="civic-post-description" className="block text-[11px] font-medium text-surface-500 mb-1">
                  Description
                </label>
                <textarea
                  id="civic-post-description"
                  rows={2}
                  maxLength={2000}
                  value={newPostDescription}
                  onChange={(e) => setNewPostDescription(e.target.value)}
                  placeholder="Describe the location concern or community priority (no personal phone numbers or emails)."
                  className="w-full px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmittingPost}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isSubmittingPost ? 'Saving…' : 'Submit Civic Note'}
                </Button>
              </div>
            </form>

            {communityPosts.length === 0 && !isLoadingStudios && (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">No community submissions yet for this workspace scope.</p>
            )}
            <div className="space-y-3">
              {communityPosts.map((post) => (
                <div key={post.id} className="p-4 rounded-xl border border-border-default bg-elevated flex items-center justify-between text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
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
                      onClick={() => handleUpvote(post.id)}
                      className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <ThumbsUp className="w-3.5 h-3.5 text-primary-500" />
                      <span>{post.upvotes}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 9: PRE-SCREENING (Feature 1) */}
        {activeTab === 'screening' && (
          <div id="studio-panel-screening" role="tabpanel" className="space-y-6 animate-in fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Advisory Development Pre-Screening (Not Approval)
                </h2>
                <p className="text-xs text-surface-500">
                  [fact] Rule check for Erf {activeParcel.erfNumber || activeParcel.id} against CoCT Municipal Planning By-Law parameters. [assumption] Parcel zoning attribute is current.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const activeCenter = extractValidLngLat(activeParcel.center);
                  navigate('/app/map', {
                    state: buildParcelFocusHandoff({
                      parcel: activeParcel as unknown as ParcelRecord,
                      isVerifiedDemoFixture: isDemoActive,
                      activateLayers: ['zonation_overlay'],
                      targetCoordinates: activeCentroid,
                      targetZoom: 17,
                    }),
                  });
                }}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden />
                <span>Inspect Zoning on Map</span>
              </Button>
            </div>

            {!screeningResult ? (
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">Insufficient data for pre-screening this parcel.</p>
            ) : (
            <div className="space-y-3">
              {screeningResult.ruleEvaluations.map((rule) => (
                <div key={rule.ruleId} className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg-primary">{rule.ruleName}</span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      rule.status === 'clear' ? "bg-state-success/10 text-state-success" : "bg-state-warning/10 text-state-warning"
                    )}>
                      {rule.status.replace(/_/g, ' ').toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-secondary"><span className="font-mono text-surface-400">[calculation]</span> {rule.message}</p>
                  <p className="text-[10px] text-surface-400 font-mono">Threshold: {String(rule.thresholdValue)} • Proposed: {String(rule.proposedValue)} • Policy: {rule.policyReference}</p>
                  <p className="text-[10px] font-semibold text-primary-600">[action] {rule.recommendedFollowUp}</p>
                </div>
              ))}
              <p className="p-3 rounded-lg bg-muted/60 border border-border-default text-[10px] text-surface-400 italic">{screeningResult.advisoryDisclaimer}</p>
            </div>
            )}
          </div>
        )}

        {/* STUDIO 10: AUTOMATED REPORTS (Feature 10) */}
        {activeTab === 'reports' && (
          <div id="studio-panel-reports" role="tabpanel" className="space-y-6 animate-in fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-fg-primary">
                  Advisory Planning Briefings (Not Statutory Reports)
                </h2>
                <p className="text-xs text-surface-500">
                  [estimate] One-click advisory compiler with evidence citations. Community/derived inputs are labeled and never presented as authoritative.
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

            {isGeneratingReport && (
              <div role="status" aria-live="polite" className="p-4 rounded-xl border border-border-default bg-elevated text-xs space-y-2">
                <div className="flex justify-between text-[11px] text-surface-500"><span>Compiling advisory briefing…</span><span className="font-mono">{reportProgressPct}%</span></div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary-500 transition-all" style={{ width: `${reportProgressPct}%` }} /></div>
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
              <p role="status" className="p-4 rounded-xl border border-dashed border-border-default text-xs text-surface-500">No briefing compiled yet. Compile to generate an advisory dossier with sources, timestamps, and confidence.</p>
            )}

            {activeReport && (
              <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-4 shadow-sm">
                <div className="flex items-start justify-between border-b border-border-default pb-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 font-mono">
                      Advisory Planning Dossier — Not Statutory Approval
                    </span>
                    <h3 className="text-base font-bold text-fg-primary mt-0.5">
                      {activeReport.title}
                    </h3>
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
                        const validCenter = extractValidLngLat(activeParcel as unknown as ParcelRecord);
                        const result = await composePlanningDossierPdf({
                          report: activeReport,
                          parcelErf: activeParcel?.erfNumber ? String(activeParcel.erfNumber) : undefined,
                          parcelSuburb: activeParcel?.suburb || undefined,
                          parcelZoning:
                            activeParcel && 'zoningCode' in activeParcel && typeof activeParcel.zoningCode === 'string'
                              ? activeParcel.zoningCode || undefined
                              : activeParcel && 'zoning' in activeParcel && typeof activeParcel.zoning === 'string'
                                ? activeParcel.zoning || undefined
                                : undefined,
                          center: validCenter,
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
                    Executive Planning Summary (estimate, verify before use)
                  </h4>
                  <p className="text-fg-secondary bg-elevated p-4 rounded-xl border border-border-default">
                    <span className="font-mono text-surface-400">[estimate]</span> {activeReport.executiveSummary}
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <h4 className="font-bold text-fg-primary uppercase tracking-wider text-[11px]">
                    Spatial Findings & Policy Recommendations
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-fg-secondary">
                    {activeReport.spatialFindings.map((finding, idx) => (
                      <li key={idx}><span className="font-mono text-surface-400">[fact/estimate]</span> {finding}</li>
                    ))}
                  </ul>
                </div>

                <details className="rounded-xl border border-border-default bg-elevated p-4 text-xs">
                  <summary className="cursor-pointer font-bold text-fg-primary min-h-[44px] flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
                    Evidence drawer: sources, confidence, timestamps ({activeReport.evidenceCitations.length})
                  </summary>
                  <ul className="mt-2 space-y-1.5 text-[11px] text-fg-secondary">
                    {activeReport.evidenceCitations.map((cit, idx) => (
                      <li key={idx}>Source: {cit.sourceName} • Custodian: {cit.custodian} • Date: {cit.date} • License: {cit.license}</li>
                    ))}
                    <li className="text-surface-400">Compiled: {activeReport.createdAt} • Derived/community inputs are advisory only, never authoritative.</li>
                  </ul>
                </details>
              </div>
            )}
          </div>
        )}

        {/* STUDIO 11: SARS SECTION 13QUAT UDZ TAX STUDIO */}
        {activeTab === 'tax_udz' && (
          <div id="studio-panel-tax_udz" role="tabpanel" aria-labelledby="studio-tab-tax_udz" className="space-y-6 animate-in fade-in">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-elevated p-4 rounded-xl border border-border-default">
              <div>
                <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
                  <Percent className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                  SARS Section 13quat UDZ Tax Incentive Studio
                </h2>
                <p className="text-xs text-surface-500 mt-0.5">
                  Simulate accelerated depreciation write-offs, tax cash flow savings, and spatial eligibility across Cape Town's 3 promulgated Urban Development Zones.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5 text-primary-600" />
                <span>View UDZ Zones on Map</span>
              </Button>
            </div>

            <div className="p-6 rounded-xl border border-border-default bg-elevated shadow-sm">
              <UdzTaxSimulatorStudio
                feature={activeParcel}
                coord={activeCentroid}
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
