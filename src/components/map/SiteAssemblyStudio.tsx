/**
 * ============================================================
 * FILE: src/components/map/SiteAssemblyStudio.tsx
 * PURPOSE:
 *   Interactive Site Assembly & Statutory Bulk Optimization Studio.
 *   Provides developers and municipal analysts with tools to assemble
 *   adjacent cadastral parcels, compute joint development bulk under CoCT
 *   scheme rules, model rezoning scenarios, toggle 3D building envelopes,
 *   and execute AI statutory feasibility reviews.
 *
 * RESPONSIBILITIES:
 *   - Render assembled parcel chips with individual and aggregate metrics
 *   - Provide interactive rezoning scenario controls (zoning code, FAR, height, coverage)
 *   - Display real-time statutory metrics (GLA, units, bays, GDV, monthly rates)
 *   - Render AI statutory planning feasibility report with By-Law citations
 *   - Export assembly dossier as PDF, CSV, or GeoJSON
 *
 * ARCHITECTURE ROLE:
 *   Mounted within RightDetailDrawer on the MapPage canvas when multiple
 *   parcels are selected or when the Site Assembly Studio mode is active.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyStudio component
 *   - AssembledParcelsList
 *   - ScenarioComparisonCards
 *   - ZoningParameterSliders
 *   - AIFeasibilityTab
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo)
 *   - lucide-react (Building2, Layers, TrendingUp, Download, Trash2, CheckCircle2, AlertTriangle, ShieldCheck, FileText, ChevronRight)
 *   - @/services/siteAssemblyService (mergeParcelGeometries, calculateScenarioBulk, computeScenarioComparison, generateStatutoryFeasibility)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario, StatutoryFeasibilityReport)
 *   - @/utils/zoningLookup (ZONING_DATABASE)
 *
 * DATA FLOW:
 *   Input:
 *     parcels: AssembledParcel[], onRemoveParcel, onClearAssembly, onToggle3dEnvelope, is3dEnvelopeActive
 *   Output:
 *     Real-time recalculations, 3D envelope state updates, PDF/GeoJSON downloads
 *
 * CHANGE NOTES:
 *   - Strictly adheres to Tailwind 4 primary-* and surface-* token contracts
 *   - Includes numeric chart/gauge dimensions to avoid layout warnings
 *   - Migrated alert() dossier notification to useToast (Workstream A, 2026-09-04)
 *   - 2026-12-29: Wired tiered unauthenticated 2-parcel consolidation yield preview
 *     via POST /api/permitwise/assembly/consolidation-yield with headline GFA delta card,
 *     locked sections callout, lazy-loaded R450 TIER_2_FEASIBILITY checkout CTA, plan
 *     upgrade links (Pro/Team/Enterprise), 3+ parcel guest limit prompt, and indicative
 *     statutory disclaimer.
 *   - 2026-11-29 (unslop pass 8): M15 removed every decorative Sparkles glyph —
 *     the AI Planning Audit tab now leads with ShieldCheck and both run/generate
 *     actions with FileText (RefreshCw keeps the in-flight spin); M16-class no-op
 *     primary-600-to-primary-600 gradient on the Run AI button flattened to a solid
 *     primary-600 step; L17 narrowed all transition-all to transition-colors;
 *     off-system amber/emerald chips migrated to state-warning / state-success.
 *
 * AI AGENT NOTES:
 *   - Preserves EPSG:4326 geometry data when exporting GeoJSON
 * ============================================================
 */

import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { 
  Building2,
  Layers,
  TrendingUp, 
  Download, 
  Trash2, 
  AlertTriangle, 
  ShieldCheck, 
  FileText, 
  Box, 
  Car, 
  Home, 
  Coins, 
  RefreshCw,
  Clock,
  Lock,
  Info,
  RotateCcw
} from 'lucide-react';
import { 
  mergeParcelGeometries, 
  calculateScenarioBulk, 
  computeScenarioComparison, 
  generateStatutoryFeasibility 
} from '@/services/siteAssemblyService';
import type { 
  AssembledParcel, 
  BulkScenario, 
  StatutoryFeasibilityReport 
} from '@/types/siteAssembly';
import type { ConsolidationYieldGuestPreview } from '@/types/consolidationYield';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { downloadBlob } from '@/utils/blobDownload';
import { exportAssemblyCsv, exportAssemblyPdf } from '@/services/proformaExportService';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { IconButton } from '@/components/ui/IconButton';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

