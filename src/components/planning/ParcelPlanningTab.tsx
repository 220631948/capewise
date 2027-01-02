/**
 * ============================================================
 * FILE: src/components/planning/ParcelPlanningTab.tsx
 * PURPOSE:
 *   Parcel-level Planning Intelligence tab integrated into the
 *   RightDetailDrawer on /app/map. Provides real-time statutory
 *   development pre-screening, development potential scoring (0-100),
 *   15-minute accessibility isochrone indicators, and climate resilience
 *   auditing for any selected Cape Town parcel.
 *
 * RESPONSIBILITIES:
 *   - Display composite Urban Development Potential Score with sub-score breakdowns
 *   - Allow analyst to configure development proposals (land use, floor area, height, parking)
 *   - Execute deterministic pre-screening against CoCT MPBL bylaws with visual status badges
 *   - Display 15-minute accessibility metrics and walking time to social amenities
 *   - Display multi-hazard climate exposure (Keysers River flood buffer, WUI fire, heat)
 *   - Provide 1-click navigation to the city-scale /app/planning workspace
 *
 * ARCHITECTURE ROLE:
 *   Embedded planning intelligence component consumed by RightDetailDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ParcelPlanningTab (exported React.FC)
 *   - DevelopmentRightsCard integration (statutory DMS 2015 rights & HPOZ)
 *   - Development proposal form state and pre-screen evaluation
 *   - Development potential breakdown bars
 *   - Statutory disclaimer card
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/types/planning (ScreeningAssessment, ParcelPotentialProfile)
 *   - @/services/planning/PlanningScreeningService
 *   - @/services/planning/ParcelPotentialService
 *   - ./DevelopmentRightsCard
 *   - lucide-react, @/components/ui/Button
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord (selected property)
 *   Output:
 *     Interactive statutory screening results, potential scores, and navigation events
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Mounted SignageEligibilityCompactCard in the Planning tab for
 *     compact Area of Control screening and expandable statutory blockers.
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Uses surface-* and primary-* tokens matching src/index.css.
 *   - 2026-09-04: Removed hardcoded access/climate snapshots and score
 *     fallbacks; derived summaries come from ParcelPotentialService with
 *     explicit fact/estimate/assumption/missing/action labels, units,
 *     timestamps, confidence, and sources. Fixed nested interactive
 *     Link-greater-Button and added labeled inputs with 44px targets.
 *   - 2026-09-04: Added Suitability & Cryptographic Dossier trigger button
 *     linking to SpatialSuitabilityStudioDrawer.
 *   - 2026-09-10: Added 1-click Link to /app/planning workspace passing focusErf state.
 *   - 2026-09-14: Mounted DevelopmentRightsCard at top of planning tab (Task 4).
 *   - 2026-10-14 (PBI-026 / FEAT-PERM-001): Added segmented sub-navigation
 *     (Rights Matrix DMS 2015, Departure Deltas, Feasibility Dossier) and mounted PermitRightsMatrixView.
 *   - 2026-10-14 (PBI-027 / FEAT-PERM-002): Mounted interactive DepartureDeltaSimulator
 *     under departure_deltas sub-view replacing legacy mock pre-screening form.
 *   - 2026-10-15 (PBI-028 / FEAT-PERM-003): Mounted OpportunityScoreCard
 *     under opportunity_matrix sub-view for statutory envelope and ADR-0025 MCDA scoring.
 *   - 2026-12-24: Lazy-loaded FeasibilityDossierExportModal via React.lazy + Suspense
 *     and gated rendering behind isExportModalOpen so PlanningTab does not eagerly pull
 *     dossier export or PDF chunks.
 *   - 2026-12-26: Lazy-loaded non-default PermitWise sub-tabs (DepartureDeltaSimulator,
 *     OpportunityScoreCard, Planning3DMassingView) via React.lazy + Suspense with
 *     SkeletonBlock fallback so initial PlanningTab open only loads PermitRightsMatrixView.
 *   - 2026-12-30: Wired auth redirect handlers (handleSignIn/handleSignUp) to
 *     useAuthRedirect() so parcel context is preserved across sign-in/sign-up via
 *     sessionStorage, state.from, and validated returnTo query parameter.
 *   - 2026-12-11: Mounted StatutoryBlockerSection (StatutoryBlockerAlertCard) wired to
 *     authenticated POST /api/permitwise/parcels/:sg26/blockers.
 *   - 2026-12-30: Passed deterministic parcelSimulatorKey to DepartureDeltaSimulator
 *     so fallback empty keys cannot leak simulator state across unrelated parcels.
 *   - 2026-12-31: Lifted optional proposedHeightM state across DepartureDeltaSimulator and
 *     Planning3DMassingView (reset on parcel change) so CAD/DXF exports reflect custom heights.
 *   - 2026-12-31: Gated authenticated GET /api/planning/parcel/:id/potential fetch behind
 *     resolved Firebase auth with a Bearer token so guest users trigger zero HTTP 401s.
 *   - 2027-01-01: Compacted drawer stack by moving secondary planning cards into a
 *     collapsed Additional Planning Signals disclosure section and aligned the
 *     District Planning Studio handoff state key to selectedErf.
 *
 * AI AGENT NOTES:
 *   - Must maintain advisory disclaimer: pre-screening aid, NOT municipal approval.
 * ============================================================
 */

