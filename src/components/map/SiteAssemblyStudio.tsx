/**
 * ============================================================
 * FILE: src/components/map/SiteAssemblyStudio.tsx
 * PURPOSE:
 *   Interactive Site Assembly & Statutory Bulk Optimization Studio.
 *   Provides developers and municipal analysts with tools to assemble
 *   adjacent cadastral parcels, verify legal Rook contiguity and DMS 2015
 *   Item 21/22 consolidation yield via PermitWise server APIs, model
 *   rezoning scenarios, toggle 3D building envelopes, and execute AI
 *   statutory feasibility reviews.
 *
 * RESPONSIBILITIES:
 *   - Invoke POST /api/permitwise/assembly/evaluate and
 *     POST /api/permitwise/assembly/consolidation-yield for 2-20 parcel sets
 *   - Render contiguous cluster status, split-zoning breakdown, and statutory
 *     advisory notices without single-zone bulk inflation
 *   - Display DMS Item 21/22 net lift, setback footprint expansion, unutilized
 *     headroom provenance with customBuiltFloorSpaceSqm override, 1,000 m²
 *     rezoning ladder (GR2, GR4, MU1, GB1), and MPBL Item 139 DC advisory
 *   - Fall back to calculateBlendedAsIsBulk during loading or guest preview
 *   - Propagate AssemblyEvaluationResult to MapPage via onEvaluationChange
 *   - Export assembly dossier as PDF, CSV, or GeoJSON with verified clusters
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded within RightDetailDrawer (PlanningTab / DealsTab) on /app/map.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyStudio component
 *   - PermitWise contiguity & consolidation yield evaluation lifecycle
 *   - Rezoning Opportunity Ladder with 3D envelope apply action
 *   - MPBL Item 139 Development Charges advisory card
 *   - Extended GeoJSON, CSV, and PDF dossier exports
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/permitwise/assemblyClient
 *   - @/services/siteAssemblyService (mergeParcelGeometries, calculateBlendedAsIsBulk, calculateScenarioBulk, computeScenarioComparison, generateStatutoryFeasibility)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/services/proformaExportService (exportAssemblyCsv, exportAssemblyPdf)
 *   - @/types/siteAssembly, @/types/consolidationYield
 *
 * DATA FLOW:
 *   Input:
 *     parcels: AssembledParcel[], onRemoveParcel, onClearAssembly,
 *     onEvaluationChange, onToggle3dEnvelope, is3dEnvelopeActive
 *   Output:
 *     Verified assembly evaluation & yield state, 3D envelope updates,
 *     PDF/CSV/GeoJSON downloads
 *
 * CHANGE NOTES:
 *   - Strictly adheres to Tailwind 4 primary-*, surface-*, and state-* tokens
 *   - 2026-12-28: Wired to PermitWise /api/permitwise/assembly/evaluate and
 *     /api/permitwise/assembly/consolidation-yield; replaced parcels[0]
 *     single-zone baseline with ConsolidationYieldResult and blended fallback.
 *
 * AI AGENT NOTES:
 *   - Preserves EPSG:4326 [lng, lat] geometry data and rejects [0, 0] on export
 *   - Never invent monetary Development Charges tariffs; render disclaimer verbatim
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  CheckCircle2,
  Info,
  Lock,
  WifiOff,
  SlidersHorizontal,
} from 'lucide-react';
import {
  mergeParcelGeometries,
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  generateStatutoryFeasibility,
} from '@/services/siteAssemblyService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  evaluateAssemblyAndYield,
  fetchConsolidationYield,
  extractAssemblySg26,
  validateAssemblyGeometryCoordinates,
  MAX_ASSEMBLY_PARCELS_CLIENT,
  type AssemblyClientDeps,
} from '@/services/permitwise/assemblyClient';
import type {
  AssembledParcel,
  AssemblyAdvisoryNotice,
  AssemblyEvaluationResult,
  BulkScenario,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';
import type {
  ConsolidationYieldResult,
  RezoningOpportunityOption,
} from '@/types/consolidationYield';
import { useToast } from '@/components/ui/useToast';
import { downloadBlob } from '@/utils/blobDownload';
import { exportAssemblyCsv, exportAssemblyPdf } from '@/services/proformaExportService';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { IconButton } from '@/components/ui/IconButton';

export interface SiteAssemblyStudioProps {
  parcels: AssembledParcel[];
  onRemoveParcel: (id: string) => void;
  onClearAssembly: () => void;
  onEvaluationChange?: (evaluation: AssemblyEvaluationResult | null) => void;
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive?: boolean;
  /** Optional dependency injection seam for deterministic unit testing. */
  assemblyClientDeps?: AssemblyClientDeps;
}

type AssemblyApiState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok' }
  | { status: 'over_cap'; message: string }
  | { status: 'unauthorized'; message: string }
  | { status: 'offline'; message: string }
  | { status: 'invalid_sg26'; message: string }
  | { status: 'rate_limited'; message: string }
  | { status: 'error'; message: string };

