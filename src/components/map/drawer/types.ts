/**
 * ============================================================
 * FILE: src/components/map/drawer/types.ts
 * PURPOSE:
 *   Shared type definitions for the decomposed RightDetailDrawer tab system.
 *   Defines the DrawerTabContext interface that bundles all pre-computed
 *   state, handlers, and derived values that tab components need.
 *
 * RESPONSIBILITIES:
 *   - Define RightDetailDrawerTab union type (re-exported from parent)
 *   - Define DrawerTabContext: the shared prop bundle passed to each tab
 *   - Define DrawerTabComponentProps: the standard props each tab receives
 *
 * ARCHITECTURE ROLE:
 *   Contract layer between RightDetailDrawerContent (state owner) and
 *   the 6 lazy-loaded tab components (Property, Valuation, Zoning,
 *   Planning, Environment, Intelligence). RightDetailDrawerContent
 *   assembles a DrawerTabContext from its hooks/memos, then passes
 *   it to whichever tab is active.
 *
 * KEY ELEMENTS:
 *   - RightDetailDrawerTab (type alias)
 *   - DrawerTabContext (interface)
 *   - DrawerTabComponentProps (interface)
 *
 * DEPENDENCIES:
 *   - @/types/domain (ParcelRecord)
 *   - @/services/spatialAnalysisBus (SpatialQueryResult)
 *   - @/hooks/useAnnotations (Annotation)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario)
 *   - @/types/confidence (DataConfidenceTier)
 *
 * DATA FLOW:
 *   Input: None (type definitions only)
 *   Output: Exported types consumed by tab components and RightDetailDrawer
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added optional selectedSectionalUnitId and onClearSelectedSectionalUnit
 *     to DrawerTabContext for prop-driven sectional unit selection from MapPage.
 *   - 2026-12-25: Added resolveValidDrawerTab to validate activeTab against the
 *     rendered tabs list synchronously and fall back to 'overview'.
 *   - 2026-11-11 (Drawer tabs): Added optional short label to DrawerTab so the tab bar
 *     can share width across all five tabs at narrow viewports.
 *   - 2026-11-11 (Priority 1A): Added optional onOpenCommercialCheckout(initialProfile?: DossierProfile)
 *     to DrawerTabContext so PropertyTab can launch Tier 1 or Tier 2 checkout directly.
 *   - 2026-09-16: Initial creation for Phase 3 drawer decomposition.
 *     Extracts shared types to prevent circular imports between tab files.
 *
 * AI AGENT NOTES:
 *   - This file is the single source of truth for tab prop contracts.
 *   - Add new shared types here, not in individual tab files.
 *   - Keep in sync with RightDetailDrawerContent's state shape.
 *   - Per-parcel reset convention: RightDetailDrawerContent remains mounted across
 *     parcel switches without a feature.id key. Any new local state added to a
 *     drawer tab component will NOT reset automatically and MUST add a
 *     useEffect keyed on feature.id (and AbortController for async fetches).
 * ============================================================
 */

import type { ParcelRecord } from '@/types/domain';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';
import type { Annotation } from '@/hooks/useAnnotations';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';

/** Canonical 5-category information architecture for RightDetailDrawer */
export type CanonicalDrawerTab =
  | 'overview'
  | 'planning'
  | 'valuation'
  | 'environment'
  | 'deals'
  | 'zoning';

/** Legacy 14 flat tab identifiers maintained for backward compatibility */
export type LegacyDrawerTab =
  | 'ai'
  | 'massing3d'
  | 'tax'
  | 'assembly'
  | 'market'
  | 'provenance'
  | 'env'
  | 'notes'
  | 'compare'
  | 'amenities'
  | 'comparables'
  | 'chronology'
  | 'zoning'
  | 'intelligence';

/** All possible tab identifiers in the RightDetailDrawer */
export type RightDetailDrawerTab = CanonicalDrawerTab | LegacyDrawerTab;

/**
 * Normalizes any tab identifier (including legacy flat tabs)
 * into one of the 5 canonical category tabs.
 */
export function normalizeDrawerTab(tab?: string | null): CanonicalDrawerTab {
  if (!tab) return 'overview';
  switch (tab) {
    case 'overview':
    case 'amenities':
    case 'provenance':
    case 'ai':
    case 'intelligence':
      return 'overview';
    case 'planning':
    case 'massing3d':
      return 'planning';
    case 'zoning':
      return 'zoning';
    case 'valuation':
    case 'market':
    case 'comparables':
    case 'chronology':
      return 'valuation';
    case 'environment':
    case 'env':
      return 'environment';
    case 'deals':
    case 'notes':
    case 'tax':
    case 'assembly':
    case 'compare':
      return 'deals';
    default:
      return 'overview';
  }
}

/** Tab definition for the tab bar */
export interface DrawerTab {
  id: CanonicalDrawerTab;
  label: string;
  /** Short label used when tabs share drawer width; ellipsizes to `title` tooltip on hover. */
  short?: string;
  badge?: string | number;
}

/**
 * Resolves the active tab against the rendered tabs list synchronously.
 * Preserves 'scheme-units' when present in `tabs`, normalizes legacy tab IDs,
 * and falls back to 'overview' (or the first available tab) when unavailable.
 */
export function resolveValidDrawerTab(
  activeTab: string | null | undefined,
  tabs: readonly DrawerTab[],
): CanonicalDrawerTab {
  const candidate =
    String(activeTab) === 'scheme-units'
      ? ('scheme-units' as CanonicalDrawerTab)
      : normalizeDrawerTab(activeTab);

  if (tabs.some((tab) => String(tab.id) === String(candidate))) {
    return candidate;
  }
  if (tabs.some((tab) => tab.id === 'overview')) {
    return 'overview';
  }
  return (tabs[0]?.id ?? 'overview') as CanonicalDrawerTab;
}

