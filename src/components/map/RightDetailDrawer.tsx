/**
 * ============================================================
 * FILE: src/components/map/RightDetailDrawer.tsx
 * PURPOSE:
 *   The parcel detail drawer — the primary right-hand analytical panel in MapPage
 *   for inspecting a selected property, portfolio selection, or custom drawing.
 *   Hosts the 5 canonical intelligence categories: Overview, Planning & Rights,
 *   Valuation & Rates, Environment, and Deals & Notes.
 *
 * RESPONSIBILITIES:
 *   - Compose the 5 modular tabs (PropertyTab, PlanningTab, ValuationTab,
 *     EnvironmentTab, DealsTab) and DrawerTabBar
 *   - Provide 3 adaptive selection modes:
 *       1. Single Erf Mode (5-category property intelligence dossier)
 *       2. Multi-Parcel Selection Mode (Portfolio assembly, aggregate KPIs, bulk actions)
 *       3. Drawing Mode (Geometry measurement, styles, linked annotations)
 *   - Implement boundary-safe Header Action Bar:
 *       * Primary CTA: `+ Add Deal`
 *       * Accessible secondary actions dropdown (`...`): PDF Dossier, Full View,
 *         Export Data, and Consult AI
 *       * Close button (`X`) with 44px touch targets
 *   - Provide state-preserving annotation CRUD and CRM deal conversion
 *   - Enforce WCAG AA contrast (surface-50..900 tokens) and min-44px touch targets
 *
 * ARCHITECTURE ROLE:
 *   Central consumer of parcel intelligence modules on MapPage.tsx, slotted
 *   into WorkspacePanelLayout.
 *
 * CHANGE NOTES:
 *   - 2026-11-08: Token harmonization: replaced dark:text-surface-950 with dark:text-surface-900 per AGENTS.md §7.
 *   - 2026-11-07: Refined Spatial Studio aesthetic: adaptive glassmorphism & structured surface
 *     (bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border-l border-surface-200/80 dark:border-surface-800 shadow-2xl),
 *     prominent commercial export CTA ("Export Dossier (R199)") with guest checkout support,
 *     tabular-nums font-mono metrics and Erf codes, min-44px touch targets across all actions,
 *     and clean responsive overlap for mobile viewports.
 * ============================================================
 */

import React, { useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router';
import {
  X,
  Info,
  Building2,
  FileStack,
  ExternalLink,
  Download,
  Sparkles,
  MoreVertical,
  Layers,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { ErfRecord } from '@/hooks/useErfSearch';
import { DataConfidenceTier } from '@/types/confidence';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import { useDeals } from '@/hooks/useDeals';
import { useToast } from '@/components/ui/useToast';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useAnnotations, type Annotation } from '@/hooks/useAnnotations';
import { AnnotationEditor } from '@/components/annotations/AnnotationEditor';
import { AnnotationCard } from '@/components/annotations/AnnotationCard';
import { useProjects } from '@/hooks/useProjects';
import { useCompareState } from '@/contexts/CompareContext';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { isCapeFlatsLowLyingCatchment, evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import turfArea from '@turf/area';
import turfLength from '@turf/length';
import turfPolygonToLine from '@turf/polygon-to-line';
import { feature as turfFeature } from '@turf/helpers';
import { getTransactionHistory, getValuationTrends } from '@/services/historyService';
import { useRentalEstimate } from '@/hooks/useRentalEstimate';
import { usePropertyRisk } from '@/hooks/usePropertyRisk';
import { useTransactionAnomalies } from '@/hooks/useTransactionAnomalies';
import { useMarketSegments } from '@/hooks/useMarketSegments';
import { usePriceForecast } from '@/hooks/usePriceForecast';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { HeritageService } from '@/services/planning/HeritageService';
import { MultiParcelPortfolioSummary } from '@/components/map/selection/MultiParcelPortfolioSummary';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/DropdownMenu';
import { CommercialSnapshotCheckoutModal } from '@/components/commercial/CommercialSnapshotCheckoutModal';

// Modular drawer tab components & types
import {
  PropertyTab,
  PlanningTab,
  ValuationTab,
  EnvironmentTab,
  DealsTab,
  DrawerTabBar,
  DrawerShell,
  CANONICAL_DRAWER_TABS,
  ParcelStatutoryBadgeBar,
  normalizeDrawerTab,
  type RightDetailDrawerTab,
  type CanonicalDrawerTab,
  type DrawerTabComponentProps,
} from '@/components/map/drawer';

export type { RightDetailDrawerTab, CanonicalDrawerTab };

const EMPTY_ARRAY = Object.freeze([]) as unknown as any[];

export interface RightDetailDrawerProps {
  className?: string;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  feature?: ErfRecord | null;
  selectedParcels?: ErfRecord[];
  onClearSelection?: () => void;
  onSelectSingleParcel?: (parcel: ErfRecord) => void;
  onRemoveParcel?: (id: string) => void;
  onBulkExport?: () => void;
  onBulkAddDeal?: () => void;
  showBuffer?: boolean;
  setShowBuffer?: (show: boolean) => void;
  bufferResults?: SpatialQueryResult[];
  isAnalyzingBuffer?: boolean;
  bufferFeature?: GeoJSON.Feature | null;
  onSaveBufferToDrawings?: () => Promise<string | undefined> | void;
  isSavingBuffer?: boolean;
  assembledParcels?: AssembledParcel[];
  onRemoveAssembledParcel?: (id: string) => void;
  onClearAssembly?: () => void;
  onAddCurrentFeatureToAssembly?: () => void;
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive?: boolean;
  activeTab?: RightDetailDrawerTab;
  onTabChange?: (tab: RightDetailDrawerTab) => void;
  isActive?: boolean;
  isInert?: boolean;
}

interface DrawerErrorBoundaryProps {
  children: React.ReactNode;
}
interface DrawerErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}
class DrawerErrorBoundary extends React.Component<DrawerErrorBoundaryProps, DrawerErrorBoundaryState> {
  state: DrawerErrorBoundaryState = { hasError: false, error: null };
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.warn("DrawerErrorBoundary caught an error in detail panel:", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-4 bg-state-warning/10 border border-state-warning/30 rounded-xl text-surface-900 dark:text-surface-100 text-xs space-y-2 m-4 shadow-xs">
          <p className="font-bold text-state-warning">Parcel Analytics Preview</p>
          <p className="text-[11px] text-surface-600 dark:text-surface-400">
            Some analytical modules for this parcel could not be rendered, but all core spatial attributes remain intact.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, error: null })}
            className="px-3 py-1.5 min-h-[44px] bg-primary-600 hover:bg-primary-700 text-surface-50 rounded-lg text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Retry Analytics
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface RightDetailDrawerContentProps extends RightDetailDrawerProps {
  feature: ErfRecord;
}