const AVAILABLE_ZONING_CODES = ['SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'GB1', 'GB3', 'GB7', 'MU1', 'MU2'];

function buildAuthoritativeAsIsScenario(
  yieldResult: ConsolidationYieldResult,
  fallbackBlended: BulkScenario,
): BulkScenario {
  const { consolidated, isContiguous } = yieldResult;
  const permissibleGlaSqm = Math.round(consolidated.permissibleGfaSqm);
  const groundFloorFootprintSqm = Math.round(consolidated.maxCoverageSqm);
  const maxCoveragePercent =
    consolidated.consolidatedAreaSqm > 0
      ? Math.round((consolidated.maxCoverageSqm / consolidated.consolidatedAreaSqm) * 100)
      : fallbackBlended.maxCoveragePercent;
  const estimatedStoreys = Math.max(
    1,
    Math.min(
      Math.floor(consolidated.maxHeightMeters / 3.2) || 1,
      Math.ceil(permissibleGlaSqm / Math.max(1, groundFloorFootprintSqm)),
    ),
  );
  const estimatedResidentialUnits = consolidated.maxDwellingUnits;
  const requiredParkingBays = Math.ceil(Math.max(1, estimatedResidentialUnits) * 1.25);
  const isCommercial =
    consolidated.primaryZoningCode.startsWith('GB') ||
    consolidated.primaryZoningCode.startsWith('GI');
  const ratePerSqm = isCommercial ? 32000 : 28500;
  const estimatedGdvZar = Math.round(permissibleGlaSqm * ratePerSqm);
  const monthlyRatesZar = SpatialComputationService.coctFY2025(
    estimatedGdvZar,
    consolidated.primaryZoningCode,
  ).monthlyPropertyRatesZar;

  return {
    id: consolidated.isSplitZoned ? 'as-is-split-zoned-verified' : 'as-is-permitwise-verified',
    name: consolidated.isSplitZoned
      ? 'Verified Split-Zoned Sub-Envelopes'
      : `Verified ${consolidated.primaryZoningCode} Consolidated Baseline`,
    zoningCode: consolidated.isSplitZoned ? 'SPLIT' : consolidated.primaryZoningCode,
    zoningName: consolidated.isSplitZoned
      ? 'Area-Weighted Split-Zoning Baseline'
      : `DMS 2015 ${consolidated.primaryZoningCode} Consolidated Envelope`,
    far: consolidated.effectiveFloorFactor,
    blendedFar: consolidated.effectiveFloorFactor,
    isContiguous,
    maxHeightMeters: consolidated.maxHeightMeters,
    maxCoveragePercent,
    permissibleGlaSqm,
    groundFloorFootprintSqm,
    estimatedStoreys,
    estimatedResidentialUnits,
    requiredParkingBays,
    estimatedGdvZar,
    monthlyRatesZar,
    primaryUses: fallbackBlended.primaryUses,
    setbacks: fallbackBlended.setbacks,
  };
}

function formatEngineeringSector(sector: string): string {
  return sector
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function advisoryBannerClasses(severity: AssemblyAdvisoryNotice['severity']): string {
  if (severity === 'BLOCKER') {
    return 'bg-state-error-bg border-state-error/40 text-state-error';
  }
  if (severity === 'WARNING') {
    return 'bg-state-warning-bg border-state-warning/40 text-state-warning';
  }
  return 'bg-primary-50 dark:bg-primary-950/40 border-primary-200 dark:border-primary-900 text-primary-700 dark:text-primary-300';
}

export const SiteAssemblyStudio: React.FC<SiteAssemblyStudioProps> = ({
  parcels,
  onRemoveParcel,
  onClearAssembly,
  onEvaluationChange,
  onToggle3dEnvelope,
  is3dEnvelopeActive = false,
  assemblyClientDeps,
}) => {
  const [activeTab, setActiveTab] = useState<'bulk' | 'ai' | 'parcels'>('bulk');
  const [proposedZoning, setProposedZoning] = useState<string>('MU2');
  const [customFar, setCustomFar] = useState<number | null>(null);
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const [customCoverage, setCustomCoverage] = useState<number | null>(null);

  const [apiState, setApiState] = useState<AssemblyApiState>({ status: 'idle' });
  const [assemblyEvaluation, setAssemblyEvaluation] = useState<AssemblyEvaluationResult | null>(null);
  const [consolidationYield, setConsolidationYield] = useState<ConsolidationYieldResult | null>(null);
  const [retryCounter, setRetryCounter] = useState<number>(0);

  const [builtGfaInput, setBuiltGfaInput] = useState<string>('');
  const [appliedBuiltGfaOverride, setAppliedBuiltGfaOverride] = useState<number | undefined>(undefined);
  const [isUpdatingOverride, setIsUpdatingOverride] = useState<boolean>(false);

  const [aiReport, setAiReport] = useState<StatutoryFeasibilityReport | null>(null);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const { toast } = useToast();

  const onEvaluationChangeRef = useRef(onEvaluationChange);
  onEvaluationChangeRef.current = onEvaluationChange;

  const parcelSignature = useMemo(
    () =>
      parcels
        .map((p) => `${p.id}:${p.sg26 || ''}:${p.currentZoning}:${Math.round(p.areaSqm)}`)
        .join('|'),
    [parcels],
  );

  // Trigger PermitWise assembly evaluation & consolidation yield for 2-20 parcel sets
  useEffect(() => {
    let cancelled = false;

    if (parcels.length < 2) {
      setAssemblyEvaluation(null);
      setConsolidationYield(null);
      setApiState({ status: 'idle' });
      onEvaluationChangeRef.current?.(null);
      return;
    }

    if (parcels.length > MAX_ASSEMBLY_PARCELS_CLIENT) {
      setAssemblyEvaluation(null);
      setConsolidationYield(null);
      setApiState({
        status: 'over_cap',
        message: `Maximum ${MAX_ASSEMBLY_PARCELS_CLIENT} parcels per assembly evaluation. Remove ${parcels.length - MAX_ASSEMBLY_PARCELS_CLIENT} parcel(s) to run PermitWise analysis.`,
      });
      onEvaluationChangeRef.current?.(null);
      return;
    }

    setApiState({ status: 'loading' });

    const run = async () => {
      const yieldOptions =
        appliedBuiltGfaOverride !== undefined
          ? { customBuiltFloorSpaceSqm: appliedBuiltGfaOverride }
          : undefined;

      const outcome = await evaluateAssemblyAndYield(
        parcels,
        yieldOptions ? { yieldOptions } : {},
        assemblyClientDeps,
      );

      if (cancelled) return;

      if (outcome.kind === 'ok') {
        setAssemblyEvaluation(outcome.evaluation);
        setConsolidationYield(outcome.yieldResult);
        setApiState({ status: 'ok' });
        onEvaluationChangeRef.current?.(outcome.evaluation);
        return;
      }

      if (outcome.kind === 'unauthorized') {
        setAssemblyEvaluation(null);
        setConsolidationYield(null);
        setApiState({ status: 'unauthorized', message: outcome.message });
        onEvaluationChangeRef.current?.(null);
        return;
      }

      if (outcome.kind === 'offline') {
        setAssemblyEvaluation(null);
        setConsolidationYield(null);
        setApiState({
          status: 'offline',
          message: 'You appear to be offline. Showing local blended preview until connectivity returns.',
        });
        onEvaluationChangeRef.current?.(null);
        return;
      }

      if (outcome.kind === 'invalid_sg26') {
        setAssemblyEvaluation(null);
        setConsolidationYield(null);
        setApiState({ status: 'invalid_sg26', message: outcome.message });
        onEvaluationChangeRef.current?.(null);
        return;
      }

      if (outcome.kind === 'rate_limited') {
        setAssemblyEvaluation(null);
        setConsolidationYield(null);
        setApiState({ status: 'rate_limited', message: outcome.message });
        onEvaluationChangeRef.current?.(null);
        return;
      }

      // Error (preserve evaluation if /evaluate succeeded before /consolidation-yield failed)
      const partialEval = outcome.evaluation ?? null;
      setAssemblyEvaluation(partialEval);
      setConsolidationYield(null);
      setApiState({ status: 'error', message: outcome.message });
      onEvaluationChangeRef.current?.(partialEval);
    };

    void run();

    return () => {
      cancelled = true;
    };
    // Intentionally keyed on parcelSignature + retryCounter; built-GFA override updates via dedicated handler
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcelSignature, retryCounter, assemblyClientDeps]);

  // Apply or clear customBuiltFloorSpaceSqm override, reusing cached assemblyEvaluation
  const handleApplyBuiltGfaOverride = useCallback(
    async (nextOverride: number | undefined) => {
      setAppliedBuiltGfaOverride(nextOverride);
      if (parcels.length < 2 || parcels.length > MAX_ASSEMBLY_PARCELS_CLIENT) return;
      if (!assemblyEvaluation) {
        setRetryCounter((c) => c + 1);
        return;
      }

      setIsUpdatingOverride(true);
      try {
        const yieldOutcome = await fetchConsolidationYield(
          parcels,
          {
            assemblyEvaluation,
            ...(nextOverride !== undefined
              ? { yieldOptions: { customBuiltFloorSpaceSqm: nextOverride } }
              : {}),
          },
          assemblyClientDeps,
        );

        if (yieldOutcome.kind === 'ok') {
          setConsolidationYield(yieldOutcome.result);
          setApiState({ status: 'ok' });
        } else if (yieldOutcome.kind === 'unauthorized') {
          setApiState({ status: 'unauthorized', message: yieldOutcome.message });
        } else if (yieldOutcome.kind === 'offline') {
          setApiState({
            status: 'offline',
            message: 'Offline — unable to update built floor space override.',
          });
        } else if (yieldOutcome.kind === 'rate_limited') {
          setApiState({ status: 'rate_limited', message: yieldOutcome.message });
        } else if (yieldOutcome.kind === 'invalid_sg26') {
          setApiState({ status: 'invalid_sg26', message: yieldOutcome.message });
        } else {
          setApiState({ status: 'error', message: yieldOutcome.message });
        }
      } finally {
        setIsUpdatingOverride(false);
      }
    },
    [parcels, assemblyEvaluation, assemblyClientDeps],
  );

  // Compute merged spatial properties for local preview & exports
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = useMemo(() => {
    return mergeParcelGeometries(parcels);
  }, [parcels]);

  const effectiveAreaSqm = useMemo(() => {
    if (consolidationYield) {
      return Math.round(consolidationYield.consolidated.consolidatedAreaSqm);
    }
    if (assemblyEvaluation) {
      return Math.round(assemblyEvaluation.totalAssembledAreaSqm);
    }
    return combinedAreaSqm;
  }, [consolidationYield, assemblyEvaluation, combinedAreaSqm]);

  // Blended multi-zone local baseline (used during loading, single-parcel, or guest/offline fallback)
  const blendedFallbackScenario = useMemo(() => {
    return calculateBlendedAsIsBulk(parcels);
  }, [parcels]);

  // Authoritative As-Is Baseline from PermitWise ConsolidationYieldResult when available
  const asIsScenario = useMemo(() => {
    if (consolidationYield) {
      return buildAuthoritativeAsIsScenario(consolidationYield, blendedFallbackScenario);
    }
    return blendedFallbackScenario;
  }, [consolidationYield, blendedFallbackScenario]);

  // Compute Proposed Rezoning Scenario
  const proposedScenario = useMemo(() => {
    const overrides: Partial<BulkScenario> = {};
    if (customFar !== null) overrides.far = customFar;
    if (customHeight !== null) overrides.maxHeightMeters = customHeight;
    if (customCoverage !== null) overrides.maxCoveragePercent = customCoverage;
    return calculateScenarioBulk(effectiveAreaSqm, proposedZoning, overrides);
  }, [effectiveAreaSqm, proposedZoning, customFar, customHeight, customCoverage]);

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

  // Apply a target zone from the 1,000 m² Rezoning Opportunity Ladder directly to 3D preview
  const handleApplyRezoningOption = useCallback(
    (option: RezoningOpportunityOption) => {
      setProposedZoning(option.zoneCode);
      setCustomFar(null);
      setCustomHeight(null);
      setCustomCoverage(null);
      const nextScenario = calculateScenarioBulk(effectiveAreaSqm, option.zoneCode, {
        far: option.typicalFloorFactor,
        maxHeightMeters: option.maxHeightMeters,
      });
      if (onToggle3dEnvelope) {
        onToggle3dEnvelope(true, nextScenario);
      }
    },
    [effectiveAreaSqm, onToggle3dEnvelope],
  );

  // Trigger AI evaluation (parcel PII is scrubbed via scrubParcelData inside generateStatutoryFeasibility)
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

  // Export GeoJSON package (preserving EPSG:4326 [lng, lat] and rejecting [0, 0])
  const handleExportGeoJson = () => {
    if (!mergedGeometry && !assemblyEvaluation?.primaryCluster) return;

    const validParcels = parcels.filter((p) => validateAssemblyGeometryCoordinates(p.geometry));
    if (validParcels.length === 0) {
      toast({
        title: 'GeoJSON Export Blocked',
        description: 'No parcels contain valid EPSG:4326 polygon coordinates for export.',
        variant: 'destructive',
      });
      return;
    }

    const features: Array<Record<string, unknown>> = [];

    if (assemblyEvaluation && assemblyEvaluation.clusters.length > 0) {
      for (const cluster of assemblyEvaluation.clusters) {
        if (!validateAssemblyGeometryCoordinates(cluster.geometry)) continue;
        features.push({
          ...cluster.geometry,
          properties: {
            featureRole: cluster.isPrimary ? 'dissolved_primary_cluster' : 'disconnected_cluster',
            clusterId: cluster.clusterId,
            isPrimary: cluster.isPrimary,
            parcelSg26s: cluster.parcelSg26s,
            totalAreaSqm: cluster.totalAreaSqm,
            perimeterMeters: cluster.perimeterMeters,
            hasSplitZoning: cluster.hasSplitZoning,
            sliverGapHealed: cluster.sliverGapHealed,
            zoningBreakdown: cluster.zoningBreakdown,
            ...(cluster.isPrimary
              ? {
                  assemblyName: `Site Assembly - ${parcels.length} Parcels`,
                  erven: parcels.map((p) => p.erfNumber),
                  isContiguous: assemblyEvaluation.isContiguous,
                  clusterCount: assemblyEvaluation.clusterCount,
                  internalCommonBoundaryLengthMeters:
                    assemblyEvaluation.internalCommonBoundaryLengthMeters,
                  disconnectedParcels: assemblyEvaluation.disconnectedParcels,
                  advisories: assemblyEvaluation.advisories,
                  asIsZoning: asIsScenario.zoningCode,
                  asIsGlaSqm: asIsScenario.permissibleGlaSqm,
                  proposedZoning: proposedScenario.zoningCode,
                  proposedGlaSqm: proposedScenario.permissibleGlaSqm,
                  glaLiftPercent: comparison.glaPercentageLift,
                  estimatedUnits: proposedScenario.estimatedResidentialUnits,
                  projectedGdvZar: proposedScenario.estimatedGdvZar,
                  ...(consolidationYield
                    ? {
                        consolidationLift: consolidationYield.lift,
                        dmsConsolidatedEnvelope: consolidationYield.consolidated,
                        rezoningLadder: consolidationYield.rezoningLadder,
                        developmentCharges: consolidationYield.developmentCharges,
                      }
                    : {}),
                }
              : {}),
          },
        });
      }
    } else if (mergedGeometry && validateAssemblyGeometryCoordinates(mergedGeometry)) {
      features.push({
        ...mergedGeometry,
        properties: {
          featureRole: 'merged_preview',
          assemblyName: `Site Assembly - ${parcels.length} Parcels`,
          erven: parcels.map((p) => p.erfNumber),
          combinedAreaSqm: effectiveAreaSqm,
          asIsZoning: asIsScenario.zoningCode,
          asIsGlaSqm: asIsScenario.permissibleGlaSqm,
          proposedZoning: proposedScenario.zoningCode,
          proposedGlaSqm: proposedScenario.permissibleGlaSqm,
          glaLiftPercent: comparison.glaPercentageLift,
          estimatedUnits: proposedScenario.estimatedResidentialUnits,
          projectedGdvZar: proposedScenario.estimatedGdvZar,
        },
      });
    }

    for (const p of validParcels) {
      features.push({
        ...p.geometry,
        properties: {
          ...(p.geometry.properties ?? {}),
          featureRole: 'constituent_parcel',
          id: p.id,
          ...(p.sg26 ? { sg26: p.sg26 } : {}),
          erfNumber: p.erfNumber,
          suburb: p.suburb,
          currentZoning: p.currentZoning,
          areaSqm: p.areaSqm,
        },
      });
    }

    const exportData = {
      type: 'FeatureCollection',
      metadata: {
        crs: 'EPSG:4326',
        generatedAt: new Date().toISOString(),
        isContiguous: assemblyEvaluation?.isContiguous ?? asIsScenario.isContiguous ?? null,
        advisories: assemblyEvaluation?.advisories ?? [],
        consolidationLift: consolidationYield?.lift ?? null,
        rezoningLadder: consolidationYield?.rezoningLadder ?? [],
        developmentCharges: consolidationYield?.developmentCharges ?? null,
      },
      features,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `capewise-assembly-${Date.now()}.geojson`);
  };

  // Export CSV feasibility table
  const handleExportCsv = () => {
    try {
      const filename = exportAssemblyCsv({
        parcels,
        combinedAreaSqm: effectiveAreaSqm,
        combinedPerimeterMeters,
        asIsScenario,
        proposedScenario,
        comparison,
        assemblyEvaluation,
        consolidationYield,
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
        combinedAreaSqm: effectiveAreaSqm,
        combinedPerimeterMeters,
        asIsScenario,
        proposedScenario,
        comparison,
        assemblyEvaluation,
        consolidationYield,
        aiReport,
      });
      toast({
        title: 'PDF Dossier Downloaded',
        description: `Saved ${filename} (${parcels.length}-Erf assembly, ${effectiveAreaSqm.toLocaleString()} m²).`,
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

  // Lookup parcel membership for Parcels tab badges
  const parcelClusterLookup = useMemo(() => {
    const map = new Map<string, { clusterId: string; isPrimary: boolean }>();
    if (!assemblyEvaluation) return map;
    for (const cluster of assemblyEvaluation.clusters) {
      for (const key of cluster.parcelSg26s) {
        map.set(key.toUpperCase(), { clusterId: cluster.clusterId, isPrimary: cluster.isPrimary });
      }
    }
    return map;
  }, [assemblyEvaluation]);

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
                  {parcels.length} Erven Combined • {effectiveAreaSqm.toLocaleString()} m² Total Area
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
              {/* PermitWise Verification State Banners */}
              {parcels.length === 1 && (
                <div className="p-3 rounded-xl border border-primary-200 dark:border-primary-900 bg-primary-50 dark:bg-primary-950/40 flex items-start gap-2 text-xs text-primary-700 dark:text-primary-300">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Add at least one more adjacent erf to run PermitWise Rook contiguity and DMS 2015 Item 21 consolidation yield analysis.
                  </span>
                </div>
              )}

              {apiState.status === 'loading' && (
                <div
                  role="status"
                  className="p-3 rounded-xl border border-primary-200 dark:border-primary-900 bg-primary-50 dark:bg-primary-950/40 flex items-center gap-2 text-xs text-primary-700 dark:text-primary-300"
                >
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>Verifying cadastral contiguity and DMS Item 21 consolidation yield…</span>
                </div>
              )}

              {apiState.status === 'over_cap' && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-state-error/40 bg-state-error-bg text-state-error flex items-start gap-2 text-xs"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{apiState.message}</span>
                </div>
              )}

              {apiState.status === 'unauthorized' && (
                <div
                  role="status"
                  data-testid="assembly-guest-preview-banner"
                  className="p-3 rounded-xl border border-state-warning/40 bg-state-warning-bg text-surface-900 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <Lock className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-state-warning">
                        Unverified Blended Preview
                      </p>
                      <p className="text-[11px] text-surface-700">
                        {apiState.message} Showing area-weighted local blended baseline until signed in.
                      </p>
                    </div>
                  </div>
                  <a
                    href="/login"
                    className="inline-flex items-center justify-center min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-surface-50 transition-colors"
                  >
                    Sign in for verified PermitWise analysis
                  </a>
                </div>
              )}

              {apiState.status === 'offline' && (
                <div
                  role="status"
                  className="p-3 rounded-xl border border-state-warning/40 bg-state-warning-bg text-surface-900 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="flex items-start gap-2">
                    <WifiOff className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{apiState.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRetryCounter((c) => c + 1)}
                    className="shrink-0 min-h-6 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-surface-100 border border-surface-300 text-surface-800 hover:bg-surface-200 transition-colors"
                  >
                    Retry
                  </button>
                </div>
              )}

              {(apiState.status === 'invalid_sg26' ||
                apiState.status === 'rate_limited' ||
                apiState.status === 'error') && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-state-warning/40 bg-state-warning-bg text-surface-900 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{apiState.message}</span>
                  </div>
                  {apiState.status !== 'invalid_sg26' && (
                    <button
                      type="button"
                      onClick={() => setRetryCounter((c) => c + 1)}
                      className="shrink-0 min-h-6 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-surface-100 border border-surface-300 text-surface-800 hover:bg-surface-200 transition-colors"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              {/* PermitWise Contiguity & Cluster Status Card */}
              {assemblyEvaluation && (
                <div
                  data-testid="assembly-contiguity-card"
                  className="p-3 bg-surface-100/80 rounded-xl border border-surface-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-surface-600">
                      Cadastral Contiguity
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          assemblyEvaluation.isContiguous
                            ? 'bg-state-success-bg text-state-success'
                            : 'bg-state-warning-bg text-state-warning'
                        }`}
                      >
                        {assemblyEvaluation.isContiguous ? (
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                        )}
                        {assemblyEvaluation.isContiguous
                          ? 'Contiguous Cluster'
                          : `Non-Contiguous (${assemblyEvaluation.clusterCount} Clusters)`}
                      </span>
                      {assemblyEvaluation.primaryCluster?.sliverGapHealed && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-state-warning-bg text-state-warning">
                          Sliver Healed
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Primary Extent</div>
                      <div className="font-bold font-mono tabular-nums text-surface-900">
                        {Math.round(assemblyEvaluation.primaryCluster?.totalAreaSqm ?? 0).toLocaleString()} m²
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Shared Boundary</div>
                      <div className="font-bold font-mono tabular-nums text-surface-900">
                        {assemblyEvaluation.internalCommonBoundaryLengthMeters.toFixed(1)} m
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Disconnected</div>
                      <div className="font-bold font-mono tabular-nums text-surface-900">
                        {assemblyEvaluation.disconnectedParcels.length}
                      </div>
                    </div>
                  </div>

                  {/* Area-Weighted Split-Zoning Breakdown */}
                  {assemblyEvaluation.primaryCluster?.hasSplitZoning && (
                    <div className="pt-2 border-t border-surface-200 space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-state-warning">
                        Area-Weighted Split-Zoning Sub-Envelopes
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {assemblyEvaluation.primaryCluster.zoningBreakdown.map((slice) => (
                          <span
                            key={slice.zoningCode}
                            className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-surface-50 border border-surface-200 text-surface-800"
                          >
                            {slice.zoningCode}: {slice.percentage.toFixed(1)}% ({Math.round(slice.areaSqm).toLocaleString()} m²)
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Statutory Assembly Advisory Notices */}
              {assemblyEvaluation && assemblyEvaluation.advisories.length > 0 && (
                <div className="space-y-2" data-testid="assembly-advisories-list">
                  {assemblyEvaluation.advisories.map((advisory) => (
                    <div
                      key={advisory.code}
                      data-advisory-code={advisory.code}
                      className={`p-3 rounded-xl border text-xs space-y-1 ${advisoryBannerClasses(advisory.severity)}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{advisory.title}</span>
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-surface-50/70">
                          {advisory.code}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-surface-700 dark:text-surface-300">
                        {advisory.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* DMS 2015 Item 21/22 Consolidation Yield & Net Lift Panel */}
              {consolidationYield && (
                <div
                  data-testid="consolidation-yield-card"
                  className="p-3.5 bg-surface-100/80 rounded-xl border border-surface-200 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-surface-600">
                      DMS 2015 Item 21/22 Consolidation Lift
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-950 text-primary-600 dark:text-primary-400 font-semibold">
                      {consolidationYield.lift.provenance}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Baseline Permissible GFA</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-surface-900">
                        {Math.round(consolidationYield.baseline.totalPermissibleGfaSqm).toLocaleString()} m²
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Consolidated GFA</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-surface-900">
                        {Math.round(consolidationYield.consolidated.permissibleGfaSqm).toLocaleString()} m²
                      </div>
                      <div className="text-[10px] font-semibold text-state-success">
                        +{Math.round(consolidationYield.lift.gfaLiftSqm).toLocaleString()} m² (+{consolidationYield.lift.gfaLiftPercent}%)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Setback Footprint Gain</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-surface-900">
                        +{Math.round(consolidationYield.consolidated.buildableFootprintExpansionSqm).toLocaleString()} m²
                      </div>
                      <div className="text-[10px] text-surface-500">
                        {consolidationYield.consolidated.internalSetbackDissolvedMeters.toFixed(1)} m dissolved
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Unutilized Headroom</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-surface-900">
                        {Math.round(consolidationYield.lift.unutilizedHeadroomSqm).toLocaleString()} m²
                      </div>
                      <div className="text-[10px] text-surface-500">
                        {consolidationYield.lift.unutilizedHeadroomPercent}% remaining
                      </div>
                    </div>
                  </div>

                  {/* Optional Existing Built Floor Space Override */}
                  <div className="pt-2 border-t border-surface-200 space-y-1.5">
                    <label
                      htmlFor="assembly-built-gfa-override"
                      className="flex items-center gap-1.5 text-[11px] font-semibold text-surface-700"
                    >
                      <SlidersHorizontal className="w-3 h-3 text-primary-500" aria-hidden="true" />
                      <span>Existing Built Floor Space Override (m²)</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="assembly-built-gfa-override"
                        type="number"
                        min="0"
                        step="10"
                        value={builtGfaInput}
                        onChange={(e) => setBuiltGfaInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const parsed = Number(builtGfaInput);
                            if (builtGfaInput.trim() === '') {
                              void handleApplyBuiltGfaOverride(undefined);
                            } else if (Number.isFinite(parsed) && parsed >= 0) {
                              void handleApplyBuiltGfaOverride(parsed);
                            }
                          }
                        }}
                        placeholder="Assumed vacant (0 m²)"
                        className="flex-1 min-h-[34px] text-xs px-2.5 py-1.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus:ring-2 focus:ring-primary-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isUpdatingOverride}
                        onClick={() => {
                          if (builtGfaInput.trim() === '') {
                            void handleApplyBuiltGfaOverride(undefined);
                            return;
                          }
                          const parsed = Number(builtGfaInput);
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            void handleApplyBuiltGfaOverride(parsed);
                          }
                        }}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-surface-50 transition-colors disabled:opacity-50"
                      >
                        {isUpdatingOverride ? 'Updating…' : 'Apply'}
                      </button>
                      {appliedBuiltGfaOverride !== undefined && (
                        <button
                          type="button"
                          disabled={isUpdatingOverride}
                          onClick={() => {
                            setBuiltGfaInput('');
                            void handleApplyBuiltGfaOverride(undefined);
                          }}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-surface-200 hover:bg-surface-300 text-surface-700 transition-colors"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Quick Metric Highlights (As-Is Verified/Blended vs Proposed) */}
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
                    <span>
                      {comparison.glaPercentageLift >= 0 ? '+' : ''}
                      {comparison.glaPercentageLift}% vs {asIsScenario.zoningCode}
                    </span>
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
                    <span>
                      {comparison.unitsDelta >= 0 ? '+' : ''}
                      {comparison.unitsDelta} vs baseline
                    </span>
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
                    <span>
                      {comparison.gdvDeltaZar >= 0 ? '+' : ''}R
                      {(comparison.gdvDeltaZar / 1000000).toFixed(1)}M Lift
                    </span>
                  </div>
                </div>
              </div>

              {/* 1,000 m² Rezoning Opportunity Ladder */}
              {consolidationYield && consolidationYield.rezoningLadder.length > 0 && (
                <div
                  data-testid="rezoning-ladder-card"
                  className="p-3.5 bg-surface-100/70 rounded-xl border border-surface-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-surface-600">
                      1,000 m² Rezoning Opportunity Ladder
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                        consolidationYield.rezoningLadder[0]?.thresholdMet
                          ? 'bg-state-success-bg text-state-success'
                          : 'bg-surface-200 text-surface-600'
                      }`}
                    >
                      {consolidationYield.rezoningLadder[0]?.thresholdMet
                        ? 'Threshold Met'
                        : 'Below 1,000 m²'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {consolidationYield.rezoningLadder.map((option) => (
                      <div
                        key={option.zoneCode}
                        data-rezoning-option={option.zoneCode}
                        className="p-2.5 rounded-lg bg-surface-50 border border-surface-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-surface-900">
                              {option.zoneCode}
                            </span>
                            <span className="text-[10px] font-mono text-surface-500">
                              FAR {option.typicalFloorFactor.toFixed(1)} • {option.maxHeightMeters}m
                            </span>
                          </div>
                          <p className="text-[11px] text-surface-600 truncate">
                            {Math.round(option.potentialGfaSqm).toLocaleString()} m² GFA (+
                            {Math.round(option.incrementalGfaSqm).toLocaleString()} m²)
                          </p>
                          <p className="text-[10px] text-surface-500 truncate">
                            {option.requiredApplicationType}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleApplyRezoningOption(option)}
                          className="shrink-0 min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-primary-600 hover:bg-primary-500 text-surface-50 transition-colors"
                        >
                          Apply {option.zoneCode}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* MPBL Item 139 Development Charges Advisory */}
              {consolidationYield?.developmentCharges.applicable && (
                <div
                  data-testid="mpbl-item-139-dc-card"
                  className="p-3.5 rounded-xl border border-state-warning/40 bg-state-warning-bg space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
                      <span className="text-xs font-bold text-state-warning">
                        Development Charges Advisory
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-surface-700">
                      {consolidationYield.developmentCharges.statutoryReference}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-surface-50/90 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Net Additional GFA</div>
                      <div className="font-bold font-mono tabular-nums text-surface-900">
                        +{Math.round(consolidationYield.developmentCharges.assessmentBasis.netAdditionalGfaSqm).toLocaleString()} m²
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-surface-50/90 border border-surface-200">
                      <div className="text-[10px] text-surface-500">Net Additional Units</div>
                      <div className="font-bold font-mono tabular-nums text-surface-900">
                        +{consolidationYield.developmentCharges.assessmentBasis.netAdditionalDwellingUnits} units
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {consolidationYield.developmentCharges.assessmentBasis.engineeringSectors.map((sector) => (
                      <span
                        key={sector}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-surface-50 border border-surface-200 text-surface-700"
                      >
                        {formatEngineeringSector(sector)}
                      </span>
                    ))}
                  </div>

                  <p className="text-[11px] leading-relaxed text-surface-700">
                    {consolidationYield.developmentCharges.disclaimer}
                  </p>
                </div>
              )}

              {/* Rezoning Selector Card */}
              <div className="p-4 bg-surface-100/60 rounded-xl border border-surface-200 space-y-3">
                <div className="flex items-center justify-between">
                  <label htmlFor="assembly-proposed-zoning" className="text-xs font-bold text-surface-700">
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
                            <span className="text-[10px] px-1.5 py-0.2 bg-state-warning-bg text-state-warning rounded">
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
                              ? 'bg-state-warning-bg text-state-warning'
                              : 'bg-state-success-bg text-state-success'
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
              {parcels.map((parcel) => {
                const sgKey = (parcel.sg26 || extractAssemblySg26(parcel) || '').toUpperCase();
                const membership = sgKey ? parcelClusterLookup.get(sgKey) : undefined;
                return (
                  <div
                    key={parcel.id}
                    className="p-3 bg-surface-100/70 rounded-xl border border-surface-200 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold">Erf {parcel.erfNumber}</span>
                        <span className="text-[10px] px-1.5 py-0.2 bg-surface-200 rounded font-semibold">
                          {parcel.currentZoning}
                        </span>
                        {membership && (
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded font-semibold ${
                              membership.isPrimary
                                ? 'bg-state-success-bg text-state-success'
                                : 'bg-state-warning-bg text-state-warning'
                            }`}
                          >
                            {membership.isPrimary ? 'Primary Cluster' : 'Disconnected'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-surface-500 truncate">
                        {parcel.suburb} • {parcel.areaSqm.toLocaleString()} m² • R{(parcel.currentValuationZar / 1000000).toFixed(1)}M Val
                      </p>
                      {sgKey && (
                        <p className="text-[10px] font-mono text-surface-400 truncate">
                          SG26: {sgKey}
                        </p>
                      )}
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
                );
              })}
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
    </div>
  );
};