/**
 * Shared context passed from RightDetailDrawerContent to each tab component.
 * Contains all pre-computed state, memoized values, and action callbacks
 * that tabs need. This avoids duplicating hooks across tab boundaries.
 */
export interface DrawerTabContext {
  /** The currently selected parcel/feature */
  feature: ParcelRecord;

  /** Active tab and setter */
  activeTab: CanonicalDrawerTab;
  setActiveTab: (tab: CanonicalDrawerTab | RightDetailDrawerTab) => void;

  /** Active / inert state for pausing expensive subscribers when drawer is in background */
  isActive?: boolean;
  isInert?: boolean;

  /** Elevation data */
  elevation: number | null;
  isElevationLoading: boolean;

  /** Annotation CRUD */
  featureAnnotations: Annotation[];
  isEditingNote: boolean;
  setIsEditingNote: (editing: boolean) => void;
  editingNote: Annotation | null;
  setEditingNote: (note: Annotation | null) => void;
  handleSaveNote: (data: { title: string; body: string; projectId: string | null; sourceRefs: string[] }) => Promise<void>;
  startEditNote: (note: Annotation) => void;
  deleteAnnotation: (id: string) => Promise<void> | void;
  getProjectName: (projectId?: string) => string | null | undefined;

  /** Comparison state */
  handleCompareClick: () => void;
  isComparing: (id: string) => boolean;
  compareItems: any[];

  /** Deals */
  isAddDealOpen: boolean;
  setIsAddDealOpen: (open: boolean) => void;

  /** Valuation computed results */
  valuationResult: {
    estimatedValue?: number | null;
    confidenceScore?: number;
    confidenceCategory?: 'High' | 'Moderate' | 'Low';
    valuationMethod?: string;
    valuationTimestamp?: string;
    rentalEstimate?: number;
    marketSegment?: string;
    keyDrivers?: string[];
  };

  /** CoCT statutory rates */
  coctRatesResult: any | null;

  /** UDZ eligibility */
  udzEligibility: any | null;

  /** Heritage status */
  heritageStatus: any | null;

  /** Low-lying catchment flag */
  isLowLyingCatchment: boolean;

  /** DMS zoning envelope */
  zoningEnvelope: {
    zoningCode: string;
    floorFactor: number;
    maxPermissibleBulkM2: number;
    maxHeightM: number;
    coveragePct: number;
    maxFootprintM2: number;
    secondDwellingAllowed: boolean;
    streetSetbackM: number;
    boundarySetbackM: number;
    primaryUses: string;
    disclaimer: string;
  };

  /** Property risk */
  propertyRisk: any | null;

  /** Rental estimate */
  rentalEstimate: any | null;

  /** Transaction anomalies */
  anomalyResult: any | null;

  /** Market segments */
  marketSegment: any | null;

  /** Price forecast */
  priceForecast: any | null;

  /** Valuation trends (memoized) */
  memoizedValuationTrends: any;
  memoizedTransactionHistory: any;

  /** Buffer/spatial analysis */
  showBuffer?: boolean;
  setShowBuffer?: (show: boolean) => void;
  bufferResults: SpatialQueryResult[];
  isAnalyzingBuffer: boolean;
  bufferFeature: GeoJSON.Feature | null;
  onSaveBufferToDrawings?: () => Promise<string | undefined> | void;
  isSavingBuffer: boolean;

  /** Site assembly */
  assembledParcels: AssembledParcel[];
  onRemoveAssembledParcel?: (id: string) => void;
  onClearAssembly?: () => void;
  onAddCurrentFeatureToAssembly?: () => void;

  /** 3D envelope */
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive: boolean;

  /** Comparables filter state */
  compRadiusKm: number;
  setCompRadiusKm: (radius: number) => void;
  compZoningMatchOnly: boolean;
  setCompZoningMatchOnly: (match: boolean) => void;
  compDateWindowMonths: number;
  setCompDateWindowMonths: (months: number) => void;

  /** Rates calculator launcher */
  onOpenRatesCalculator?: (prefill?: {
    valuationZar?: number;
    category?: 'residential' | 'commercial' | 'industrial';
    label?: string;
  }) => void;
  /** Opens commercial dossier checkout pre-selected to Tier 1 or Tier 2 */
  onOpenCommercialCheckout?: (initialProfile?: DossierProfile) => void;
  /** Sectional unit ID selected from the map overlay (PBI-015) */
  selectedSectionalUnitId?: string | null;
  /** Clears the map-selected sectional unit ID when returning to roster or switching parcels */
  onClearSelectedSectionalUnit?: () => void;
  /** Optional suburb-level headroom summary (EXP-01) */
  suburbHeadroom?: {
    suburb: string;
    slug: string;
    parcelCount: number;
    classifiedCount: number;
    excludedCount: number;
    sufficientEvidence: boolean;
    shareWithAdditionalDwelling: number | null;
    medianMunicipalValueZar: number | null;
    buildableUnitMedianZar?: number | null;
    buildableUnitMedianAvailable?: boolean;
    limitations?: string[];
  } | null;

  /** Optional active map layers and toggle callback for drawer overlay controls (e.g. sentinel2_ndvi, environmental_hazards) */
  activeLayers?: string[];
  onToggleLayer?: (layerId: string) => void;
  onSelectNdviAssetUrl?: (assetUrl: string | null) => void;
}

/**
 * Standard props every tab component receives.
 * Extends DrawerTabContext with optional className.
 */
export interface DrawerTabComponentProps extends DrawerTabContext {
  className?: string;
}
