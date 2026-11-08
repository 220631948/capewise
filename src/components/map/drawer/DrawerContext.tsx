/**
 * ============================================================
 * FILE: src/components/map/drawer/DrawerContext.tsx | PURPOSE: React context provider holding shared RightDetailDrawer state (feature, elevation, annotations, compare, deals, buffer, zoning envelope, rates, valuation, and related handlers). Sections consume shared state via useDrawerTab() and own section-specific state locally, eliminating prop-drilling of the ~30-prop tabContext bundle. | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Created for P2 drawer section split; consolidates tabContext into a proper context per design doc.
 * ============================================================
 */
import React, {
  createContext,
  useContext,
  type ReactNode,
  type PropsWithChildren,
} from 'react';
import type { ErfRecord } from '@/hooks/useErfSearch';
import type { Annotation } from '@/hooks/useAnnotations';
import type { SpatialQueryResult } from '@/services/spatialAnalysisBus';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';

export interface DrawerContextValue {
  /** The currently selected parcel/feature. */
  feature: ErfRecord | null;

  /** Elevation data. */
  elevation: number | null;
  isElevationLoading: boolean;

  /** Annotation CRUD. */
  featureAnnotations: Annotation[];
  isEditingNote: boolean;
  setIsEditingNote: (editing: boolean) => void;
  editingNote: Annotation | null;
  setEditingNote: (note: Annotation | null) => void;
  handleSaveNote: (data: {
    title: string;
    body: string;
    projectId: string | null;
    sourceRefs: string[];
  }) => Promise<void>;
  startEditNote: (note: Annotation) => void;
  deleteAnnotation: (id: string) => Promise<void>;
  getProjectName: (projectId?: string) => string | null | undefined;

  /** Comparison state. */
  handleCompareClick: () => void;
  isComparing: (id: string) => boolean;
  compareItems: Array<{ id: string; title: string; type: string; projectId: string | null; data?: unknown }>;

  /** Deals. */
  isAddDealOpen: boolean;
  setIsAddDealOpen: (open: boolean) => void;

  /** Computed parcel intelligence (shared across sections). */
  valuationResult: {
    estimatedValue?: number | null;
    confidenceScore?: number;
    confidenceCategory?: 'High' | 'Moderate' | 'Low';
    valuationMethod?: string;
    valuationTimestamp?: string;
    rentalEstimate?: number;
    marketSegment?: string;
    keyDrivers?: string[];
  } | null;
  coctRatesResult: any;
  udzEligibility: any;
  heritageStatus: any;
  isLowLyingCatchment: boolean;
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
  } | null;
  propertyRisk: any;
  rentalEstimate: any;
  anomalyResult: any;
  marketSegment: any;
  priceForecast: any;
  memoizedValuationTrends: any;
  memoizedTransactionHistory: any;

  /** Buffer/spatial analysis. */
  showBuffer: boolean;
  setShowBuffer: (show: boolean) => void;
  bufferResults: SpatialQueryResult[];
  isAnalyzingBuffer: boolean;
  bufferFeature: import('geojson').Feature | null;
  onSaveBufferToDrawings?: () => Promise<string | undefined> | void;
  isSavingBuffer: boolean;

  /** Site assembly. */
  assembledParcels: AssembledParcel[];
  onRemoveAssembledParcel?: (id: string) => void;
  onClearAssembly?: () => void;
  onAddCurrentFeatureToAssembly?: () => void;

  /** 3D envelope. */
  onToggle3dEnvelope?: (active: boolean, scenario: BulkScenario) => void;
  is3dEnvelopeActive: boolean;

  /** Comparables filter state. */
  compRadiusKm: number;
  setCompRadiusKm: (radius: number) => void;
  compZoningMatchOnly: boolean;
  setCompZoningMatchOnly: (match: boolean) => void;
  compDateWindowMonths: number;
  setCompDateWindowMonths: (months: number) => void;

  /** Active / inert state for pausing expensive subscribers. */
  isActive?: boolean;
  isInert?: boolean;

  /** Active tab. */
  activeTab: string;
  setActiveTab: (tab: string) => void;
}

const DrawerContext = createContext<DrawerContextValue | undefined>(undefined);

/**
 * Hook consumed by drawer section components to read shared drawer state.
 * Sections pull only the fields they need instead of receiving a ~30-prop
 * bundle from the composition root.
 */
export function useDrawerTab(): DrawerContextValue {
  const ctx = useContext(DrawerContext);
  if (!ctx) {
    throw new Error('useDrawerTab must be used within a DrawerProvider');
  }
  return ctx;
}

interface DrawerProviderProps extends PropsWithChildren {
  /** Shared drawer state value (assembled by RightDetailDrawerContent). */
  value: DrawerContextValue;
}

export function DrawerProvider({ value, children }: DrawerProviderProps): ReactNode {
  return <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>;
}