const RightDetailDrawerContent: React.FC<RightDetailDrawerContentProps> = ({
  className,
  isOpen,
  setIsOpen,
  feature,
  showBuffer,
  setShowBuffer,
  bufferResults = [],
  isAnalyzingBuffer = false,
  bufferFeature = null,
  onSaveBufferToDrawings,
  isSavingBuffer = false,
  assembledParcels = [],
  onRemoveAssembledParcel,
  onClearAssembly,
  onAddCurrentFeatureToAssembly,
  onToggle3dEnvelope,
  is3dEnvelopeActive = false,
  activeTab: externalActiveTab,
  onTabChange,
  isActive = true,
  isInert = false,
}) => {
  const navigate = useNavigate();
  const [internalTab, setInternalTab] = useState<RightDetailDrawerTab>('overview');
  const activeTab = externalActiveTab !== undefined ? externalActiveTab : internalTab;
  const normalizedActiveTab = normalizeDrawerTab(activeTab);

  const setActiveTab = useCallback(
    (tab: RightDetailDrawerTab) => {
      setInternalTab(tab);
      onTabChange?.(tab);
    },
    [onTabChange]
  );

  const [elevation, setElevation] = useState<number | null>(null);
  const [isElevationLoading, setIsElevationLoading] = useState(false);
  const { annotations, createAnnotation, updateAnnotation, deleteAnnotation } = useAnnotations();
  const { projects } = useProjects();
  const { addToCompare, isComparing, removeFromCompare, compareItems } = useCompareState();

  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editingNote, setEditingNote] = useState<Annotation | null>(null);
  const [isAddDealOpen, setIsAddDealOpen] = useState(false);
  const [isCommercialModalOpen, setIsCommercialModalOpen] = useState(false);
  const { deals } = useDeals();
  const { toast } = useToast();
  const [compRadiusKm, setCompRadiusKm] = useState<number>(1.0);
  const [compZoningMatchOnly, setCompZoningMatchOnly] = useState<boolean>(false);
  const [compDateWindowMonths, setCompDateWindowMonths] = useState<number>(24);

  const featureAnnotations = annotations.filter((a) => a.targetId === String(feature?.id));

  const memoizedValuationTrends = useMemo(() => {
    return getValuationTrends(feature?.valuationHistory || []);
  }, [feature?.id, feature?.valuationHistory]);

  const memoizedTransactionHistory = useMemo(() => {
    return getTransactionHistory(feature?.transactionHistory || []);
  }, [feature?.id, feature?.transactionHistory]);

  // Elevation fetch with primitive lat/lng dependencies
  const centerLat = feature?.center ? (Array.isArray(feature.center) ? feature.center[1] : feature.center.lat) : undefined;
  const centerLng = feature?.center ? (Array.isArray(feature.center) ? feature.center[0] : feature.center.lng) : undefined;

  // Rental Estimate Calculation
  const rentalEstimate = useRentalEstimate({
    parcelAreaSqm: feature?.properties?.['SHAPE.STArea()'] as number | undefined,
    zoning: feature?.zoning,
    municipality: feature?.municipality,
    propertyType: feature?.propertyType,
    bedrooms: feature?.bedrooms,
    municipalValuation: feature?.landValue || feature?.lastValuation,
    disabled: !feature || !isActive,
  });

  React.useEffect(() => {
    if (typeof centerLat !== 'number' || typeof centerLng !== 'number' || isNaN(centerLat) || isNaN(centerLng)) {
      setElevation(null);
      return;
    }

    let isCancelled = false;
    const fetchElevation = async () => {
      setIsElevationLoading(true);
      try {
        const res = await fetch(`/api/maps/elevation?lat=${centerLat}&lng=${centerLng}`);
        if (res.ok && !isCancelled) {
          const data = await res.json();
          if (data.results && data.results.length > 0) {
            setElevation(data.results[0].elevation);
          }
        }
      } catch (err) {
        console.error("Failed to fetch elevation", err);
      } finally {
        if (!isCancelled) {
          setIsElevationLoading(false);
        }
      }
    };

    fetchElevation();
    return () => {
      isCancelled = true;
    };
  }, [centerLat, centerLng]);

  // Property Risk Evaluation
  const propertyRisk = usePropertyRisk({
    floodHazardArea: feature?.floodHazardArea || false,
    distanceToCoast: feature?.distanceToCoast || null,
    zoningCompliance: typeof feature?.zoningCompliance !== 'undefined' ? feature?.zoningCompliance : null,
    planningRestrictions: feature?.planningRestrictions || (EMPTY_ARRAY as unknown as string[]),
    disabled: !feature || !isActive,
  });

  const memoizedTransactions = useMemo(() => {
    return feature?.transactionHistory || (EMPTY_ARRAY as unknown as { date: string; price: number; type: string }[]);
  }, [feature?.id, feature?.transactionHistory]);

  // Transaction Anomalies Evaluation
  const anomalyResult = useTransactionAnomalies({
    transactionHistory: memoizedTransactions,
    localComparableMedianPrice: feature?.lastValuation,
    disabled: !feature || !feature.transactionHistory || feature.transactionHistory.length === 0 || !isActive,
  });

  // Market Segmentation Evaluation
  const marketSegment = useMarketSegments({
    areaSqm: feature?.properties?.['SHAPE.STArea()'] as number | undefined,
    zoning: feature?.zoning,
    distanceToCoast: feature?.distanceToCoast,
    valuation: feature?.landValue || feature?.lastValuation,
    municipality: feature?.municipality,
    disabled: !feature || !isActive,
  });

  // Price Forecasting Evaluation
  const priceForecast = usePriceForecast({
    transactions: memoizedTransactions,
    currentValuation: feature?.landValue || feature?.lastValuation,
    marketSegment: marketSegment?.segment,
    municipality: feature?.municipality,
    propertyRiskScore: propertyRisk?.totalScore,
    disabled: !feature || !isActive,
  });

  // Valuation Evaluation
  const valuationResult = useMemo(() => {
    if (typeof feature?.estimatedValueAvm !== 'undefined') {
      return {
        estimatedValue: feature.estimatedValueAvm,
        confidenceScore: typeof feature.avmConfidenceScore === 'number' ? feature.avmConfidenceScore : feature.avmConfidenceScore === 'High' ? 90 : feature.avmConfidenceScore === 'Medium' ? 60 : 30,
        confidenceCategory: (typeof feature.avmConfidenceScore === 'string' ? feature.avmConfidenceScore : feature.avmConfidenceScore && feature.avmConfidenceScore >= 80 ? 'High' : feature.avmConfidenceScore && feature.avmConfidenceScore >= 50 ? 'Moderate' : 'Low') as 'High' | 'Moderate' | 'Low',
        valuationMethod: 'Automated Valuation Model',
        valuationTimestamp: typeof feature.updatedAt === 'string' ? feature.updatedAt : '2026-09-04T00:00:00.000Z',
        rentalEstimate: feature.estimatedValueAvm ? Math.round(feature.estimatedValueAvm * 0.006) : undefined,
        marketSegment: marketSegment?.segment || "General",
        keyDrivers: (marketSegment?.drivers?.map((d) => (typeof d === 'string' ? d : JSON.stringify(d))) as string[]) || ["Location", "Zoning"],
      };
    }

    if (feature?.lastValuation) {
      return {
        estimatedValue: feature.lastValuation,
        confidenceScore: 85,
        confidenceCategory: 'High' as const,
        valuationMethod: 'Municipal Roll Valuation (GV2025)',
        valuationTimestamp: '2025-07-01T00:00:00.000Z',
        rentalEstimate: Math.round(feature.lastValuation * 0.006),
        marketSegment: marketSegment?.segment || "General",
        keyDrivers: ["Municipal Roll", "Historical Data"],
      };
    }

    return {
      estimatedValue: null,
      confidenceScore: 0,
      confidenceCategory: 'Low' as const,
      valuationMethod: 'Pending Calibration',
      valuationTimestamp: new Date().toISOString(),
      rentalEstimate: undefined,
      marketSegment: "Unknown",
      keyDrivers: [],
    };
  }, [feature?.id, feature?.estimatedValueAvm, feature?.avmConfidenceScore, feature?.lastValuation, feature?.updatedAt, marketSegment]);

  // CoCT Statutory Rates & Services Model
  const coctRatesResult = useMemo(() => {
    if (!feature) return null;
    try {
      const val = feature.lastValuation || feature.landValue || valuationResult.estimatedValue || 0;
      if (!val || val <= 0) return null;

      return coctFY2025(val, feature.zoning || 'Single Residential 1');
    } catch (e) {
      console.warn("Rates scorecard computation error:", e);
      return null;
    }
  }, [feature?.id, feature?.lastValuation, feature?.landValue, feature?.zoning, valuationResult.estimatedValue]);

  // UDZ Tax eligibility
  const udzEligibility = useMemo(() => {
    if (!feature?.center) return null;
    const c = Array.isArray(feature.center)
      ? [feature.center[0], feature.center[1]] as [number, number]
      : [feature.center.lng, feature.center.lat] as [number, number];
    return UdzTaxService.checkEligibility(c);
  }, [feature?.center]);

  // Heritage status
  const heritageStatus = useMemo(() => {
    if (!feature?.center) return null;
    const c = Array.isArray(feature.center)
      ? [feature.center[0], feature.center[1]] as [number, number]
      : [feature.center.lng, feature.center.lat] as [number, number];
    return HeritageService.evaluateHeritage(c);
  }, [feature?.center]);

  // Stormwater risk
  const isLowLyingCatchment = useMemo(() => {
    if (!feature?.center) return false;
    const sub = String(feature.suburb || feature.allotmentArea || feature.address || '');
    return isCapeFlatsLowLyingCatchment(sub, elevation, feature.floodHazardArea);
  }, [feature?.center, elevation, feature?.suburb, feature?.allotmentArea, feature?.address, feature?.floodHazardArea]);

  // Flood & Water Table Risk
  const floodWaterRisk = useMemo(() => {
    if (!feature) return null;
    const sub = String(feature.suburb || feature.allotmentArea || feature.address || '');
    const c = feature.center
      ? (Array.isArray(feature.center)
          ? [feature.center[0], feature.center[1]] as [number, number]
          : [feature.center.lng, feature.center.lat] as [number, number])
      : null;
    return evaluateFloodAndWaterTableRisk(sub, elevation, feature.floodHazardArea, c);
  }, [feature?.center, elevation, feature?.suburb, feature?.allotmentArea, feature?.address, feature?.floodHazardArea]);

  // DMS 2015 Zoning Development Envelope
  const zoningEnvelope = useMemo(() => {
    const rawArea = feature?.areaSqm || (feature?.properties as any)?.['SHAPE.STArea()'] || 500;
    const numArea = Number(rawArea) > 0 ? Number(rawArea) : 500;
    const zCode = feature?.zoning || 'SR1';
    const params = getDmsZoningParams(zCode);
    const bulk = calculateStatutoryBulk({ parcelAreaM2: numArea, zoningCode: zCode });

    return {
      zoningCode: params.code,
      floorFactor: params.floorFactor,
      maxPermissibleBulkM2: bulk.gfaM2,
      maxHeightM: params.maxPermissibleHeightMeters,
      coveragePct: params.maxCoveragePercent,
      maxFootprintM2: bulk.maxCoverageFootprintM2,
      secondDwellingAllowed:
        params.category === 'Single Residential' || params.category === 'General Residential',
      streetSetbackM: params.setbacks.streetMeters,
      boundarySetbackM: params.setbacks.commonBoundaryMeters,
      primaryUses: params.primaryUses.join(', '),
      disclaimer: bulk.statutoryDisclaimer,
    };
  }, [feature?.areaSqm, feature?.properties, feature?.zoning]);

  const handleCompareClick = () => {
    if (!feature) return;
    if (isComparing(feature.id)) {
      removeFromCompare(feature.id);
    } else {
      addToCompare({
        id: String(feature.id),
        title: feature.erfNumber ? `ERF ${feature.erfNumber}` : String(feature.id),
        type: 'parcel',
        projectId: null,
        data: feature as any,
      });
    }
  };

  const handleSaveNote = async (data: {
    title: string;
    body: string;
    imageUrl?: string | null;
    projectId: string | null;
    sourceRefs?: string[];
    style?: {
      stroke?: string;
      strokeWidth?: number;
      fill?: string;
      fillOpacity?: number;
    } | null;
  }) => {
    if (!feature) return;

    if (editingNote) {
      await updateAnnotation(editingNote.id, {
        title: data.title,
        body: data.body,
        projectId: data.projectId,
        sourceRefs: data.sourceRefs,
      });
    } else {
      await createAnnotation({
        title: data.title,
        body: data.body,
        projectId: data.projectId,
        sourceRefs: data.sourceRefs,
        targetType: 'parcel',
        targetId: String(feature.id),
      });
    }
    setIsEditingNote(false);
    setEditingNote(null);
  };

  const startEditNote = (note: Annotation) => {
    setEditingNote(note);
    setIsEditingNote(true);
  };

  const getProjectName = (projectId?: string) => {
    if (!projectId) return null;
    return projects.find((p) => p.id === projectId)?.title;
  };

  const isDrawing = Boolean(feature?.properties?.isDrawing);

  // Drawing Geometry Metrics
  const drawingMetrics = useMemo(() => {
    if (!isDrawing || !feature?.geometry) return null;
    try {
      const geomType = feature.geometry.type;
      let area = 0;
      let perimeter = 0;
      let length = 0;

      const featureGeom = turfFeature(feature.geometry as any);

      if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
        area = turfArea(featureGeom as any);
        const lineStr = turfPolygonToLine(featureGeom as any);
        if (lineStr) {
          perimeter = turfLength(lineStr, { units: 'meters' });
        }
      } else if (geomType === 'LineString' || geomType === 'MultiLineString') {
        length = turfLength(featureGeom, { units: 'meters' });
      }

      return {
        area: area > 0 ? (area > 10000 ? `${(area / 10000).toFixed(2)} ha` : `${Math.round(area)} m²`) : null,
        perimeter: perimeter > 0 ? `${Math.round(perimeter)} m` : null,
        length: length > 0 ? (length > 1000 ? `${(length / 1000).toFixed(2)} km` : `${Math.round(length)} m`) : null,
      };
    } catch (e) {
      console.error("Error computing drawing metrics:", e);
      return null;
    }
  }, [feature?.geometry, isDrawing]);

  // Secondary Action Handlers
  const handleDownloadPdf = async () => {
    if (!feature) return;
    const featAny = feature as any;
    const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
    await generatePropertyPDFReport({
      erfNumber: String(feature.erfNumber || feature.id || 'N/A'),
      suburb: String(featAny.suburb || feature.allotmentArea || 'Cape Town Metro'),
      zoningCode: String(feature.zoning || 'N/A'),
      officialValue: feature.lastValuation || featAny.valuation || featAny.marketValueEstimate || null,
      lngLat: [feature.center?.lng || featAny.centroidLng || 18.4241, feature.center?.lat || featAny.centroidLat || -33.9249],
      areaSqm: featAny.extentSqm || featAny.areaSqm || null,
      properties: feature as Record<string, any>,
    });
  };

  const handleConsultAi = () => {
    if (!feature) return;
    window.dispatchEvent(new CustomEvent("capewise:open-gis-agent"));
    window.dispatchEvent(
      new CustomEvent("capewise:gis-agent:query", {
        detail: {
          query: `Analyze ERF ${feature.erfNumber || feature.id} in ${
            feature.allotmentArea || (feature as any).suburb || "Cape Town"
          } for statutory zoning, bulk headroom, and municipal rates`,
        },
      })
    );
  };

  const handleExportData = () => {
    if (!feature) return;
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(feature, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `ERF_${feature.erfNumber || feature.id}_capewise.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Shared Tab Component Props Bundle
  const tabContext: DrawerTabComponentProps = {
    feature,
    activeTab: normalizedActiveTab,
    setActiveTab,
    elevation,
    isElevationLoading,
    featureAnnotations,
    isEditingNote,
    setIsEditingNote,
    editingNote,
    setEditingNote,
    handleSaveNote,
    startEditNote,
    deleteAnnotation,
    getProjectName,
    handleCompareClick,
    isComparing,
    compareItems,
    isAddDealOpen,
    setIsAddDealOpen,
    valuationResult,
    coctRatesResult,
    udzEligibility,
    heritageStatus,
    isLowLyingCatchment,
    zoningEnvelope,
    propertyRisk,
    rentalEstimate,
    anomalyResult,
    marketSegment,
    priceForecast,
    memoizedValuationTrends,
    memoizedTransactionHistory,
    showBuffer,
    setShowBuffer,
    bufferResults,
    isAnalyzingBuffer,
    bufferFeature,
    onSaveBufferToDrawings,
    isSavingBuffer,
    assembledParcels,
    onRemoveAssembledParcel,
    onClearAssembly,
    onAddCurrentFeatureToAssembly,
    onToggle3dEnvelope,
    is3dEnvelopeActive,
    compRadiusKm,
    setCompRadiusKm,
    compZoningMatchOnly,
    setCompZoningMatchOnly,
    compDateWindowMonths,
    setCompDateWindowMonths,
    isActive,
    isInert,
  };

  return (
    <DrawerShell
      isOpen={isOpen}
      setIsOpen={setIsOpen}
      title={
        <>
          {isDrawing ? (
            <Layers className="h-4 w-4 text-primary-500 shrink-0" />
          ) : (
            <Info className="h-4 w-4 text-surface-400 shrink-0" />
          )}
          <span className="truncate tabular-nums font-mono font-bold">
            {isDrawing ? (feature.erfNumber || 'User Drawing') : (feature ? `ERF ${feature.erfNumber || feature.id}` : 'Feature Details')}
          </span>
        </>
      }
      tabs={
        isDrawing
          ? [
              { id: 'overview' as const, label: 'Drawing Details' },
              { id: 'deals' as const, label: 'Annotations' },
            ]
          : CANONICAL_DRAWER_TABS
      }
      activeTab={normalizedActiveTab}
      onTabChange={setActiveTab}
      annotationCount={featureAnnotations.length}
      assembledParcelsCount={assembledParcels.length}
      headerRight={
        <>
          {!isDrawing && feature && (
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => setIsCommercialModalOpen(true)}
                className="min-h-[44px] text-xs bg-state-success hover:bg-state-success/90 text-surface-50 dark:text-surface-900 font-bold flex items-center gap-1.5 px-3 rounded-lg shadow-sm cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Get statutory property feasibility dossier and cryptographic verification seal"
              >
                <FileStack className="h-3.5 w-3.5 shrink-0" />
                <span>Export Dossier (R199)</span>
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-900 dark:text-surface-400 dark:hover:text-surface-100 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    aria-label="More property actions"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl">
                  <DropdownMenuItem onClick={() => setIsAddDealOpen(true)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Building2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>+ Add Acquisition Deal</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleDownloadPdf} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-surface-500 dark:text-surface-400" />
                    <span>Quick Preview PDF</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(`/app/parcel/${feature.id}`)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <ExternalLink className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>Full Screen Dossier</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleExportData} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-surface-500 dark:text-surface-400" />
                    <span>Export Parcel Data</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-surface-200/80 dark:bg-surface-800" />
                  <DropdownMenuItem onClick={handleConsultAi} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>Consult CapeWise AI</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </>
      }
    >
      {/* Mobile Top Drag Indicator */}
      <button
        type="button"
        aria-label="Close feature details"
        onClick={() => setIsOpen(false)}
        className="md:hidden w-full min-h-[44px] flex items-center justify-center shrink-0 border-b border-surface-200/80 dark:border-surface-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
      >
        <span className="block w-12 h-1.5 bg-surface-300 dark:bg-surface-600 rounded-full" />
      </button>

      {/* Header Action Bar */}
      <div className="min-h-14 py-1.5 flex items-center justify-between px-4 border-b border-surface-200/80 dark:border-surface-800 shrink-0 bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md min-w-0 gap-2">
        <h2 className="font-semibold text-surface-900 dark:text-surface-100 text-sm flex items-center gap-2 min-w-0 pr-1">
          {isDrawing ? (
            <Layers className="h-4 w-4 text-primary-500 shrink-0" />
          ) : (
            <Info className="h-4 w-4 text-surface-400 shrink-0" />
          )}
          <span className="truncate tabular-nums font-mono font-bold">
            {isDrawing ? (feature.erfNumber || 'User Drawing') : (feature ? `ERF ${feature.erfNumber || feature.id}` : 'Feature Details')}
          </span>
        </h2>

        {/* Compact Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!isDrawing && feature && (
            <>
              {/* Primary CTA: Commercial Snapshot / Dossier Export */}
              <Button
                type="button"
                size="sm"
                onClick={() => setIsCommercialModalOpen(true)}
                className="min-h-[44px] text-xs bg-state-success hover:bg-state-success/90 text-surface-50 dark:text-surface-900 font-bold flex items-center gap-1.5 px-3 rounded-lg shadow-sm cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Get statutory property feasibility dossier and cryptographic verification seal"
              >
                <FileStack className="h-3.5 w-3.5 shrink-0" />
                <span>Export Dossier (R199)</span>
              </Button>

              {/* Accessible Secondary Actions Dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-900 dark:text-surface-400 dark:hover:text-surface-100 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    aria-label="More property actions"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl">
                  <DropdownMenuItem onClick={() => setIsAddDealOpen(true)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Building2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>+ Add Acquisition Deal</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleDownloadPdf} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-surface-500 dark:text-surface-400" />
                    <span>Quick Preview PDF</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(`/app/parcel/${feature.id}`)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <ExternalLink className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>Full Screen Dossier</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleExportData} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-surface-500 dark:text-surface-400" />
                    <span>Export Parcel Data</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-surface-200/80 dark:bg-surface-800" />
                  <DropdownMenuItem onClick={handleConsultAi} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>Consult CapeWise AI</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}

          {/* Close Button */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsOpen(false)}
            className="min-h-[44px] min-w-[44px] text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 shrink-0 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Close parcel details drawer"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Sticky Nav Strip: Statutory Badge Bar + Tab Bar */}
      {feature && (
        <div className="shrink-0 bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border-b border-surface-200/80 dark:border-surface-800 min-w-0">
          {/* Statutory Sticky Badge Bar (Single Erf Mode Only) */}
          {!isDrawing && (
            <ParcelStatutoryBadgeBar
              zoningCode={feature.zoning}
              areaSqm={feature.areaSqm ?? (feature?.properties as Record<string, unknown>)?.['SHAPE.STArea()'] as number | undefined}
              monthlyRatesZar={coctRatesResult?.monthlyPropertyRatesZar}
              far={zoningEnvelope?.floorFactor}
              buildingHeightM={zoningEnvelope?.maxHeightM}
              floodRiskTier={floodWaterRisk?.floodRiskTier}
              className="px-4 pb-2 pt-1 border-b border-surface-200/80 dark:border-surface-800"
            />
          )}

          {/* Drawer Tab Bar */}
          <DrawerTabBar
            tabs={
              isDrawing
                ? [
                    { id: 'overview' as const, label: 'Drawing Details' },
                    { id: 'deals' as const, label: 'Annotations' },
                  ]
                : CANONICAL_DRAWER_TABS
            }
            activeTab={normalizedActiveTab}
            onTabChange={setActiveTab}
            annotationCount={featureAnnotations.length}
            assembledParcelsCount={assembledParcels.length}
          />
        </div>
      )}

      {/* Main Tab Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 flex flex-col gap-4">
        <DrawerErrorBoundary>
          {!feature ? (
            <div className="flex flex-col items-center justify-center text-center py-8 px-4 flex-1">
              <div className="h-12 w-12 rounded-full bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 flex items-center justify-center text-surface-400 mb-4">
                <MapPin className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-1">
                Select a feature to inspect details
              </h3>
              <p className="text-xs text-surface-500 leading-relaxed max-w-[200px] mb-4">
                Click on any land parcel, zoning boundary, or data point on the map to view source-verified attributes.
              </p>
              <DataStatusBanner variant="warning" className="text-left w-full" globalAlert={true} />
            </div>
          ) : isDrawing ? (
            /* Mode 3: Custom Drawing & Geometry Measurement */
            <div className="flex flex-col gap-4 animate-in fade-in flex-1">
              <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-4 shadow-xs">
                <div className="flex items-center gap-2 text-primary-600 dark:text-primary-400 mb-2">
                  <Layers className="w-5 h-5" />
                  <h3 className="text-sm font-bold uppercase tracking-wider font-mono">User Drawing</h3>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Title</span>
                  <p className="text-sm font-semibold text-surface-900 dark:text-surface-100 tabular-nums font-mono">
                    {feature.erfNumber || 'Untitled Drawing'}
                  </p>
                </div>

                {normalizedActiveTab === 'overview' && (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 flex flex-col justify-center">
                        <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Geometry</span>
                        <p className="text-xs font-mono text-surface-700 dark:text-surface-300">
                          {feature.geometry?.type}
                        </p>
                      </div>
                      {drawingMetrics && (drawingMetrics.area || drawingMetrics.length) ? (
                        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 flex flex-col justify-center">
                          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                            {drawingMetrics.area ? 'Area / Perimeter' : 'Length'}
                          </span>
                          <p className="tabular-nums font-mono text-xs font-semibold text-surface-700 dark:text-surface-300">
                            {drawingMetrics.area
                              ? `${drawingMetrics.area} / ${drawingMetrics.perimeter}`
                              : drawingMetrics.length}
                          </p>
                        </div>
                      ) : (
                        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 flex flex-col justify-center">
                          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Project</span>
                          <p className="text-xs font-mono text-surface-700 dark:text-surface-300">
                            {feature.allotmentArea?.replace('Project: ', '') || 'None'}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="pt-2">
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-2">
                        Style Properties
                      </h4>
                      <div className="space-y-1">
                        {Object.entries(feature.properties || {}).map(
                          ([key, value]) =>
                            !['isDrawing', 'drawingId'].includes(key) && (
                              <div
                                key={key}
                                className="flex justify-between text-xs border-b border-surface-100 dark:border-surface-800 pb-1"
                              >
                                <span className="text-surface-500">{key}</span>
                                <span className="tabular-nums font-mono text-surface-900 dark:text-surface-100">{String(value)}</span>
                              </div>
                            )
                        )}
                      </div>
                    </div>

                    <div className="pt-2 flex flex-col gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full text-xs min-h-[44px] text-primary-600 dark:text-primary-400 hover:bg-primary-500/10 border-primary-500/30 cursor-pointer font-mono font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('drawing:buffer', { detail: { id: feature.id, radius: 50 } })
                          )
                        }
                      >
                        Generate 50m Buffer
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full text-xs min-h-[44px] text-state-error hover:bg-state-error/10 border-state-error/30 cursor-pointer font-mono font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        onClick={() =>
                          window.dispatchEvent(new CustomEvent('drawing:delete', { detail: { id: feature.id } }))
                        }
                      >
                        Delete Drawing
                      </Button>
                    </div>
                  </div>
                )}

                {normalizedActiveTab === 'deals' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                        Linked Annotations
                      </h4>
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-[44px] text-[10px] font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        onClick={() => setIsEditingNote(true)}
                      >
                        + NEW NOTE
                      </Button>
                    </div>
                    {featureAnnotations.length === 0 ? (
                      <p className="text-xs text-surface-500 italic">No notes linked to this drawing.</p>
                    ) : (
                      <div className="space-y-2">
                        {featureAnnotations.map((note) => (
                          <AnnotationCard
                            key={note.id}
                            annotation={note}
                            onEdit={startEditNote}
                            onDelete={deleteAnnotation}
                            onView={(a) => {
                              window.dispatchEvent(
                                new CustomEvent('map:center-on-feature', {
                                  detail: {
                                    geometry: a.geometry,
                                    parcelId: a.targetType === 'parcel' ? a.targetId : null,
                                  },
                                })
                              );
                            }}
                            projectName={getProjectName(note.projectId) || undefined}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Mode 1: Single Erf Mode (5 Modular Canonical Categories) */
            <>
              {normalizedActiveTab === 'overview' && <PropertyTab {...tabContext} />}
              {normalizedActiveTab === 'planning' && <PlanningTab {...tabContext} />}
              {normalizedActiveTab === 'valuation' && <ValuationTab {...tabContext} />}
              {normalizedActiveTab === 'environment' && <EnvironmentTab {...tabContext} />}
              {normalizedActiveTab === 'deals' && <DealsTab {...tabContext} />}
            </>
          )}
        </DrawerErrorBoundary>
      </div>

      {/* Note Editor Overlay Modal */}
      {isEditingNote && feature && (
        <div className="fixed inset-0 z-[var(--z-drawer)] flex items-center justify-center bg-surface-900/40 backdrop-blur-xs p-4">
          <AnnotationEditor
            targetType="parcel"
            targetId={String(feature.id)}
            initialTitle={editingNote?.title}
            initialBody={editingNote?.body}
            initialImageUrl={editingNote?.imageUrl}
            projectId={editingNote?.projectId ?? null}
            sourceRefs={editingNote?.sourceRefs}
            initialGeometry={editingNote?.geometry || feature.geometry}
            initialStyle={editingNote?.style}
            onSave={handleSaveNote}
            onClose={() => {
              setIsEditingNote(false);
              setEditingNote(null);
            }}
          />
        </div>
      )}

      {/* CRM Add Deal Dialog Modal */}
      {isAddDealOpen && feature && (
        <AddDealDialog
          isOpen={isAddDealOpen}
          onClose={() => setIsAddDealOpen(false)}
          initialData={{
            parcelId: String(feature.erfNumber || feature.id),
            erfNumber: feature.erfNumber ? String(feature.erfNumber) : undefined,
            projectName: `Acquisition: ERF ${feature.erfNumber || feature.id} ${feature.allotmentArea || ''}`.trim(),
            address: feature.address || feature.allotmentArea || 'Cape Town Metro',
            coordinates:
              feature.center?.lng != null && feature.center?.lat != null
                ? [feature.center.lng, feature.center.lat]
                : undefined,
            value: feature.lastValuation || feature.landValue || 0,
            valuationTier:
              (feature.lastValuation || feature.landValue || 0) > 0
                ? DataConfidenceTier.VERIFIED
                : DataConfidenceTier.UNAVAILABLE,
            areaSqm: Number(feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 0) || undefined,
            areaTier: (feature.properties as any)?.['SHAPE.STArea()']
              ? DataConfidenceTier.VERIFIED
              : feature.areaSqm
              ? DataConfidenceTier.COMPUTED
              : DataConfidenceTier.UNAVAILABLE,
            zoningEnvelope: {
              zoningCode: zoningEnvelope.zoningCode,
              description: String(feature.zoningCategory || zoningEnvelope.zoningCode),
              floorFactor: zoningEnvelope.floorFactor,
              maxHeightMeters: zoningEnvelope.maxHeightM,
              maxCoveragePercent: zoningEnvelope.coveragePct,
              primaryPermittedUses: [zoningEnvelope.primaryUses],
              riskTier: feature.zoningFeature ? DataConfidenceTier.VERIFIED : DataConfidenceTier.COMPUTED,
            },
            notes: `Zoning: ${feature.zoning || 'N/A'} • Extent: ${
              feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 0
            }m²`,
            stage: 'lead',
            priority: 'Medium',
          }}
        />
      )}

      {/* Commercial Pay-Per-Dossier Checkout Modal */}
      {isCommercialModalOpen && feature && (
        <CommercialSnapshotCheckoutModal
          isOpen={isCommercialModalOpen}
          onClose={() => setIsCommercialModalOpen(false)}
          erfNumber={String(feature.erfNumber || feature.id || '')}
          suburb={String((feature as any).suburb || feature.allotmentArea || 'Cape Town')}
          initialProfile="TIER_1_FACTUAL"
          onComplete={(result) => {
            setIsCommercialModalOpen(false);
            toast({
              title: "Dossier Unlocked",
              description: `Verification Seal #${result.sealId.slice(0, 8)} issued. Vector PDF download ready.`,
              variant: "default",
            });
          }}
        />
      )}
  </DrawerShell>
  );
};

