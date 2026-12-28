/**
 * ============================================================
 * FILE: src/components/export/ExportChoiceDialog.tsx
 * PURPOSE:
 *   Tenant-scoped export choice dialog — lets the user explicitly pick
 *   Full dataset vs Filtered vs Selected scope and CSV / GeoJSON / DXF / PDF / JSON
 *   format, previewing column names, row counts and EPSG/CoCT provenance before
 *   any file is generated. Reuses cadastreExportService for predictable naming.
 *
 * RESPONSIBILITIES:
 *   - Radio scope picker (full / filtered / selected) with live counts and disabled guard
 *   - Column preview chips (clear names, ZAR + EPSG:4326 / Lo19 disclosure)
 *   - Format action grid (CSV, GeoJSON, DXF, PDF, JSON) with DXF CRS choice requiring explicit confirm click
 *   - A11y: focus trap, keyboard roving, aria-checked/radio, 44px targets, ESC close
 *   - Tenant scoping note and CoCT / EPSG invariants disclosure
 *
 * ARCHITECTURE ROLE:
 *   Dialog mounted by CadastreDataTableModal footer Export button and DealsPage
 *   toolbar; onConfirm delegates to cadastreExportService deal/cadastre handlers.
 *   Pure presentational — no direct Firestore reads.
 *
 * KEY ELEMENTS:
 *   - ExportMode, ExportFormat re-exports
 *   - ExportChoiceDialog React.FC
 *   - ExportChoiceDialogProps interface
 *
 * DEPENDENCIES:
 *   - React, lucide-react, @radix-ui/react-dialog (via ui/Dialog)
 *   - @/lib/utils (cn), @/services/cadastreExportService (preview constants, filename)
 *   - @/components/ui/Dialog, Button
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, fullCount/filteredCount/selectedCount, columnsPreview, tenantId, datasetLabel
 *   Output:
 *     onConfirm(mode, format) on explicit button click; onClose on cancel/ESC
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added optional supportedFormats prop (defaults to all 5 formats) so callers like DealsPage can hide unsupported PDF export without affecting CadastreDataTableModal.
 *   - FY2025 export preview discloses the applicable band rebate.
 *   - 2026-10-22: Theme-flipping surface/foreground pairs keep scope and format
 *     text readable; one bounded scroll region keeps short-view actions reachable.
 *   - Selected radio auto-disables when selectedCount === 0 with helper copy
 *   - Confirm buttons disable until a scope is chosen (selected requires count>0)
 *   - Preview truncates beyond 14 chips but signals ellipsis count
 *
 * AI AGENT NOTES:
 *   - Keep FILE header in sync when editing props or adding formats
 *   - Tokens surface, primary, state only — shades 50-950; no slate/zinc/indigo raw
 *   - Never auto-export on radio change — explicit format click is the confirm
 *   - EPSG:4326 [lng, lat] must remain WGS84; EPSG:3857 reserved for viewport raster
 * ============================================================
 */

import * as React from 'react';
import {
  Download,
  FileSpreadsheet,
  FileJson,
  FileText,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  Info,
  Check,
  Compass,
  Box,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { COCT_FY2025_STANDARD_FACTORS } from '@/services/SpatialComputationService';
import {
  CADASTRE_COLUMN_PREVIEW,
  CADASTRE_GEOJSON_COLUMN_PREVIEW,
  getExportFilename,
} from '@/services/cadastreExportService';
import type { ExportMode, ExportFormat, DxfCoordinateMode } from '@/services/cadastreExportService';
import { EXPORT_FORMAT_COPY, formatWorkspaceLabel } from '@/utils/displayCopy';
import { formatZar } from '@/utils/formatters';

export type { ExportMode, ExportFormat, DxfCoordinateMode } from '@/services/cadastreExportService';

export interface ExportConfirmOptions {
  dxfCrs?: DxfCoordinateMode;
}

export interface ExportChoiceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (mode: ExportMode, format: ExportFormat, options?: ExportConfirmOptions) => void | Promise<void>;
  datasetLabel?: string;
  fullCount: number;
  filteredCount: number;
  selectedCount: number;
  totalValuationZar?: number;
  columnsPreview?: string[];
  geoJsonColumnsPreview?: string[];
  tenantId?: string | null;
  defaultMode?: ExportMode;
  isBusy?: boolean;
  /** Optional allowlist of export formats to offer. Defaults to all formats (`csv`, `geojson`, `dxf`, `dxf3d`, `gltf`, `obj`, `pdf`, `json`). */
  supportedFormats?: readonly ExportFormat[];
}

