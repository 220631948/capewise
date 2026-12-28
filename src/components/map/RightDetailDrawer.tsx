/** * ============================================================
 * FILE: src/components/map/RightDetailDrawer.tsx
 * PURPOSE:
 *   The parcel detail drawer — the primary right-hand analytical panel in MapPage
 *   for inspecting a selected property, portfolio selection, or custom drawing.
 *   Hosts the 5 canonical intelligence categories: Overview, Planning & Rights,
 *   Valuation & Rates, Environment, and Deals & Notes.
 *
 * RESPONSIBILITIES:
 *   - Compose DrawerShell and the 5 lazy-loaded sections (OverviewSection,
 *     PlanningSection, ValuationSection, EnvironmentSection, DealsSection)
 *   - Provide 3 adaptive selection modes:
 *       1. Single Erf Mode (5-category property intelligence dossier)
 *       2. Multi-Parcel Selection Mode (Portfolio assembly, aggregate KPIs, bulk actions)
 *       3. Drawing Mode (Geometry measurement, styles, linked annotations)
 *   - Implement boundary-safe Header Action Bar:
 *       * Primary CTA: `Export Dossier` (opens CommercialSnapshotCheckoutModal)
 *       * Accessible secondary actions dropdown (`...`): + Add Acquisition Deal,
 *         View Sample PDF (Sea Point Example), Quick Preview PDF, Full Screen
 *         Dossier, Export Parcel Data, and Consult CapeWise AI
 *       * Close button (`X`) with 44px touch targets
 *   - Provide state-preserving annotation CRUD and CRM deal conversion
 *   - Enforce WCAG AA contrast (surface-50..900 tokens) and min-44px touch targets
 *
 * ARCHITECTURE ROLE:
 *   Central consumer of parcel intelligence modules on MapPage.tsx, slotted
 *   into WorkspacePanelLayout.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added dedicated onLaunchSiteAssembly prop for multi-parcel mode
 *     (decoupled from single-parcel onAddCurrentFeatureToAssembly) and preserved
 *     valid subtab identifiers (e.g. 'assembly') in tabContext so DealsTab opens
 *     SiteAssemblyStudio directly on handoff.
 *   - 2026-12-25: Keyed RightDetailDrawerContent by singleParcelKey to reset local
 *     drawer/modal/tab state atomically on parcel switch; validated activeTab
 *     synchronously against rendered tabs with overview fallback + MapPage sync;
 *     migrated elevation fetch to shared useParcelAsyncFetch hook.
 *   - 2026-11-29 (unslop pass 8): C3 — the commercial checkout success toast title
 *     is now "Dossier ready" ("Unlocked" was hype); M15 replaced the decorative
 *     Sparkles glyph on the Consult CapeWise AI dropdown item with Bot.
 *   - 2026-11-11 (Priority 1A): Added commercialInitialProfile state + onOpenCommercialCheckout
 *     handoff to PropertyTab/DossierTierComparisonTable, reset default CTA to TIER_1_FACTUAL,
 *     and added public redacted Sea Point SAMPLE PDF link in secondary dropdown menu.
 *   - 2026-11-11 (D6): Removed the nested overflow-y-auto wrapper; DrawerShell is now the
 *     single scroll owner so the detail drawer never shows two scrollbars.
 *   - 2026-11-09: Modularized into DrawerShell + 5 lazy-loaded section wrappers under
 *     src/components/map/drawer/sections/ with React.Suspense boundaries.
 *   - 2026-11-07: Refined Spatial Studio aesthetic: adaptive glassmorphism & structured surface
 *     (bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border-l border-surface-200/80 dark:border-surface-800 shadow-2xl),
 *     prominent commercial export CTA ("Export Dossier (R199)") with guest checkout support,
 *     tabular-nums font-mono metrics and Erf codes, min-44px touch targets across all actions,
 *     and clean responsive overlap for mobile viewports.
 * ============================================================
 */

