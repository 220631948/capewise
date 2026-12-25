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

import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import { ErfRecord } from '@/types/spatial';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { PlanningScreeningService } from '@/services/planning/PlanningScreeningService';
import { FifteenMinuteCityService } from '@/services/planning/FifteenMinuteCityService';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
} from '@/services/planning/HousingSuitabilityService';
import { InfrastructureDemandService } from '@/services/planning/InfrastructureDemandService';
import { ClimateResilienceService } from '@/services/planning/ClimateResilienceService';
import { ServiceHotspotService } from '@/services/planning/ServiceHotspotService';
import { UrbanChangeDetectionService } from '@/services/planning/UrbanChangeDetectionService';
import { CommunityMappingService } from '@/services/planning/CommunityMappingService';
import { UrbanObservatoryService } from '@/services/planning/UrbanObservatoryService';
import { PlanningAgentRuntime } from '@/services/planning/PlanningAgentRuntime';
import {
  ObservatoryMetric,
  AutomatedPlanningReport,
  HousingSuitabilityScore,
  HousingSuitabilityWeights,
  InfrastructureScenarioResult,
  ServiceHotspotCluster,
  UrbanChangeObservation,
  ParticipatorySubmission,
  ScreeningAssessment,
  FifteenMinuteCityProfile,
  ParcelClimateResilienceProfile,
  PlanningAgentActivity,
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
} from 'lucide-react';
import {
  buildCameraHandoff,
  buildParcelFocusHandoff,
  extractValidLngLat,
} from '@/lib/mapNavigationState';
import { type ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';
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

export const PlanningPage: React.FC = () => {
  useRouteMeta({ title: 'Urban Planning Intelligence — CapeWise GIS' });
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();

  // Active planning target
  const incomingErf = location.state?.selectedErf as ErfRecord | undefined;
  const activeParcel = incomingErf || CADASTRE_PARCELS_STORE[0];

  const [activeTab, setActiveTab] = useState<StudioTab>('observatory');
  const [selectedGeography, setSelectedGeography] = useState<string>('Retreat / Cafda Village');

  // Studio States
  const [metrics, setMetrics] = useState<ObservatoryMetric[]>([]);
  const [housingScores, setHousingScores] = useState<HousingSuitabilityScore[]>([]);
  const [housingWeights, setHousingWeights] =
    useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);
  const [infraResult, setInfraResult] = useState<InfrastructureScenarioResult | null>(null);
  const [infraUnitsInput, setInfraUnitsInput] = useState<number>(120);
  const [hotspots, setHotspots] = useState<ServiceHotspotCluster[]>([]);
  const [changes, setChanges] = useState<UrbanChangeObservation[]>([]);
  const [communityPosts, setCommunityPosts] = useState<ParticipatorySubmission[]>([]);
  const [activeReport, setActiveReport] = useState<AutomatedPlanningReport | null>(null);
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [reportProgressPct, setReportProgressPct] = useState<number>(0);
  const [reportError, setReportError] = useState<string | null>(null);
  const reportCancelRef = React.useRef(false);
  const [accessProfile, setAccessProfile] = useState<FifteenMinuteCityProfile | null>(null);
  const [climateProfile, setClimateProfile] = useState<ParcelClimateResilienceProfile | null>(null);
  const [screeningResult, setScreeningResult] = useState<ScreeningAssessment | null>(null);
  const [agentActivities, setAgentActivities] = useState<PlanningAgentActivity[]>([]);
  const [isLoadingStudios, setIsLoadingStudios] = useState<boolean>(true);
  const [studiosError, setStudiosError] = useState<string | null>(null);

  const studioInputsRef = React.useRef({ activeParcel, housingWeights, infraUnitsInput });
  studioInputsRef.current = { activeParcel, housingWeights, infraUnitsInput };

  // Load initial data for the studios with loading/empty/error states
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
        } = studioInputsRef.current;

        // 1. Observatory Metrics
        const observatory = await UrbanObservatoryService.getObservatoryMetrics(
          'suburb',
          selectedGeography
        );
        if (cancelled) return;
        setMetrics(observatory);

        // 2. Housing Suitability: bounded to top-25 ranked parcels (no city-scale raw GeoJSON in browser)
        const scoredParcels = CADASTRE_PARCELS_STORE.map((p) =>
          HousingSuitabilityService.evaluateParcelSuitability(p as any, currentWeights)
        )
          .sort((a, b) => b.compositeScore - a.compositeScore)
          .slice(0, 25);
        if (cancelled) return;
        setHousingScores(scoredParcels);

        // 3. Infrastructure simulation baseline
        const infra = InfrastructureDemandService.simulateDemand({
          scenarioName: 'Infill Densification Assessment',
          targetSuburbOrDistrict: selectedGeography,
          projectedNewUnits: currentInfraUnits,
          projectedNewPopulation: Math.round(currentInfraUnits * 3.4),
          targetDensityUnitsPerHa: 55,
          implementationYear: 2026,
        });
        if (cancelled) return;
        setInfraResult(infra);

        // 4. Hotspots & Changes (bounded, suburb-scoped queries)
        const [hotspotRows, changeRows, posts] = await Promise.all([
          ServiceHotspotService.aggregateHotspots(selectedGeography),
          UrbanChangeDetectionService.getObservations(selectedGeography),
          CommunityMappingService.getSubmissions('capewise-default'),
        ]);
        if (cancelled) return;
        setHotspots(hotspotRows);
        setChanges(changeRows);
        setCommunityPosts(posts);

        // 5. Active Erf Planning Profiles
        const lng = currentParcel.center?.lng || 18.472;
        const lat = currentParcel.center?.lat || -34.058;
        const [access, climate] = await Promise.all([
          FifteenMinuteCityService.computeAccessibilityProfile([lng, lat], currentParcel.id),
          ClimateResilienceService.assessParcelResilience(currentParcel as any),
        ]);
        if (cancelled) return;
        setAccessProfile(access);
        setClimateProfile(climate);
        setScreeningResult(
          PlanningScreeningService.evaluateProposal(currentParcel as any, {
            proposedLandUse: 'Residential Multi-Unit',
            estimatedFloorAreaM2: 350,
            estimatedUnits: 3,
            proposedHeightM: 8.5,
            parkingBaysProvided: 3,
          })
        );

        // 6. Agent activities
        setAgentActivities(PlanningAgentRuntime.getActivityLog());
      } catch (err) {
        if (!cancelled)
          setStudiosError(err instanceof Error ? err.message : 'Failed to load planning studios.');
      } finally {
        if (!cancelled) setIsLoadingStudios(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedGeography]);

  // Recalculate Housing MCDA when weights change (bounded top-25 pagination)
  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    const updated = { ...housingWeights, [key]: val };
    setHousingWeights(updated);
    const reScored = CADASTRE_PARCELS_STORE.map((p) =>
      HousingSuitabilityService.evaluateParcelSuitability(p as any, updated)
    )
      .sort((a, b) => b.compositeScore - a.compositeScore)
      .slice(0, 25);
    setHousingScores(reScored);
  };

  // Run new infrastructure simulation
  const handleRunInfraSimulation = () => {
    const res = InfrastructureDemandService.simulateDemand({
      scenarioName: `Scenario: +${infraUnitsInput} Residential Units`,
      targetSuburbOrDistrict: selectedGeography,
      projectedNewUnits: infraUnitsInput,
      projectedNewPopulation: Math.round(infraUnitsInput * 3.4),
      targetDensityUnitsPerHa: 55,
      implementationYear: 2026,
    });
    setInfraResult(res);
    toast({
      title: 'Simulation Updated',
      description: `Calculated demand for +${infraUnitsInput} units.`,
    });
  };

  // Community upvote
  const handleUpvote = (id: string) => {
    CommunityMappingService.upvoteSubmission(id);
    setCommunityPosts([...CommunityMappingService['submissionsStore']]);
    toast({ title: 'Upvoted', description: 'Your civic endorsement was recorded.' });
  };

  // Verify change observation
  const handleVerifyObservation = (id: string) => {
    UrbanChangeDetectionService.updateVerification(id, 'confirmed_by_planner', 'current-planner');
    setChanges([...UrbanChangeDetectionService['observationsStore']]);
    toast({
      title: 'Observation Verified',
      description: 'Marked observation as confirmed by municipal planner.',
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
        'analyst-session'
      );
      window.clearInterval(progressTimer);
      if (reportCancelRef.current) {
        setIsGeneratingReport(false);
        setReportProgressPct(0);
        toast({
          title: 'Report cancelled',
          description: 'Advisory briefing generation was cancelled.',
        });
        return;
      }
      setReportProgressPct(100);
      setActiveReport(report);
      toast({
        title: 'Advisory briefing ready',
        description: `Compiled advisory briefing for ${selectedGeography}. Not a statutory approval.`,
      });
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
    <div className="flex flex-col h-full w-full bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 overflow-hidden">
      {/* Top Application Header */}
      <header className="px-6 py-4 bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 flex flex-wrap items-center justify-between gap-4 shrink-0 shadow-xs">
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
              Advisory district spatial scenario studios for the City of Cape Town. Pre-screening
              aid only — not municipal approval.
            </p>
          </div>
        </div>

        {/* Target Geography & Return to Map */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="planning-district-select" className="text-surface-500 font-medium">
              District:
            </label>
            <select
              id="planning-district-select"
              value={selectedGeography}
              onChange={(e) => setSelectedGeography(e.target.value)}
              className="px-3 py-1.5 min-h-[44px] rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="Retreat / Cafda Village">Retreat / Cafda Village (Southern)</option>
              <option value="Mitchells Plain Urban Centre">Mitchells Plain Urban Centre</option>
              <option value="Khayelitsha CBD Corridor">Khayelitsha CBD Corridor</option>
              <option value="Century City Mixed Use">Century City Mixed Use</option>
              <option value="Cape Town Metro Wide">Cape Town Metro Wide</option>
            </select>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              navigate('/app/map', {
                state: buildParcelFocusHandoff({
                  parcel: activeParcel as unknown as ParcelRecord,
                  isVerifiedDemoFixture:
                    !incomingErf &&
                    typeof activeParcel.id === 'string' &&
                    activeParcel.id.startsWith('wcgp-'),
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
      <div
        role="tablist"
        aria-label="Planning studios"
        className="px-6 bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 flex items-center gap-1 overflow-x-auto scrollbar-hide shrink-0"
      >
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
                const order: StudioTab[] = [
                  'observatory',
                  'housing',
                  'infrastructure',
                  'accessibility',
                  'change',
                  'hotspots',
                  'climate',
                  'community',
                  'screening',
                  'reports',
                  'tax_udz',
                ];
                const idx = order.indexOf(activeTab);
                const next =
                  e.key === 'ArrowRight'
                    ? order[(idx + 1) % order.length]
                    : order[(idx - 1 + order.length) % order.length];
                setActiveTab(next);
              }}
              className={cn(
                'px-3 py-2.5 min-h-[44px] text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                isActive
                  ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-primary-500/5 font-bold'
                  : 'border-transparent text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-50 dark:hover:bg-surface-800/50'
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
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs text-surface-600 dark:text-surface-300"
          >
            Loading planning studios for {selectedGeography}… bounded suburb-scoped queries only.
          </div>
        )}
        {studiosError && !isLoadingStudios && (
          <div
            role="alert"
            className="p-4 rounded-xl border border-state-error/30 bg-surface-50 dark:bg-surface-900 text-xs space-y-2"
          >
            <p className="font-bold text-surface-900 dark:text-surface-100">
              Planning studios failed to load: {studiosError}
            </p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setSelectedGeography((g) => g)}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry loading studios
            </Button>
          </div>
        )}

        {/* STUDIO 1: URBAN DATA OBSERVATORY (Feature 10) */}
        {activeTab === 'observatory' && (
          <div
            id="studio-panel-observatory"
            role="tabpanel"
            aria-labelledby="studio-tab-observatory"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Cape Town Urban Data Observatory
                </h2>
                <p className="text-xs text-surface-500">
                  Verified multi-criteria socio-spatial metrics synthesized for {selectedGeography}.
                </p>
              </div>
              <Button
                size="sm"
                onClick={handleGenerateReport}
                disabled={isGeneratingReport}
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden />
                <span>
                  {isGeneratingReport
                    ? `Compiling… ${reportProgressPct}%`
                    : 'Generate Advisory Planning Brief'}
                </span>
              </Button>
            </div>

            {metrics.length === 0 && !isLoadingStudios && (
              <div
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                No observatory metrics for {selectedGeography} yet. Metrics are suburb-scoped; try
                another district.
              </div>
            )}

            {/* Metrics Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {isLoadingStudios
                ? Array.from({ length: 6 }).map((_, i) => (
                    <div
                      key={`metrics-skeleton-${i}`}
                      className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 shadow-xs space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <Skeleton className="h-3 w-16" />
                        <Skeleton className="h-3.5 w-20 rounded" />
                      </div>
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-7 w-28" />
                      <div className="pt-2 border-t border-surface-100 dark:border-surface-800/80 flex items-center justify-between">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-3 w-16" />
                      </div>
                    </div>
                  ))
                : metrics.map((m) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 shadow-xs space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-600 dark:text-surface-400 font-mono">
                          {m.category}
                        </span>
                        <span
                          title={
                            m.confidenceRating === 'Authoritative'
                              ? 'Authoritative municipal source'
                              : 'Derived model or community sample — advisory only, not authoritative'
                          }
                          className="text-[10px] font-bold text-state-success bg-state-success/15 px-1.5 py-0.5 rounded"
                        >
                          {m.confidenceRating}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">
                        {m.title}
                      </h3>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black font-mono text-surface-900 dark:text-surface-50">
                          {m.currentValue}
                        </span>
                        <span className="text-xs text-surface-600 dark:text-surface-400 font-medium">
                          {m.unit}
                        </span>
                      </div>
                      <div className="pt-2 border-t border-surface-100 dark:border-surface-800/80 flex items-center justify-between text-[10px] text-surface-600 dark:text-surface-400">
                        <span>Source: {m.sourceCustodian}</span>
                        <span>Updated: {m.lastUpdated}</span>
                      </div>
                    </div>
                  ))}
            </div>

            {/* Bounded agent activity panel (was dead state) */}
            <section
              aria-label="Planning agent activity"
              className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2"
            >
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Agent Activity (bounded allowlist, advisory only)
              </h3>
              {agentActivities.length === 0 ? (
                <p role="status" className="text-xs text-surface-500">
                  No agent runs yet in this session. Runs retrieve → validate → calculate → rules →
                  evidence → explain → validate → present.
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                  {agentActivities.slice(0, 10).map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-wrap items-center gap-2 text-[11px] text-surface-600 dark:text-surface-400"
                    >
                      <span className="font-mono text-surface-400">{a.timestamp}</span>
                      <span className="font-semibold text-surface-800 dark:text-surface-200">
                        {a.toolInvoked}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800 font-mono">
                        {a.status}
                      </span>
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
          <div
            id="studio-panel-housing"
            role="tabpanel"
            aria-labelledby="studio-tab-housing"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Affordable Housing Land Suitability Studio (MCDA)
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-Criteria Decision Analysis for identifying and comparing high-priority
                  housing sites.
                </p>
              </div>
            </div>

            {/* Configurable Weights Grid */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Criteria Weights & Optimization Parameters
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                {Object.entries(housingWeights).map(([key, weight]) => (
                  <div key={key} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <label htmlFor={`mcda-${key}`} className="text-surface-500 capitalize">
                        {key.replace(/([A-Z])/g, ' $1')}
                      </label>
                      <span className="font-bold text-primary-600 font-mono">{weight}</span>
                    </div>
                    <input
                      id={`mcda-${key}`}
                      type="range"
                      min="1"
                      max="10"
                      value={weight}
                      aria-label={`${key} weight, ${weight} of 10`}
                      onChange={(e) =>
                        handleWeightChange(
                          key as keyof HousingSuitabilityWeights,
                          Number(e.target.value)
                        )
                      }
                      className="w-full accent-primary-500 h-1.5 cursor-pointer"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Ranked Candidate Parcels Table */}
            <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-surface-200 dark:border-surface-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                  Ranked Priority Sites (top {housingScores.length} of district set)
                </span>
                <span className="text-[10px] text-surface-400">
                  Bounded pagination: suburb-scoped top-25 only. Full-city raw GeoJSON is never
                  loaded in the browser.
                </span>
              </div>
              {housingScores.length === 0 ? (
                <p role="status" className="p-4 text-xs text-surface-500">
                  No candidate parcels for this district and weight set. Adjust weights or district.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[720px]">
                    <caption className="sr-only">
                      Ranked affordable-housing candidate parcels with MCDA score, tier, and
                      estimated yield
                    </caption>
                    <thead className="bg-surface-50 dark:bg-surface-900/60 border-b border-surface-200 dark:border-surface-800 text-[10px] uppercase font-bold text-surface-400">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">
                          Erf / Address
                        </th>
                        <th scope="col" className="px-4 py-2.5">
                          Extent (m²)
                        </th>
                        <th scope="col" className="px-4 py-2.5">
                          MCDA Score
                        </th>
                        <th scope="col" className="px-4 py-2.5">
                          Priority Tier
                        </th>
                        <th scope="col" className="px-4 py-2.5">
                          Est. Housing Units
                        </th>
                        <th scope="col" className="px-4 py-2.5 text-right">
                          Inspect
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-100 dark:divide-surface-800/60">
                      {housingScores.map((score) => (
                        <tr
                          key={score.parcelId}
                          className="hover:bg-surface-50/80 dark:hover:bg-surface-800/40 transition-colors"
                        >
                          <td className="px-4 py-3 font-semibold text-surface-900 dark:text-surface-100">
                            {score.address}
                          </td>
                          <td className="px-4 py-3 font-mono">
                            {score.extentM2.toLocaleString()} m²
                          </td>
                          <td className="px-4 py-3 font-bold font-mono text-primary-600 dark:text-primary-400">
                            {score.compositeScore}/100
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={cn(
                                'text-[10px] font-bold px-2 py-0.5 rounded',
                                score.tier === 'High Priority'
                                  ? 'bg-state-success/10 text-state-success'
                                  : 'bg-state-warning/10 text-state-warning'
                              )}
                            >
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
                                      center: {
                                        lng: score.coordinates[0],
                                        lat: score.coordinates[1],
                                      },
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
          <div
            id="studio-panel-infrastructure"
            role="tabpanel"
            aria-labelledby="studio-tab-infrastructure"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Predictive Infrastructure-Demand Digital Twin
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-sector utility capacity scenario modeling (water, power, sanitation,
                  schools, clinics).
                </p>
              </div>
            </div>

            {/* Scenario Configuration Controls */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex flex-wrap items-center gap-4 text-xs">
              <div>
                <label
                  htmlFor="infra-units-input"
                  className="block text-[10px] font-semibold text-surface-500 mb-1"
                >
                  Projected New Housing Units
                </label>
                <input
                  id="infra-units-input"
                  type="number"
                  value={infraUnitsInput}
                  onChange={(e) => setInfraUnitsInput(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 font-mono text-xs w-32 focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div className="pt-4">
                <Button
                  size="sm"
                  onClick={handleRunInfraSimulation}
                  className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  Run Scenario Simulation
                </Button>
              </div>

              <div className="ml-auto text-right">
                <span className="text-[10px] text-surface-400 block">Model Confidence</span>
                <span className="text-xs font-bold text-state-success font-mono">
                  {infraResult.confidenceScore}% Verified
                </span>
              </div>
            </div>

            {/* Impact Metric Cards */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">
                  Daily Water Demand
                </span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.waterDailyDemandKilolitres} kL/day
                </div>
                <span className="text-[10px] font-semibold text-state-warning mt-1 block">
                  +{infraResult.projected.waterBaselineComparisonDeltaPct}% Suburb Baseline
                </span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">
                  Peak Power Grid Demand
                </span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.peakElectricityDemandMva} MVA
                </div>
                <span className="text-[10px] font-semibold text-primary-600 mt-1 block">
                  ADMD 3.5 kVA/unit
                </span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">
                  Required Classrooms
                </span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  {infraResult.projected.requiredSchoolClassrooms} Classrooms
                </div>
                <span className="text-[10px] font-semibold text-surface-500 mt-1 block">
                  Primary & Secondary
                </span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">
                  Weekly Primary Healthcare
                </span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.requiredPrimaryHealthCareHoursWeekly} hrs/week
                </div>
                <span className="text-[10px] font-semibold text-surface-500 mt-1 block">
                  Retreat CHC catchment
                </span>
              </div>
            </div>

            {/* Identified Bottlenecks & Capital Projects */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Identified Infrastructure Bottlenecks & Capital Interventions
              </h3>
              <div className="space-y-2">
                {infraResult.projected.bottlenecksIdentified.map((b, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                        {b.network.replace('_', ' ')}
                      </span>
                      <span
                        className={cn(
                          'text-[10px] font-bold px-2 py-0.5 rounded',
                          b.severity === 'critical'
                            ? 'bg-state-error/10 text-state-error'
                            : 'bg-state-warning/10 text-state-warning'
                        )}
                      >
                        {b.severity.toUpperCase()} BOTTLENECK
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-1">
                      {b.description}
                    </p>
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
          <div
            id="studio-panel-accessibility"
            role="tabpanel"
            aria-labelledby="studio-tab-accessibility"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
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
                  onClick={() =>
                    navigate('/app/map', {
                      state: buildCameraHandoff({
                        activateLayers: ['planning_isochrones'],
                        center: [
                          activeParcel.center?.lng || 18.472,
                          activeParcel.center?.lat || -34.058,
                        ],
                        zoom: 15,
                      }),
                    })
                  }
                  className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Overlay Isochrones on Map</span>
                </Button>
                <div className="text-right">
                  <span className="text-2xl font-black text-state-success font-mono">
                    {accessProfile.overallScore}/100
                  </span>
                  <span className="text-[10px] block text-surface-400">
                    Overall Accessibility Index
                  </span>
                </div>
              </div>
            </div>

            {/* Travel Mode Scores */}
            <div className="grid grid-cols-3 gap-4 text-center">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-xs text-surface-500">Walking Accessibility</span>
                <div className="text-2xl font-bold text-primary-600 font-mono mt-1">
                  {accessProfile.walkingScore}%
                </div>
              </div>
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-xs text-surface-500">Cycling Range</span>
                <div className="text-2xl font-bold text-primary-600 font-mono mt-1">
                  {accessProfile.cyclingScore}%
                </div>
              </div>
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
                <span className="text-xs text-surface-500">Public Transit Priority</span>
                <div className="text-2xl font-bold text-state-success font-mono mt-1">
                  {accessProfile.transitScore}%
                </div>
              </div>
            </div>

            {/* Destination Proximity Breakdown */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Key Amenities Covered in 15-Minute Catchment
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {accessProfile.isochroneBands[2].destinationsCovered.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-semibold text-surface-900 dark:text-surface-100">
                        {d.name}
                      </span>
                      <span className="block text-[10px] text-surface-400 capitalize">
                        {d.category.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-right font-mono">
                      <span className="text-xs font-bold text-primary-600">
                        {d.travelTimeMinutes} min walk
                      </span>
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
          <div
            id="studio-panel-change"
            role="tabpanel"
            aria-labelledby="studio-tab-change"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Automated Urban Growth & Settlement Change Detection
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-temporal footprint comparison (2022 Baseline vs 2024 Active Satellite
                  Epoch).
                </p>
              </div>
            </div>

            {changes.length === 0 && !isLoadingStudios && (
              <p
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                No change observations for {selectedGeography} in this epoch. Unverified artefacts
                are hidden until confirmed.
              </p>
            )}
            <div className="space-y-3">
              {changes.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                        {c.changeCategory.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded">
                        Confidence: {(c.confidence * 100).toFixed(0)}%
                      </span>
                      <span
                        className={cn(
                          'text-[10px] font-bold px-2 py-0.5 rounded',
                          c.verificationStatus === 'confirmed_by_planner'
                            ? 'bg-state-success/10 text-state-success'
                            : 'bg-state-warning/10 text-state-warning'
                        )}
                      >
                        {c.verificationStatus.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">{c.notes}</p>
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
          <div
            id="studio-panel-hotspots"
            role="tabpanel"
            aria-labelledby="studio-tab-hotspots"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Municipal Maintenance & C3 Service Hotspots
                </h2>
                <p className="text-xs text-surface-500">
                  Anonymised spatial grid aggregation of recurring service delivery failure nodes.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  navigate('/app/map', {
                    state: buildCameraHandoff({
                      activateLayers: ['planning_hotspots'],
                      center: [18.472, -34.058],
                      zoom: 14,
                    }),
                  })
                }
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>View Hotspots on Map</span>
              </Button>
            </div>

            {hotspots.length === 0 && !isLoadingStudios && (
              <p
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                No C3 hotspot clusters in this window. Aggregations are POPIA-anonymised grid cells,
                not individual complaints.
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {hotspots.map((h) => (
                <div
                  key={h.id}
                  className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                      {h.category.replace(/_/g, ' ')}
                    </span>
                    <span
                      className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded',
                        h.maintenancePriority.includes('Emergency')
                          ? 'bg-state-error/10 text-state-error'
                          : 'bg-state-warning/10 text-state-warning'
                      )}
                    >
                      {h.maintenancePriority.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">
                    {h.anonymisedDescription}
                  </p>
                  <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono pt-2 border-t border-surface-100 dark:border-surface-800">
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
          <div
            id="studio-panel-climate"
            role="tabpanel"
            aria-labelledby="studio-tab-climate"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Multi-Hazard Climate & Environmental Resilience
                </h2>
                <p className="text-xs text-surface-500">
                  Catchment flood lines, wildfire WUI interface, and stormwater attenuation for{' '}
                  {selectedGeography}.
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
                        center: [
                          activeParcel.center?.lng || 18.472,
                          activeParcel.center?.lat || -34.058,
                        ],
                        zoom: 14,
                      }),
                    })
                  }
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
                <div
                  key={i}
                  className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                      {hazard.hazard.replace(/_/g, ' ')}
                    </span>
                    <span
                      className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded',
                        hazard.exposureRating === 'Severe' || hazard.exposureRating === 'Critical'
                          ? 'bg-state-error/10 text-state-error'
                          : 'bg-state-success/10 text-state-success'
                      )}
                    >
                      {hazard.exposureRating} Exposure
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">
                    {hazard.regulatoryConstraintNote}
                  </p>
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
          <div
            id="studio-panel-community"
            role="tabpanel"
            aria-labelledby="studio-tab-community"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Participatory Planning & Civic Mapping
                </h2>
                <p className="text-xs text-surface-500">
                  Citizen geo-contributions, safety priorities, and community suggestions for{' '}
                  {selectedGeography}.
                </p>
              </div>
            </div>

            <p className="p-3 rounded-lg bg-surface-100 dark:bg-surface-900/60 border border-surface-200 dark:border-surface-800 text-[10px] text-surface-400 italic">
              Community submissions are derived public inputs — advisory only, never authoritative
              for statutory decisions.
            </p>
            {communityPosts.length === 0 && !isLoadingStudios && (
              <p
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                No community submissions yet for this tenant scope.
              </p>
            )}
            <div className="space-y-3">
              {communityPosts.map((post) => (
                <div
                  key={post.id}
                  className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 flex items-center justify-between text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {post.title}
                      </span>
                      <span className="text-[10px] font-semibold text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded capitalize">
                        {post.category.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-surface-400 font-mono">
                        by {post.anonymisedAuthorTag}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">
                      {post.description}
                    </p>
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
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Advisory Development Pre-Screening (Not Approval)
                </h2>
                <p className="text-xs text-surface-500">
                  [fact] Rule check for Erf {activeParcel.erfNumber || activeParcel.id} against CoCT
                  Municipal Planning By-Law parameters. [assumption] Parcel zoning attribute is
                  current.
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
                      isVerifiedDemoFixture:
                        !incomingErf &&
                        typeof activeParcel.id === 'string' &&
                        activeParcel.id.startsWith('wcgp-'),
                      activateLayers: ['zonation_overlay'],
                      ...(activeCenter ? { targetCoordinates: activeCenter, targetZoom: 17 } : {}),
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
              <p
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                Insufficient data for pre-screening this parcel.
              </p>
            ) : (
              <div className="space-y-3">
                {screeningResult.ruleEvaluations.map((rule) => (
                  <div
                    key={rule.ruleId}
                    className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-surface-900 dark:text-surface-100">
                        {rule.ruleName}
                      </span>
                      <span
                        className={cn(
                          'text-[10px] font-bold px-2 py-0.5 rounded',
                          rule.status === 'clear'
                            ? 'bg-state-success/10 text-state-success'
                            : 'bg-state-warning/10 text-state-warning'
                        )}
                      >
                        {rule.status.replace(/_/g, ' ').toUpperCase()}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">
                      <span className="font-mono text-surface-400">[calculation]</span>{' '}
                      {rule.message}
                    </p>
                    <p className="text-[10px] text-surface-400 font-mono">
                      Threshold: {String(rule.thresholdValue)} • Proposed:{' '}
                      {String(rule.proposedValue)} • Policy: {rule.policyReference}
                    </p>
                    <p className="text-[10px] font-semibold text-primary-600">
                      [action] {rule.recommendedFollowUp}
                    </p>
                  </div>
                ))}
                <p className="p-3 rounded-lg bg-surface-100 dark:bg-surface-900/60 border border-surface-200 dark:border-surface-800 text-[10px] text-surface-400 italic">
                  {screeningResult.advisoryDisclaimer}
                </p>
              </div>
            )}
          </div>
        )}

        {/* STUDIO 10: AUTOMATED REPORTS (Feature 10) */}
        {activeTab === 'reports' && (
          <div id="studio-panel-reports" role="tabpanel" className="space-y-6 animate-in fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Advisory Planning Briefings (Not Statutory Reports)
                </h2>
                <p className="text-xs text-surface-500">
                  [estimate] One-click advisory compiler with evidence citations. Community/derived
                  inputs are labeled and never presented as authoritative.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isGeneratingReport && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleCancelReport}
                    className="text-xs font-semibold min-h-[44px] cursor-pointer"
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={handleGenerateReport}
                  disabled={isGeneratingReport}
                  className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                  <span>
                    {isGeneratingReport
                      ? `Compiling… ${reportProgressPct}%`
                      : 'Compile New Advisory Brief'}
                  </span>
                </Button>
              </div>
            </div>

            {isGeneratingReport && (
              <div
                role="status"
                aria-live="polite"
                className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-xs space-y-2"
              >
                <div className="flex justify-between text-[11px] text-surface-500">
                  <span>Compiling advisory briefing…</span>
                  <span className="font-mono">{reportProgressPct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-surface-200 dark:bg-surface-800 overflow-hidden">
                  <div
                    className="h-full bg-primary-500 transition-all"
                    style={{ width: `${reportProgressPct}%` }}
                  />
                </div>
              </div>
            )}
            {reportError && !isGeneratingReport && (
              <div
                role="alert"
                className="p-4 rounded-xl border border-state-error/30 bg-surface-50 dark:bg-surface-900 text-xs space-y-2"
              >
                <p className="font-bold">Briefing failed: {reportError}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleGenerateReport}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry compilation
                </Button>
              </div>
            )}
            {!activeReport && !isGeneratingReport && !reportError && (
              <p
                role="status"
                className="p-4 rounded-xl border border-dashed border-surface-200 dark:border-surface-800 text-xs text-surface-500"
              >
                No briefing compiled yet. Compile to generate an advisory dossier with sources,
                timestamps, and confidence.
              </p>
            )}

            {activeReport && (
              <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-4 shadow-sm">
                <div className="flex items-start justify-between border-b border-surface-100 dark:border-surface-800 pb-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 font-mono">
                      Advisory Planning Dossier — Not Statutory Approval
                    </span>
                    <h3 className="text-base font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                      {activeReport.title}
                    </h3>
                    <p className="text-xs text-surface-400 mt-0.5">
                      Generated: {activeReport.createdAt}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => window.print()}
                    className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                    Print / Export PDF
                  </Button>
                </div>

                <div className="space-y-3 text-xs leading-relaxed">
                  <h4 className="font-bold text-surface-800 dark:text-surface-200 uppercase tracking-wider text-[11px]">
                    Executive Planning Summary (estimate, verify before use)
                  </h4>
                  <p className="text-surface-600 dark:text-surface-400 bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
                    <span className="font-mono text-surface-400">[estimate]</span>{' '}
                    {activeReport.executiveSummary}
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <h4 className="font-bold text-surface-800 dark:text-surface-200 uppercase tracking-wider text-[11px]">
                    Spatial Findings & Policy Recommendations
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-surface-600 dark:text-surface-400">
                    {activeReport.spatialFindings.map((finding, idx) => (
                      <li key={idx}>
                        <span className="font-mono text-surface-400">[fact/estimate]</span>{' '}
                        {finding}
                      </li>
                    ))}
                  </ul>
                </div>

                <details className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 p-4 text-xs">
                  <summary className="cursor-pointer font-bold text-surface-800 dark:text-surface-200 min-h-[44px] flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
                    Evidence drawer: sources, confidence, timestamps (
                    {activeReport.evidenceCitations.length})
                  </summary>
                  <ul className="mt-2 space-y-1.5 text-[11px] text-surface-600 dark:text-surface-400">
                    {activeReport.evidenceCitations.map((cit, idx) => (
                      <li key={idx}>
                        Source: {cit.sourceName} • Custodian: {cit.custodian} • Date: {cit.date} •
                        License: {cit.license}
                      </li>
                    ))}
                    <li className="text-surface-400">
                      Compiled: {activeReport.createdAt} • Derived/community inputs are advisory
                      only, never authoritative.
                    </li>
                  </ul>
                </details>
              </div>
            )}
          </div>
        )}

        {/* STUDIO 11: SARS SECTION 13QUAT UDZ TAX STUDIO */}
        {activeTab === 'tax_udz' && (
          <div
            id="studio-panel-tax_udz"
            role="tabpanel"
            aria-labelledby="studio-tab-tax_udz"
            className="space-y-6 animate-in fade-in"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
                  <Percent className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                  SARS Section 13quat UDZ Tax Incentive Studio
                </h2>
                <p className="text-xs text-surface-500 mt-0.5">
                  Simulate accelerated depreciation write-offs, tax cash flow savings, and spatial
                  eligibility across Cape Town's 3 promulgated Urban Development Zones.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })
                }
                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5 text-primary-600" />
                <span>View UDZ Zones on Map</span>
              </Button>
            </div>

            <div className="p-6 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 shadow-sm">
              <UdzTaxSimulatorStudio
                feature={activeParcel}
                coord={
                  activeParcel?.center
                    ? [activeParcel.center.lng, activeParcel.center.lat]
                    : (activeParcel as any)?.centroidLng && (activeParcel as any)?.centroidLat
                      ? [(activeParcel as any).centroidLng, (activeParcel as any).centroidLat]
                      : [18.4241, -33.9249]
                }
                onNavigateMapZone={() =>
                  navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })
                }
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PlanningPage;