const DEFAULT_SUPPORTED_FORMATS: readonly ExportFormat[] = [
  'csv',
  'geojson',
  'dxf',
  'dxf3d',
  'gltf',
  'obj',
  'pdf',
  'json',
];

type ScopeOption = {
  mode: ExportMode;
  label: string;
  hint: string;
  count: number;
  disabled: boolean;
};

function ScopeRadio({
  option,
  checked,
  onSelect,
}: {
  option: ScopeOption;
  checked: boolean;
  onSelect: () => void;
}): React.ReactElement {
  return (
    <label
      className={cn(
        'relative flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition-all',
        'min-h-[68px] focus-within:ring-2 focus-within:ring-primary-500',
        option.disabled
          ? 'cursor-not-allowed opacity-50 border-surface-200 bg-surface-100'
          : checked
            ? 'border-primary-500/60 bg-primary-500/10 shadow-sm'
            : 'border-surface-300 bg-surface-50 hover:border-surface-500 hover:bg-surface-100',
      )}
    >
      <input
        type="radio"
        name="export-scope"
        value={option.mode}
        checked={checked}
        disabled={option.disabled}
        onChange={onSelect}
        className="sr-only"
        aria-label={`${option.label} — ${option.count} records`}
      />
      <span
        className={cn(
          'mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
          checked ? 'border-primary-600 bg-primary-600 text-white' : 'border-surface-500 bg-surface-50',
          option.disabled && 'border-surface-300 bg-surface-100',
        )}
        aria-hidden
      >
        {checked && <Check className="h-3 w-3" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-surface-900">{option.label}</span>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold',
              checked ? 'border-primary-500/40 bg-primary-500/10 text-primary-800 dark:text-primary-300' : 'border-surface-300 bg-surface-100 text-surface-700',
            )}
          >
            {option.count.toLocaleString('en-ZA')} records
          </span>
          {option.mode === 'selected' && option.count === 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-[11px] font-semibold text-surface-700 border border-state-warning/40">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Select rows first
            </span>
          )}
        </span>
        <span className="mt-1 text-xs leading-snug text-surface-600">{option.hint}</span>
      </span>
    </label>
  );
}