import React, { useState, useMemo, useCallback, Suspense, lazy } from 'react';
import { useNavigate } from 'react-router';
import {
  X,
  Info,
  Building2,
  FileStack,
  ExternalLink,
  Download,
  Bot,
  MoreVertical,
  Layers,
  MapPin,
  Flag,
  ShieldCheck,
} from 'lucide-react';
import { buildSupportUrl } from '@/lib/supportTickets';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import { DrawerErrorBoundary } from './DrawerErrorBoundary';
import type { ParcelRecord } from '@/types/domain';
import { DataConfidenceTier } from '@/types/confidence';
import { useDeals } from '@/hooks/useDeals';
import { useToast } from '@/components/ui/useToast';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useAnnotations, type Annotation } from '@/hooks/useAnnotations';
import { useProjects } from '@/hooks/useProjects';
import { useCompareState } from '@/contexts/CompareContext';
import { auth } from '@/lib/firebase';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { isCapeFlatsLowLyingCatchment, evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import turfArea from '@turf/area';
import turfLength from '@turf/length';
import turfPolygonToLine from '@turf/polygon-to-line';
import { feature as turfFeature } from '@turf/helpers';
import { getTransactionHistory, getValuationTrends } from '@/services/historyService';
import { useRentalEstimate } from '@/hooks/useRentalEstimate';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { usePropertyRisk } from '@/hooks/usePropertyRisk';
import { useTransactionAnomalies } from '@/hooks/useTransactionAnomalies';
import { useMarketSegments } from '@/hooks/useMarketSegments';
import { usePriceForecast } from '@/hooks/usePriceForecast';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { HeritageService } from '@/services/planning/HeritageService';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/DropdownMenu';
import { TabsContent } from '@/components/ui/Tabs';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';

// Modular drawer shell, tab bar & types (direct imports to preserve lazy tab chunks)
import { DrawerShell } from './drawer/DrawerShell';
import { CANONICAL_DRAWER_TABS } from './drawer/DrawerTabBar';
import {
  normalizeDrawerTab,
  resolveValidDrawerTab,
  type RightDetailDrawerTab,
  type CanonicalDrawerTab,
  type DrawerTabComponentProps,
  type DrawerTab,
} from './drawer/types';
import { DrawerTabSection } from './drawer/sections';

const AddDealDialog = lazy(() =>
  import('@/components/deals/AddDealDialog').then((m) => ({ default: m.AddDealDialog }))
);
const AnnotationEditor = lazy(() =>
  import('@/components/annotations/AnnotationEditor').then((m) => ({ default: m.AnnotationEditor }))
);
const AnnotationCard = lazy(() =>
  import('@/components/annotations/AnnotationCard').then((m) => ({ default: m.AnnotationCard }))
);
const MultiParcelPortfolioSummary = lazy(() =>
  import('@/components/map/selection/MultiParcelPortfolioSummary').then((m) => ({
    default: m.MultiParcelPortfolioSummary,
  }))
);
const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);
const SectionalUnitsTab = lazy(() =>
  import('@/components/map/drawer/SectionalUnitsTab').then((m) => ({ default: m.SectionalUnitsTab }))
);
const OsintTab = lazy(() =>
  import('@/components/map/drawer/OsintTab').then((m) => ({ default: m.OsintTab }))
);

export type { RightDetailDrawerTab, CanonicalDrawerTab };

const EMPTY_ARRAY = Object.freeze([]) as unknown as any[];

export interface OsintFeatureInfo {
  layerId: string;
  feature: any;
  lngLat?: [number, number] | null;
}

export interface RightDetailDrawerProps {
  className?: string;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  feature?: ParcelRecord | null;
  /** Optional OSINT feature payload for standalone or popup-triggered OSINT inspection. */
  osintFeatureInfo?: OsintFeatureInfo | null;
  /** Callback to launch OsintVerificationModal for a feature from the OSINT tab. */
  onInitiateOsintVerification?: (info: { layerId: string; feature: any }) => void;
  selectedParcels?: ParcelRecord[];
  onClearSelection?: () => void;
  onSelectSingleParcel?: (parcel: ParcelRecord) => void;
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
  onLaunchSiteAssembly?: () => void;
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive?: boolean;
  activeTab?: RightDetailDrawerTab;
  onTabChange?: (tab: RightDetailDrawerTab) => void;
  onOpenRatesCalculator?: (prefill?: {
    valuationZar?: number;
    category?: 'residential' | 'commercial' | 'industrial';
    label?: string;
  }) => void;
  isActive?: boolean;
  isInert?: boolean;
}