export const RightDetailDrawer: React.FC<RightDetailDrawerProps> = (props) => {
  if (!props.isOpen) return null;

  // Mode 2: Multi-Parcel Selection Mode
  if (props.selectedParcels && props.selectedParcels.length > 1) {
    return (
      <DrawerErrorBoundary>
        <div className={cn("h-full w-full bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border-l border-surface-200/80 dark:border-surface-800 shadow-2xl flex flex-col overflow-hidden", props.className)}>
          <div className="p-3 border-b border-surface-200/80 dark:border-surface-800 flex items-center justify-between shrink-0 min-h-[44px]">
            <span className="text-xs font-bold uppercase tracking-wider font-display text-surface-900 dark:text-surface-100 tabular-nums">
              Portfolio Selection ({props.selectedParcels.length})
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => props.setIsOpen(false)}
              className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close portfolio summary"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <MultiParcelPortfolioSummary
              selectedParcels={props.selectedParcels}
              onSelectParcel={props.onSelectSingleParcel}
              onRemoveParcel={props.onRemoveParcel}
              onClearAll={props.onClearSelection}
              onBulkExport={props.onBulkExport}
              onBulkAddDeal={props.onBulkAddDeal}
              onLaunchSiteAssembly={props.onAddCurrentFeatureToAssembly}
            />
          </div>
        </div>
      </DrawerErrorBoundary>
    );
  }

  if (!props.feature) return null;

  return (
    <DrawerErrorBoundary>
      <RightDetailDrawerContent {...props} feature={props.feature} />
    </DrawerErrorBoundary>
  );
};