export const ExportChoiceDialog: React.FC<ExportChoiceDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  datasetLabel = 'Cadastre Parcels',
  fullCount,
  filteredCount,
  selectedCount,
  totalValuationZar,
  columnsPreview,
  geoJsonColumnsPreview,
  tenantId,
  defaultMode,
  isBusy = false,
  supportedFormats,
}) => {
  const activeFormats = React.useMemo<readonly ExportFormat[]>(
    () => (supportedFormats && supportedFormats.length > 0 ? supportedFormats : DEFAULT_SUPPORTED_FORMATS),
    [supportedFormats],
  );
  const enabledFormats = React.useMemo(() => new Set<ExportFormat>(activeFormats), [activeFormats]);
  const hasCadOr3dFormat =
    enabledFormats.has('dxf') ||
    enabledFormats.has('dxf3d') ||
    enabledFormats.has('gltf') ||
    enabledFormats.has('obj');
  const formatGridColsClass =
    activeFormats.length <= 2
      ? 'sm:grid-cols-2'
      : activeFormats.length === 3
        ? 'sm:grid-cols-3'
        : 'sm:grid-cols-4';
  const fallbackMode: ExportMode = React.useMemo(() => {
    if (selectedCount > 0) return 'selected';
    if (filteredCount !== fullCount) return 'filtered';
    return 'full';
  }, [selectedCount, filteredCount, fullCount]);

  const initialMode: ExportMode = defaultMode ?? fallbackMode;
  const [mode, setMode] = React.useState<ExportMode>(initialMode);
  const [dxfCrs, setDxfCrs] = React.useState<DxfCoordinateMode>('lo19');

  React.useEffect(() => {
    if (isOpen) setMode(initialMode);
  }, [isOpen, initialMode]);

  const canConfirmSelected = selectedCount > 0;
  const activeCount = mode === 'full' ? fullCount : mode === 'filtered' ? filteredCount : selectedCount;
  const hasRows = activeCount > 0 && (mode !== 'selected' || canConfirmSelected);

  const csvPreview = columnsPreview ?? [...CADASTRE_COLUMN_PREVIEW];
  const geoPreview = geoJsonColumnsPreview ?? [...CADASTRE_GEOJSON_COLUMN_PREVIEW];
  const previewChips = csvPreview.slice(0, 14);
  const previewOverflow = csvPreview.length - previewChips.length;

  const scopeOptions: ScopeOption[] = React.useMemo(
    () => [
      {
        mode: 'full',
        label: 'Full dataset',
        hint: 'All parcels in the current workspace (ignores table search / filters / map selection). Predictable total — best for archival reloads.',
        count: fullCount,
        disabled: fullCount === 0,
      },
      {
        mode: 'filtered',
        label: 'Filtered view',
        hint: 'Exactly the rows matching the table search, zoning pills and per-column filters — reflects current filtered+sorted view.',
        count: filteredCount,
        disabled: filteredCount === 0,
      },
      {
        mode: 'selected',
        label: 'Selected only',
        hint: 'Only the checked parcels (map selection + table checkboxes). Use for targeted deal sheets or planner subsets.',
        count: selectedCount,
        disabled: selectedCount === 0,
      },
    ],
    [fullCount, filteredCount, selectedCount],
  );

  const exampleFilename = (fmt: ExportFormat): string => {
    try {
      const date = new Date().toISOString().slice(0, 10);
      return getExportFilename(fmt, mode, date);
    } catch {
      return `capewise_export_${mode}.${fmt === 'geojson' ? 'geojson' : fmt}`;
    }
  };

  const handleFormatClick = (fmt: ExportFormat): void => {
    if (!hasRows || isBusy || !enabledFormats.has(fmt)) return;
    onConfirm(mode, fmt, { dxfCrs });
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className={cn(
          'flex max-h-[calc(100dvh-2rem)] max-w-[640px] flex-col overflow-y-auto border-surface-200 bg-surface-50 p-0 text-surface-900 shadow-2xl sm:p-0',
          'gap-0 sm:max-w-[680px]',
        )}
        aria-describedby="export-choice-desc"
      >
        <DialogHeader className="shrink-0 border-b border-surface-200 bg-surface-100 px-5 py-4 pr-16 text-left sm:px-6 sm:pr-16">
          <div className="flex items-start gap-3">
            <span className="hidden shrink-0 rounded-xl border border-primary-500/30 bg-primary-500/10 p-2.5 text-primary-700 dark:text-primary-300 sm:inline-flex">
              <Download className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-left text-base font-bold text-surface-900 font-display">
                Export — {datasetLabel}
              </DialogTitle>
              <DialogDescription id="export-choice-desc" className="mt-1 text-left text-xs leading-snug text-surface-600">
                {EXPORT_FORMAT_COPY.dialogSubtitle}
              </DialogDescription>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-2.5 py-1 font-mono text-surface-700">
              <span className="h-2 w-2 rounded-full bg-primary-500" aria-hidden /> Full {fullCount.toLocaleString('en-ZA')}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-2.5 py-1 font-mono text-surface-700">
              Filtered {filteredCount.toLocaleString('en-ZA')}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono',
                selectedCount > 0 ? 'border-primary-500/30 bg-primary-500/10 text-primary-700 dark:text-primary-300' : 'border-surface-200 bg-surface-50 text-surface-600',
              )}
            >
              Selected {selectedCount.toLocaleString('en-ZA')}
            </span>
            {typeof totalValuationZar === 'number' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-50 px-2.5 py-1 font-mono text-surface-700 border border-state-success/40">
                Roll {formatZar(totalValuationZar)}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-50 px-2.5 py-1 text-surface-600 border border-surface-200">
              <ShieldCheck className="h-3 w-3 text-state-success" aria-hidden />
              {formatWorkspaceLabel({ tenantId, fallback: EXPORT_FORMAT_COPY.workspaceScopeFallback })}
            </span>
          </div>
        </DialogHeader>

        <div className="shrink-0 space-y-4 px-5 py-4 sm:px-6">
          {/* Scope picker */}
          <section aria-labelledby="export-scope-label">
            <h3 id="export-scope-label" className="mb-2 text-xs font-bold uppercase tracking-widest text-surface-700">
              1 — Choose scope <span className="font-normal normal-case tracking-normal text-surface-600">(required, explicit confirm after)</span>
            </h3>
            <div className="grid gap-2.5" role="radiogroup" aria-label="Export scope">
              {scopeOptions.map((opt) => (
                <ScopeRadio
                  key={opt.mode}
                  option={opt}
                  checked={mode === opt.mode}
                  onSelect={() => {
                    if (!opt.disabled) setMode(opt.mode);
                  }}
                />
              ))}
            </div>
            {!hasRows && (
              <p className="mt-2 flex items-center gap-1.5 rounded-lg border border-state-warning/40 bg-surface-100 px-3 py-2 text-xs font-medium text-surface-900">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                The chosen scope has no rows — pick a different scope or clear filters before exporting.
              </p>
            )}
          </section>

          {/* Column preview */}
          <section aria-labelledby="export-preview-label" className="rounded-2xl border border-surface-200 bg-surface-100 p-3.5">
            <h4 id="export-preview-label" className="flex items-center gap-1.5 text-xs font-bold text-surface-800">
              <Info className="h-3.5 w-3.5 text-primary-700 dark:text-primary-300" aria-hidden />
              Column preview — predictable, CoCT-intelligent
            </h4>
            <p className="mt-1 text-[11px] leading-snug text-surface-600">
              {EXPORT_FORMAT_COPY.columnPreviewSubtitle}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="CSV column preview">
              {previewChips.map((col) => (
                <span
                  key={col}
                  className="inline-flex max-w-full break-all items-center rounded-full border border-surface-200 bg-surface-50 px-2 py-1 font-mono text-[11px] font-medium text-surface-700"
                >
                  {col}
                </span>
              ))}
              {previewOverflow > 0 && (
                <span className="inline-flex items-center rounded-full bg-surface-50 px-2 py-1 text-[11px] font-semibold text-surface-600">
                  +{previewOverflow} more
                </span>
              )}
            </div>
            <ul className="mt-2.5 grid gap-1 text-[11px] leading-snug text-surface-600 list-disc pl-4">
              {enabledFormats.has('csv') && (
                <li>
                  <span className="font-semibold text-surface-700">CSV</span>: {EXPORT_FORMAT_COPY.csvPlainSummary}
                </li>
              )}
              {enabledFormats.has('geojson') && (
                <li>
                  <span className="font-semibold text-surface-700">GeoJSON</span>: {EXPORT_FORMAT_COPY.geoJsonPlainSummary}
                </li>
              )}
              {enabledFormats.has('dxf') && (
                <li>
                  <span className="font-semibold text-surface-700">DXF</span>: 2D CAD drawing file with parcel boundaries and labels ready for AutoCAD and CAD tools.
                </li>
              )}
              {(enabledFormats.has('dxf3d') || enabledFormats.has('gltf') || enabledFormats.has('obj')) && (
                <li>
                  <span className="font-semibold text-surface-700">3D CAD / Mesh</span>: Extruded statutory massing envelopes in 3D DXF (`3DFACE` + layers), glTF 2.0 (`.gltf`), or Wavefront OBJ (`.obj`) for Rhino, Revit, and Blender.
                </li>
              )}
              {enabledFormats.has('pdf') && (
                <li>
                  <span className="font-semibold text-surface-700">PDF</span>: {EXPORT_FORMAT_COPY.pdfPlainSummary}
                </li>
              )}
            </ul>
            <details className="mt-2.5 rounded-xl border border-surface-200 bg-surface-50 p-2.5">
              <summary className="cursor-pointer list-none text-xs font-semibold text-surface-800 flex items-center justify-between">
                <span>{EXPORT_FORMAT_COPY.technicalDetailsSummary}</span>
                <span className="text-[11px] font-mono text-surface-600">{geoPreview.length} GIS fields</span>
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {geoPreview.map((k) => (
                  <span key={k} className="max-w-full break-all rounded-full bg-surface-100 border border-surface-200 px-2 py-1 font-mono text-[11px] text-surface-600">
                    {k}
                  </span>
                ))}
              </div>
              <div className="mt-2 space-y-1 text-[11px] text-surface-600">
                <p>
                  <span className="font-semibold text-surface-700">CRS &amp; Datum:</span> EPSG:4326 [lng, lat] (WGS84 — QGIS/ArcGIS default).
                </p>
                <p>
                  <span className="font-semibold text-surface-700">CSV Encoding:</span> BOM UTF-8, RFC4180 quoted strings, ZAR as integers; FY2025 band rates include the applicable rebate. Standard factors: {COCT_FY2025_STANDARD_FACTORS.residential} residential / {COCT_FY2025_STANDARD_FACTORS.commercial} commercial.
                </p>
                {enabledFormats.has('dxf') && (
                  <p>
                    <span className="font-semibold text-surface-700">DXF CAD:</span> AutoCAD R2000 ASCII CAD file — closed LWPOLYLINE parcel rings and TEXT labels on named CAD layers in Lo19 metres, Local [0, 0] metres, or WGS84 degrees.
                  </p>
                )}
                {enabledFormats.has('pdf') && (
                  <p>
                    <span className="font-semibold text-surface-700">PDF Dossier:</span> A4 landscape planner dossier — live MapLibre map snapshot (or coordinate summary), parcel table (cap 180), valuation rollup, legend, DEMO disclaimer.
                  </p>
                )}
                {tenantId && (
                  <p className="font-mono">
                    Workspace ID: {tenantId}
                  </p>
                )}
              </div>
            </details>
          </section>

          {/* Provenance note */}
          <div className="flex gap-2 rounded-xl border border-surface-200 bg-surface-100 px-3 py-2.5 text-[11px] leading-snug text-surface-600">
            <ShieldCheck className="h-4 w-4 shrink-0 text-state-success" aria-hidden />
            <span>{EXPORT_FORMAT_COPY.provenanceNote}</span>
          </div>
        </div>

        {/* Action footer — explicit confirm per format */}
        <div className="shrink-0 border-t border-surface-200 bg-surface-100 px-5 py-4 sm:px-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-widest text-surface-700">
              2 — Pick format to export <span className="font-normal normal-case tracking-normal text-surface-600">(active scope: {activeCount.toLocaleString('en-ZA')} rows → {mode})</span>
            </h3>
            {hasCadOr3dFormat && (
              <div className="flex items-center gap-1" role="radiogroup" aria-label="CAD and 3D coordinate reference system">
                <span className="text-[11px] font-semibold text-surface-600 mr-1">CAD / 3D CRS:</span>
                {([
                  { id: 'lo19', label: 'Lo19 (m)' },
                  { id: 'local', label: 'Local [0,0]' },
                  { id: 'wgs84', label: 'WGS84' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={dxfCrs === opt.id}
                    onClick={() => setDxfCrs(opt.id)}
                    className={cn(
                      'min-h-[44px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      dxfCrs === opt.id
                        ? 'border-primary-600 bg-primary-500/15 text-primary-800 dark:text-primary-300'
                        : 'border-surface-300 bg-surface-50 text-surface-700 hover:bg-surface-200',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className={cn('grid grid-cols-2 gap-2', formatGridColsClass)}>
            {enabledFormats.has('csv') && (
              <Button
                type="button"
                onClick={() => handleFormatClick('csv')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as CSV to ${exampleFilename('csv')}`}
                className={cn(
                  'min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5',
                  !hasRows && 'opacity-50 cursor-not-allowed',
                )}
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">CSV</span>
                  <span className="hidden font-mono text-caption font-normal opacity-80 sm:inline">.csv</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('geojson') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('geojson')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as GeoJSON to ${exampleFilename('geojson')}`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <MapPin className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">GeoJSON</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.geojson</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('dxf') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('dxf')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as AutoCAD DXF to ${exampleFilename('dxf')}`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <Compass className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">DXF</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.dxf</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('dxf3d') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('dxf3d')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as 3D AutoCAD DXF to ${exampleFilename('dxf3d')}`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <Box className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">3D DXF</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">_3d.dxf</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('gltf') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('gltf')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as 3D glTF 2.0 to ${exampleFilename('gltf')}`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <Box className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">glTF</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.gltf</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('obj') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('obj')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as 3D Wavefront OBJ to ${exampleFilename('obj')}`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <Box className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">OBJ</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.obj</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('pdf') && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleFormatClick('pdf')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as PDF GIS dossier`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <FileText className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">PDF</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.pdf</span>
                </span>
              </Button>
            )}
            {enabledFormats.has('json') && (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleFormatClick('json')}
                disabled={!hasRows || isBusy}
                accessibleDescription={`Export ${activeCount} records as JSON dataset`}
                className="min-h-[44px] flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-1.5 border-surface-700"
              >
                <FileJson className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-center leading-none sm:items-start">
                  <span className="text-xs font-bold">JSON</span>
                  <span className="hidden font-mono text-caption font-normal opacity-70 sm:inline">.json</span>
                </span>
              </Button>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-surface-600">
              Files download as <span className="font-mono font-semibold text-surface-700 break-all">capewise_export_{'{YYYY-MM-DD}'}{mode !== 'full' ? `_${mode}` : ''}.{`{${activeFormats.join('|')}}`}</span> — predictable across sessions.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg border border-surface-300 bg-surface-50 px-4 py-2 text-xs font-semibold text-surface-800 hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Cancel
            </button>
          </div>
          {isBusy && (
            <p className="mt-2 text-xs font-medium text-primary-700 dark:text-primary-300" role="status" aria-live="polite">
              Preparing export…
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
