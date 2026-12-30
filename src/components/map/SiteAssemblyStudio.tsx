/**
 * ============================================================
 * FILE: src/components/map/SiteAssemblyStudio.tsx
 * PURPOSE:
 *   Interactive Site Assembly, Statutory Bulk Optimization & Development
 *   Proforma Studio. Provides developers and municipal analysts with tools to
 *   assemble adjacent cadastral parcels, compute area-weighted blended As-Is
 *   baselines, model rezoning scenarios, evaluate live development proforma
 *   returns, save/reload workspace scenarios in Firestore, toggle 3D building
 *   envelopes, and execute AI statutory feasibility reviews.
 *
 * RESPONSIBILITIES:
 *   - Render assembled parcel chips with individual and aggregate metrics
 *   - Compute blended multi-zone As-Is baselines and flag non-contiguous parcels
 *   - Provide interactive rezoning scenario controls (zoning code, FAR, height, coverage)
 *   - Provide live development proforma inputs and return metrics with statutory disclaimer
 *   - Save, list, reload, update, and delete named assembly scenarios in Firestore
 *   - Render AI statutory planning feasibility report with By-Law citations
 *   - Export assembly dossier as PDF, CSV, or GeoJSON
 *
 * ARCHITECTURE ROLE:
 *   Mounted within RightDetailDrawer (PlanningTab and DealsTab) on the MapPage
 *   canvas for multi-parcel site assembly and feasibility modeling.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyStudio component
 *   - Blended As-Is baseline & non-contiguous boundary warning banner
 *   - Development Proforma inputs & live return metrics section
 *   - Saved Workspace Scenarios panel (tenant-scoped Firestore persistence)
 *   - ZoningParameterSliders & AIFeasibilityTab
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo)
 *   - lucide-react
 *   - @/services/siteAssemblyService
 *   - @/services/proformaExportService
 *   - @/hooks/useSiteAssemblies
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/types/siteAssembly
 *   - @/utils/formatters (formatZar, formatZarCompact)
 *
 * DATA FLOW:
 *   Input:
 *     parcels: AssembledParcel[], onRemoveParcel, onClearAssembly, onLoadParcels,
 *     onToggle3dEnvelope, is3dEnvelopeActive
 *   Output:
 *     Real-time bulk & proforma recalculations, Firestore scenario mutations,
 *     3D envelope state updates, PDF/CSV/GeoJSON downloads
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced single-parcel As-Is baseline with calculateBlendedAsIsBulk
 *     for 2+ parcels, added non-contiguous warning banner, interactive Development
 *     Proforma section, tenant-scoped Firestore scenario save/load/update/delete,
 *     and proforma/blended-baseline CSV & PDF export payloads.
 *   - 2026-12-29: Wired tiered unauthenticated 2-parcel consolidation yield preview
 *     via POST /api/permitwise/assembly/consolidation-yield with headline GFA delta card,
 *     locked sections callout, lazy-loaded R450 TIER_2_FEASIBILITY checkout CTA, plan
 *     upgrade links (Pro/Team/Enterprise), 3+ parcel guest limit prompt, and indicative
 *     statutory disclaimer.
 *   - Strictly adheres to Tailwind 4 primary-*, surface-50..900, state-*, and
 *     focus-ring token contracts.
 *
 * AI AGENT NOTES:
 *   - Preserves EPSG:4326 geometry data and rejects [0, 0] when saving or exporting GeoJSON.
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
  Calculator,
  Save,
  FolderOpen,
  RotateCcw,
} from 'lucide-react';
import {
  mergeParcelGeometries,
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  calculateDevelopmentProforma,
  createDefaultProformaInputs,
  getDefaultSalesRatePerSqm,
  assertValidAssemblyGeometries,
  generateStatutoryFeasibility,
} from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  BulkScenario,
  DevelopmentProformaInputs,
  SiteAssemblyProject,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';
import type { ConsolidationYieldGuestPreview } from '@/types/consolidationYield';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { downloadBlob } from '@/utils/blobDownload';
import {
  PROFORMA_ESTIMATE_DISCLAIMER,
  exportAssemblyCsv,
  exportAssemblyPdf,
} from '@/services/proformaExportService';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { IconButton } from '@/components/ui/IconButton';
import { useSiteAssemblies } from '@/hooks/useSiteAssemblies';
import { formatZar, formatZarCompact } from '@/utils/formatters';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

interface SiteAssemblyStudioProps {
  parcels: AssembledParcel[];
  onRemoveParcel: (id: string) => void;
  onClearAssembly: () => void;
  onLoadParcels?: (parcels: AssembledParcel[]) => void;
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive?: boolean;
  workspaceProjectId?: string | null;
}

const AVAILABLE_ZONING_CODES = ['SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'GB1', 'GB3', 'GB7', 'MU1', 'MU2'];

function parseNumericInput(raw: string): number {
  if (raw.trim() === '') return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export const SiteAssemblyStudio: React.FC<SiteAssemblyStudioProps> = ({
  parcels,
  onRemoveParcel,
  onClearAssembly,
  onLoadParcels,
  onToggle3dEnvelope,
  is3dEnvelopeActive = false,
  workspaceProjectId = null,
}) => {
  const [activeTab, setActiveTab] = useState<'bulk' | 'ai' | 'parcels'>('bulk');
  const [proposedZoning, setProposedZoning] = useState<string>('MU2');
  const [customFar, setCustomFar] = useState<number | null>(null);
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const [customCoverage, setCustomCoverage] = useState<number | null>(null);

  const [proformaInputs, setProformaInputs] = useState<DevelopmentProformaInputs>(() =>
    createDefaultProformaInputs(parcels, 'MU2'),
  );
  const [landCostEdited, setLandCostEdited] = useState<boolean>(false);
  const [salesRateEdited, setSalesRateEdited] = useState<boolean>(false);

  const [scenarioTitle, setScenarioTitle] = useState<string>('');
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [isSavingScenario, setIsSavingScenario] = useState<boolean>(false);
  const [deletingScenarioId, setDeletingScenarioId] = useState<string | null>(null);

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

  const {
    assemblies: savedScenarios,
    isLoading: isLoadingScenarios,
    error: scenariosError,
    createAssembly,
    updateAssembly,
    deleteAssembly,
  } = useSiteAssemblies(workspaceProjectId ?? undefined);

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

  // Sync default land acquisition cost when parcels change (unless user customized it)
  const parcelValuationSum = useMemo(
    () =>
      Math.round(
        parcels.reduce(
          (sum, p) => sum + (Number.isFinite(p.currentValuationZar) ? Math.max(0, p.currentValuationZar) : 0),
          0,
        ),
      ),
    [parcels],
  );

  useEffect(() => {
    if (!landCostEdited) {
      setProformaInputs((prev) =>
        prev.landAcquisitionCostZar === parcelValuationSum
          ? prev
          : { ...prev, landAcquisitionCostZar: parcelValuationSum },
      );
    }
  }, [parcelValuationSum, landCostEdited]);

  // Sync default sales rate when proposed zoning changes (unless user customized it)
  useEffect(() => {
    if (!salesRateEdited) {
      const benchmark = getDefaultSalesRatePerSqm(proposedZoning);
      setProformaInputs((prev) =>
        prev.salesRatePerSqmZar === benchmark ? prev : { ...prev, salesRatePerSqmZar: benchmark },
      );
    }
  }, [proposedZoning, salesRateEdited]);

  // Compute merged spatial properties
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = useMemo(() => {
    return mergeParcelGeometries(parcels);
  }, [parcels]);

  // Determine base zoning for single-parcel As-Is baseline
  const baseZoningCode = useMemo(() => {
    if (parcels.length === 0) return 'SR1';
    return parcels[0].currentZoning || 'SR1';
  }, [parcels]);

  // Compute As-Is Bulk Scenario (blended area-weighted baseline for 2+ parcels)
  const asIsScenario = useMemo(() => {
    if (parcels.length >= 2) {
      return calculateBlendedAsIsBulk(parcels);
    }
    return calculateScenarioBulk(combinedAreaSqm, baseZoningCode);
  }, [parcels, combinedAreaSqm, baseZoningCode]);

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

  // Compute live Development Proforma
  const proformaSummary = useMemo(() => {
    return calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);
  }, [proposedScenario.permissibleGlaSqm, proformaInputs]);

  // Notify parent of 3D envelope updates
  useEffect(() => {
    if (onToggle3dEnvelope && is3dEnvelopeActive) {
      onToggle3dEnvelope(true, proposedScenario);
    }
  }, [proposedScenario, is3dEnvelopeActive, onToggle3dEnvelope]);

  const handleProformaFieldChange = (
    field: keyof DevelopmentProformaInputs,
    rawValue: string,
  ) => {
    const value = parseNumericInput(rawValue);
    if (field === 'landAcquisitionCostZar') setLandCostEdited(true);
    if (field === 'salesRatePerSqmZar') setSalesRateEdited(true);
    setProformaInputs((prev) => ({ ...prev, [field]: value }));
  };

  const handleResetProformaDefaults = () => {
    setLandCostEdited(false);
    setSalesRateEdited(false);
    setProformaInputs(createDefaultProformaInputs(parcels, proposedZoning));
  };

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

  // Save or update scenario in Firestore
  const handleSaveScenario = async (mode: 'create' | 'update') => {
    if (!user) {
      toast({
        title: 'Sign in required',
        description:
          'Sign in to save assembly scenarios to your workspace. All bulk calculations, proforma modeling, and exports remain available in your browser.',
        variant: 'default',
      });
      return;
    }

    const effectiveTitle =
      scenarioTitle.trim() ||
      `Assembly (${parcels.map((p) => `Erf ${p.erfNumber}`).slice(0, 3).join(', ')}) — ${proposedScenario.zoningCode}`;

    setIsSavingScenario(true);
    try {
      const payload = {
        projectId: workspaceProjectId,
        title: effectiveTitle,
        parcels,
        combinedAreaSqm,
        combinedPerimeterMeters,
        mergedGeometry,
        asIsScenario,
        proposedScenario,
        proposedOverrides: {
          far: customFar,
          maxHeightMeters: customHeight,
          maxCoveragePercent: customCoverage,
        },
        comparison,
        proformaInputs,
        proformaSummary,
        ...(aiReport ? { feasibilityReport: aiReport } : {}),
      };

      if (mode === 'update' && activeScenarioId) {
        await updateAssembly(activeScenarioId, payload);
        setScenarioTitle(effectiveTitle);
        toast({
          title: 'Scenario Updated',
          description: `Updated "${effectiveTitle}" in your workspace.`,
          variant: 'default',
        });
      } else {
        const newId = await createAssembly(payload);
        setActiveScenarioId(newId);
        setScenarioTitle(effectiveTitle);
        toast({
          title: 'Scenario Saved',
          description: `Saved "${effectiveTitle}" to your workspace.`,
          variant: 'default',
        });
      }
    } catch (err) {
      toast({
        title: 'Unable to Save Scenario',
        description: err instanceof Error ? err.message : 'An unexpected error occurred while saving.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingScenario(false);
    }
  };

  // Load a saved scenario and restore parcels, overrides, proforma, and AI report
  const handleLoadScenario = (scenario: SiteAssemblyProject) => {
    if (onLoadParcels && scenario.parcels.length > 0) {
      onLoadParcels(scenario.parcels);
    }
    setActiveScenarioId(scenario.id);
    setScenarioTitle(scenario.title);
    setProposedZoning(scenario.proposedScenario.zoningCode || 'MU2');
    setCustomFar(scenario.proposedOverrides?.far ?? scenario.proposedScenario.far ?? null);
    setCustomHeight(
      scenario.proposedOverrides?.maxHeightMeters ?? scenario.proposedScenario.maxHeightMeters ?? null,
    );
    setCustomCoverage(
      scenario.proposedOverrides?.maxCoveragePercent ??
        scenario.proposedScenario.maxCoveragePercent ??
        null,
    );

    if (scenario.proformaInputs) {
      setLandCostEdited(true);
      setSalesRateEdited(true);
      setProformaInputs(scenario.proformaInputs);
    } else {
      setLandCostEdited(false);
      setSalesRateEdited(false);
      setProformaInputs(
        createDefaultProformaInputs(scenario.parcels, scenario.proposedScenario.zoningCode || 'MU2'),
      );
    }

    setAiReport(scenario.feasibilityReport ?? null);
    setActiveTab('bulk');

    toast({
      title: 'Scenario Loaded',
      description: `Restored "${scenario.title}" (${scenario.parcels.length} erven).`,
      variant: 'default',
    });
  };

  const handleDeleteScenario = async (scenario: SiteAssemblyProject) => {
    if (!user) return;
    setDeletingScenarioId(scenario.id);
    try {
      await deleteAssembly(scenario.id);
      if (activeScenarioId === scenario.id) {
        setActiveScenarioId(null);
      }
      toast({
        title: 'Scenario Deleted',
        description: `Removed "${scenario.title}" from your workspace.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'Unable to Delete Scenario',
        description: err instanceof Error ? err.message : 'Could not delete the saved scenario.',
        variant: 'destructive',
      });
    } finally {
      setDeletingScenarioId(null);
    }
  };

  // Export GeoJSON package
  const handleExportGeoJson = () => {
    if (!mergedGeometry) return;
    try {
      assertValidAssemblyGeometries(parcels, mergedGeometry);
      const exportData = {
        type: 'FeatureCollection',
        features: [
          {
            ...mergedGeometry,
            properties: {
              assemblyName: scenarioTitle.trim() || `Site Assembly - ${parcels.length} Parcels`,
              erven: parcels.map((p) => p.erfNumber),
              combinedAreaSqm,
              asIsZoning: asIsScenario.zoningCode,
              blendedFar: asIsScenario.blendedFar ?? asIsScenario.far,
              isContiguous: asIsScenario.isContiguous ?? true,
              asIsGlaSqm: asIsScenario.permissibleGlaSqm,
              proposedZoning: proposedScenario.zoningCode,
              proposedGlaSqm: proposedScenario.permissibleGlaSqm,
              glaLiftPercent: comparison.glaPercentageLift,
              estimatedUnits: proposedScenario.estimatedResidentialUnits,
              projectedGdvZar: proformaSummary.grossDevelopmentValueZar,
              netDevelopmentProfitZar: proformaSummary.netDevelopmentProfitZar,
              profitOnCostPercent: proformaSummary.profitOnCostPercent,
              residualLandValueZar: proformaSummary.residualLandValueZar,
            },
          },
          ...parcels.map((p) => p.geometry),
        ],
      };

      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      downloadBlob(blob, `capewise-assembly-${Date.now()}.geojson`);
    } catch (err) {
      toast({
        title: 'GeoJSON Export Failed',
        description: err instanceof Error ? err.message : 'Invalid parcel geometry coordinates.',
        variant: 'destructive',
      });
    }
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
        proformaInputs,
        proformaSummary,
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
        proformaInputs,
        proformaSummary,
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

  const renderSavedScenariosList = () => {
    if (!user) return null;
    if (isLoadingScenarios) {
      return (
        <p className="text-[11px] text-fg-secondary">Loading saved workspace scenarios…</p>
      );
    }
    if (scenariosError) {
      return (
        <p className="text-[11px] text-state-error">{scenariosError}</p>
      );
    }
    if (savedScenarios.length === 0) {
      return (
        <p className="text-[11px] text-fg-secondary">
          No saved scenarios in this workspace yet.
        </p>
      );
    }
    return (
      <div className="space-y-1.5">
        {savedScenarios.map((scenario) => {
          const isCurrent = activeScenarioId === scenario.id;
          return (
            <div
              key={scenario.id}
              className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors ${
                isCurrent
                  ? 'bg-primary-50 dark:bg-primary-950/40 border-primary-300 dark:border-primary-800'
                  : 'bg-canvas border-border-default'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-fg-primary truncate">
                  {scenario.title}
                </p>
                <p className="text-[10px] text-fg-secondary truncate">
                  {scenario.parcels.length} erven • {Math.round(scenario.combinedAreaSqm).toLocaleString()} m² •{' '}
                  {scenario.asIsScenario.zoningCode} → {scenario.proposedScenario.zoningCode}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleLoadScenario(scenario)}
                  className="inline-flex items-center gap-1 min-h-6 px-2 py-1 rounded-md text-[11px] font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <FolderOpen className="w-3 h-3" aria-hidden="true" />
                  <span>Open</span>
                </button>
                <IconButton
                  type="button"
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  label={`Delete scenario ${scenario.title}`}
                  title="Delete Scenario"
                  disabled={deletingScenarioId === scenario.id}
                  onClick={() => handleDeleteScenario(scenario)}
                  className="text-fg-secondary hover:text-state-error hover:bg-muted"
                />
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  if (parcels.length === 0) {
    return (
      <div className="flex flex-col p-6 bg-canvas rounded-xl border border-border-default space-y-4">
        <div className="flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-full bg-primary-100 dark:bg-primary-950/60 flex items-center justify-center text-primary-500 mb-3">
            <Building2 className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-semibold text-fg-primary mb-1">
            No Parcels in Assembly
          </h4>
          <p className="text-xs text-fg-secondary max-w-xs">
            Select parcels on the map canvas and click <span className="font-semibold text-primary-500">"Add to Assembly"</span> or Shift-Click to merge adjacent cadastral erven.
          </p>
        </div>

        {user && (
          <div className="pt-3 border-t border-border-default space-y-2">
            <h5 className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
              Saved Workspace Scenarios
            </h5>
            {renderSavedScenariosList()}
          </div>
        )}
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

          {/* Blended Baseline Indicator */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-200/60 text-[11px]">
            <span className="font-semibold text-surface-700">
              As-Is Baseline:{' '}
              <span className="text-primary-600 dark:text-primary-400">
                {asIsScenario.zoningCode === 'BLENDED'
                  ? `Blended (FAR ${(asIsScenario.blendedFar ?? asIsScenario.far).toFixed(2)})`
                  : `${asIsScenario.zoningCode} (FAR ${asIsScenario.far.toFixed(1)})`}
              </span>
            </span>
            <span className="tabular-nums font-mono text-surface-600">
              {asIsScenario.permissibleGlaSqm.toLocaleString()} m² GLA
            </span>
          </div>

          {/* Non-Contiguous Boundary Warning Banner */}
          {asIsScenario.isContiguous === false && (
            <div
              role="alert"
              className="mb-2.5 p-2.5 rounded-lg bg-state-warning/15 border border-state-warning/40 text-state-warning flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-[11px] leading-snug">
                <p className="font-bold">Non-Contiguous Parcel Selection</p>
                <p className="text-surface-700 dark:text-surface-300 mt-0.5">
                  Selected erven do not share a merged boundary. Consolidation and unified bulk rights require adjacent parcels.
                </p>
              </div>
            </div>
          )}

          {/* Tab Navigation */}
          <TabsList
            variant="segmented"
            aria-label="Site assembly studio views"
            className="w-full bg-surface-200/60 rounded-lg"
          >
            <TabsTrigger variant="segmented" value="bulk" className="flex-1 gap-1.5 px-2 text-xs">
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Bulk & Proforma</span>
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
          {/* TAB 1: BULK, REZONING, PROFORMA & SAVED SCENARIOS */}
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
                    <span className="text-lg font-bold text-surface-900 tabular-nums">
                      {proposedScenario.permissibleGlaSqm.toLocaleString()}
                    </span>
                    <span className="text-xs text-surface-500">m²</span>
                  </div>
                  <div className="flex items-center gap-1 mt-1 text-[11px] font-semibold text-state-success">
                    <TrendingUp className="w-3 h-3" />
                    <span>
                      {comparison.glaPercentageLift >= 0 ? '+' : ''}
                      {comparison.glaPercentageLift}% vs As-Is
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                    Residential Units
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold text-surface-900 tabular-nums">
                      {proposedScenario.estimatedResidentialUnits}
                    </span>
                    <span className="text-xs text-surface-500">units</span>
                  </div>
                  <div className="flex items-center gap-1 mt-1 text-[11px] font-semibold text-primary-500">
                    <Home className="w-3 h-3" />
                    <span>
                      {comparison.unitsDelta >= 0 ? '+' : ''}
                      {comparison.unitsDelta} added
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-surface-100/90 rounded-xl border border-surface-200">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-surface-500">
                    Required Parking
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold text-surface-900 tabular-nums">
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
                    <span className="text-lg font-bold text-surface-900 tabular-nums">
                      {formatZarCompact(proformaSummary.grossDevelopmentValueZar)}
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
                  <label
                    htmlFor="assembly-proposed-zoning"
                    className="text-xs font-bold text-surface-700"
                  >
                    Proposed Target Zoning
                  </label>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-100 dark:bg-primary-950 text-primary-600 dark:text-primary-400 font-semibold">
                    CoCT Scheme
                  </span>
                </div>

                <select
                  id="assembly-proposed-zoning"
                  value={proposedZoning}
                  onChange={(e) => {
                    setProposedZoning(e.target.value);
                    setCustomFar(null);
                    setCustomHeight(null);
                    setCustomCoverage(null);
                  }}
                  className="w-full text-xs py-2 px-3 rounded-lg bg-surface-50 border border-border-control text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                >
                  {AVAILABLE_ZONING_CODES.map((code) => (
                    <option key={code} value={code}>
                      {code} —{' '}
                      {code.startsWith('MU')
                        ? 'Mixed Use'
                        : code.startsWith('GB')
                        ? 'General Business'
                        : code.startsWith('GR')
                        ? 'General Residential'
                        : 'Single Residential'}
                    </option>
                  ))}
                </select>

                {/* Interactive Sliders */}
                <div className="space-y-2.5 pt-2 border-t border-surface-200">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-surface-500">Floor Factor (FAR)</span>
                      <span className="font-bold text-primary-500">
                        {proposedScenario.far.toFixed(1)}
                      </span>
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
                      <span className="font-bold text-primary-500">
                        {proposedScenario.maxHeightMeters}m ({proposedScenario.estimatedStoreys}{' '}
                        storeys)
                      </span>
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
                      <span className="font-bold text-primary-500">
                        {proposedScenario.maxCoveragePercent}%
                      </span>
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

              {/* Development Proforma Section */}
              <section
                aria-labelledby="assembly-proforma-heading"
                className="p-4 bg-elevated rounded-xl border border-border-default space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-primary-500" aria-hidden="true" />
                    <h4 id="assembly-proforma-heading" className="text-xs font-bold text-fg-primary">
                      Development Proforma
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetProformaDefaults}
                    className="inline-flex items-center gap-1 min-h-6 text-[11px] font-semibold text-fg-secondary hover:text-primary-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1.5 py-0.5"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Reset defaults</span>
                  </button>
                </div>

                {/* Configurable Cost & Revenue Inputs */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-land-cost"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      Land Acquisition (ZAR)
                    </label>
                    <input
                      id="proforma-land-cost"
                      type="number"
                      min={0}
                      step={50000}
                      value={proformaInputs.landAcquisitionCostZar}
                      onChange={(e) =>
                        handleProformaFieldChange('landAcquisitionCostZar', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-sales-rate"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      Sales Rate (ZAR/m²)
                    </label>
                    <input
                      id="proforma-sales-rate"
                      type="number"
                      min={0}
                      step={500}
                      value={proformaInputs.salesRatePerSqmZar}
                      onChange={(e) =>
                        handleProformaFieldChange('salesRatePerSqmZar', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-construction-cost"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      Construction (ZAR/m²)
                    </label>
                    <input
                      id="proforma-construction-cost"
                      type="number"
                      min={0}
                      step={500}
                      value={proformaInputs.hardConstructionCostPerSqmZar}
                      onChange={(e) =>
                        handleProformaFieldChange('hardConstructionCostPerSqmZar', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-dev-charges"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      CoCT Dev. Charges (ZAR)
                    </label>
                    <input
                      id="proforma-dev-charges"
                      type="number"
                      min={0}
                      step={25000}
                      value={proformaInputs.developmentChargesZar}
                      onChange={(e) =>
                        handleProformaFieldChange('developmentChargesZar', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-prof-fees"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      Professional Fees (%)
                    </label>
                    <input
                      id="proforma-prof-fees"
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={proformaInputs.professionalFeesPercent}
                      onChange={(e) =>
                        handleProformaFieldChange('professionalFeesPercent', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="proforma-contingency"
                      className="block text-[11px] font-medium text-fg-secondary"
                    >
                      Contingency (%)
                    </label>
                    <input
                      id="proforma-contingency"
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={proformaInputs.contingencyPercent}
                      onChange={(e) =>
                        handleProformaFieldChange('contingencyPercent', e.target.value)
                      }
                      className="w-full text-xs tabular-nums py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                    />
                  </div>
                </div>

                {/* Live Proforma Output Summary */}
                <div className="pt-2.5 border-t border-border-default grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Gross Dev. Value
                    </span>
                    <p
                      data-testid="proforma-gdv"
                      className="text-sm font-bold text-fg-primary tabular-nums mt-0.5"
                    >
                      {formatZar(proformaSummary.grossDevelopmentValueZar)}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Total Dev. Cost
                    </span>
                    <p
                      data-testid="proforma-total-cost"
                      className="text-sm font-bold text-fg-primary tabular-nums mt-0.5"
                    >
                      {formatZar(proformaSummary.totalDevelopmentCostZar)}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Net Dev. Profit
                    </span>
                    <p
                      data-testid="proforma-net-profit"
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        proformaSummary.netDevelopmentProfitZar >= 0
                          ? 'text-state-success'
                          : 'text-state-error'
                      }`}
                    >
                      {formatZar(proformaSummary.netDevelopmentProfitZar)}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Residual Land Value
                    </span>
                    <p
                      data-testid="proforma-residual-land"
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        proformaSummary.residualLandValueZar >= 0
                          ? 'text-primary-600 dark:text-primary-400'
                          : 'text-state-error'
                      }`}
                    >
                      {formatZar(proformaSummary.residualLandValueZar)}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Profit on Cost
                    </span>
                    <p
                      data-testid="proforma-poc"
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        proformaSummary.profitOnCostPercent >= 0
                          ? 'text-state-success'
                          : 'text-state-error'
                      }`}
                    >
                      {proformaSummary.profitOnCostPercent.toFixed(1)}%
                    </p>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-border-default">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-fg-secondary">
                      Profit on GDV
                    </span>
                    <p
                      data-testid="proforma-pogdv"
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        proformaSummary.profitOnGdvPercent >= 0
                          ? 'text-state-success'
                          : 'text-state-error'
                      }`}
                    >
                      {proformaSummary.profitOnGdvPercent.toFixed(1)}%
                    </p>
                  </div>
                </div>

                {/* Statutory Advisory Disclaimer */}
                <p className="text-[10px] leading-relaxed text-fg-secondary bg-muted rounded-lg p-2.5 border border-border-default">
                  {PROFORMA_ESTIMATE_DISCLAIMER}
                </p>
              </section>

              {/* Workspace Scenario Save & Load Section */}
              <section
                aria-labelledby="assembly-scenarios-heading"
                className="p-4 bg-elevated rounded-xl border border-border-default space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Save className="w-4 h-4 text-primary-500" aria-hidden="true" />
                    <h4 id="assembly-scenarios-heading" className="text-xs font-bold text-fg-primary">
                      Saved Scenarios
                    </h4>
                  </div>
                  {!user && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted text-fg-secondary font-semibold">
                      Sign in to save
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="assembly-scenario-title"
                    className="block text-[11px] font-medium text-fg-secondary"
                  >
                    Scenario Name
                  </label>
                  <input
                    id="assembly-scenario-title"
                    type="text"
                    placeholder={`e.g. ${proposedScenario.zoningCode} Conservative Case`}
                    value={scenarioTitle}
                    onChange={(e) => setScenarioTitle(e.target.value)}
                    className="w-full text-xs py-1.5 px-2.5 rounded-lg bg-canvas border border-border-control text-fg-primary placeholder:text-fg-placeholder focus-visible:ring-2 focus-visible:ring-focus-ring focus:outline-none"
                  />

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isSavingScenario}
                      onClick={() => handleSaveScenario(activeScenarioId ? 'update' : 'create')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isSavingScenario
                          ? 'Saving…'
                          : activeScenarioId
                          ? 'Update Scenario'
                          : 'Save Scenario'}
                      </span>
                    </button>

                    {activeScenarioId && user && (
                      <button
                        type="button"
                        disabled={isSavingScenario}
                        onClick={() => handleSaveScenario('create')}
                        className="inline-flex items-center justify-center gap-1 py-2 px-3 rounded-lg text-xs font-semibold bg-muted hover:bg-muted/80 text-fg-primary transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span>Save New</span>
                      </button>
                    )}
                  </div>
                </div>

                {user ? (
                  <div className="pt-2 border-t border-border-default space-y-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                      Workspace Scenarios ({savedScenarios.length})
                    </p>
                    {renderSavedScenariosList()}
                  </div>
                ) : (
                  <p className="text-[11px] text-fg-secondary">
                    Sign in to save and reload scenarios across sessions. All calculations and exports work without an account.
                  </p>
                )}
              </section>

              {/* 3D Massing & AI Action Bar */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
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
                  type="button"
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
                    type="button"
                    onClick={handleRunAiEvaluation}
                    disabled={isAiLoading}
                    className="inline-flex items-center gap-1.5 py-2 px-4 rounded-lg text-xs font-bold bg-primary-500 text-surface-50 hover:bg-primary-600 transition-colors disabled:opacity-50"
                  >
                    {isAiLoading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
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
                            <span className="font-bold">
                              {mix.percentage}% ({mix.allocatedGlaSqm.toLocaleString()} m²)
                            </span>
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
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                              hurdle.severity === 'HIGH'
                                ? 'bg-state-error-bg text-state-error'
                                : hurdle.severity === 'MEDIUM'
                                ? 'bg-state-warning/15 dark:bg-state-warning/20 text-state-warning'
                                : 'bg-state-success/15 dark:bg-state-success/20 text-state-success'
                            }`}
                          >
                            {hurdle.severity}
                          </span>
                        </div>
                        <p className="text-[10px] font-mono text-surface-500">
                          {hurdle.byLawReference}
                        </p>
                        <p className="text-xs text-surface-600">{hurdle.description}</p>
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
                      {parcel.suburb} • {parcel.areaSqm.toLocaleString()} m² • R
                      {(parcel.currentValuationZar / 1000000).toFixed(1)}M Val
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