import React, { lazy, Suspense, useState, useEffect, useCallback, useContext } from 'react';
import { useNavigate } from 'react-router';
import { useAuthRedirect } from '@/hooks/useAuthRedirect';
import { ErfRecord } from '@/types/spatial';
import { ParcelPotentialProfile } from '@/types/planning';
import { AuthContext } from '@/contexts/AuthContext';
import { isAbortError } from '@/utils/apiConfig';
import { Button } from '@/components/ui/Button';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DevelopmentRightsCard } from './DevelopmentRightsCard';
import { SignageEligibilityCompactCard } from './SignageEligibilityCompactCard';
import { DevelopmentPrecedentSection } from './DevelopmentPrecedentSection';
import { DevelopmentPipelineSection } from './DevelopmentPipelineSection';
import { GridCapacitySection } from '@/components/infrastructure/GridCapacitySection';
import { IndustrialScorecardSection } from './IndustrialScorecardSection';
import { StatutoryBlockerSection } from './permitwise/StatutoryBlockerSection';
import type { StatutoryBlockerClientDeps } from '@/services/permitwise/statutoryBlockerClient';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';
import { PermitRightsMatrixView } from './permitwise/PermitRightsMatrixView';
import { getParcelSimulatorIdentityKey } from './permitwise/parcelSimulatorKey';
import { EnvironmentalHazardCard } from './EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import {
  ChevronDown,
  Clock,
  Waves,
  Sparkles,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  FileText,
  Calculator
} from 'lucide-react';

const DepartureDeltaSimulator = lazy(() =>
  import('./permitwise/DepartureDeltaSimulator').then((m) => ({
    default: m.DepartureDeltaSimulator,
  }))
);

const OpportunityScoreCard = lazy(() =>
  import('./permitwise/OpportunityScoreCard').then((m) => ({
    default: m.OpportunityScoreCard,
  }))
);

const Planning3DMassingView = lazy(() =>
  import('./permitwise/Planning3DMassingView').then((m) => ({
    default: m.Planning3DMassingView,
  }))
);

const FeasibilityDossierExportModal = lazy(() =>
  import('./permitwise/FeasibilityDossierExportModal').then((m) => ({
    default: m.FeasibilityDossierExportModal,
  }))
);

const AdaptiveReuseWorkbench = lazy(() =>
  import('./AdaptiveReuseWorkbench').then((m) => ({
    default: m.AdaptiveReuseWorkbench,
  }))
);

const InfrastructureSitingPanel = lazy(() =>
  import('@/components/infrastructure/InfrastructureSitingPanel').then((m) => ({
    default: m.InfrastructureSitingPanel,
  }))
);

const SubViewLoadingFallback: React.FC = () => (
  <div
    className="flex flex-col gap-3"
    role="status"
    aria-busy="true"
    aria-label="Loading planning view"
  >
    <SkeletonBlock className="h-16 w-full rounded-lg" />
    <SkeletonBlock className="h-28 w-full rounded-lg" />
    <SkeletonBlock className="h-14 w-2/3 rounded-lg" />
  </div>
);

export interface ParcelPlanningTabProps {
  feature: ErfRecord;
  constructionYear?: number | null;
  onConstructionYearChange?: (year: number | null) => void;
  blockerClientDeps?: StatutoryBlockerClientDeps;
  blockerDebounceMs?: number;
  potentialFetchImpl?: typeof fetch;
  onOpenCommercialCheckout?: (initialProfile?: DossierProfile) => void;
}

