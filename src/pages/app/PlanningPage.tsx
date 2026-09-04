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
 *   - Single source of truth design tokens (surface-*, primary-*).
 *   - 2026-09-03: Added bidirectional map navigation action buttons to
 *     Studios 4, 6, 7, and 9 passing activateLayers and targetCoordinates to
 *     render live isochrones, C3 hotspots, floodlines, and zoning overlays.
 *
 * AI AGENT NOTES:
 *   - All spatial references adhere to EPSG:4326.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ErfRecord } from '@/types/spatial';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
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
  Layers
} from 'lucide-react';
import { cn } from '@/lib/utils';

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
  | 'reports';

export const PlanningPage: React.FC = () => {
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
  const [housingWeights, setHousingWeights] = useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);
  const [infraResult, setInfraResult] = useState<InfrastructureScenarioResult | null>(null);
  const [infraUnitsInput, setInfraUnitsInput] = useState<number>(120);
  const [hotspots, setHotspots] = useState<ServiceHotspotCluster[]>([]);
  const [changes, setChanges] = useState<UrbanChangeObservation[]>([]);
  const [communityPosts, setCommunityPosts] = useState<ParticipatorySubmission[]>([]);
  const [activeReport, setActiveReport] = useState<AutomatedPlanningReport | null>(null);
  const [isGeneratingReport, setIsGeneratingReport] = useState<boolean>(false);
  const [accessProfile, setAccessProfile] = useState<FifteenMinuteCityProfile | null>(null);
  const [climateProfile, setClimateProfile] = useState<ParcelClimateResilienceProfile | null>(null);
  const [screeningResult, setScreeningResult] = useState<ScreeningAssessment | null>(null);
  const [agentActivities, setAgentActivities] = useState<PlanningAgentActivity[]>([]);

  // Load initial data for the studios
  useEffect(() => {
    // 1. Observatory Metrics
    UrbanObservatoryService.getObservatoryMetrics('suburb', selectedGeography).then(setMetrics);

    // 2. Housing Suitability for catalog parcels
    const scoredParcels = CADASTRE_PARCELS_STORE.map(p => 
      HousingSuitabilityService.evaluateParcelSuitability(p as any, housingWeights)
    ).sort((a, b) => b.compositeScore - a.compositeScore);
    setHousingScores(scoredParcels);

    // 3. Infrastructure simulation baseline
    const infra = InfrastructureDemandService.simulateDemand({
      scenarioName: 'Infill Densification Assessment',
      targetSuburbOrDistrict: selectedGeography,
      projectedNewUnits: infraUnitsInput,
      projectedNewPopulation: Math.round(infraUnitsInput * 3.4),
      targetDensityUnitsPerHa: 55,
      implementationYear: 2026
    });
    setInfraResult(infra);

    // 4. Hotspots & Changes
    ServiceHotspotService.aggregateHotspots(selectedGeography).then(setHotspots);
    UrbanChangeDetectionService.getObservations(selectedGeography).then(setChanges);
    CommunityMappingService.getSubmissions('capewise-default').then(setCommunityPosts);

    // 5. Active Erf Planning Profiles
    const lng = activeParcel.center?.lng || 18.4720;
    const lat = activeParcel.center?.lat || -34.0580;
    FifteenMinuteCityService.computeAccessibilityProfile([lng, lat], activeParcel.id).then(setAccessProfile);
    ClimateResilienceService.assessParcelResilience(activeParcel as any).then(setClimateProfile);
    setScreeningResult(PlanningScreeningService.evaluateProposal(activeParcel as any, {
      proposedLandUse: 'Residential Multi-Unit',
      estimatedFloorAreaM2: 350,
      estimatedUnits: 3,
      proposedHeightM: 8.5,
      parkingBaysProvided: 3
    }));

    // 6. Agent activities
    setAgentActivities(PlanningAgentRuntime.getActivityLog());
  }, [selectedGeography]);

  // Recalculate Housing MCDA when weights change
  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    const updated = { ...housingWeights, [key]: val };
    setHousingWeights(updated);
    const reScored = CADASTRE_PARCELS_STORE.map(p => 
      HousingSuitabilityService.evaluateParcelSuitability(p as any, updated)
    ).sort((a, b) => b.compositeScore - a.compositeScore);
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
      implementationYear: 2026
    });
    setInfraResult(res);
    toast({ title: 'Simulation Updated', description: `Calculated demand for +${infraUnitsInput} units.` });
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
    toast({ title: 'Observation Verified', description: 'Marked observation as confirmed by municipal planner.' });
  };

  // Generate automated planning report
  const handleGenerateReport = async () => {
    setIsGeneratingReport(true);
    const report = await UrbanObservatoryService.generateAutomatedReport(
      'suburb_resilience_audit',
      selectedGeography,
      'analyst-session'
    );
    setActiveReport(report);
    setIsGeneratingReport(false);
    toast({ title: 'Report Generated', description: `Compiled briefing for ${selectedGeography}.` });
  };

  return (
    <div className="flex flex-col h-full w-full bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 overflow-hidden">
      {/* Top Application Header */}
      <header className="px-6 py-4 bg-white dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 flex flex-wrap items-center justify-between gap-4 shrink-0 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-500/10 border border-primary-500/30 flex items-center justify-center text-primary-600 dark:text-primary-400 shadow-inner">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold tracking-tight">Urban Planning Intelligence</h1>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 uppercase font-mono">
                AUTONOMOUS AGENT ACTIVE
              </span>
            </div>
            <p className="text-xs text-surface-500">
              City-scale & district spatial scenario studios for the City of Cape Town
            </p>
          </div>
        </div>

        {/* Target Geography & Return to Map */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-surface-500 font-medium">District:</span>
            <select
              value={selectedGeography}
              onChange={(e) => setSelectedGeography(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 text-xs font-semibold focus:ring-2 focus:ring-primary-500"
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
            onClick={() => navigate('/app/map', { state: { focusErf: activeParcel } })}
            className="text-xs font-semibold flex items-center gap-1.5 h-8 cursor-pointer"
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>Return to Map Workspace</span>
          </Button>
        </div>
      </header>

      {/* Navigation Sub-Tabs Bar (10 Studios) */}
      <div className="px-6 bg-white dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 flex items-center gap-1 overflow-x-auto scrollbar-hide shrink-0">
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
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as StudioTab)}
              className={cn(
                "px-3 py-2.5 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-all whitespace-nowrap cursor-pointer",
                isActive
                  ? "border-primary-500 text-primary-600 dark:text-primary-400 bg-primary-500/5 font-bold"
                  : "border-transparent text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-50 dark:hover:bg-surface-800/50"
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Workspace Body */}
      <div className="flex-1 p-6 overflow-y-auto space-y-6">

        {/* STUDIO 1: URBAN DATA OBSERVATORY (Feature 10) */}
        {activeTab === 'observatory' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Cape Town Urban Data Observatory
                </h2>
                <p className="text-xs text-surface-500">
                  Verified multi-criteria socio-spatial metrics synthesized for {selectedGeography}.
                </p>
              </div>
              <Button size="sm" onClick={handleGenerateReport} className="text-xs font-semibold flex items-center gap-1.5 h-8">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Generate Official Planning Brief</span>
              </Button>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {metrics.map((m) => (
                <div key={m.id} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 shadow-xs space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-400 font-mono">
                      {m.category}
                    </span>
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                      {m.confidenceRating}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{m.title}</h3>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-black font-mono text-surface-900 dark:text-surface-50">{m.currentValue}</span>
                    <span className="text-xs text-surface-400">{m.unit}</span>
                  </div>
                  <div className="pt-2 border-t border-surface-100 dark:border-surface-800/80 flex items-center justify-between text-[10px] text-surface-400">
                    <span>Custodian: {m.sourceCustodian}</span>
                    <span>Updated: {m.lastUpdated}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 2: HOUSING SUITABILITY MCDA (Feature 4) */}
        {activeTab === 'housing' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Affordable Housing Land Suitability Studio (MCDA)
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-Criteria Decision Analysis for identifying and comparing high-priority housing sites.
                </p>
              </div>
            </div>

            {/* Configurable Weights Grid */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Criteria Weights & Optimization Parameters
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                {Object.entries(housingWeights).map(([key, weight]) => (
                  <div key={key} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-surface-500 capitalize">{key.replace(/([A-Z])/g, ' $1')}</span>
                      <span className="font-bold text-primary-600 font-mono">{weight}</span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="10"
                      value={weight}
                      onChange={(e) => handleWeightChange(key as keyof HousingSuitabilityWeights, Number(e.target.value))}
                      className="w-full accent-primary-500 h-1.5 cursor-pointer"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Ranked Candidate Parcels Table */}
            <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-surface-200 dark:border-surface-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                  Ranked Priority Sites ({housingScores.length} Candidate Parcels)
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-50 dark:bg-surface-950/60 border-b border-surface-200 dark:border-surface-800 text-[10px] uppercase font-bold text-surface-400">
                  <tr>
                    <th className="px-4 py-2.5">Erf / Address</th>
                    <th className="px-4 py-2.5">Extent (m²)</th>
                    <th className="px-4 py-2.5">MCDA Score</th>
                    <th className="px-4 py-2.5">Priority Tier</th>
                    <th className="px-4 py-2.5">Est. Housing Units</th>
                    <th className="px-4 py-2.5 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800/60">
                  {housingScores.map((score, i) => (
                    <tr key={score.parcelId} className="hover:bg-surface-50/80 dark:hover:bg-surface-800/40 transition-colors">
                      <td className="px-4 py-3 font-semibold text-surface-900 dark:text-surface-100">
                        {score.address}
                      </td>
                      <td className="px-4 py-3 font-mono">{score.extentM2.toLocaleString()}</td>
                      <td className="px-4 py-3 font-bold font-mono text-primary-600 dark:text-primary-400">
                        {score.compositeScore}/100
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn(
                          "text-[10px] font-bold px-2 py-0.5 rounded",
                          score.tier === 'High Priority' ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600"
                        )}>
                          {score.tier}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold font-mono text-emerald-600">
                        ~{score.estimatedHousingYieldUnits} units
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => navigate('/app/map', { state: { focusErf: { id: score.parcelId, erfNumber: score.erfNumber, address: score.address, center: score.coordinates } } })}
                          className="h-7 text-xs text-primary-600 hover:text-primary-700 px-2 font-medium"
                        >
                          View Map
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* STUDIO 3: PREDICTIVE INFRASTRUCTURE-DEMAND DIGITAL TWIN (Feature 5) */}
        {activeTab === 'infrastructure' && infraResult && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Predictive Infrastructure-Demand Digital Twin
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-sector utility capacity scenario modeling (water, power, sanitation, schools, clinics).
                </p>
              </div>
            </div>

            {/* Scenario Configuration Controls */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 flex flex-wrap items-center gap-4 text-xs">
              <div>
                <label className="block text-[10px] font-semibold text-surface-500 mb-1">Projected New Housing Units</label>
                <input
                  type="number"
                  value={infraUnitsInput}
                  onChange={(e) => setInfraUnitsInput(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 font-mono text-xs w-32 focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div className="pt-4">
                <Button size="sm" onClick={handleRunInfraSimulation} className="text-xs font-semibold h-8 cursor-pointer">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  Run Scenario Simulation
                </Button>
              </div>

              <div className="ml-auto text-right">
                <span className="text-[10px] text-surface-400 block">Model Confidence</span>
                <span className="text-xs font-bold text-emerald-600 font-mono">{infraResult.confidenceScore}% Verified</span>
              </div>
            </div>

            {/* Impact Metric Cards */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">Daily Water Demand</span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.waterDailyDemandKilolitres} kL/day
                </div>
                <span className="text-[10px] font-semibold text-amber-600 mt-1 block">
                  +{infraResult.projected.waterBaselineComparisonDeltaPct}% Suburb Baseline
                </span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">Peak Power Grid Demand</span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.peakElectricityDemandMva} MVA
                </div>
                <span className="text-[10px] font-semibold text-primary-600 mt-1 block">ADMD 3.5 kVA/unit</span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">Required Classrooms</span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  {infraResult.projected.requiredSchoolClassrooms} Classrooms
                </div>
                <span className="text-[10px] font-semibold text-surface-500 mt-1 block">Primary & Secondary</span>
              </div>

              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-[10px] uppercase font-bold text-surface-400 block">Weekly Primary Healthcare</span>
                <div className="text-xl font-bold text-surface-900 dark:text-surface-100 font-mono mt-1">
                  +{infraResult.projected.requiredPrimaryHealthCareHoursWeekly} hrs/week
                </div>
                <span className="text-[10px] font-semibold text-surface-500 mt-1 block">Retreat CHC catchment</span>
              </div>
            </div>

            {/* Identified Bottlenecks & Capital Projects */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Identified Infrastructure Bottlenecks & Capital Interventions
              </h3>
              <div className="space-y-2">
                {infraResult.projected.bottlenecksIdentified.map((b, i) => (
                  <div key={i} className="p-3 rounded-lg bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                        {b.network.replace('_', ' ')}
                      </span>
                      <span className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded",
                        b.severity === 'critical' ? "bg-rose-500/10 text-rose-600" : "bg-amber-500/10 text-amber-600"
                      )}>
                        {b.severity.toUpperCase()} BOTTLENECK
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-1">{b.description}</p>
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
          <div className="space-y-6 animate-in fade-in">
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
                  onClick={() => navigate('/app/map', {
                    state: {
                      activateLayers: ['planning_isochrones'],
                      targetCoordinates: [activeParcel.center?.lng || 18.4720, activeParcel.center?.lat || -34.0580],
                      targetZoom: 15
                    }
                  })}
                  className="text-xs font-semibold flex items-center gap-1.5 h-8 border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Overlay Isochrones on Map</span>
                </Button>
                <div className="text-right">
                  <span className="text-2xl font-black text-emerald-600 font-mono">{accessProfile.overallScore}/100</span>
                  <span className="text-[10px] block text-surface-400">Overall Accessibility Index</span>
                </div>
              </div>
            </div>

            {/* Travel Mode Scores */}
            <div className="grid grid-cols-3 gap-4 text-center">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-xs text-surface-500">Walking Accessibility</span>
                <div className="text-2xl font-bold text-primary-600 font-mono mt-1">{accessProfile.walkingScore}%</div>
              </div>
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-xs text-surface-500">Cycling Range</span>
                <div className="text-2xl font-bold text-cyan-600 font-mono mt-1">{accessProfile.cyclingScore}%</div>
              </div>
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900">
                <span className="text-xs text-surface-500">Public Transit Priority</span>
                <div className="text-2xl font-bold text-emerald-600 font-mono mt-1">{accessProfile.transitScore}%</div>
              </div>
            </div>

            {/* Destination Proximity Breakdown */}
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-surface-800 dark:text-surface-200">
                Key Amenities Covered in 15-Minute Catchment
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {accessProfile.isochroneBands[2].destinationsCovered.map((d) => (
                  <div key={d.id} className="p-3 rounded-lg bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-surface-900 dark:text-surface-100">{d.name}</span>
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
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Automated Urban Growth & Settlement Change Detection
                </h2>
                <p className="text-xs text-surface-500">
                  Multi-temporal footprint comparison (2022 Baseline vs 2024 Active Satellite Epoch).
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {changes.map((c) => (
                <div key={c.id} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 flex items-center justify-between text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                        {c.changeCategory.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded">
                        Confidence: {(c.confidence * 100).toFixed(0)}%
                      </span>
                      <span className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded",
                        c.verificationStatus === 'confirmed_by_planner' ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600"
                      )}>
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
                      className="text-xs font-semibold h-8 cursor-pointer"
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
          <div className="space-y-6 animate-in fade-in">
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
                onClick={() => navigate('/app/map', {
                  state: {
                    activateLayers: ['planning_hotspots'],
                    targetCoordinates: [18.4720, -34.0580],
                    targetZoom: 14
                  }
                })}
                className="text-xs font-semibold flex items-center gap-1.5 h-8 border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>View Hotspots on Map</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {hotspots.map((h) => (
                <div key={h.id} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                      {h.category.replace(/_/g, ' ')}
                    </span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      h.maintenancePriority.includes('Emergency') ? "bg-rose-500/10 text-rose-600" : "bg-amber-500/10 text-amber-600"
                    )}>
                      {h.maintenancePriority.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">{h.anonymisedDescription}</p>
                  <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono pt-2 border-t border-surface-100 dark:border-surface-800">
                    <span>30d Volume: {h.requestCount30Days} logs</span>
                    <span className="text-rose-600">Velocity: +{h.trendVelocityPct}%</span>
                    <span>Recurrence: {h.recurrenceScore}/100</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 7: CLIMATE RESILIENCE (Feature 6) */}
        {activeTab === 'climate' && climateProfile && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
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
                    state: {
                      activateLayers: ['planning_floodlines'],
                      targetCoordinates: [activeParcel.center?.lng || 18.4720, activeParcel.center?.lat || -34.0580],
                      targetZoom: 14
                    }
                  })}
                  className="text-xs font-semibold flex items-center gap-1.5 h-8 border-cyan-500/30 hover:bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 cursor-pointer"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Inspect Floodlines on Map</span>
                </Button>
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-600 border border-cyan-500/20 font-mono">
                  RATING: {climateProfile.resilienceRating.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="space-y-3">
              {climateProfile.hazards.map((hazard, i) => (
                <div key={i} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider">
                      {hazard.hazard.replace(/_/g, ' ')}
                    </span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      hazard.exposureRating === 'Severe' || hazard.exposureRating === 'Critical' ? "bg-rose-500/10 text-rose-600" : "bg-emerald-500/10 text-emerald-600"
                    )}>
                      {hazard.exposureRating} Exposure
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">{hazard.regulatoryConstraintNote}</p>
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
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Participatory Planning & Civic Mapping
                </h2>
                <p className="text-xs text-surface-500">
                  Citizen geo-contributions, safety priorities, and community suggestions for {selectedGeography}.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {communityPosts.map((post) => (
                <div key={post.id} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 flex items-center justify-between text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-surface-900 dark:text-surface-100">{post.title}</span>
                      <span className="text-[10px] font-semibold text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded capitalize">
                        {post.category.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-surface-400 font-mono">by {post.anonymisedAuthorTag}</span>
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">{post.description}</p>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleUpvote(post.id)}
                      className="h-8 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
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
        {activeTab === 'screening' && screeningResult && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  AI-Assisted Development Application Pre-Screening
                </h2>
                <p className="text-xs text-surface-500">
                  Statutory evaluation for Erf {activeParcel.erfNumber || activeParcel.id} under the CoCT Municipal Planning By-Law.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate('/app/map', {
                  state: {
                    focusErf: activeParcel,
                    activateLayers: ['zonation_overlay'],
                    targetCoordinates: [activeParcel.center?.lng || 18.4720, activeParcel.center?.lat || -34.0580],
                    targetZoom: 17
                  }
                })}
                className="text-xs font-semibold flex items-center gap-1.5 h-8 border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>Inspect Zoning on Map</span>
              </Button>
            </div>

            <div className="space-y-3">
              {screeningResult.ruleEvaluations.map((rule) => (
                <div key={rule.ruleId} className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-surface-900 dark:text-surface-100">{rule.ruleName}</span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded",
                      rule.status === 'clear' ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600"
                    )}>
                      {rule.status.replace(/_/g, ' ').toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">{rule.message}</p>
                  <p className="text-[10px] font-semibold text-primary-600">Action: {rule.recommendedFollowUp}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STUDIO 10: AUTOMATED REPORTS (Feature 10) */}
        {activeTab === 'reports' && (
          <div className="space-y-6 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100">
                  Automated Planning Briefings & Statutory Reports
                </h2>
                <p className="text-xs text-surface-500">
                  One-click compiler generating comprehensive planning dossiers with citations.
                </p>
              </div>
              <Button size="sm" onClick={handleGenerateReport} disabled={isGeneratingReport} className="text-xs font-semibold h-8 cursor-pointer">
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" />
                <span>{isGeneratingReport ? 'Compiling Dossier...' : 'Compile New Report'}</span>
              </Button>
            </div>

            {activeReport && (
              <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 space-y-4 shadow-sm">
                <div className="flex items-start justify-between border-b border-surface-100 dark:border-surface-800 pb-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 font-mono">
                      Official Planning Dossier
                    </span>
                    <h3 className="text-base font-bold text-surface-900 dark:text-surface-100 mt-0.5">
                      {activeReport.title}
                    </h3>
                    <p className="text-xs text-surface-400 mt-0.5">Generated: {activeReport.createdAt}</p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => window.print()} className="text-xs font-semibold h-8 cursor-pointer">
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    Print / Export PDF
                  </Button>
                </div>

                <div className="space-y-3 text-xs leading-relaxed">
                  <h4 className="font-bold text-surface-800 dark:text-surface-200 uppercase tracking-wider text-[11px]">
                    Executive Planning Summary
                  </h4>
                  <p className="text-surface-600 dark:text-surface-400 bg-surface-50 dark:bg-surface-950 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
                    {activeReport.executiveSummary}
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  <h4 className="font-bold text-surface-800 dark:text-surface-200 uppercase tracking-wider text-[11px]">
                    Spatial Findings & Policy Recommendations
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-surface-600 dark:text-surface-400">
                    {activeReport.spatialFindings.map((finding, idx) => (
                      <li key={idx}>{finding}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-4 border-t border-surface-100 dark:border-surface-800 text-[10px] text-surface-400 flex flex-wrap gap-4">
                  {activeReport.evidenceCitations.map((cit, idx) => (
                    <span key={idx}>Source: {cit.sourceName} ({cit.custodian})</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
};

export default PlanningPage;