export { DrawerErrorBoundary };

interface RightDetailDrawerContentProps extends RightDetailDrawerProps {
  feature: ParcelRecord;
}

const RightDetailDrawerContent: React.FC<RightDetailDrawerContentProps> = ({
  className,
  isOpen,
  setIsOpen,
  feature,
  osintFeatureInfo,
  onInitiateOsintVerification,
  selectedParcels,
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
  onOpenRatesCalculator,
  isActive = true,
  isInert = false,
}) => {
  const navigate = useNavigate();
  const [internalTab, setInternalTab] = useState<RightDetailDrawerTab>('overview');
  const activeTab = externalActiveTab !== undefined ? externalActiveTab : internalTab;
  const normalizedActiveTab = normalizeDrawerTab(activeTab);
  const isDrawing = Boolean(feature?.properties?.isDrawing);
  const hasSectionalScheme = Boolean(
    (feature as any)?.sectionalScheme || (feature as any)?.properties?.sectionalScheme,
  );

  const drawerTabs = useMemo<DrawerTab[]>(() => {
    if (isDrawing) {
      return [
        { id: 'overview' as const, label: 'Drawing Details' },
        { id: 'deals' as const, label: 'Annotations' },
      ];
    }
    if (selectedParcels && selectedParcels.length > 1) {
      return CANONICAL_DRAWER_TABS.filter(
        (t) => t.id === 'overview' || t.id === 'valuation' || t.id === 'deals'
      );
    }
    const tabs: DrawerTab[] = [
      ...CANONICAL_DRAWER_TABS,
      {
        id: 'osint' as CanonicalDrawerTab,
        label: 'OSINT & Provenance',
        short: 'OSINT',
      },
    ];
    if (hasSectionalScheme) {
      tabs.push({
        id: 'scheme-units' as CanonicalDrawerTab,
        label: 'Scheme Units',
        short: 'Units',
      });
    }
    return tabs;
  }, [isDrawing, selectedParcels, hasSectionalScheme]);

  const activeTabKey = String(activeTab);
  const candidateActiveTab: CanonicalDrawerTab =
    activeTabKey === 'scheme-units' || activeTabKey === 'osint'
      ? (activeTabKey as CanonicalDrawerTab)
      : normalizedActiveTab;
  const resolvedActiveTab = resolveValidDrawerTab(candidateActiveTab, drawerTabs);

  React.useEffect(() => {
    if (resolvedActiveTab !== candidateActiveTab) {
      setInternalTab(resolvedActiveTab);
      onTabChange?.(resolvedActiveTab);
    }
  }, [resolvedActiveTab, candidateActiveTab, onTabChange]);

  const setActiveTab = useCallback(
    (tab: RightDetailDrawerTab) => {
      setInternalTab(tab);
      onTabChange?.(tab);
    },
    [onTabChange]
  );

  const { annotations, createAnnotation, updateAnnotation, deleteAnnotation } = useAnnotations();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const { projects } = useProjects();
  const { addToCompare, isComparing, removeFromCompare, compareItems } = useCompareState();

  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editingNote, setEditingNote] = useState<Annotation | null>(null);
  const [isAddDealOpen, setIsAddDealOpen] = useState(false);
  const [isCommercialModalOpen, setIsCommercialModalOpen] = useState(false);
  const [commercialInitialProfile, setCommercialInitialProfile] =
    useState<DossierProfile>('TIER_1_FACTUAL');
  const { deals } = useDeals();
  const { toast } = useToast();
  const [compRadiusKm, setCompRadiusKm] = useState<number>(1.0);
  const [compZoningMatchOnly, setCompZoningMatchOnly] = useState<boolean>(false);
  const [compDateWindowMonths, setCompDateWindowMonths] = useState<number>(24);

  const featureAnnotations = annotations.filter(
    (a) => a.targetId === String(feature?.id) && !isPendingDelete(`annotation:${a.id}`)
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const target = annotations.find((a) => a.id === id);
      const title = target?.title || 'Untitled Annotation';
      deferDelete({
        key: `annotation:${id}`,
        title: 'Annotation deleted',
        description: `"${title}" has been removed.`,
        undoAltText: 'Undo annotation deletion',
        errorTitle: 'Failed to delete annotation',
        errorDescriptionFallback: 'Failed to delete annotation.',
        onCommit: () => deleteAnnotation(id),
      });
    },
    [annotations, deferDelete, deleteAnnotation],
  );

  const memoizedValuationTrends = useMemo(() => {
    return getValuationTrends(feature?.valuationHistory || []);
  }, [feature?.valuationHistory]);

  const memoizedTransactionHistory = useMemo(() => {
    return getTransactionHistory(feature?.transactionHistory || []);
  }, [feature?.transactionHistory]);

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

  const hasValidCenter =
    typeof centerLat === 'number' &&
    typeof centerLng === 'number' &&
    Number.isFinite(centerLat) &&
    Number.isFinite(centerLng) &&
    !(centerLat === 0 && centerLng === 0);

  const parcelKey = String(feature?.id ?? feature?.erfNumber ?? '');

  const { data: elevation, isLoading: isElevationLoading } = useParcelAsyncFetch<number>({
    parcelKey,
    enabled: hasValidCenter,
    deps: [centerLat, centerLng],
    fetcher: async (signal) => {
      const res = await fetchWithAuthRetry(`/api/maps/elevation?lat=${centerLat}&lng=${centerLng}`, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      const value = data?.results?.[0]?.elevation;
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    },
  });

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
  }, [feature?.transactionHistory]);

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
      marketSegment: "Unknown",
      keyDrivers: [],
    };
  }, [feature?.estimatedValueAvm, feature?.avmConfidenceScore, feature?.lastValuation, feature?.updatedAt, marketSegment]);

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
  }, [feature, valuationResult.estimatedValue]);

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
  }, [feature, elevation]);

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
      toast({
        title: "Removed from comparison",
        description: `ERF ${feature.erfNumber || feature.id} removed from comparison tray.`,
        variant: "default",
      });
    } else {
      addToCompare({
        id: String(feature.id),
        title: feature.erfNumber ? `ERF ${feature.erfNumber}` : String(feature.id),
        type: 'parcel',
        projectId: null,
        data: feature as any,
      });
      toast({
        title: "Added to comparison",
        description: `ERF ${feature.erfNumber || feature.id} added to comparison tray.`,
        variant: "default",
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
    const rawLng = feature.center?.lng ?? featAny.centroidLng;
    const rawLat = feature.center?.lat ?? featAny.centroidLat;
    if (
      typeof rawLng !== 'number' ||
      typeof rawLat !== 'number' ||
      !Number.isFinite(rawLng) ||
      !Number.isFinite(rawLat) ||
      (rawLng === 0 && rawLat === 0)
    ) {
      toast({
        title: "Missing verified parcel coordinates",
        description: "Centroid coordinates are unavailable for generating a geospatial PDF report.",
        variant: "destructive",
      });
      return;
    }
    const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
    await generatePropertyPDFReport({
      erfNumber: String(feature.erfNumber || feature.id || 'N/A'),
      suburb: String(featAny.suburb || feature.allotmentArea || 'Cape Town Metro'),
      zoningCode: String(feature.zoning || 'N/A'),
      officialValue: feature.lastValuation || featAny.valuation || featAny.marketValueEstimate || null,
      lngLat: [rawLng, rawLat],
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
    activeTab:
      resolvedActiveTab === candidateActiveTab
        ? (activeTab as CanonicalDrawerTab)
        : resolvedActiveTab,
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
    deleteAnnotation: handleDeleteAnnotation,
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
    onOpenRatesCalculator,
    onOpenCommercialCheckout: (profile?: DossierProfile) => {
      setCommercialInitialProfile(profile ?? 'TIER_1_FACTUAL');
      setIsCommercialModalOpen(true);
    },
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
          <span className="tabular-nums font-mono font-bold break-words">
            {isDrawing ? (feature.erfNumber || 'User Drawing') : (feature ? `ERF ${feature.erfNumber || feature.id}` : 'Feature Details')}
          </span>
        </>
      }
      tabs={drawerTabs}
      activeTab={resolvedActiveTab}
      onTabChange={setActiveTab}
      annotationCount={featureAnnotations.length}
      assembledParcelsCount={assembledParcels.length}
      headerRight={
        <>
          {!isDrawing && feature && (
            <>
              {/* Primary CTA: Commercial Snapshot / Dossier Export */}
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setCommercialInitialProfile('TIER_1_FACTUAL');
                  setIsCommercialModalOpen(true);
                }}
                className="min-h-[44px] min-w-0 max-w-full text-xs bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid font-bold flex items-center gap-1.5 px-3 rounded-lg shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                title="Get statutory property feasibility dossier and cryptographic verification seal"
              >
                <FileStack className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Export Dossier</span>
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="min-h-[44px] min-w-[44px] text-fg-secondary hover:text-fg-primary rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    aria-label="More property actions"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60 bg-elevated border border-border-default/80 shadow-xl">
                  <DropdownMenuItem onClick={() => setIsAddDealOpen(true)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Building2 className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>+ Add Acquisition Deal</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    asChild
                    className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <a
                      href={SAMPLE_SEA_POINT_PDF_HREF}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Download className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                      <span>View Sample PDF (Sea Point Example)</span>
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleDownloadPdf} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-fg-secondary" />
                    <span>Quick Preview PDF</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(`/app/parcel/${feature.id}`)} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <ExternalLink className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                    <span>Full Screen Dossier</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleExportData} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Download className="h-4 w-4 text-fg-secondary" />
                    <span>Export Parcel Data</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-muted/80" />
                  <DropdownMenuItem onClick={handleConsultAi} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <Bot className="h-4 w-4 text-primary-600 dark:text-primary-400" />                    <span>Consult CapeWise AI</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      const erf = String(feature.erfNumber || feature.id || '').trim();
                      const suburb = String((feature as any).suburb || feature.allotmentArea || '').trim();
                      navigate(
                        buildSupportUrl({
                          category: 'parcel_data_issue',
                          erf,
                          suburb,
                        }),
                      );
                    }}
                    className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Flag className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
                    <span>Report parcel data issue</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </>
      }
    >
      {/* Main Tab Content Area */}
      <DrawerErrorBoundary
        resetKey={`parcel-content:${String(feature?.id ?? feature?.erfNumber ?? '')}`}
      >
          {!feature ? (
            <TabsContent
              value={resolvedActiveTab}
              className="mt-0 flex flex-col items-center justify-center text-center py-8 px-4 flex-1"
            >
              <div className="h-12 w-12 rounded-full bg-muted border border-border-default flex items-center justify-center text-surface-400 mb-4">
                <MapPin className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-fg-primary mb-1">
                Select a feature to inspect details
              </h3>
              <p className="text-xs text-surface-500 leading-relaxed max-w-[200px] mb-4">
                Click on any land parcel, zoning boundary, or data point on the map to view source-verified attributes.
              </p>
              <DataStatusBanner variant="warning" className="text-left w-full" globalAlert={true} />
            </TabsContent>
          ) : isDrawing ? (
            /* Mode 3: Custom Drawing & Geometry Measurement */
            <div className="flex flex-col gap-4 animate-in fade-in flex-1">
              <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-4 shadow-xs">
                <div className="flex items-center gap-2 text-primary-600 dark:text-primary-400 mb-2">
                  <Layers className="w-5 h-5" />
                  <h3 className="text-sm font-bold uppercase tracking-wider font-mono">User Drawing</h3>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Title</span>
                  <p className="text-sm font-semibold text-fg-primary tabular-nums font-mono">
                    {feature.erfNumber || 'Untitled Drawing'}
                  </p>
                </div>

                <TabsContent value="overview" className="mt-0 space-y-4 pt-2">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 flex flex-col justify-center">
                        <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Geometry</span>
                        <p className="text-xs font-mono text-fg-secondary">
                          {feature.geometry?.type}
                        </p>
                      </div>
                      {drawingMetrics && (drawingMetrics.area || drawingMetrics.length) ? (
                        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 flex flex-col justify-center">
                          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                            {drawingMetrics.area ? 'Area / Perimeter' : 'Length'}
                          </span>
                          <p className="tabular-nums font-mono text-xs font-semibold text-fg-secondary">
                            {drawingMetrics.area
                              ? `${drawingMetrics.area} / ${drawingMetrics.perimeter}`
                              : drawingMetrics.length}
                          </p>
                        </div>
                      ) : (
                        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 flex flex-col justify-center">
                          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Project</span>
                          <p className="text-xs font-mono text-fg-secondary">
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
                                className="flex justify-between text-xs border-b border-border-default pb-1"
                              >
                                <span className="text-surface-500">{key}</span>
                                <span className="tabular-nums font-mono text-fg-primary">{String(value)}</span>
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
                </TabsContent>

                <TabsContent value="deals" className="mt-0 space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-fg-primary">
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
                        <Suspense fallback={null}>
                          {featureAnnotations.map((note) => (
                            <AnnotationCard
                              key={note.id}
                              annotation={note}
                              onEdit={startEditNote}
                              onDelete={handleDeleteAnnotation}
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
                        </Suspense>
                      </div>
                    )}
                </TabsContent>
              </div>
            </div>
          ) : (
            /* Mode 1: Single Erf Mode (Canonical Categories via DRAWER_TAB_REGISTRY + optional Scheme Units) */
            <>
              <TabsContent value="overview" className="mt-0">
                <DrawerTabSection tab="overview" tabContext={tabContext} />
              </TabsContent>
              <TabsContent value="planning" className="mt-0">
                <DrawerTabSection tab="planning" tabContext={tabContext} />
              </TabsContent>
              <TabsContent value="valuation" className="mt-0">
                <DrawerTabSection tab="valuation" tabContext={tabContext} />
              </TabsContent>
              <TabsContent value="environment" className="mt-0">
                <DrawerTabSection tab="environment" tabContext={tabContext} />
              </TabsContent>
              <TabsContent value="zoning" className="mt-0">
                <DrawerTabSection tab="zoning" tabContext={tabContext} />
              </TabsContent>
              {hasSectionalScheme && (
                <TabsContent value="scheme-units" className="mt-0">
                  <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading scheme units...</div>}>
                    <SectionalUnitsTab {...tabContext} />
                  </Suspense>
                </TabsContent>
              )}
              <TabsContent value="deals" className="mt-0">
                <DrawerTabSection tab="deals" tabContext={tabContext} />
              </TabsContent>
              <TabsContent value="osint" className="mt-0">
                <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading OSINT provenance...</div>}>
                  <OsintTab
                    layerId={osintFeatureInfo?.layerId || 'parcel-cadastre'}
                    feature={osintFeatureInfo?.feature ?? feature.parcelFeature ?? feature}
                    fallbackLngLat={osintFeatureInfo?.lngLat ?? feature.center ?? null}
                    parcelId={feature.id ? String(feature.id) : null}
                    onInitiateLocationCorrection={
                      onInitiateOsintVerification
                        ? () =>
                            onInitiateOsintVerification({
                              layerId: osintFeatureInfo?.layerId || 'parcel-cadastre',
                              feature: osintFeatureInfo?.feature ?? feature.parcelFeature ?? feature,
                            })
                        : undefined
                    }
                    onOpenNotes={() => {
                      setActiveTab('notes');
                      setIsEditingNote(true);
                    }}
                  />
                </Suspense>
              </TabsContent>
            </>
          )}
        </DrawerErrorBoundary>

      {/* Note Editor Overlay Modal */}
      <Dialog
        open={Boolean(isEditingNote && feature)}
        onOpenChange={(open) => {
          if (!open) {
            setIsEditingNote(false);
            setEditingNote(null);
          }
        }}
      >
        <DialogContent
          size="lg"
          hideCloseButton
          className="p-0 gap-0 bg-transparent border-none shadow-none"
        >
          <DialogTitle className="sr-only">Parcel Note Editor</DialogTitle>
          <DialogDescription className="sr-only">
            Create or edit a note attached to the selected parcel.
          </DialogDescription>
          {isEditingNote && feature && (
            <Suspense fallback={null}>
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
            </Suspense>
          )}
        </DialogContent>
      </Dialog>

      {/* CRM Add Deal Dialog Modal */}
      {isAddDealOpen && feature && (
        <Suspense fallback={null}>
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
              value: (feature.lastValuation ?? feature.landValue ?? undefined) as number | undefined,
              valuationTier:
                (feature.lastValuation ?? feature.landValue ?? 0) > 0
                  ? DataConfidenceTier.VERIFIED
                  : DataConfidenceTier.UNAVAILABLE,
              areaSqm: Number(feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 0) || undefined,
              areaTier: (feature.properties as any)?.['SHAPE.STArea()']
                ? DataConfidenceTier.COMPUTED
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
        </Suspense>
      )}

      {/* Commercial Pay-Per-Dossier Checkout Modal */}
      {isCommercialModalOpen && feature && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCommercialModalOpen}
            onClose={() => setIsCommercialModalOpen(false)}
            user={auth.currentUser}
            erfNumber={String(feature.erfNumber || feature.id || '')}
            suburb={String((feature as any).suburb || feature.allotmentArea || 'Cape Town')}
            initialProfile={commercialInitialProfile}
            onComplete={(result) => {
              setIsCommercialModalOpen(false);
              toast({
                title: "Dossier ready",
                description: `Verification Seal #${result.sealId.slice(0, 8)} issued. Vector PDF download ready.`,
                variant: "default",
              });
            }}
          />
        </Suspense>
      )}
  </DrawerShell>
  );
};