export const ParcelPlanningTab: React.FC<ParcelPlanningTabProps> = ({
  feature,
  constructionYear: propConstructionYear,
  onConstructionYearChange,
  blockerClientDeps,
  blockerDebounceMs,
  potentialFetchImpl,
  onOpenCommercialCheckout,
}) => {
  const navigate = useNavigate();
  const { redirectToSignIn, redirectToSignUp } = useAuthRedirect();
  const authContext = useContext(AuthContext);
  const user = authContext?.user ?? null;
  const authLoading = Boolean(authContext?.loading);

  const handleSignIn = useCallback(() => {
    redirectToSignIn();
  }, [redirectToSignIn]);

  const handleSignUp = useCallback(() => {
    redirectToSignUp();
  }, [redirectToSignUp]);

  const handleExportDossier = React.useMemo(
    () => (onOpenCommercialCheckout ? () => onOpenCommercialCheckout() : undefined),
    [onOpenCommercialCheckout],
  );

  // Segmented Sub-View State (PBI-026 / PBI-027 / PBI-028 / PBI-029 / Adaptive Reuse / Infrastructure Siting)
  const [activeSubView, setActiveSubView] = useState<'rights_matrix' | 'departure_deltas' | 'opportunity_matrix' | 'massing_3d' | 'adaptive_reuse' | 'infrastructure_siting' | 'feasibility_dossier'>('rights_matrix');
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const parcelSimulatorKey = getParcelSimulatorIdentityKey(feature);
  const [proposedHeightM, setProposedHeightM] = useState<number | undefined>(undefined);

  useEffect(() => {
    setProposedHeightM(undefined);
  }, [parcelSimulatorKey]);

  // Construction Year state for Section 34 NHRA Screener
  const initialYear = React.useMemo(() => {
    const raw =
      propConstructionYear !== undefined
        ? propConstructionYear
        : (feature as any).yearBuilt ??
          (feature.properties as any)?.yearBuilt ??
          (feature.properties as any)?.constructionYear;
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : null;
    return typeof num === 'number' && Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }, [feature, propConstructionYear]);

  const [constructionYear, setConstructionYear] = useState<number | null>(initialYear);

  useEffect(() => {
    setConstructionYear(initialYear);
  }, [initialYear]);

  const handleConstructionYearChange = (year: number | null) => {
    setConstructionYear(year);
    onConstructionYearChange?.(year);
  };

  // Potential Profile State
  const [potentialProfile, setPotentialProfile] = useState<ParcelPotentialProfile | null>(null);
  const [isLoadingPotential, setIsLoadingPotential] = useState(false);
  const [potentialError, setPotentialError] = useState<string | null>(null);
  // Environmental Hazard Assessment (PBI-016 / QDR-088)
  const envHazardAssessment = React.useMemo(() => {
    const featAny = feature as unknown as Record<string, any>;
    const lng = feature.center?.lng ?? (featAny.centroidLng as number | undefined) ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[0] as number) : undefined);
    const lat = feature.center?.lat ?? (featAny.centroidLat as number | undefined) ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[1] as number) : undefined);
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    try {
      if (featAny.geometry && (featAny.geometry.type === 'Polygon' || featAny.geometry.type === 'MultiPolygon')) {
        return EnvironmentalHazardService.evaluateParcelGeometry(featAny as any);
      }
      return EnvironmentalHazardService.evaluateCoordinate([lng, lat]);
    } catch {
      return null;
    }
  }, [feature]);

  const [potentialRetryTick, setPotentialRetryTick] = useState(0);
  const parcelPotentialId = String(feature.id || feature.erfNumber || '').trim();

  // Fetch server-computed parcel potential profile (backed by shared cached accessibility facade).
  // GET /api/planning/parcel/:id/potential requires authentication; skip firing for guests to avoid HTTP 401s.
  useEffect(() => {
    if (!parcelPotentialId) {
      setPotentialProfile(null);
      setPotentialError('Parcel identifier unavailable for potential evaluation.');
      setIsLoadingPotential(false);
      return;
    }

    if (authLoading) {
      setIsLoadingPotential(true);
      setPotentialError(null);
      return;
    }

    if (!user) {
      setPotentialProfile(null);
      setPotentialError(null);
      setIsLoadingPotential(false);
      return;
    }

    let isMounted = true;
    const controller = new AbortController();
    setIsLoadingPotential(true);
    setPotentialError(null);

    (async () => {
      try {
        const token =
          typeof user.getIdToken === 'function'
            ? await user.getIdToken().catch(() => null)
            : null;
        if (controller.signal.aborted || !isMounted) return;

        if (!token) {
          setPotentialProfile(null);
          setPotentialError(null);
          setIsLoadingPotential(false);
          return;
        }

        const headers: Record<string, string> = {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const fetchFn = potentialFetchImpl ?? fetch;
        const response = await fetchFn(
          `/api/planning/parcel/${encodeURIComponent(parcelPotentialId)}/potential`,
          {
            method: 'GET',
            headers,
            signal: controller.signal,
          }
        );

        if (controller.signal.aborted || !isMounted) return;

        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
          };
          throw new Error(
            payload.error ||
              payload.message ||
              `Potential evaluation request failed (HTTP ${response.status}).`
          );
        }

        const payload = (await response.json()) as {
          success?: boolean;
          data?: ParcelPotentialProfile;
        };
        if (controller.signal.aborted || !isMounted) return;

        if (!payload?.data) {
          throw new Error('Parcel potential profile payload was empty.');
        }

        setPotentialProfile(payload.data);
        setIsLoadingPotential(false);
      } catch (err: unknown) {
        if (controller.signal.aborted || !isMounted || isAbortError(err)) {
          return;
        }
        setPotentialProfile(null);
        setPotentialError(err instanceof Error ? err.message : 'Potential evaluation failed.');
        setIsLoadingPotential(false);
      }
    })();

    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [parcelPotentialId, user, authLoading, potentialRetryTick, potentialFetchImpl]);

  const handleRetryPotential = useCallback(() => {
    setPotentialRetryTick((tick) => tick + 1);
  }, []);

  const feasibilityTier = !potentialProfile
    ? 'Insufficient data'
    : potentialProfile.developmentPotentialScore >= 75
      ? 'High Feasibility (estimate)'
      : potentialProfile.developmentPotentialScore >= 50
        ? 'Moderate Feasibility (estimate)'
        : 'Constrained (estimate)';


  return (
    <div className="space-y-6">
      {/* Statutory Development Rights & HPOZ Clearance Card */}
      <DevelopmentRightsCard
        feature={feature}
        constructionYear={constructionYear}
        onConstructionYearChange={handleConstructionYearChange}
      />

      {/* Statutory Hard Blocker & Conditional Gate Screening */}
      <StatutoryBlockerSection
        feature={feature}
        constructionYear={constructionYear}
        clientDeps={blockerClientDeps}
        debounceMs={blockerDebounceMs}
        onSignIn={handleSignIn}
      />

      {/* Industrial & Data-Centre Parcel Siting Scorecard (auto-loads on industrial/mixed-use/business; compact on-demand trigger otherwise) */}
      <IndustrialScorecardSection feature={feature} />

      {/* Collapsible Secondary Planning Signals (collapsed by default to keep core rights & blockers prominent) */}
      <details
        data-testid="additional-planning-signals"
        className="group rounded-xl border border-border-default bg-elevated"
      >
        <summary className="min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none list-none text-xs font-semibold text-fg-primary hover:bg-muted/50 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
          <span>Additional Planning Signals</span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
            <span>Signage, precedent, pipeline, grid &amp; incentives</span>
            <ChevronDown
              className="w-4 h-4 shrink-0 transition-transform duration-200 group-open:rotate-180"
              aria-hidden="true"
            />
          </span>
        </summary>
        <div className="space-y-4 border-t border-border-default p-3.5">
          {/* Compact Signage By-law Eligibility Summary & Expandable Blockers */}
          <SignageEligibilityCompactCard feature={feature} onSignIn={handleSignIn} />

          {/* Compact Link to Inclusionary Housing & SHRZ Incentive Calculator */}
          {(feature.id || feature.erfNumber) && (
            <div className="rounded-xl border border-border-default bg-canvas px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-fg-primary flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                  Inclusionary &amp; SHRZ Incentive Calculator
                </p>
                <p className="text-xs text-fg-secondary">
                  Compare density bonus, PT1/PT2 parking, DC rebate &amp; Section 13quat(3A)(a) tax relief.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigate(
                    `/app/parcel/${encodeURIComponent(String(feature.id || feature.erfNumber))}?tab=inclusionary`
                  )
                }
                className="min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated hover:bg-muted text-xs font-semibold text-fg-primary inline-flex items-center gap-1.5 shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] cursor-pointer"
              >
                <span>Open Calculator</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Statutory Development Precedent — official building-plan approval history */}
          <DevelopmentPrecedentSection
            feature={feature}
            onSignIn={handleSignIn}
            onSignUp={handleSignUp}
            onExportDossier={handleExportDossier}
          />

          {/* Live Submitted BDM & Land Use Pipeline (100m / 250m / 500m context) */}
          <DevelopmentPipelineSection
            feature={feature}
            onSignIn={handleSignIn}
            onSignUp={handleSignUp}
            onExportDossier={handleExportDossier}
          />

          {/* Live Electrical Grid Transmission & Distribution Capacity */}
          <GridCapacitySection
            feature={feature}
            onSignIn={handleSignIn}
            onSignUp={handleSignUp}
            onExportDossier={handleExportDossier}
          />
        </div>
      </details>

      {/* Segmented Sub-Navigation Control (PBI-026 / PBI-027 / PBI-028) */}
      <Tabs
        value={activeSubView}
        onValueChange={(value) =>
          setActiveSubView(
            value as 'rights_matrix' | 'departure_deltas' | 'opportunity_matrix' | 'massing_3d' | 'adaptive_reuse' | 'infrastructure_siting' | 'feasibility_dossier'
          )
        }
        className="space-y-4"
      >
        <TabsList
          variant="segmented"
          aria-label="Planning intelligence sub-views"
          className="w-full flex-wrap"
        >
          <TabsTrigger
            variant="segmented"
            value="rights_matrix"
            className="px-1.5 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-surface-50 data-[state=active]:border-primary-500"
          >
            Rights Matrix
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="departure_deltas"
            className="px-1.5 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-surface-50 data-[state=active]:border-primary-500"
          >
            Departures
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="opportunity_matrix"
            className="px-1.5 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-surface-50 data-[state=active]:border-primary-500"
          >
            Opportunity
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="massing_3d"
            className="px-1 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-surface-50 data-[state=active]:border-primary-500"
          >
            3D Massing
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="adaptive_reuse"
            className="px-1 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-fg-inverse data-[state=active]:border-primary-500"
          >
            Adaptive Reuse
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="infrastructure_siting"
            className="px-1.5 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-fg-inverse data-[state=active]:border-primary-500"
          >
            Infrastructure Siting
          </TabsTrigger>
          <TabsTrigger
            variant="segmented"
            value="feasibility_dossier"
            className="px-1 text-xs font-bold data-[state=active]:bg-primary-500 data-[state=active]:text-surface-50 data-[state=active]:border-primary-500"
          >
            Dossier
          </TabsTrigger>
        </TabsList>

        {/* Sub-View 1: Rights Matrix (DMS 2015) */}
        <TabsContent value="rights_matrix" className="mt-0">
          <PermitRightsMatrixView feature={feature} />
        </TabsContent>

        {/* Sub-View 2: Departure Deltas (Section 42 Simulator) */}
        <TabsContent value="departure_deltas" className="mt-0">
          <Suspense fallback={<SubViewLoadingFallback />}>
            <DepartureDeltaSimulator
              key={parcelSimulatorKey}
              parcel={feature}
              proposedHeightM={proposedHeightM}
              onProposedHeightChange={setProposedHeightM}
            />
          </Suspense>
        </TabsContent>

        {/* Sub-View 3: Opportunity Matrix (PBI-028 / FEAT-PERM-003) */}
        <TabsContent value="opportunity_matrix" className="mt-0">
          <Suspense fallback={<SubViewLoadingFallback />}>
            <OpportunityScoreCard parcel={feature} />
          </Suspense>
        </TabsContent>

        {/* Sub-View 4: 3D Massing Building Envelope (PBI-029 / FEAT-PLAN-001) */}
        <TabsContent value="massing_3d" className="mt-0">
          <Suspense fallback={<SubViewLoadingFallback />}>
            <Planning3DMassingView
              feature={feature}
              proposedHeightM={proposedHeightM}
              onProposedHeightChange={setProposedHeightM}
              onNavigateToDepartures={() => setActiveSubView('departure_deltas')}
              onNavigateToDossier={() => setIsExportModalOpen(true)}
              onSignIn={handleSignIn}
              onSignUp={handleSignUp}
              onExportDossier={handleExportDossier}
            />
          </Suspense>
        </TabsContent>

        {/* Sub-View 5: Adaptive Reuse Feasibility Workbench */}
        <TabsContent value="adaptive_reuse" className="mt-0">
          <Suspense fallback={<SubViewLoadingFallback />}>
            <AdaptiveReuseWorkbench
              feature={feature}
              onNavigateMapZone={() =>
                navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })
              }
            />
          </Suspense>
        </TabsContent>

        {/* Sub-View 5b: Infrastructure Siting (5G Mast, EV Charging Hub, Grid-Scale BESS) */}
        <TabsContent value="infrastructure_siting" className="mt-0">
          <Suspense fallback={<SubViewLoadingFallback />}>
            <InfrastructureSitingPanel feature={feature} />
          </Suspense>
        </TabsContent>

        {/* Sub-View 5: Feasibility Dossier */}
        <TabsContent value="feasibility_dossier" className="mt-0 space-y-4">
          {/* 1. Development Potential Score Hero Card */}
          <div className="p-4 rounded-xl border border-primary-500/30 bg-linear-to-br from-primary-500/10 via-elevated to-canvas dark:from-primary-900/40 dark:via-elevated dark:to-canvas shadow-sm relative overflow-hidden">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Urban Development Potential
                </span>
                <h3 className="text-base font-bold text-fg-primary mt-1">
                  ERF {feature.erfNumber || feature.id}
                </h3>
                <p className="text-xs text-surface-500 mt-0.5">
                  {feature.zoning || 'SR1'} • {feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || (feature.properties as any)?.extentM2 || 0}m²
                </p>
              </div>

              <div className="text-right">
                <div className="text-3xl font-extrabold text-primary-600 dark:text-primary-400 font-mono" role="status" aria-live="polite">
                  {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.developmentPotentialScore}` : '—'}
                  <span className="text-xs font-normal text-fg-secondary">/100</span>
                </div>
                <span className="text-[10px] font-semibold text-state-success">
                  {isLoadingPotential ? 'Evaluating…' : feasibilityTier}
                </span>
              </div>
            </div>

            {/* Sub-Score Bars */}
            {potentialProfile && (
              <div className="mt-4 pt-3 border-t border-border-default space-y-2 text-xs">
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">Zoning Envelope Capacity</span>
                    <span className="font-semibold text-fg-primary font-mono">
                      {potentialProfile.scoreBreakdown.zoningCapacityScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-primary-500 rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.zoningCapacityScore}%` }} 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">15-Min Transit & Amenities</span>
                    <span className="font-semibold text-fg-primary font-mono">
                      {potentialProfile.scoreBreakdown.accessibilityScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-state-success rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.accessibilityScore}%` }} 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">Climate & Catchment Resilience</span>
                    <span className="font-semibold text-fg-primary font-mono">
                      {potentialProfile.scoreBreakdown.climateResilienceScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-primary-500 rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.climateResilienceScore}%` }} 
                    />
                  </div>
                </div>
              </div>
            )}

            {potentialError && !isLoadingPotential && (
              <div role="alert" className="mt-4 p-3 rounded-lg border border-state-error/30 text-[11px] space-y-2">
                <p className="font-semibold">Potential evaluation unavailable: {potentialError}</p>
                <Button size="sm" variant="secondary" onClick={handleRetryPotential} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry evaluation
                </Button>
              </div>
            )}
            {!potentialProfile && !isLoadingPotential && !potentialError && !user && (
              <div role="status" className="mt-4 p-3 rounded-lg border border-dashed border-border-default text-[11px] text-fg-secondary space-y-2">
                <p>Sign in to view server-evaluated development potential scores for this parcel.</p>
                <Button size="sm" variant="secondary" onClick={handleSignIn} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  Sign in to evaluate
                </Button>
              </div>
            )}
            {!potentialProfile && !isLoadingPotential && !potentialError && user && (
              <p role="status" className="mt-4 p-3 rounded-lg border border-dashed border-border-default text-[11px] text-surface-500">
                [missing] Insufficient verified data to score this parcel. Scores are modeled estimates, not municipal determinations.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4">
              <Button
                size="sm"
                variant="primary"
                onClick={() => setIsExportModalOpen(true)}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] bg-primary-600 hover:bg-primary-500 text-white shadow-sm"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export Dossier</span>
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const extentValue = Number(feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 0);
                  const valuationValue = Number(feature.lastValuation || (feature.properties as any)?.currentValuationZar || 0);
                  const zoningValue = feature.zoning || feature.zoningCategory;
                  window.dispatchEvent(new CustomEvent('capewise:open-suitability-studio', {
                    detail: {
                      selectedParcel: {
                        erfNumber: feature.erfNumber || feature.id || '',
                        suburb: feature.suburb || feature.allotmentArea || '',
                        ...(zoningValue ? { zoningCode: zoningValue } : {}),
                        ...(Number.isFinite(extentValue) && extentValue > 0 ? { extentM2: extentValue } : {}),
                        ...(Number.isFinite(valuationValue) && valuationValue > 0 ? { valuationZar: valuationValue } : {}),
                        address: feature.address,
                      },
                      coordinates: feature.center ? [feature.center.lng, feature.center.lat] : null,
                    }
                  }));
                }}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] bg-primary-500/10 hover:bg-primary-500/20 text-primary-600 dark:text-primary-400 border-primary-500/30"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-primary-500" />
                <span>Suitability Studio</span>
              </Button>

              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate('/app/planning', { state: { selectedErf: feature } })}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <span>District Studio</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Button>
            </div>
            {potentialProfile && (
              <p className="mt-2 text-[10px] text-fg-secondary font-mono">Evaluated: {potentialProfile.dataFreshnessTimestamp} • {potentialProfile.licenseAttribution}</p>
            )}
          </div>

          {/* 3. 15-Minute City Snapshot */}
          <div className="bg-elevated rounded-xl border border-border-default p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-state-success" aria-hidden />
                15-Minute Urban Access (estimate)
              </span>
              <span className="text-xs font-bold font-mono text-state-success">
                {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.scoreBreakdown.accessibilityScore}/100` : '—'}
              </span>
            </div>

            {potentialProfile ? (
              <p className="text-[11px] text-fg-secondary leading-relaxed">
                <span className="font-mono text-fg-secondary">[estimate]</span> {potentialProfile.fifteenMinuteAccessSummary}
              </p>
            ) : (
              <p role="status" className="text-[11px] text-surface-500 italic">[missing] Accessibility snapshot unavailable until potential evaluation completes.</p>
            )}
            <p className="text-[10px] text-fg-secondary font-mono">Units: index 0–100, walking minutes, metres (m). Derived model — advisory only.</p>
          </div>

          {/* 4. Climate Resilience Snapshot */}
          <div className="bg-elevated rounded-xl border border-border-default p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
                <Waves className="w-4 h-4 text-primary-500" aria-hidden />
                Catchment & Climate Hazards (estimate)
              </span>
              <span className="text-xs font-bold text-primary-600">
                {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.scoreBreakdown.climateResilienceScore}/100 resilience` : '—'}
              </span>
            </div>

            {potentialProfile ? (
              <p className="text-[11px] text-surface-500 leading-relaxed">
                <span className="font-mono text-fg-secondary">[estimate]</span> {potentialProfile.climateExposureSummary} Statutory constraints: {potentialProfile.statutoryConstraints.join(' ')}
              </p>
            ) : (
              <p role="status" className="text-[11px] text-surface-500 italic">[missing] Climate snapshot unavailable until potential evaluation completes.</p>
            )}
            <p className="text-[10px] text-fg-secondary font-mono">Units: metres (m), return period years. Verify against CoCT catchment registers.</p>
          </div>

          {/* 4b. Statutory Environmental Floodlines & Coastal Setback Screener (PBI-016 / QDR-088) */}
          {envHazardAssessment && (
            <EnvironmentalHazardCard
              assessment={envHazardAssessment}
              parcelSg26={typeof feature.id === 'string' ? feature.id : undefined}
            />
          )}

          {/* 5. 1-Click Navigation to Full District Planning Studio */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate('/app/planning', { state: { selectedErf: feature } })}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-semibold text-xs transition-colors shadow-md shadow-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden />
              <span>Open Full District Planning Studio</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        </TabsContent>
      </Tabs>

      {/* Feasibility Dossier Export Modal (PBI-029 / FEAT-PERM-004) */}
      {isExportModalOpen && (
        <Suspense fallback={null}>
          <FeasibilityDossierExportModal
            isOpen={isExportModalOpen}
            onClose={() => setIsExportModalOpen(false)}
            feature={feature}
            opportunityScore={potentialProfile?.developmentPotentialScore}
          />
        </Suspense>
      )}
    </div>
  );
};
