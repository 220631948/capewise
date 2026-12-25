/**
 * ============================================================
 * FILE: src/components/map/CadastreDataTableModal.tsx
 * PURPOSE:
 *   Excel-like attribute table for cadastral parcels — sorting,
 *   filtering, global search (250ms debounce), per-column filters,
 *   column visibility, column reorder via @dnd-kit horizontal
 *   sortable, frozen Erf column (sticky left), row selection with
 *   shift, keyboard, horizontal scroll, sticky header, and
 *   P0 exports (CSV, GeoJSON, PDF). Bridges MAP selection →
 *   TABLE highlight → DETAIL drawer → DEAL pipeline.
 *
 * RESPONSIBILITIES:
 *   - Render spreadsheet with sticky header, horizontal scroll, frozen Erf
 *   - Sort on header click with asc/desc icon; memoize filtered+sorted rows
 *   - Global search debounced 250ms + per-column filters (erf/suburb/zoning/valuation)
 *   - Column reorder via @dnd-kit SortableContext horizontal, visibility toggles
 *   - Frozen Erf No. sticky left-16 (after checkbox+index) with shadow
 *   - Multi-row checkbox selection: click, shift-range, keyboard Space/Enter/Arrow
 *   - Reflect external selectedIds (map selection) via highlight + checkbox sync
 *   - Empty/loading/error states distinct; footer counts with totals
 *   - P0 exports via ExportChoiceDialog + cadastreExportService (CSV BOM RFC4180,
 *     GeoJSON EPSG:4326 with isSelected, GIS PDF dossier, JSON)
 *   - Locate on map, double-click inspect, +Deal from row/batch
 *   - Footer + header Export buttons open ExportChoiceDialog (full/filtered/selected)
 *
 * ARCHITECTURE ROLE:
 *   Bottom-docked, full-width table drawer mounted inside the MapPage map
 *   viewport (absolute bottom-0, so it spans the map area and never covers the
 *   page header/toolbar). Consumes activeParcels or CADASTRE_PARCELS_STORE
 *   fallback, spatialSelection.selectedIds for highlight, AddDealDialog for CRM
 *   handoff, and cadastreExportService via ExportChoiceDialog. Keeps business
 *   logic in memoized selectors, presentation in JSX; filtering debounced to
 *   avoid render thrash on large sets.
 *
 * KEY ELEMENTS:
 *   - CadastreParcelRecord interface
 *   - CadastreDataTableModal (exported React.FC)
 *   - SortableColumnHeader (dnd-kit sortable header)
 *   - ColumnVisibility, PerColumnFilters, SortField types
 *   - ExportChoiceDialog integration (full/filtered/selected, CADASTRE_CSV_HEADERS)
 *   - Legacy quick-export shims retained as fallback (delegating to service)
 *   - AddDealDialog integration
 *
 * DEPENDENCIES:
 *   - React (useState, useMemo, useEffect, useRef, useCallback)
 *   - lucide-react icons + @dnd-kit/core + @dnd-kit/sortable
 *   - @/lib/utils (cn)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *   - @/components/deals/AddDealDialog
 *   - @/components/export/ExportChoiceDialog (ExportMode/ExportFormat)
 *   - @/services/cadastreExportService (exportCadastreCsv/GeoJson/Json, generateCadastreGisPdf)
 *   - @/contexts/AuthContext (tenantId), @/components/ui/useToast
 *   - @/types/domain (LngLatTuple EPSG:4326 reference)
 *   - pdf-lib (via service, dynamic import fallback)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, onClose, parcels, onSelectParcel, selectedIds, onSelectionChange, isLoading?, error?
 *     plus derived full/filtered/selected counts for ExportChoiceDialog, tenantId from AuthContext
 *   Output:
 *     Spreadsheet UI, batch exports via ExportChoiceDialog (mode+format explicit), deal creation, selection sync
 *
 * CHANGE NOTES:
 *   - Global search debounced 250ms via debouncedSearch + useEffect timer
 *   - Column order now draggable horizontally via @dnd-kit (SortableContext horizontalListSortingStrategy)
 * CHANGE NOTES:
 *   - Global search debounced 250ms via debouncedSearch + useEffect timer
 *   - Column order now draggable horizontally via @dnd-kit (SortableContext horizontalListSortingStrategy)
 *   - Frozen Erf No. column sticky left-[64px] with bg-surface-900 and shadow, after checkbox/index
 *   - Per-column filters still AND with global search; zoning pills remain
 *   - Effective selection merges controlled (map) and uncontrolled (local) sets
 *   - Exports now single-source through cadastreExportService; dialog requires explicit mode+format confirm (no auto-export on radio)
 *   - 2026-09-07 perf: Implemented headless row virtualization via @tanstack/react-virtual,
 *     reducing rendered DOM nodes from ~2,400+ to <100 while preserving frozen sticky Erf column,
 *     sort order, keyboard navigation, and selection sync.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized modal and table styling to dark technical tokens (neutral-900/950) to prevent dark-mode white inversion.
 *   - 2026-11-28 (CAPE-007): Presentation changed from centred full-screen modal to a
 *     full-width bottom drawer docked inside the map viewport (absolute, z-controls,
 *     fixed height + internal scroll, Escape still closes). Name kept for import
 *     compatibility; single row click now opens the Right Detail Drawer via
 *     onSelectParcel (checkbox cell and action buttons still stopPropagation).
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lng, lat] preserved in exports and coordinates column; use LngLatTuple reference
 *   - Tokens: surface-*, primary-* only, shades 50-950; no slate/zinc/indigo raw
 *   - A11y: aria-sort on headers, aria-selected on rows, roving tabindex, Enter/Space/Arrow, 44px touch min
 *   - Debounce filtering prevents network/render degradation per AGENTS.md §4 (2000ms viewport analogue)
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { formatExportToastSummary } from '@/utils/displayCopy';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SortableTableHead } from '@/components/ui/Table';
import { ReorderControls } from '@/components/ui/ReorderControls';
import {
  X,
  Download,
  Search,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Maximize2,
  Minimize2,
  MapPin,
  Table as TableIcon,
  FileSpreadsheet,
  Building2,
  ShieldCheck,
  CheckSquare,
  Square,
  Eye,
  EyeOff,
  Filter,
  FileText,
  AlertTriangle,
  Loader2,
  Columns3,
  GripVertical,
} from 'lucide-react';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import { ExportChoiceDialog } from '@/components/export/ExportChoiceDialog';
import type {
  ExportMode,
  ExportFormat,
  ExportConfirmOptions,
} from '@/components/export/ExportChoiceDialog';
import {
  exportCadastreCsv,
  exportCadastreGeoJson,
  exportCadastreDxf,
  exportCadastreJson,
  generateCadastreGisPdf,
  CADASTRE_CSV_HEADERS,
} from '@/services/cadastreExportService';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export interface CadastreParcelRecord {
  id: string;
  objectId?: number;
  erfNumber: string;
  address: string;
  suburb: string;
  municipality: string;
  allotmentArea: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme?: string;
  extentM2: number;
  valuationZar: number;
  monthlyRatesZar?: number;
  utilityEstimateZar?: number;
  center: { lat: number; lng: number } | { lng: number; lat: number };
  coordinates?: number[][][] | [number, number][][];
}

interface CadastreDataTableModalProps {
  isOpen: boolean;
  onClose: () => void;
  parcels?: CadastreParcelRecord[];
  onSelectParcel?: (parcel: CadastreParcelRecord) => void;
  selectedIds?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  onCaptureMapSnapshot?: () => string | null;
  isLoading?: boolean;
  error?: string | null;
  initialExportDialogOpen?: boolean;
}

type SortField =
  'erfNumber' | 'suburb' | 'zoningCode' | 'extentM2' | 'valuationZar' | 'monthlyRatesZar';
type SortOrder = 'asc' | 'desc';

type ColumnKey =
  | 'erfNumber'
  | 'address'
  | 'allotmentArea'
  | 'zoning'
  | 'extent'
  | 'valuation'
  | 'rates'
  | 'coords'
  | 'actions';

const COLUMN_DEFS: Array<{
  key: ColumnKey;
  label: string;
  width: string;
  sortable?: SortField;
  defaultVisible: boolean;
}> = [
  {
    key: 'erfNumber',
    label: 'Erf No.',
    width: 'w-[110px]',
    sortable: 'erfNumber',
    defaultVisible: true,
  },
  { key: 'address', label: 'Address & Suburb', width: 'min-w-[220px]', defaultVisible: true },
  { key: 'allotmentArea', label: 'Allotment', width: 'w-[140px]', defaultVisible: true },
  {
    key: 'zoning',
    label: 'Zoning Scheme',
    width: 'min-w-[200px]',
    sortable: 'zoningCode',
    defaultVisible: true,
  },
  {
    key: 'extent',
    label: 'Extent (m²)',
    width: 'w-[120px]',
    sortable: 'extentM2',
    defaultVisible: true,
  },
  {
    key: 'valuation',
    label: 'Market Valuation (ZAR)',
    width: 'w-[150px]',
    sortable: 'valuationZar',
    defaultVisible: true,
  },
  {
    key: 'rates',
    label: 'Est. Rates / mo',
    width: 'w-[130px]',
    sortable: 'monthlyRatesZar',
    defaultVisible: true,
  },
  { key: 'coords', label: 'Coordinates (WGS84)', width: 'w-[160px]', defaultVisible: true },
  { key: 'actions', label: 'Actions', width: 'w-[150px]', defaultVisible: true },
];
const modalIdPrefix = 'cadastre-data-table-modal';

function getLngLat(center: CadastreParcelRecord['center']): { lng: number; lat: number } {
  const c = center as { lat?: number; lng?: number };
  if (typeof c.lng === 'number' && typeof c.lat === 'number') return { lng: c.lng, lat: c.lat };
  return { lng: 18.4241, lat: -33.9249 };
}

function SortableHeaderCell({
  id,
  label,
  position,
  total,
  onMovePrev,
  onMoveNext,
  children,
}: {
  id: string;
  label: string;
  position: number;
  total: number;
  onMovePrev: () => void;
  onMoveNext: () => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 hover:bg-surface-800 bg-surface-800/40 border border-surface-700/60"
      {...attributes}
    >
      <button
        type="button"
        {...listeners}
        aria-label={`Drag to reorder ${label} column`}
        className="shrink-0 min-h-[24px] min-w-[24px] inline-flex items-center justify-center rounded p-1 text-surface-500 hover:text-surface-200 hover:bg-surface-700 cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <GripVertical className="h-3 w-3" aria-hidden="true" />
      </button>
      <span className="flex-1 flex items-center gap-1 min-w-0">{children}</span>
      <ReorderControls
        itemLabel={`${label} column`}
        orientation="vertical"
        density="compact"
        position={position}
        total={total}
        onMovePrev={onMovePrev}
        onMoveNext={onMoveNext}
      />
    </div>
  );
}

function SortableHeadTh({
  id,
  label,
  position,
  total,
  onMovePrev,
  onMoveNext,
  widthClass,
  sortable,
  onSort,
  isSorted,
  sortOrderLabel,
  children,
  isFrozen,
}: {
  id: string;
  label: string;
  position: number;
  total: number;
  onMovePrev: () => void;
  onMoveNext: () => void;
  widthClass: string;
  sortable?: boolean;
  onSort?: () => void;
  isSorted?: boolean;
  sortOrderLabel?: 'ascending' | 'descending' | 'none';
  children: React.ReactNode;
  isFrozen?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.7 : 1,
    zIndex: isFrozen ? 'var(--z-tool-strip)' : undefined,
  };
  return (
    <SortableTableHead
      ref={setNodeRef}
      style={style}
      sortable={sortable}
      sortDirection={isSorted ? sortOrderLabel : 'none'}
      onSort={sortable ? onSort : undefined}
      className={cn(
        'h-auto py-3 px-3 bg-surface-900 select-none',
        widthClass,
        isFrozen &&
          'sticky left-[88px] border-r border-surface-700 shadow-[2px_0_6px_rgba(0,0,0,0.25)]'
      )}
      buttonClassName={cn('gap-1', sortable && 'hover:text-white')}
      leadingSlot={
        <button
          type="button"
          {...listeners}
          aria-label={`Drag to reorder ${label} column`}
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 min-h-[24px] min-w-[24px] inline-flex items-center justify-center rounded p-0.5 text-surface-500 hover:text-surface-200 hover:bg-surface-800 cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <GripVertical className="h-3 w-3" aria-hidden="true" />
        </button>
      }
      trailingSlot={
        <ReorderControls
          itemLabel={`${label} column`}
          orientation="horizontal"
          displayMode="menu"
          density="compact"
          position={position}
          total={total}
          onMovePrev={onMovePrev}
          onMoveNext={onMoveNext}
        />
      }
      {...attributes}
    >
      {children}
    </SortableTableHead>
  );
}

export const CadastreDataTableModal: React.FC<CadastreDataTableModalProps> = ({
  isOpen,
  onClose,
  parcels,
  onSelectParcel,
  selectedIds,
  onSelectionChange,
  onCaptureMapSnapshot,
  isLoading = false,
  error = null,
  initialExportDialogOpen = false,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedZoningCategory, setSelectedZoningCategory] = useState<string>('ALL');
  const [sortField, setSortField] = useState<SortField>('valuationZar');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [isDealModalOpen, setIsDealModalOpen] = useState(false);
  const [selectedParcelForDeal, setSelectedParcelForDeal] = useState<CadastreParcelRecord | null>(
    null
  );
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [columnVisibility, setColumnVisibility] = useState<Record<ColumnKey, boolean>>(() => {
    const init: Record<string, boolean> = {};
    COLUMN_DEFS.forEach((c) => (init[c.key] = c.defaultVisible));
    return init as Record<ColumnKey, boolean>;
  });
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(() => COLUMN_DEFS.map((c) => c.key));
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [showPerColumnFilters, setShowPerColumnFilters] = useState(false);
  const [perColumnFilters, setPerColumnFilters] = useState({
    erfNumber: '',
    suburb: '',
    zoningCode: '',
    valuationMin: '',
    valuationMax: '',
  });
  const [debouncedPerColumnFilters, setDebouncedPerColumnFilters] = useState({
    erfNumber: '',
    suburb: '',
    zoningCode: '',
    valuationMin: '',
    valuationMax: '',
  });
  const [focusedRowIdx, setFocusedRowIdx] = useState<number>(-1);
  const lastSelectedIdxRef = useRef<number | null>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(initialExportDialogOpen);
  const [isExportBusy, setIsExportBusy] = useState(false);

  useEffect(() => {
    if (isOpen && initialExportDialogOpen) {
      setIsExportDialogOpen(true);
    }
  }, [isOpen, initialExportDialogOpen]);
  const { user, claims } = useAuth();
  const { toast } = useToast();
  const tenantId =
    (claims?.tenantId as string | undefined) ??
    (user as unknown as { tenantId?: string })?.tenantId ??
    null;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Debounce global search 250ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Debounce per-column filters 250ms as well
  useEffect(() => {
    const t = setTimeout(() => setDebouncedPerColumnFilters(perColumnFilters), 250);
    return () => clearTimeout(t);
  }, [perColumnFilters]);

  const effectiveSelectedIds = selectedIds ?? selectedRowIds;
  const setEffectiveSelected = useCallback(
    (updater: (prev: Set<string>) => Set<string>) => {
      if (onSelectionChange && selectedIds) {
        const next = updater(new Set(selectedIds));
        onSelectionChange(next);
      } else {
        setSelectedRowIds((prev) => updater(new Set(prev)));
      }
    },
    [onSelectionChange, selectedIds]
  );

  const rawData: CadastreParcelRecord[] = useMemo(() => {
    if (parcels && parcels.length > 0) return parcels;
    return CADASTRE_PARCELS_STORE.map((p) => {
      const monthlyRates = SpatialComputationService.coctFY2025(
        p.valuationZar,
        p.zoningCode
      ).monthlyPropertyRatesZar;
      const utilityEstimate = monthlyRates + 185 + 224;
      const extentM2 = (p as unknown as { extentM2?: number }).extentM2 ?? (p as any).areaSqm ?? 0;
      return {
        id: p.id,
        erfNumber: p.erfNumber,
        address: p.address,
        suburb: p.suburb,
        municipality: p.municipality,
        allotmentArea: p.allotmentArea,
        zoningCode: p.zoningCode,
        zoningDescription: p.zoningDescription,
        extentM2,
        valuationZar: p.valuationZar,
        monthlyRatesZar: monthlyRates,
        utilityEstimateZar: utilityEstimate,
        center: p.center,
        coordinates: p.coordinates as unknown as number[][][] | [number, number][][],
      };
    });
  }, [parcels]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') onClose();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 120);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  const filteredData = useMemo(() => {
    return rawData.filter((item) => {
      if (showSelectedOnly && effectiveSelectedIds.size > 0) {
        const hit = effectiveSelectedIds.has(item.id) || effectiveSelectedIds.has(item.erfNumber);
        if (!hit) return false;
      }
      if (debouncedSearch.trim()) {
        const q = debouncedSearch.toLowerCase();
        const matchesQuery =
          item.erfNumber.toLowerCase().includes(q) ||
          item.address.toLowerCase().includes(q) ||
          item.suburb.toLowerCase().includes(q) ||
          item.zoningCode.toLowerCase().includes(q) ||
          item.zoningDescription.toLowerCase().includes(q) ||
          item.allotmentArea.toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }
      if (debouncedPerColumnFilters.erfNumber.trim()) {
        if (
          !item.erfNumber.toLowerCase().includes(debouncedPerColumnFilters.erfNumber.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.suburb.trim()) {
        if (
          !item.suburb.toLowerCase().includes(debouncedPerColumnFilters.suburb.toLowerCase()) &&
          !item.address.toLowerCase().includes(debouncedPerColumnFilters.suburb.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.zoningCode.trim()) {
        if (
          !item.zoningCode
            .toLowerCase()
            .includes(debouncedPerColumnFilters.zoningCode.toLowerCase()) &&
          !item.zoningDescription
            .toLowerCase()
            .includes(debouncedPerColumnFilters.zoningCode.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.valuationMin.trim()) {
        const min = Number(debouncedPerColumnFilters.valuationMin);
        if (Number.isFinite(min) && item.valuationZar < min) return false;
      }
      if (debouncedPerColumnFilters.valuationMax.trim()) {
        const max = Number(debouncedPerColumnFilters.valuationMax);
        if (Number.isFinite(max) && item.valuationZar > max) return false;
      }
      if (selectedZoningCategory !== 'ALL') {
        if (selectedZoningCategory === 'RESIDENTIAL')
          return item.zoningCode.startsWith('SR') || item.zoningCode.startsWith('GR');
        if (selectedZoningCategory === 'BUSINESS')
          return item.zoningCode.startsWith('GB') || item.zoningCode.startsWith('MU');
        if (selectedZoningCategory === 'OPEN_SPACE')
          return item.zoningCode.startsWith('OS') || item.zoningCode.startsWith('POS');
        if (selectedZoningCategory === 'UTILITY')
          return item.zoningCode.startsWith('UT') || item.zoningCode.startsWith('TR');
      }
      return true;
    });
  }, [
    rawData,
    debouncedSearch,
    selectedZoningCategory,
    showSelectedOnly,
    effectiveSelectedIds,
    debouncedPerColumnFilters,
  ]);

  const sortedData = useMemo(() => {
    return [...filteredData].sort((a, b) => {
      let aVal: string | number = (a[sortField] as unknown as string | number) ?? 0;
      let bVal: string | number = (b[sortField] as unknown as string | number) ?? 0;
      if (typeof aVal === 'string') {
        aVal = aVal.toLowerCase();
        bVal = String(bVal).toLowerCase();
      }
      if (aVal < bVal) return sortOrder === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortField, sortOrder]);

  const totalValuation = useMemo(
    () => filteredData.reduce((acc, curr) => acc + curr.valuationZar, 0),
    [filteredData]
  );
  const totalExtent = useMemo(
    () => filteredData.reduce((acc, curr) => acc + curr.extentM2, 0),
    [filteredData]
  );

  const rowVirtualizer = useVirtualizer({
    count: sortedData.length,
    getScrollElement: () => tableWrapRef.current,
    estimateSize: () => 48,
    overscan: 10,
  });

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const handleToggleSelectAll = () => {
    const allIds = new Set(sortedData.map((p) => p.id));
    const allSelected =
      sortedData.length > 0 && sortedData.every((p) => effectiveSelectedIds.has(p.id));
    if (allSelected) setEffectiveSelected(() => new Set());
    else setEffectiveSelected(() => allIds);
    lastSelectedIdxRef.current = null;
  };

  const handleToggleSelectRow = (
    id: string,
    idx: number,
    e: React.MouseEvent | React.KeyboardEvent
  ) => {
    const native = e as unknown as { shiftKey?: boolean; stopPropagation?: () => void };
    native.stopPropagation?.();
    if (native.shiftKey && lastSelectedIdxRef.current !== null) {
      const start = Math.min(lastSelectedIdxRef.current, idx);
      const end = Math.max(lastSelectedIdxRef.current, idx);
      const rangeIds = sortedData.slice(start, end + 1).map((p) => p.id);
      setEffectiveSelected((prev) => {
        const next = new Set(prev);
        rangeIds.forEach((rid) => next.add(rid));
        return next;
      });
    } else {
      setEffectiveSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      lastSelectedIdxRef.current = idx;
    }
    setSelectedRowId(id);
    setFocusedRowIdx(idx);
  };

  const handleRowKeyDown = (e: React.KeyboardEvent, parcel: CadastreParcelRecord, idx: number) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.min(sortedData.length - 1, idx + 1);
      setFocusedRowIdx(next);
      setSelectedRowId(sortedData[next].id);
      rowVirtualizer.scrollToIndex(next, { align: 'auto' });
      requestAnimationFrame(() => {
        document.getElementById(`cadastre-row-${sortedData[next].id}`)?.focus();
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = Math.max(0, idx - 1);
      setFocusedRowIdx(prev);
      setSelectedRowId(sortedData[prev].id);
      rowVirtualizer.scrollToIndex(prev, { align: 'auto' });
      requestAnimationFrame(() => {
        document.getElementById(`cadastre-row-${sortedData[prev].id}`)?.focus();
      });
    } else if (e.key === ' ') {
      e.preventDefault();
      handleToggleSelectRow(parcel.id, idx, e);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      setSelectedRowId(parcel.id);
      onSelectParcel?.(parcel);
      window.dispatchEvent(new CustomEvent('omni:select-property', { detail: parcel }));
    }
  };

  const clearPerColumnFilters = () =>
    setPerColumnFilters({
      erfNumber: '',
      suburb: '',
      zoningCode: '',
      valuationMin: '',
      valuationMax: '',
    });

  const selectedFiltered = sortedData.filter(
    (p) => effectiveSelectedIds.has(p.id) || effectiveSelectedIds.has(p.erfNumber)
  );
  const selectedFull = useMemo(
    () =>
      rawData.filter(
        (p) => effectiveSelectedIds.has(p.id) || effectiveSelectedIds.has(p.erfNumber)
      ),
    [rawData, effectiveSelectedIds]
  );

  const exportTargets = selectedFiltered.length > 0 ? selectedFiltered : sortedData;

  const dealInitialData = useMemo(() => {
    if (selectedParcelForDeal) {
      return {
        parcelId: selectedParcelForDeal.erfNumber || selectedParcelForDeal.id,
        projectName:
          `Acquisition: ERF ${selectedParcelForDeal.erfNumber} ${selectedParcelForDeal.suburb}`.trim(),
        address: `${selectedParcelForDeal.address}, ${selectedParcelForDeal.suburb}`,
        value: selectedParcelForDeal.valuationZar,
        notes: `Zoning: ${selectedParcelForDeal.zoningCode} (${selectedParcelForDeal.zoningDescription}) • Extent: ${selectedParcelForDeal.extentM2}m² • Rates: R ${selectedParcelForDeal.monthlyRatesZar || 0}/mo`,
        stage: 'lead' as const,
        priority: 'Medium' as const,
      };
    }
    if (selectedFiltered.length > 1) {
      const totalVal = selectedFiltered.reduce((acc, c) => acc + c.valuationZar, 0);
      const totalExt = selectedFiltered.reduce((acc, c) => acc + c.extentM2, 0);
      const totalRates = selectedFiltered.reduce((acc, c) => acc + (c.monthlyRatesZar || 0), 0);
      const first = selectedFiltered[0];
      return {
        parcelId: `assembly-${selectedFiltered.length}-parcels`,
        projectName: `Assembly: ${selectedFiltered.length} Parcels in ${first?.suburb || 'Cape Town'}`,
        address: `${first?.suburb || 'Cape Town'} Site Assembly`,
        value: totalVal,
        notes: `Site assembly of ${selectedFiltered.length} parcels. Combined extent: ${totalExt.toLocaleString()}m² (${(totalExt / 10000).toFixed(2)} Ha). Combined rates: R ${totalRates.toLocaleString()}/mo. Erfs: ${selectedFiltered.map((p) => p.erfNumber).join(', ')}.`,
        stage: 'lead' as const,
        priority: 'High' as const,
      };
    }
    return undefined;
  }, [selectedParcelForDeal, selectedFiltered]);

  // Legacy shims — now single-source through cadastreExportService (preserved for a11y test hooks, keyboard, and deep-links)
  const handleExportSelectedCsv = (): void => {
    try {
      const filename = exportCadastreCsv(
        exportTargets as unknown as never,
        selectedFiltered.length > 0 ? 'selected' : 'filtered'
      );
      toast({
        title: 'CSV exported',
        description: formatExportToastSummary('csv', exportTargets.length, filename),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const handleExportCsv = (): void => {
    try {
      const filename = exportCadastreCsv(sortedData as unknown as never, 'filtered');
      toast({
        title: 'CSV exported',
        description: formatExportToastSummary('csv', sortedData.length, filename),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const handleExportGeoJson = (): void => {
    try {
      const filename = exportCadastreGeoJson(sortedData as unknown as never, {
        mode: 'filtered',
        selectedIds: effectiveSelectedIds,
        tenantId,
      });
      toast({
        title: 'GeoJSON exported',
        description: formatExportToastSummary('geojson', sortedData.length, filename),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const handleExportJson = (): void => {
    try {
      const filename = exportCadastreJson(sortedData as unknown as never, 'filtered', {
        tenantId,
        selectedIds: effectiveSelectedIds,
      });
      toast({ title: 'JSON exported', description: filename });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const handleExportPdf = async (): Promise<void> => {
    try {
      setIsExportBusy(true);
      const mapSnapshotDataUrl = onCaptureMapSnapshot?.() ?? null;
      const filename = await generateCadastreGisPdf(exportTargets as unknown as never, {
        mode: selectedFiltered.length > 0 ? 'selected' : 'filtered',
        tenantId,
        datasetLabel: 'Cadastre & Valuation (GV2025)',
        mapSnapshotDataUrl,
      });
      toast({ title: 'PDF dossier exported', description: filename });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!String(msg).includes('print'))
        toast({ title: 'PDF failed', description: msg, variant: 'destructive' });
    } finally {
      setIsExportBusy(false);
    }
  };

  const handleExportChoiceConfirm = async (
    mode: ExportMode,
    format: ExportFormat,
    options?: ExportConfirmOptions
  ): Promise<void> => {
    const byMode = mode === 'full' ? rawData : mode === 'filtered' ? sortedData : selectedFull;
    if (byMode.length === 0) {
      toast({
        title: 'Nothing to export',
        description: `No records for ${mode} scope.`,
        variant: 'destructive',
      });
      return;
    }
    setIsExportBusy(true);
    try {
      let filename = '';
      if (format === 'csv') filename = exportCadastreCsv(byMode as unknown as never, mode);
      else if (format === 'geojson')
        filename = exportCadastreGeoJson(byMode as unknown as never, {
          mode,
          selectedIds: effectiveSelectedIds,
          tenantId,
        });
      else if (format === 'dxf') {
        const crs = options?.dxfCrs ?? 'lo19';
        filename = exportCadastreDxf(byMode as unknown as never, { mode, crs, tenantId });
        toast({
          title: 'DXF exported',
          description: `${filename} — ${byMode.length} parcels · ${mode} · ${crs.toUpperCase()}.`,
        });
        setIsExportDialogOpen(false);
        return;
      } else if (format === 'json')
        filename = exportCadastreJson(byMode as unknown as never, mode, {
          tenantId,
          selectedIds: effectiveSelectedIds,
        });
      else if (format === 'pdf') {
        const mapSnapshotDataUrl = onCaptureMapSnapshot?.() ?? null;
        filename = await generateCadastreGisPdf(byMode as unknown as never, {
          mode,
          tenantId,
          datasetLabel: 'Cadastre & Valuation GIS Dossier (GV2025)',
          mapSnapshotDataUrl,
        });
      }
      toast({
        title: `${format.toUpperCase()} exported`,
        description: `${filename} — ${byMode.length} parcels · ${mode} · EPSG:4326.`,
      });
      setIsExportDialogOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    } finally {
      setIsExportBusy(false);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = columnOrder.indexOf(active.id as ColumnKey);
    const newIndex = columnOrder.indexOf(over.id as ColumnKey);
    if (oldIndex === -1 || newIndex === -1) return;
    setColumnOrder((items) => arrayMove(items, oldIndex, newIndex));
  };

  const handleMoveColumn = useCallback(
    (colKey: ColumnKey, direction: -1 | 1, visibleOnly = false) => {
      setColumnOrder((items) => {
        if (!visibleOnly) {
          const oldIndex = items.indexOf(colKey);
          const newIndex = oldIndex + direction;
          if (oldIndex === -1 || newIndex < 0 || newIndex >= items.length) return items;
          return arrayMove(items, oldIndex, newIndex);
        }
        const visible = items.filter((k) => columnVisibility[k]);
        const visIdx = visible.indexOf(colKey);
        const targetVisIdx = visIdx + direction;
        if (visIdx === -1 || targetVisIdx < 0 || targetVisIdx >= visible.length) return items;
        const targetKey = visible[targetVisIdx];
        const oldIndex = items.indexOf(colKey);
        const newIndex = items.indexOf(targetKey);
        if (oldIndex === -1 || newIndex === -1) return items;
        return arrayMove(items, oldIndex, newIndex);
      });
    },
    [columnVisibility]
  );

  const orderedVisibleColumns = columnOrder.filter((k) => columnVisibility[k]);

  if (!isOpen) return null;

  const sortIndicator = (field: SortField) => {
    if (sortField !== field)
      return <ArrowUpDown className="h-3 w-3 shrink-0 text-surface-400" aria-hidden />;
    return sortOrder === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-primary-400" aria-hidden />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-primary-400" aria-hidden />
    );
  };

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="cadastre-spreadsheet-title"
      className={cn(
        'absolute inset-x-0 bottom-0 z-[var(--z-controls,20)] flex flex-col overflow-hidden rounded-t-2xl border-t border-surface-200 dark:border-surface-300 shadow-[0_-12px_40px_rgba(0,0,0,0.28)] transition-[height] duration-300',
        isFullScreen ? 'h-[calc(100%-4rem)]' : 'h-[52vh] max-h-[560px]'
      )}
    >
      <div className="flex flex-1 min-h-0 flex-col bg-surface-50 dark:bg-surface-100">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-b border-surface-200 dark:border-surface-300 bg-surface-50/90 dark:bg-surface-100/90 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-primary-500/10 border border-primary-500/30 text-primary-400 shrink-0">
              <FileSpreadsheet className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0">
              <h2
                id="cadastre-spreadsheet-title"
                className="text-base sm:text-lg font-bold text-white font-display flex flex-wrap items-center gap-2"
              >
                Cadastral Parcel & Valuation Spreadsheet
                <span className="text-xs font-mono font-normal text-surface-400 bg-surface-800 px-2 py-0.5 rounded-full border border-surface-700">
                  {filteredData.length} of {rawData.length} parcels
                </span>
                {sortedData.length > 500 && (
                  <span className="text-[11px] font-mono font-normal text-state-warning bg-state-warning/10 border border-state-warning/20 px-2 py-0.5 rounded-full">
                    Scroll windowing active (no virtualization under 500)
                  </span>
                )}
              </h2>
              <p className="text-xs text-surface-400 font-sans">
                Official City of Cape Town Cadastre (GV2025 Roll) · Hartebeesthoek94 / EPSG:4326 ·
                MAP → TABLE → DETAIL → DEAL → EXPORT
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsExportDialogOpen(true)}
              aria-describedby={`${modalIdPrefix}-header-export-desc`}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs flex items-center gap-1.5 transition-[color,background-color,border-color,opacity,transform] shadow-lg shadow-primary-600/20 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
              <span className="hidden sm:inline font-mono font-normal text-primary-100">
                · {sortedData.length}/
                {selectedFull.length > 0 ? `${selectedFull.length} sel` : `${rawData.length}`}
              </span>
            </button>
            <span id={`${modalIdPrefix}-header-export-desc`} className="sr-only">
              {`Open export dialog — ${rawData.length} total, ${sortedData.length} filtered, ${selectedFull.length} selected`}
            </span>
            <button
              type="button"
              onClick={handleExportCsv}
              aria-label="Quick export filtered data as CSV"
              className="hidden lg:inline-flex min-h-[44px] px-3 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white font-semibold text-xs items-center gap-1.5 transition-[color,background-color,border-color,opacity,transform] border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> CSV
            </button>
            <button
              type="button"
              onClick={handleExportGeoJson}
              aria-label="Quick export parcels as GeoJSON"
              className="hidden lg:inline-flex min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white font-semibold text-xs items-center gap-1.5 transition-[color,background-color,border-color,opacity,transform] border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <TableIcon className="h-3.5 w-3.5" aria-hidden /> GeoJSON
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              aria-label="Quick export parcels as PDF dossier"
              className="hidden lg:inline-flex min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white font-semibold text-xs items-center gap-1.5 transition-[color,background-color,border-color,opacity,transform] border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden /> PDF
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              aria-label="Quick export dataset as JSON"
              className="hidden lg:inline-flex min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white font-semibold text-xs items-center gap-1.5 transition-[color,background-color,border-color,opacity,transform] border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> JSON
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowColumnMenu((v) => !v)}
                aria-label="Toggle column visibility"
                aria-expanded={showColumnMenu}
                className="inline-flex h-9 w-9 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Columns3 className="h-4 w-4" aria-hidden />
              </button>
              {showColumnMenu && (
                <div className="absolute right-0 top-11 z-[var(--z-dock,40)] w-72 rounded-2xl border border-surface-700 bg-surface-900 p-3 shadow-2xl">
                  <p className="mb-2 text-xs font-bold uppercase tracking-widest text-surface-400">
                    Columns — drag to reorder (grip), toggle visibility
                  </p>
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleDragEnd}
                  >
                    <SortableContext items={columnOrder} strategy={verticalListSortingStrategy}>
                      <div className="space-y-1.5 max-h-[280px] overflow-auto">
                        {columnOrder.map((colKey, idx) => {
                          const def = COLUMN_DEFS.find((c) => c.key === colKey)!;
                          return (
                            <SortableHeaderCell
                              key={colKey}
                              id={colKey}
                              label={def.label}
                              position={idx + 1}
                              total={columnOrder.length}
                              onMovePrev={() => handleMoveColumn(colKey, -1, false)}
                              onMoveNext={() => handleMoveColumn(colKey, 1, false)}
                            >
                              <label className="flex items-center justify-between gap-2 w-full cursor-pointer flex-1">
                                <span className="flex items-center gap-2 text-xs font-medium text-surface-200">
                                  <input
                                    type="checkbox"
                                    checked={columnVisibility[colKey]}
                                    onChange={() =>
                                      setColumnVisibility((v) => ({ ...v, [colKey]: !v[colKey] }))
                                    }
                                    className="h-3.5 w-3.5 rounded border-surface-600 bg-surface-800 text-primary-600 focus:ring-primary-500"
                                  />
                                  {def.label}
                                </span>
                                <span className="text-[11px] font-mono text-surface-500">
                                  {def.width}
                                </span>
                              </label>
                            </SortableHeaderCell>
                          );
                        })}
                      </div>
                    </SortableContext>
                  </DndContext>
                  <p className="mt-2 text-[11px] text-surface-500">
                    Drag grip to reorder columns. Order persists for this session. Visibility
                    toggles hide/show without layout thrash.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const nv: Record<string, boolean> = {};
                      COLUMN_DEFS.forEach((c) => (nv[c.key] = true));
                      setColumnVisibility(nv as Record<ColumnKey, boolean>);
                    }}
                    className="mt-2 w-full rounded-lg bg-surface-800 hover:bg-surface-700 py-1.5 text-xs font-semibold text-surface-200 min-h-[44px]"
                  >
                    Reset visibility
                  </button>
                  <button
                    type="button"
                    onClick={() => setColumnOrder(COLUMN_DEFS.map((c) => c.key))}
                    className="mt-1 w-full rounded-lg bg-surface-800 hover:bg-surface-700 py-1.5 text-xs font-semibold text-surface-200 min-h-[44px]"
                  >
                    Reset order
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowPerColumnFilters((v) => !v)}
              aria-pressed={showPerColumnFilters}
              aria-label="Toggle per-column filters"
              className={cn(
                'inline-flex h-9 w-9 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                showPerColumnFilters
                  ? 'bg-primary-600 text-white border-primary-500'
                  : 'bg-surface-800 hover:bg-surface-700 text-surface-300 border-surface-700'
              )}
            >
              <Filter className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setIsFullScreen(!isFullScreen)}
              aria-label={isFullScreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              className="p-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white transition-colors border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px]"
            >
              {isFullScreen ? (
                <Minimize2 className="h-4 w-4" aria-hidden />
              ) : (
                <Maximize2 className="h-4 w-4" aria-hidden />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Spreadsheet Modal"
              className="p-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white transition-colors border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        <div className="px-6 py-3 border-b border-surface-800/80 bg-surface-900/50 flex flex-col gap-3 shrink-0">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-2 max-w-2xl">
              <div className="relative flex-1">
                <Search
                  className="h-4 w-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search Erf, address, suburb, zoning, allotment… (Ctrl+K) — debounced 250ms"
                  aria-label="Search within spreadsheet"
                  className="w-full bg-surface-900 border border-surface-700 text-surface-100 text-xs rounded-xl pl-9 pr-8 py-2 placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500 transition-[color,background-color,border-color,opacity,transform] font-mono min-h-[44px]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedSearch('');
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-surface-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </div>
              <div className="hidden lg:flex items-center gap-1 bg-surface-900 p-1 rounded-xl border border-surface-800 text-xs shrink-0">
                {[
                  { id: 'ALL', label: 'All' },
                  { id: 'RESIDENTIAL', label: 'Residential (SR/GR)' },
                  { id: 'BUSINESS', label: 'Business (GB/MU)' },
                  { id: 'OPEN_SPACE', label: 'Open Space' },
                  { id: 'UTILITY', label: 'Utility' },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedZoningCategory(cat.id)}
                    className={cn(
                      'min-h-[44px] px-2.5 py-1 rounded-lg font-medium transition-[color,background-color,border-color,opacity,transform] text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      selectedZoningCategory === cat.id
                        ? 'bg-primary-600 text-white font-bold shadow-xs'
                        : 'text-surface-400 hover:text-surface-200'
                    )}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {effectiveSelectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSelectedOnly((v) => !v)}
                  aria-pressed={showSelectedOnly}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold transition-colors border-surface-700 bg-surface-900 text-surface-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px]"
                >
                  {showSelectedOnly ? (
                    <Eye className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {showSelectedOnly
                    ? `Selected only (${effectiveSelectedIds.size})`
                    : `Show selected (${effectiveSelectedIds.size})`}
                </button>
              )}
              <div className="flex items-center gap-2 text-xs font-mono text-surface-300">
                <span className="hidden sm:inline-flex items-center gap-1.5 bg-surface-900 px-3 py-1.5 rounded-xl border border-surface-800">
                  <span className="text-surface-400 font-sans">Total Roll:</span>
                  <span className="font-bold text-white">R {totalValuation.toLocaleString()}</span>
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 bg-surface-900 px-3 py-1.5 rounded-xl border border-surface-800">
                  <span className="text-surface-400 font-sans">Extent:</span>
                  <span className="font-bold text-state-success">
                    {(totalExtent / 10000).toFixed(2)} Ha
                  </span>
                </span>
              </div>
              {debouncedSearch !== searchInput && (
                <span className="text-[11px] text-state-warning font-mono hidden sm:inline">
                  Typing… debounced 250ms
                </span>
              )}
            </div>
          </div>
          {showPerColumnFilters && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-xl border border-surface-200 dark:border-surface-300 bg-surface-50 dark:bg-surface-100 p-3">
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-surface-400">
                Erf contains
                <input
                  value={perColumnFilters.erfNumber}
                  onChange={(e) =>
                    setPerColumnFilters((v) => ({ ...v, erfNumber: e.target.value }))
                  }
                  placeholder="e.g. 1029"
                  className="rounded-lg border border-surface-700 bg-surface-900 px-2 py-1.5 font-mono text-xs text-white placeholder:text-surface-500 min-h-[44px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-surface-400">
                Suburb/Address
                <input
                  value={perColumnFilters.suburb}
                  onChange={(e) => setPerColumnFilters((v) => ({ ...v, suburb: e.target.value }))}
                  placeholder="e.g. Retreat"
                  className="rounded-lg border border-surface-700 bg-surface-900 px-2 py-1.5 font-mono text-xs text-white placeholder:text-surface-500 min-h-[44px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-surface-400">
                Zoning
                <input
                  value={perColumnFilters.zoningCode}
                  onChange={(e) =>
                    setPerColumnFilters((v) => ({ ...v, zoningCode: e.target.value }))
                  }
                  placeholder="e.g. SR1"
                  className="rounded-lg border border-surface-700 bg-surface-900 px-2 py-1.5 font-mono text-xs text-white placeholder:text-surface-500 min-h-[44px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-surface-400">
                Min valuation
                <input
                  value={perColumnFilters.valuationMin}
                  onChange={(e) =>
                    setPerColumnFilters((v) => ({ ...v, valuationMin: e.target.value }))
                  }
                  placeholder="e.g. 1000000"
                  type="number"
                  className="rounded-lg border border-surface-700 bg-surface-900 px-2 py-1.5 font-mono text-xs text-white placeholder:text-surface-500 min-h-[44px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-surface-400">
                Max valuation
                <input
                  value={perColumnFilters.valuationMax}
                  onChange={(e) =>
                    setPerColumnFilters((v) => ({ ...v, valuationMax: e.target.value }))
                  }
                  placeholder="e.g. 5000000"
                  type="number"
                  className="rounded-lg border border-surface-700 bg-surface-900 px-2 py-1.5 font-mono text-xs text-white placeholder:text-surface-500 min-h-[44px]"
                />
              </label>
              <div className="col-span-2 sm:col-span-5 flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={clearPerColumnFilters}
                  className="rounded-lg bg-surface-800 px-3 py-1.5 text-xs font-semibold text-surface-200 hover:bg-surface-700 min-h-[44px]"
                >
                  Clear filters
                </button>
                <span className="text-[11px] text-surface-500 self-center">
                  Per-column filters AND with global search — both debounced 250ms
                </span>
              </div>
            </div>
          )}
        </div>

        {effectiveSelectedIds.size > 0 && (
          <div className="px-6 py-2.5 bg-primary-950/70 border-b border-primary-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-primary-200 shrink-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold px-2.5 py-1 rounded-lg bg-primary-500/20 text-white border border-primary-500/40 inline-flex items-center gap-1.5">
                <CheckSquare className="h-3.5 w-3.5 text-primary-400" aria-hidden />
                {effectiveSelectedIds.size} {effectiveSelectedIds.size === 1 ? 'Parcel' : 'Parcels'}{' '}
                Selected
              </span>
              <span className="text-surface-300 text-[11px] font-mono hidden md:inline">
                Combined valuation: R{' '}
                {selectedFiltered.reduce((acc, c) => acc + c.valuationZar, 0).toLocaleString()} ·
                Combined extent:{' '}
                {(selectedFiltered.reduce((acc, c) => acc + c.extentM2, 0) / 10000).toFixed(2)} Ha ·
                Rates R{' '}
                {selectedFiltered
                  .reduce((acc, c) => acc + (c.monthlyRatesZar || 0), 0)
                  .toLocaleString()}
                /mo
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportSelectedCsv}
                className="min-h-[44px] px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-3.5 w-3.5" aria-hidden /> Export Filtered/Selected (
                {exportTargets.length})
              </button>
              {selectedFiltered.length >= 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedFiltered.length === 1) {
                      setSelectedParcelForDeal(selectedFiltered[0]);
                    } else {
                      setSelectedParcelForDeal(null);
                    }
                    setIsDealModalOpen(true);
                  }}
                  className="min-h-[44px] px-3 py-1.5 rounded-lg bg-state-success-solid hover:bg-state-success-solid/90 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-state-success"
                >
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  {selectedFiltered.length > 1
                    ? `+ Create Deal (${selectedFiltered.length} Parcels)`
                    : '+ Create Deal'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setEffectiveSelected(() => new Set())}
                className="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-white text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        <div
          ref={tableWrapRef}
          className="flex-1 overflow-auto bg-surface-50 dark:bg-surface-100 scrollbar-thin"
          role="region"
          aria-label="Cadastral attribute table"
          tabIndex={0}
        >
          <div className="min-w-[1200px] p-2">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-[var(--z-tool-strip,30)] bg-surface-900 text-surface-300 border-b border-surface-800 text-[11px] font-mono uppercase tracking-wider select-none shadow-sm">
                  <tr>
                    <th className="py-3 px-2 w-8 text-center sticky left-0 z-[var(--z-tool-strip,30)] bg-surface-900 border-r border-surface-800">
                      <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        className="text-surface-400 hover:text-white p-1 cursor-pointer inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded min-h-[44px] min-w-[44px]"
                        title={
                          sortedData.length > 0 &&
                          sortedData.every((p) => effectiveSelectedIds.has(p.id))
                            ? 'Deselect All'
                            : 'Select All'
                        }
                        aria-label="Toggle select all parcels"
                      >
                        {sortedData.length > 0 &&
                        sortedData.every((p) => effectiveSelectedIds.has(p.id)) ? (
                          <CheckSquare className="h-4 w-4 text-primary-400" aria-hidden />
                        ) : (
                          <Square className="h-4 w-4" aria-hidden />
                        )}
                      </button>
                    </th>
                    <th className="py-3 px-2 w-8 text-center sticky left-[44px] z-[var(--z-tool-strip,30)] bg-surface-900 border-r border-surface-800 shadow-[2px_0_4px_rgba(0,0,0,0.2)]">
                      #
                    </th>
                    <SortableContext
                      items={orderedVisibleColumns}
                      strategy={horizontalListSortingStrategy}
                    >
                      {orderedVisibleColumns.map((colKey, idx) => {
                        const def = COLUMN_DEFS.find((c) => c.key === colKey)!;
                        const sortable = def.sortable;
                        const isSorted = sortable && sortField === sortable;
                        const isFrozen = colKey === 'erfNumber';
                        return (
                          <SortableHeadTh
                            key={colKey}
                            id={colKey}
                            label={def.label}
                            position={idx + 1}
                            total={orderedVisibleColumns.length}
                            onMovePrev={() => handleMoveColumn(colKey, -1, true)}
                            onMoveNext={() => handleMoveColumn(colKey, 1, true)}
                            widthClass={def.width}
                            sortable={!!sortable}
                            onSort={sortable ? () => handleSort(sortable) : undefined}
                            isSorted={!!isSorted}
                            sortOrderLabel={
                              isSorted ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'
                            }
                            isFrozen={isFrozen}
                          >
                            <span className="flex items-center gap-1">
                              {def.label}
                              {sortable && sortIndicator(sortable)}
                            </span>
                          </SortableHeadTh>
                        );
                      })}
                    </SortableContext>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-800">
                  {isLoading ? (
                    <tr>
                      <td colSpan={orderedVisibleColumns.length + 2} className="py-16 text-center">
                        <Loader2
                          className="h-8 w-8 mx-auto mb-2 animate-spin text-primary-400"
                          aria-hidden
                        />
                        <p className="font-semibold text-surface-300">Loading parcels…</p>
                        <p className="text-xs text-surface-500 mt-1">
                          Fetching WCG cadastre & GV2025 valuation roll.
                        </p>
                      </td>
                    </tr>
                  ) : error ? (
                    <tr>
                      <td colSpan={orderedVisibleColumns.length + 2} className="py-16 text-center">
                        <AlertTriangle
                          className="h-8 w-8 mx-auto mb-2 text-state-warning"
                          aria-hidden
                        />
                        <p className="font-semibold text-surface-300">Failed to load parcels</p>
                        <p className="text-xs text-surface-500 mt-1 max-w-md mx-auto">{error}</p>
                        <button
                          type="button"
                          onClick={() => window.location.reload()}
                          className="mt-3 rounded-lg bg-surface-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-surface-700 min-h-[44px]"
                        >
                          Retry
                        </button>
                      </td>
                    </tr>
                  ) : sortedData.length === 0 ? (
                    <tr>
                      <td
                        colSpan={orderedVisibleColumns.length + 2}
                        className="py-16 text-center text-surface-400"
                      >
                        <Building2
                          className="h-8 w-8 mx-auto mb-2 text-surface-600 opacity-50"
                          aria-hidden
                        />
                        <p className="font-semibold text-surface-300">
                          No cadastral parcels matched your filter criteria.
                        </p>
                        <p className="text-xs text-surface-500 mt-1">
                          Try clearing search, toggling selected-only, or changing zoning/category
                          filters. Global search debounced 250ms.
                        </p>
                        <div className="mt-3 flex justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSearchInput('');
                              setDebouncedSearch('');
                              clearPerColumnFilters();
                              setSelectedZoningCategory('ALL');
                              setShowSelectedOnly(false);
                            }}
                            className="rounded-lg bg-surface-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-surface-700 min-h-[44px]"
                          >
                            Clear all filters
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <>
                      {rowVirtualizer.getVirtualItems().length > 0 &&
                        rowVirtualizer.getVirtualItems()[0].start > 0 && (
                          <tr>
                            <td
                              style={{ height: `${rowVirtualizer.getVirtualItems()[0].start}px` }}
                              colSpan={orderedVisibleColumns.length + 2}
                            />
                          </tr>
                        )}
                      {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                        const index = virtualRow.index;
                        const parcel = sortedData[index];
                        if (!parcel) return null;
                        const isSelected = selectedRowId === parcel.id;
                        const isChecked =
                          effectiveSelectedIds.has(parcel.id) ||
                          effectiveSelectedIds.has(parcel.erfNumber);
                        const isRes =
                          parcel.zoningCode.startsWith('SR') || parcel.zoningCode.startsWith('GR');
                        const isBus =
                          parcel.zoningCode.startsWith('GB') || parcel.zoningCode.startsWith('MU');
                        const isOS =
                          parcel.zoningCode.startsWith('OS') || parcel.zoningCode.startsWith('POS');
                        const { lng, lat } = getLngLat(parcel.center);
                        const isFocused = focusedRowIdx === index;
                        return (
                          <tr
                            key={parcel.id}
                            id={`cadastre-row-${parcel.id}`}
                            tabIndex={0}
                            role="row"
                            aria-selected={isChecked}
                            onClick={() => {
                              setSelectedRowId(parcel.id);
                              setFocusedRowIdx(index);
                              lastSelectedIdxRef.current = index;
                            }}
                            onKeyDown={(e) => handleRowKeyDown(e, parcel, index)}
                            onDoubleClick={() => {
                              onSelectParcel?.(parcel);
                              window.dispatchEvent(
                                new CustomEvent('omni:select-property', { detail: parcel })
                              );
                            }}
                            className={cn(
                              'transition-colors group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
                              isChecked
                                ? 'bg-primary-500/15 border-l-2 border-primary-500'
                                : isSelected || isFocused
                                  ? 'bg-surface-100 dark:bg-surface-200 border-l-2 border-surface-200 dark:border-surface-300'
                                  : 'bg-surface-50 dark:bg-surface-100 hover:bg-surface-50/80 dark:hover:bg-surface-100/80'
                            )}
                          >
                            <td className="py-2.5 px-2 text-center sticky left-0 z-[var(--z-status,10)] bg-inherit border-r border-surface-800">
                              <button
                                type="button"
                                aria-pressed={isChecked}
                                aria-label={`Select ERF ${parcel.erfNumber}`}
                                onClick={(e) => handleToggleSelectRow(parcel.id, index, e)}
                                className="text-surface-400 hover:text-white p-1 cursor-pointer inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded min-h-[44px] min-w-[44px]"
                              >
                                {isChecked ? (
                                  <CheckSquare
                                    className="h-4 w-4 text-primary-400"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Square className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 px-2 text-center font-mono text-surface-500 text-[11px] sticky left-[44px] z-[var(--z-status,10)] bg-inherit border-r border-surface-800">
                              {index + 1}
                            </td>
                            {orderedVisibleColumns.includes('erfNumber') && (
                              <td className="py-2.5 px-3 font-mono font-bold text-surface-100 sticky left-[88px] z-[var(--z-status,10)] bg-inherit border-r border-surface-700 shadow-[2px_0_4px_rgba(0,0,0,0.15)]">
                                <span className="bg-surface-800 px-2 py-0.5 rounded border border-surface-700/60">
                                  {parcel.erfNumber}
                                </span>
                              </td>
                            )}
                            {orderedVisibleColumns.includes('address') && (
                              <td className="py-2.5 px-3">
                                <div className="font-medium text-surface-100 truncate max-w-[220px]">
                                  {parcel.address}
                                </div>
                                <div className="text-[11px] text-surface-400 font-mono truncate max-w-[220px]">
                                  {parcel.suburb}, {parcel.municipality}
                                </div>
                              </td>
                            )}
                            {orderedVisibleColumns.includes('allotmentArea') && (
                              <td className="py-2.5 px-3 font-mono text-xs text-surface-300">
                                {parcel.allotmentArea}
                              </td>
                            )}
                            {orderedVisibleColumns.includes('zoning') && (
                              <td className="py-2.5 px-3 font-mono">
                                <span
                                  className={cn(
                                    'px-2 py-0.5 rounded text-[11px] font-bold border',
                                    isRes &&
                                      'bg-zoning-residential/10 text-zoning-residential border-zoning-residential/30',
                                    isBus &&
                                      'bg-zoning-commercial/10 text-zoning-commercial border-zoning-commercial/30',
                                    isOS &&
                                      'bg-zoning-open-space/10 text-zoning-open-space border-zoning-open-space/30',
                                    !isRes &&
                                      !isBus &&
                                      !isOS &&
                                      'bg-surface-800 text-surface-300 border-surface-700'
                                  )}
                                >
                                  {parcel.zoningCode}
                                </span>
                                <span className="text-[11px] text-surface-400 font-sans ml-2 truncate max-w-[140px] inline-block align-middle">
                                  {parcel.zoningDescription}
                                </span>
                              </td>
                            )}
                            {orderedVisibleColumns.includes('extent') && (
                              <td className="py-2.5 px-3 text-right font-mono text-surface-200">
                                {parcel.extentM2.toLocaleString()} m²{' '}
                                <span className="text-surface-500">
                                  · {(parcel.extentM2 / 4046.86).toFixed(2)} ac
                                </span>
                              </td>
                            )}
                            {orderedVisibleColumns.includes('valuation') && (
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-white">
                                R {parcel.valuationZar.toLocaleString()}
                              </td>
                            )}
                            {orderedVisibleColumns.includes('rates') && (
                              <td className="py-2.5 px-3 text-right font-mono text-primary-400 font-semibold">
                                R {(parcel.monthlyRatesZar || 0).toLocaleString()} / mo
                              </td>
                            )}
                            {orderedVisibleColumns.includes('coords') && (
                              <td className="py-2.5 px-3 text-center font-mono text-[11px] text-surface-400">
                                [{lng.toFixed(4)}, {lat.toFixed(4)}]
                              </td>
                            )}
                            {orderedVisibleColumns.includes('actions') && (
                              <td className="py-2.5 px-3 text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (onSelectParcel) {
                                        onSelectParcel(parcel);
                                      }
                                      window.dispatchEvent(
                                        new CustomEvent('omni:select-property', { detail: parcel })
                                      );
                                      onClose();
                                    }}
                                    aria-label={`Locate ${parcel.address} on map`}
                                    title="Locate on Map — also opens DETAIL drawer"
                                    className="min-h-[44px] px-2 py-1 rounded-lg bg-surface-800 hover:bg-primary-600 text-surface-300 hover:text-white font-medium text-[11px] transition-[color,background-color,border-color,opacity,transform] border border-surface-700 flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                  >
                                    <MapPin className="h-3 w-3" aria-hidden /> Locate
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedParcelForDeal(parcel);
                                      setIsDealModalOpen(true);
                                    }}
                                    aria-label={`+ Deal — Create acquisition deal for ${parcel.erfNumber}`}
                                    title="Add to CRM Deal Pipeline"
                                    className="min-h-[44px] px-2 py-1 rounded-lg bg-primary-600/20 hover:bg-primary-600 text-primary-300 hover:text-white font-medium text-[11px] transition-[color,background-color,border-color,opacity,transform] border border-primary-500/30 flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                  >
                                    <Building2 className="h-3 w-3" aria-hidden /> + Deal
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                      {rowVirtualizer.getVirtualItems().length > 0 &&
                        (() => {
                          const items = rowVirtualizer.getVirtualItems();
                          const lastItem = items[items.length - 1];
                          const paddingBottom = rowVirtualizer.getTotalSize() - lastItem.end;
                          return paddingBottom > 0 ? (
                            <tr>
                              <td
                                style={{ height: `${paddingBottom}px` }}
                                colSpan={orderedVisibleColumns.length + 2}
                              />
                            </tr>
                          ) : null;
                        })()}
                    </>
                  )}
                </tbody>
              </table>
            </DndContext>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-surface-800 bg-surface-900/80 flex flex-col gap-2 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-surface-400">
              <ShieldCheck className="h-4 w-4 text-state-success shrink-0" aria-hidden />
              <span className="leading-snug">
                Statutory Verification: City of Cape Town General Valuation (GV2025) & WCG Cadastre
                Database · MAP → TABLE (selectedIds highlight) → DETAIL drawer → DEAL pipeline →
                EXPORT · Column reorder via @dnd-kit drag
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsExportDialogOpen(true)}
              aria-describedby={`${modalIdPrefix}-footer-export-desc`}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-xs font-bold text-white shadow-md shadow-primary-600/20 hover:bg-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:self-auto"
            >
              <Download className="h-4 w-4" aria-hidden /> Export — Choose scope & format
              <span className="hidden font-mono text-[11px] font-normal text-primary-100 sm:inline">
                ·{' '}
                {selectedFull.length > 0
                  ? `${selectedFull.length} selected`
                  : `${sortedData.length} filtered`}
              </span>
            </button>
            <span id={`${modalIdPrefix}-footer-export-desc`} className="sr-only">
              Open export choice: full, filtered or selected — CSV, GeoJSON, DXF, PDF, JSON
            </span>
          </div>
          <div className="font-mono text-[11px] text-surface-500 leading-snug">
            Showing {sortedData.length} of {rawData.length} · Selected {selectedFull.length} (
            {selectedFiltered.length} in filtered view) · Filtered total R{' '}
            {totalValuation.toLocaleString()} · {(totalExtent / 10000).toFixed(2)} Ha · EPSG:4326 ·{' '}
            {debouncedSearch ? `search “${debouncedSearch}” ` : ''}
            {showSelectedOnly ? '· selected only ' : ''}· Col order: {columnOrder.join('→')}
          </div>
        </div>

        <AddDealDialog
          isOpen={isDealModalOpen}
          onClose={() => {
            setIsDealModalOpen(false);
            setSelectedParcelForDeal(null);
          }}
          initialData={dealInitialData}
        />
        <ExportChoiceDialog
          isOpen={isExportDialogOpen}
          onClose={() => setIsExportDialogOpen(false)}
          onConfirm={handleExportChoiceConfirm}
          datasetLabel="Cadastre Parcels — GV2025"
          fullCount={rawData.length}
          filteredCount={sortedData.length}
          selectedCount={selectedFull.length}
          totalValuationZar={totalValuation}
          columnsPreview={[...CADASTRE_CSV_HEADERS]}
          tenantId={tenantId}
          isBusy={isExportBusy}
        />
      </div>
    </section>
  );
};