export const RightDetailDrawer = React.memo<RightDetailDrawerProps>((props) => {
  // Register with the overlay registry unconditionally (Rules of Hooks) so
  // keeping drawerMounted=true across close transitions never crashes React #310.
  const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
  const setActiveMajorOverlay = useOverlayRegistry((s) => s.setActiveMajorOverlay);

  React.useEffect(() => {
    if (!props.isOpen) return;
    setActiveMajorOverlay('right-drawer');
    return () => {
      if (useOverlayRegistry.getState().activeMajorOverlay === 'right-drawer') {
        setActiveMajorOverlay('none');
      }
    };
  }, [props.isOpen, setActiveMajorOverlay]);

  // A higher-priority major overlay claiming the slot (e.g. the GIS agent panel
  // opened from the drawer) dismisses this drawer. 'right-drawer' is our own claim,
  // so it must not trigger a close, and 'none' is the transitional release state.
  const { isOpen: drawerIsOpen, setIsOpen: setDrawerOpenProp, selectedParcels: drawerSelectedParcels } = props;
  React.useEffect(() => {
    if (!drawerIsOpen) return;
    if (
      activeMajorOverlay !== 'none' &&
      activeMajorOverlay !== 'right-drawer' &&
      (drawerSelectedParcels?.length ?? 0) <= 1
    ) {
      setDrawerOpenProp(false);
    }
  }, [drawerIsOpen, activeMajorOverlay, setDrawerOpenProp, drawerSelectedParcels]);

  if (!props.isOpen) return null;


  // Mode 2: Multi-Parcel Selection Mode
  if (props.selectedParcels && props.selectedParcels.length > 1) {
    const multiSelectionKey = props.selectedParcels
      .map((parcel) => String(parcel.id ?? parcel.erfNumber ?? ''))
      .join('|');
    return (
      <DrawerErrorBoundary resetKey={`multi:${multiSelectionKey}`}>
        <div className={cn("h-full w-full bg-elevated/95 backdrop-blur-md border-l border-border-default/80 shadow-2xl flex flex-col overflow-hidden", props.className)}>
          <div className="p-3 border-b border-border-default/80 flex items-center justify-between shrink-0 min-h-[44px]">
            <span className="text-xs font-bold uppercase tracking-wider font-display text-fg-primary tabular-nums">
              Portfolio Selection ({props.selectedParcels.length})
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => props.setIsOpen(false)}
              className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-fg-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close portfolio summary"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <Suspense fallback={<div className="p-4 text-xs text-surface-400">Loading portfolio summary...</div>}>
              <MultiParcelPortfolioSummary
                selectedParcels={props.selectedParcels}
                onSelectParcel={props.onSelectSingleParcel}
                onRemoveParcel={props.onRemoveParcel}
                onClearAll={props.onClearSelection}
                onBulkExport={props.onBulkExport}
                onBulkAddDeal={props.onBulkAddDeal}
                onLaunchSiteAssembly={props.onLaunchSiteAssembly}
              />
            </Suspense>
          </div>
        </div>
      </DrawerErrorBoundary>
    );
  }

  if (!props.feature && props.osintFeatureInfo) {
    const osintOnlyTabs: DrawerTab[] = [
      { id: 'osint' as CanonicalDrawerTab, label: 'OSINT & Provenance', short: 'OSINT' },
    ];
    const osintLayerLabel = props.osintFeatureInfo.layerId
      .replace(/^layer-/, '')
      .replace(/_/g, ' ')
      .trim() || 'Feature';
    const osintResetKey = `osint:${props.osintFeatureInfo.layerId}:${String(
      props.osintFeatureInfo.feature?.properties?.OBJECTID ??
        props.osintFeatureInfo.feature?.properties?.id ??
        props.osintFeatureInfo.feature?.id ??
        'feature',
    )}`;

    return (
      <DrawerErrorBoundary resetKey={osintResetKey}>
        <DrawerShell
          isOpen={props.isOpen}
          setIsOpen={props.setIsOpen}
          title={
            <>
              <ShieldCheck className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span className="capitalize font-bold break-words">OSINT: {osintLayerLabel}</span>
            </>
          }
          tabs={osintOnlyTabs}
          activeTab={'osint' as CanonicalDrawerTab}
          onTabChange={() => {}}
          className={props.className}
        >
          <TabsContent value="osint" className="mt-0">
            <Suspense fallback={<div className="p-4 text-xs text-fg-secondary">Loading OSINT provenance...</div>}>
              <OsintTab
                layerId={props.osintFeatureInfo.layerId}
                feature={props.osintFeatureInfo.feature}
                fallbackLngLat={props.osintFeatureInfo.lngLat ?? null}
                parcelId={null}
                onInitiateLocationCorrection={
                  props.onInitiateOsintVerification
                    ? () =>
                        props.onInitiateOsintVerification?.({
                          layerId: props.osintFeatureInfo!.layerId,
                          feature: props.osintFeatureInfo!.feature,
                        })
                    : undefined
                }
              />
            </Suspense>
          </TabsContent>
        </DrawerShell>
      </DrawerErrorBoundary>
    );
  }

  if (!props.feature) return null;

  const singleParcelKey = String(props.feature.id ?? props.feature.erfNumber ?? '');

  return (
    <DrawerErrorBoundary resetKey={`parcel:${singleParcelKey}`}>
      <RightDetailDrawerContent key={singleParcelKey} {...props} feature={props.feature} />
    </DrawerErrorBoundary>
  );
});

RightDetailDrawer.displayName = 'RightDetailDrawer';