interface SiteAssemblyStudioProps {
  parcels: AssembledParcel[];
  onRemoveParcel: (id: string) => void;
  onClearAssembly: () => void;
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive?: boolean;
}

const AVAILABLE_ZONING_CODES = ['SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'GB1', 'GB3', 'GB7', 'MU1', 'MU2'];

export const SiteAssemblyStudio: React.FC<SiteAssemblyStudioProps> = ({
  parcels,
  onRemoveParcel,
  onClearAssembly,
  onToggle3dEnvelope,
  is3dEnvelopeActive = false
}) => {
  const [activeTab, setActiveTab] = useState<'bulk' | 'ai' | 'parcels'>('bulk');
  const [proposedZoning, setProposedZoning] = useState<string>('MU2');
  const [customFar, setCustomFar] = useState<number | null>(null);
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const [customCoverage, setCustomCoverage] = useState<number | null>(null);

  const [aiReport, setAiReport] = useState<StatutoryFeasibilityReport | null>(null);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  // Guest consolidation yield preview state (unauthenticated visitors on public /app/map)
  const authContext = useOptionalAuth();
  const user = authContext?.user ?? null;
  const isAuthenticated = Boolean(user);
  const inRouter = useInRouterContext();

  const [guestYieldPreview, setGuestYieldPreview] = useState<ConsolidationYieldGuestPreview | null>(null);
  const [guestLimitExceeded, setGuestLimitExceeded] = useState<boolean>(false);
  const [guestLimitMessage, setGuestLimitMessage] = useState<string | null>(null);
  const [isGuestYieldLoading, setIsGuestYieldLoading] = useState<boolean>(false);
  const [guestYieldError, setGuestYieldError] = useState<string | null>(null);
  const [guestYieldRetryTick, setGuestYieldRetryTick] = useState<number>(0);

  const { toast } = useToast();

  // Stable key for guest preview re-evaluation when assembled parcels change
  const guestParcelsSignature = useMemo(
    () =>
      parcels
        .map((p) => `${p.id}:${p.erfNumber}:${p.currentZoning}:${p.areaSqm}`)
        .join('|'),
    [parcels]
  );

  // Request tiered guest consolidation yield preview when 2+ parcels are assembled while signed out
  useEffect(() => {
    if (isAuthenticated || parcels.length < 2) {
      setGuestYieldPreview(null);
      setGuestLimitExceeded(false);
      setGuestLimitMessage(null);
      setIsGuestYieldLoading(false);
      setGuestYieldError(null);
      return;
    }

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const loadGuestPreview = async () => {
      setIsGuestYieldLoading(true);
      setGuestYieldError(null);

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          if (!cancelled) {
            setGuestYieldPreview(null);
            setGuestLimitExceeded(false);
            setGuestYieldError('Offline mode: statutory consolidation preview requires a network connection.');
          }
          return;
        }

        const payload = {
          parcels: parcels.map((p) => ({
            sg26: p.id,
            erfNumber: p.erfNumber,
            allotmentArea: p.suburb,
            zoningCode: p.currentZoning,
            areaSqm: p.areaSqm,
            geometry: p.geometry,
          })),
        };

        const res = await fetch('/api/permitwise/assembly/consolidation-yield', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          ...(controller ? { signal: controller.signal } : {}),
        });

        if (cancelled) return;

        const json = await res.json().catch(() => null);
        if (cancelled) return;

        if (res.ok && json?.success && json?.data?.accessTier === 'GUEST_PREVIEW') {
          setGuestYieldPreview(json.data as ConsolidationYieldGuestPreview);
          setGuestLimitExceeded(false);
          setGuestLimitMessage(null);
          setGuestYieldError(null);
        } else if (res.status === 403 && json?.code === 'GUEST_PARCEL_LIMIT_EXCEEDED') {
          setGuestYieldPreview(null);
          setGuestLimitExceeded(true);
          setGuestLimitMessage(
            typeof json?.error === 'string'
              ? json.error
              : 'Guest consolidation preview supports up to 2 parcels. Sign in or upgrade to Pro (R299/mo), Team (R660/mo), or Enterprise (R1,990/mo) to unlock up to 20 parcels.'
          );
          setGuestYieldError(null);
        } else {
          setGuestYieldPreview(null);
          setGuestLimitExceeded(false);
          setGuestYieldError(
            typeof json?.error === 'string'
              ? json.error
              : 'Unable to load statutory consolidation yield preview.'
          );
        }
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setGuestYieldPreview(null);
        setGuestLimitExceeded(false);
        setGuestYieldError('Unable to reach the statutory consolidation service right now.');
      } finally {
        if (!cancelled) {
          setIsGuestYieldLoading(false);
        }
      }
    };

    void loadGuestPreview();

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [isAuthenticated, guestParcelsSignature, guestYieldRetryTick, parcels]);

  // Compute merged spatial properties
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = useMemo(() => {
    return mergeParcelGeometries(parcels);
  }, [parcels]);

  // Determine dominant base zoning for As-Is baseline
  const baseZoningCode = useMemo(() => {
    if (parcels.length === 0) return 'SR1';
    return parcels[0].currentZoning || 'SR1';
  }, [parcels]);

  // Compute As-Is Bulk Scenario
  const asIsScenario = useMemo(() => {
    return calculateScenarioBulk(combinedAreaSqm, baseZoningCode);
  }, [combinedAreaSqm, baseZoningCode]);

  // Compute Proposed Rezoning Scenario
  const proposedScenario = useMemo(() => {
    const overrides: Partial<BulkScenario> = {};
    if (customFar !== null) overrides.far = customFar;
    if (customHeight !== null) overrides.maxHeightMeters = customHeight;
    if (customCoverage !== null) overrides.maxCoveragePercent = customCoverage;
    return calculateScenarioBulk(combinedAreaSqm, proposedZoning, overrides);
  }, [combinedAreaSqm, proposedZoning, customFar, customHeight, customCoverage]);

  // Compute Delta Comparison
  const comparison = useMemo(() => {
    return computeScenarioComparison(asIsScenario, proposedScenario);
  }, [asIsScenario, proposedScenario]);

  // Notify parent of 3D envelope updates
  useEffect(() => {
    if (onToggle3dEnvelope && is3dEnvelopeActive) {
      onToggle3dEnvelope(true, proposedScenario);
    }
  }, [proposedScenario, is3dEnvelopeActive, onToggle3dEnvelope]);

  // Trigger AI evaluation
  const handleRunAiEvaluation = async () => {
    setIsAiLoading(true);
    try {
      const report = await generateStatutoryFeasibility(parcels, asIsScenario, proposedScenario, comparison);
      setAiReport(report);
      setActiveTab('ai');
    } catch (err) {
      console.error('[SiteAssemblyStudio] AI Evaluation Error:', err);
    } finally {
      setIsAiLoading(false);
    }
  };

  // Export GeoJSON package
  const handleExportGeoJson = () => {
    if (!mergedGeometry) return;
    const exportData = {
      type: 'FeatureCollection',
      features: [
        {
          ...mergedGeometry,
          properties: {
            assemblyName: `Site Assembly - ${parcels.length} Parcels`,
            erven: parcels.map(p => p.erfNumber),
            combinedAreaSqm,
            asIsZoning: asIsScenario.zoningCode,
            asIsGlaSqm: asIsScenario.permissibleGlaSqm,
            proposedZoning: proposedScenario.zoningCode,
            proposedGlaSqm: proposedScenario.permissibleGlaSqm,
            glaLiftPercent: comparison.glaPercentageLift,
            estimatedUnits: proposedScenario.estimatedResidentialUnits,
            projectedGdvZar: proposedScenario.estimatedGdvZar
          }
        },
        ...parcels.map(p => p.geometry)
      ]
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `capewise-assembly-${Date.now()}.geojson`);
  };

  // Export CSV feasibility table
  const handleExportCsv = () => {
    try {
      const filename = exportAssemblyCsv({
        parcels,
        combinedAreaSqm,
        combinedPerimeterMeters,
        asIsScenario,
        proposedScenario,
        comparison,
        aiReport,
      });
      toast({
        title: 'CSV Exported',
        description: `Downloaded ${filename} (${parcels.length} assembled erven).`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'CSV Export Failed',
        description: err instanceof Error ? err.message : 'Unable to generate assembly CSV.',
        variant: 'destructive',
      });
    }
  };

  // Export vector PDF dossier
  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    try {
      const filename = await exportAssemblyPdf({
        parcels,
        combinedAreaSqm,
        combinedPerimeterMeters,
        asIsScenario,
        proposedScenario,
        comparison,
        aiReport,
      });
      toast({
        title: 'PDF Dossier Downloaded',
        description: `Saved ${filename} (${parcels.length}-Erf assembly, ${combinedAreaSqm.toLocaleString()} m²).`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description: err instanceof Error ? err.message : 'Unable to build assembly PDF dossier.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  if (parcels.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center bg-surface-50 rounded-xl border border-surface-200">
        <div className="w-12 h-12 rounded-full bg-primary-100 dark:bg-primary-950/60 flex items-center justify-center text-primary-500 mb-3">
          <Building2 className="w-6 h-6" />
        </div>
        <h4 className="text-sm font-semibold text-surface-900 mb-1">
          No Parcels in Assembly
        </h4>
        <p className="text-xs text-surface-500 dark:text-surface-400 max-w-xs mb-4">
          Select parcels on the map canvas and click <span className="font-semibold text-primary-500">"Add to Assembly"</span> or Shift-Click to merge adjacent cadastral erven.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-surface-50 text-surface-900 overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as 'bulk' | 'ai' | 'parcels')}
        className="flex flex-col flex-1 min-h-0"
      >
      {/* Studio Header */}
      <div className="p-4 border-b border-surface-200 bg-surface-100/70">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary-500 flex items-center justify-center text-surface-50 shadow-sm">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold tracking-tight">Site Assembly Studio</h3>
              <p className="text-[11px] text-surface-500 dark:text-surface-400">
                {parcels.length} Erven Combined • {combinedAreaSqm.toLocaleString()} m² Total Area
              </p>
            </div>
          </div>
          <IconButton
            type="button"
            size="sm"
            variant="ghost"
            icon={Trash2}
            label="Clear site assembly"
            title="Clear Assembly"
            onClick={onClearAssembly}
            className="text-surface-400 hover:text-state-error hover:bg-surface-200"
          />
        </div>

        {/* Tab Navigation */}
        <TabsList
          variant="segmented"
          aria-label="Site assembly studio views"
          className="w-full bg-surface-200/60 rounded-lg"
        >
          <TabsTrigger variant="segmented" value="bulk" className="flex-1 gap-1.5 px-2 text-xs">
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Bulk & Rezoning</span>
          </TabsTrigger>
          <TabsTrigger variant="segmented" value="ai" className="flex-1 gap-1.5 px-2 text-xs">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI Planning Audit</span>
          </TabsTrigger>
          <TabsTrigger variant="segmented" value="parcels" className="flex-1 gap-1.5 px-2 text-xs">
            <Box className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Parcels ({parcels.length})</span>
          </TabsTrigger>
        </TabsList>
      </div>

      {/* Main Studio Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* TAB 1: BULK & REZONING MODELING */}
        <TabsContent value="bulk" className="mt-0">
          <div className="space-y-4">
            {/* Tiered Guest Consolidation Yield Preview (Unauthenticated /app/map visitors) */}
            {!isAuthenticated && parcels.length >= 2 && (
              <div
                data-testid="guest-consolidation-yield-section"
                className="space-y-2.5"
              >
                {isGuestYieldLoading && (
                  <div className="p-3 rounded-xl bg-elevated border border-border-default flex items-center gap-2 text-xs text-fg-secondary">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
                    <span>Calculating statutory DMS 2015 consolidation yield preview...</span>
                  </div>
                )}

                {!isGuestYieldLoading && guestLimitExceeded && (
                  <div
                    data-testid="guest-parcel-limit-card"
                    className="p-3.5 rounded-xl bg-muted border border-primary-500/30 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-fg-primary">
                        <Lock className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                        2-Parcel Guest Preview Limit
                      </span>
                      <span className="text-caption font-mono px-1.5 py-0.5 rounded bg-elevated border border-border-default text-fg-secondary">
                        {parcels.length} selected
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      {guestLimitMessage ||
                        'Guest consolidation preview supports up to 2 parcels. Sign in or upgrade to Pro (R299/mo), Team (R660/mo), or Enterprise (R1,990/mo) to unlock multi-parcel assembly for up to 20 parcels.'}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {inRouter ? (
                        <Link
                          to="/sign-in"
                          className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary transition-colors focus-ring"
                        >
                          Sign in
                        </Link>
                      ) : (
                        <a
                          href="/sign-in"
                          className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary transition-colors focus-ring"
                        >
                          Sign in
                        </a>
                      )}
                      {inRouter ? (
                        <Link
                          to="/pricing"
                          className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold border border-border-control bg-elevated hover:bg-muted text-fg-primary transition-colors focus-ring"
                        >
                          Upgrade (Pro R299/mo · Team R660/mo · Enterprise R1,990/mo)
                        </Link>
                      ) : (
                        <a
                          href="/pricing"
                          className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold border border-border-control bg-elevated hover:bg-muted text-fg-primary transition-colors focus-ring"
                        >
                          Upgrade (Pro R299/mo · Team R660/mo · Enterprise R1,990/mo)
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {!isGuestYieldLoading && guestYieldPreview && (
                  <div
                    data-testid="guest-consolidation-preview-card"
                    className="p-3.5 rounded-xl bg-elevated border border-primary-500/30 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <TrendingUp className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
                        <h4 className="text-xs font-bold text-fg-primary">
                          Statutory Consolidation Yield Preview
                        </h4>
                      </div>
                      <span className="text-caption font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-950 text-primary-600 dark:text-primary-400 font-semibold">
                        Guest Preview
                      </span>
                    </div>

                    {/* Headline GFA Delta Metrics */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                        <span className="text-caption uppercase tracking-wider font-semibold text-fg-secondary">
                          Combined Area
                        </span>
                        <div className="text-sm font-bold text-fg-primary mt-0.5">
                          {guestYieldPreview.baseline.totalAreaSqm.toLocaleString()} m²
                        </div>
                        <div className="text-xs text-fg-secondary">
                          Base zoning: {guestYieldPreview.consolidated.primaryZoningCode}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                        <span className="text-caption uppercase tracking-wider font-semibold text-fg-secondary">
                          Headline GFA Lift
                        </span>
                        <div className="text-sm font-bold text-state-success mt-0.5">
                          {guestYieldPreview.lift.gfaLiftSqm >= 0 ? '+' : ''}
                          {guestYieldPreview.lift.gfaLiftSqm.toLocaleString()} m²
                        </div>
                        <div className="text-xs font-semibold text-state-success">
                          {guestYieldPreview.lift.gfaLiftPercent >= 0 ? '+' : ''}
                          {guestYieldPreview.lift.gfaLiftPercent}% vs baseline
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                        <span className="text-caption uppercase tracking-wider font-semibold text-fg-secondary">
                          Baseline GFA
                        </span>
                        <div className="text-sm font-bold text-fg-primary mt-0.5">
                          {guestYieldPreview.baseline.totalPermissibleGfaSqm.toLocaleString()} m²
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                        <span className="text-caption uppercase tracking-wider font-semibold text-fg-secondary">
                          Consolidated GFA
                        </span>
                        <div className="text-sm font-bold text-fg-primary mt-0.5">
                          {guestYieldPreview.consolidated.permissibleGfaSqm.toLocaleString()} m²
                        </div>
                      </div>
                    </div>

                    {/* Locked Sections Callout & R450 TIER_2_FEASIBILITY Checkout CTA */}
                    <div className="p-2.5 rounded-lg bg-muted border border-primary-500/30 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-fg-primary">
                          <Lock className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                          Full Consolidation Intelligence Locked
                        </span>
                        <span className="text-caption font-mono text-fg-secondary">DMS 2015</span>
                      </div>
                      <p className="text-xs text-fg-secondary leading-relaxed">
                        Unlock Item 22 dissolved setback expansion, the 1,000 m² rezoning ladder ({guestYieldPreview.lockedFeatures.rezoningLadderCount} target zones), per-parcel breakdown, and full contiguity advisories.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          onClick={() => setIsCheckoutOpen(true)}
                          className="text-xs font-semibold min-h-[44px] px-4 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          Get R450 Feasibility Dossier
                        </Button>
                        {inRouter ? (
                          <Link
                            to="/sign-in"
                            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold border border-border-control bg-elevated hover:bg-muted text-fg-primary transition-colors focus-ring"
                          >
                            Sign in
                          </Link>
                        ) : (
                          <a
                            href="/sign-in"
                            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-xs font-semibold border border-border-control bg-elevated hover:bg-muted text-fg-primary transition-colors focus-ring"
                          >
                            Sign in
                          </a>
                        )}
                      </div>
                      <div className="text-xs text-fg-secondary pt-0.5">
                        Need up to 20 parcels?{' '}
                        {inRouter ? (
                          <Link to="/pricing" className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">
                            Compare Pro (R299/mo), Team (R660/mo) &amp; Enterprise (R1,990/mo)
                          </Link>
                        ) : (
                          <a href="/pricing" className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">
                            Compare Pro (R299/mo), Team (R660/mo) &amp; Enterprise (R1,990/mo)
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Indicative Statutory Disclaimer (WD_STAT_01_NO_PI_CLEARED=false / ANNEXURE6_FIXED_UTILITIES_VERIFIED=false) */}
                    <div className="p-2.5 rounded-lg border border-border-default bg-canvas text-caption text-fg-secondary space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                        <Info className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                        <span>Indicative Statutory Preview</span>
                      </div>
                      <p>{guestYieldPreview.indicativeDisclaimer}</p>
                    </div>
                  </div>
                )}

                {!isGuestYieldLoading && guestYieldError && !guestLimitExceeded && !guestYieldPreview && (
                  <div className="p-3 rounded-xl bg-elevated border border-border-default flex items-center justify-between gap-2 text-xs text-fg-secondary">
                    <span>{guestYieldError}</span>
                    <button
                      type="button"
                      onClick={() => setGuestYieldRetryTick((prev) => prev + 1)}
                      className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg text-xs font-semibold border border-border-control bg-canvas hover:bg-muted text-fg-primary shrink-0 transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Quick Metric Highlights */}
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                  Permissible GLA
                </span>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-lg font-bold text-surface-900">
                    {proposedScenario.permissibleGlaSqm.toLocaleString()}
                  </span>
                  <span className="text-xs text-surface-500">m²</span>
                </div>
                <div className="flex items-center gap-1 mt-1 text-[11px] font-semibold text-state-success">
                  <TrendingUp className="w-3 h-3" />
                  <span>+{comparison.glaPercentageLift}% vs As-Is</span>
                </div>
              </div>

              <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                  Residential Units
                </span>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-lg font-bold text-surface-900">
                    {proposedScenario.estimatedResidentialUnits}
                  </span>
                  <span className="text-xs text-surface-500">units</span>
                </div>
                <div className="flex items-center gap-1 mt-1 text-[11px] font-semibold text-primary-500">
                  <Home className="w-3 h-3" />
                  <span>+{comparison.unitsDelta} added</span>
                </div>
              </div>

              <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                  Required Parking
                </span>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-lg font-bold text-surface-900">
                    {proposedScenario.requiredParkingBays}
                  </span>
                  <span className="text-xs text-surface-500">bays</span>
                </div>
                <div className="flex items-center gap-1 mt-1 text-[11px] text-surface-500">
                  <Car className="w-3 h-3" />
                  <span>PT1/PT2 Concessions</span>
                </div>
              </div>

              <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                  Projected GDV
                </span>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="text-lg font-bold text-surface-900">
                    R{(proposedScenario.estimatedGdvZar / 1000000).toFixed(1)}M
                  </span>
                </div>
                <div className="flex items-center gap-1 mt-1 text-[11px] font-semibold text-state-success">
                  <Coins className="w-3 h-3" />
                  <span>+R{(comparison.gdvDeltaZar / 1000000).toFixed(1)}M Lift</span>
                </div>
              </div>
            </div>

            {/* Rezoning Selector Card */}
            <div className="p-4 bg-surface-100/60 rounded-xl border border-surface-200 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-surface-700">
                  Proposed Target Zoning
                </label>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-100 dark:bg-primary-950 text-primary-600 dark:text-primary-400 font-semibold">
                  CoCT Scheme
                </span>
              </div>

              <select
                value={proposedZoning}
                onChange={(e) => {
                  setProposedZoning(e.target.value);
                  setCustomFar(null);
                  setCustomHeight(null);
                  setCustomCoverage(null);
                }}
                className="w-full text-xs py-2 px-3 rounded-lg bg-surface-50 border border-border-control text-surface-900 focus:ring-2 focus:ring-primary-500 focus:outline-none"
              >
                {AVAILABLE_ZONING_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code} — {code.startsWith('MU') ? 'Mixed Use' : code.startsWith('GB') ? 'General Business' : code.startsWith('GR') ? 'General Residential' : 'Single Residential'}
                  </option>
                ))}
              </select>

              {/* Interactive Sliders */}
              <div className="space-y-2.5 pt-2 border-t border-surface-200">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-surface-500">Floor Factor (FAR)</span>
                    <span className="font-bold text-primary-500">{proposedScenario.far.toFixed(1)}</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Floor Factor (FAR)"
                    min="0.5"
                    max="6.0"
                    step="0.1"
                    value={proposedScenario.far}
                    onChange={(e) => setCustomFar(parseFloat(e.target.value))}
                    className="w-full accent-primary-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-surface-500">Max Height Envelope</span>
                    <span className="font-bold text-primary-500">{proposedScenario.maxHeightMeters}m ({proposedScenario.estimatedStoreys} storeys)</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Max Height Envelope"
                    min="8"
                    max="45"
                    step="1"
                    value={proposedScenario.maxHeightMeters}
                    onChange={(e) => setCustomHeight(parseFloat(e.target.value))}
                    className="w-full accent-primary-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-surface-500">Ground Coverage</span>
                    <span className="font-bold text-primary-500">{proposedScenario.maxCoveragePercent}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Ground Coverage"
                    min="30"
                    max="100"
                    step="5"
                    value={proposedScenario.maxCoveragePercent}
                    onChange={(e) => setCustomCoverage(parseFloat(e.target.value))}
                    className="w-full accent-primary-500"
                  />
                </div>
              </div>
            </div>

            {/* 3D Massing & AI Action Bar */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (onToggle3dEnvelope) {
                    onToggle3dEnvelope(!is3dEnvelopeActive, proposedScenario);
                  }
                }}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold border transition-colors ${
                  is3dEnvelopeActive
                    ? 'bg-primary-500 text-surface-50 border-primary-600 shadow-sm'
                    : 'bg-surface-100 text-surface-700 border-surface-300 hover:bg-surface-200'
                }`}
              >
                <Box className="w-4 h-4" />
                <span>{is3dEnvelopeActive ? '3D Envelope ON' : 'Show 3D Envelope'}</span>
              </button>

              <button
                onClick={handleRunAiEvaluation}
                disabled={isAiLoading}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-surface-50 shadow-sm transition-colors disabled:opacity-50"
              >
                {isAiLoading ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                <span>Run AI Feasibility</span>
              </button>
            </div>
          </div>
        </TabsContent>

        {/* TAB 2: AI STATUTORY PLANNING FEASIBILITY */}
        <TabsContent value="ai" className="mt-0">
          <div className="space-y-4">
            {!aiReport ? (
              <div className="p-6 text-center bg-surface-100/60 rounded-xl border border-surface-200">
                <FileText className="w-8 h-8 text-surface-400 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-surface-900 mb-1">
                  AI Planning Review Not Generated
                </h4>
                <p className="text-[11px] text-surface-500 mb-4">
                  Run Gemini 2.5 Pro statutory analysis to evaluate CoCT Municipal Planning By-Law risks, bulk infrastructure DC levies, and optimal tenant mix.
                </p>
                <button
                  onClick={handleRunAiEvaluation}
                  disabled={isAiLoading}
                  className="inline-flex items-center gap-1.5 py-2 px-4 rounded-lg text-xs font-bold bg-primary-500 text-surface-50 hover:bg-primary-600 transition-colors disabled:opacity-50"
                >
                  {isAiLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                  <span>Generate Feasibility Audit</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Feasibility Score Card */}
                <div className="p-3 bg-surface-100/80 rounded-xl border border-surface-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-primary-100 dark:bg-primary-950/80 flex items-center justify-center text-primary-500 font-black text-lg border border-primary-200 dark:border-primary-800">
                      {aiReport.overallFeasibilityScore}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold">Feasibility Index</span>
                        {aiReport.isOfflineFallback && (
                          <span className="text-[10px] px-1.5 py-0.2 bg-state-warning/15 dark:bg-state-warning/20 text-state-warning rounded">
                            CoCT Heuristic Model
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-state-success font-semibold">
                        {aiReport.recommendationRating.replace(/_/g, ' ')}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-surface-500">
                    <Clock className="w-3.5 h-3.5" />
                    <span>~{aiReport.estimatedTimelineMonths} mo</span>
                  </div>
                </div>

                {/* Commentary */}
                <div className="p-3 bg-surface-100/50 rounded-xl border border-surface-200 text-xs leading-relaxed text-surface-700">
                  {aiReport.summaryCommentary}
                </div>

                {/* Recommended Development Mix */}
                <div className="p-3 bg-surface-100/50 rounded-xl border border-surface-200 space-y-2">
                  <h5 className="text-[11px] font-bold text-surface-600 uppercase tracking-wider">
                    Recommended Space Allocation
                  </h5>
                  <div className="space-y-1.5">
                    {aiReport.recommendedMix.map((mix, idx) => (
                      <div key={idx} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-surface-700">{mix.category}</span>
                          <span className="font-bold">{mix.percentage}% ({mix.allocatedGlaSqm.toLocaleString()} m²)</span>
                        </div>
                        <div className="h-1.5 w-full bg-surface-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-primary-500 rounded-full"
                            style={{ width: `${mix.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Statutory By-Law Hurdles */}
                <div className="space-y-2">
                  <h5 className="text-[11px] font-bold text-surface-600 uppercase tracking-wider">
                    Statutory & By-Law Risk Analysis
                  </h5>
                  {aiReport.statutoryHurdles.map((hurdle, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-surface-100/70 rounded-xl border border-surface-200 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          {hurdle.severity === 'HIGH' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-state-error" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 text-state-success" />
                          )}
                          <span className="text-xs font-bold">{hurdle.title}</span>
                        </div>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                          hurdle.severity === 'HIGH'
                            ? 'bg-state-error-bg text-state-error'
                            : hurdle.severity === 'MEDIUM'
                            ? 'bg-state-warning/15 dark:bg-state-warning/20 text-state-warning'
                            : 'bg-state-success/15 dark:bg-state-success/20 text-state-success'
                        }`}>
                          {hurdle.severity}
                        </span>
                      </div>
                      <p className="text-[10px] font-mono text-surface-500">
                        {hurdle.byLawReference}
                      </p>
                      <p className="text-xs text-surface-600">
                        {hurdle.description}
                      </p>
                      <div className="p-2 bg-primary-50 dark:bg-primary-950/40 rounded-lg text-[11px] text-primary-700 dark:text-primary-300 border border-primary-200 dark:border-primary-900">
                        <span className="font-semibold">Mitigation: </span>
                        {hurdle.mitigationStrategy}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </TabsContent>

        {/* TAB 3: ASSEMBLED PARCELS LIST */}
        <TabsContent value="parcels" className="mt-0">
          <div className="space-y-2">
            {parcels.map((parcel) => (
              <div
                key={parcel.id}
                className="p-3 bg-surface-100/70 rounded-xl border border-surface-200 flex items-center justify-between"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold">Erf {parcel.erfNumber}</span>
                    <span className="text-[10px] px-1.5 py-0.2 bg-surface-200 rounded font-semibold">
                      {parcel.currentZoning}
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500">
                    {parcel.suburb} • {parcel.areaSqm.toLocaleString()} m² • R{(parcel.currentValuationZar / 1000000).toFixed(1)}M Val
                  </p>
                </div>
                <IconButton
                  type="button"
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  label={`Remove Erf ${parcel.erfNumber} from assembly`}
                  title="Remove Parcel"
                  onClick={() => onRemoveParcel(parcel.id)}
                  className="text-surface-400 hover:text-state-error hover:bg-surface-200"
                />
              </div>
            ))}
          </div>
        </TabsContent>
      </div>
      </Tabs>

      {/* Studio Footer Action Bar */}
      <div className="p-3 border-t border-surface-200 bg-surface-100/90 flex items-center gap-2">
        <button
          type="button"
          onClick={handleExportGeoJson}
          disabled={isExportingPdf}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold bg-surface-200 hover:bg-surface-300 dark:hover:bg-surface-600 text-surface-800 transition-colors disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Export GeoJSON</span>
        </button>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={isExportingPdf}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold bg-surface-200 hover:bg-surface-300 dark:hover:bg-surface-600 text-surface-800 transition-colors disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Export CSV</span>
        </button>

        <button
          type="button"
          onClick={handleExportPdf}
          disabled={isExportingPdf}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold bg-primary-500 hover:bg-primary-600 text-surface-50 transition-colors shadow-sm disabled:opacity-50"
        >
          {isExportingPdf ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{isExportingPdf ? 'Building PDF...' : 'PDF Dossier'}</span>
        </button>
      </div>
      {/* Lazy-loaded R450 Tier 2 Feasibility Dossier Checkout Modal */}
      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={parcels[0]?.erfNumber || ''}
            suburb={parcels[0]?.suburb || ''}
            user={user}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
