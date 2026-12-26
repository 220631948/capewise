/**
 * ============================================================
 * FILE: src/components/compare/CompareExportDialog.tsx
 * PURPOSE:
 *   Multi-format underwriting dossier export dialog for `/app/compare`.
 *   Allows users to export the active `ComparisonDossier` snapshot as a
 *   full-attribute CSV spreadsheet, an RFC 7946 GIS GeoJSON FeatureCollection,
 *   or a multi-parcel A4 landscape PDF underwriting dossier.
 *
 * RESPONSIBILITIES:
 *   - Preview included dossier fields, parcel count, scenario weights, and
 *     geometry availability (highlighting partial upstream data transparently)
 *   - Surface CoCT DMS 2015 indicative statutory disclaimer and source provenance
 *   - Trigger CSV, GeoJSON, or PDF generation on explicit user click
 *   - Show clear progress feedback while generating PDF files
 *
 * ARCHITECTURE ROLE:
 *   Mounted by `ComparePage.tsx` in place of the legacy 7-column CSV button;
 *   reuses Radix Dialog and semantic token patterns from `ExportChoiceDialog`.
 *
 * KEY ELEMENTS:
 *   - CompareExportFormat ('csv' | 'geojson' | 'pdf')
 *   - CompareExportDialogProps
 *   - CompareExportDialog React.FC
 *
 * DEPENDENCIES:
 *   - @/components/ui/Dialog, @/components/ui/Button
 *   - @/services/comparisonDossierService (ComparisonDossier, COMPARISON_CSV_HEADERS, getComparisonExportFilename)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, dossier, activeExportFormat (busy indicator), onExport, onClose
 *   Output:
 *     Invokes onExport('csv' | 'geojson' | 'pdf') on explicit format selection
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created multi-format comparison export dialog (CSV, GeoJSON, PDF).
 *
 * AI AGENT NOTES:
 *   - Design tokens only: surface-50..900, primary-*, state-*, focus-ring.
 *   - Never auto-export on dialog open; require explicit format button click.
 * ============================================================
 */

import * as React from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  Info,
  Loader2,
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
import {
  COMPARISON_CSV_HEADERS,
  getComparisonExportFilename,
  type ComparisonDossier,
} from '@/services/comparisonDossierService';

export type CompareExportFormat = 'csv' | 'geojson' | 'pdf';

export interface CompareExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  dossier: ComparisonDossier;
  activeExportFormat: CompareExportFormat | null;
  onExport: (format: CompareExportFormat) => void | Promise<void>;
}

const PREVIEW_FIELDS = [
  'Rank & Scores',
  'Erf Number',
  'Address & Suburb',
  'Extent (m²)',
  'Valuation (ZAR)',
  'Monthly Rates',
  'Base Zone',
  'DMS 2015 Primary Uses',
  'DMS 2015 Consent Uses',
  'FAR / Coverage / Height',
  'EPSG:4326 Geometry',
  'Source & Timestamp',
];

export const CompareExportDialog: React.FC<CompareExportDialogProps> = ({
  isOpen,
  onClose,
  dossier,
  activeExportFormat,
  onExport,
}) => {
  const isBusy = activeExportFormat !== null;
  const entryCount = dossier.entries.length;
  const hasEntries = entryCount > 0;

  const polygonCount = dossier.entries.filter(
    (e) => e.geometry && (e.geometry.type === 'Polygon' || e.geometry.type === 'MultiPolygon')
  ).length;
  const partialCount = dossier.entries.filter(
    (e) => e.hydrationStatus === 'partial' || e.hydrationStatus === 'error'
  ).length;
  const loadingCount = dossier.entries.filter((e) => e.hydrationStatus === 'loading').length;

  const dateStamp = dossier.generatedAt.slice(0, 10);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open && !isBusy) onClose(); }}>
      <DialogContent
        className={cn(
          'flex max-h-[calc(100dvh-2rem)] max-w-[640px] flex-col overflow-y-auto border-surface-200 bg-surface-50 p-0 text-surface-900 shadow-2xl sm:p-0',
          'gap-0 sm:max-w-[660px]'
        )}
        aria-describedby="compare-export-desc"
      >
        <DialogHeader className="shrink-0 border-b border-surface-200 bg-surface-100 px-5 py-4 pr-16 text-left sm:px-6 sm:pr-16">
          <div className="flex items-start gap-3">
            <span className="hidden shrink-0 rounded-xl border border-primary-500/30 bg-primary-500/10 p-2.5 text-primary-700 dark:text-primary-300 sm:inline-flex">
              <Download className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-left text-base font-bold text-surface-900">
                Export Underwriting Dossier
              </DialogTitle>
              <DialogDescription
                id="compare-export-desc"
                className="mt-1 text-left text-xs leading-snug text-surface-600"
              >
                Download the current comparison snapshot as a full-attribute Excel CSV, GIS-ready
                GeoJSON FeatureCollection, or printable PDF dossier.
              </DialogDescription>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-2.5 py-1 font-mono text-surface-700">
              <span className="h-2 w-2 rounded-full bg-primary-500" aria-hidden="true" />
              {entryCount} {entryCount === 1 ? 'parcel' : 'parcels'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-2.5 py-1 font-mono text-surface-700">
              Weights E:{dossier.weights.extent} / A:{dossier.weights.affordability} / Ev:{dossier.weights.evidence}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-50 px-2.5 py-1 font-mono text-surface-700">
              {polygonCount}/{entryCount} polygon geometries
            </span>
          </div>
        </DialogHeader>

        <div className="shrink-0 space-y-4 px-5 py-4 sm:px-6">
          {loadingCount > 0 && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-primary-500/30 bg-primary-500/10 px-3 py-2.5 text-xs text-primary-800 dark:text-primary-200"
            >
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              <span>
                Hydrating {loadingCount} parcel{loadingCount === 1 ? '' : 's'} from City of Cape
                Town records. You can still export available fields now or wait a moment for full
                data.
              </span>
            </div>
          )}

          {partialCount > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-state-warning/40 bg-surface-100 px-3 py-2.5 text-xs text-surface-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
              <span>
                {partialCount} parcel{partialCount === 1 ? ' has' : 's have'} partial upstream data
                (missing geometry or valuation). All available fields will be exported and missing
                values marked explicitly.
              </span>
            </div>
          )}

          {/* Included attributes preview */}
          <section
            aria-labelledby="compare-export-fields-heading"
            className="rounded-2xl border border-surface-200 bg-surface-100 p-3.5"
          >
            <h3
              id="compare-export-fields-heading"
              className="flex items-center gap-1.5 text-xs font-bold text-surface-800"
            >
              <Info className="h-3.5 w-3.5 text-primary-700 dark:text-primary-300" aria-hidden="true" />
              Included dossier attributes ({COMPARISON_CSV_HEADERS.length} fields)
            </h3>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {PREVIEW_FIELDS.map((field) => (
                <span
                  key={field}
                  className="inline-flex items-center rounded-full border border-surface-200 bg-surface-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-surface-700"
                >
                  {field}
                </span>
              ))}
            </div>
            <ul className="mt-3 grid gap-1.5 text-[11px] leading-snug text-surface-600 list-disc pl-4">
              <li>
                <span className="font-semibold text-surface-800">CSV Spreadsheet</span>: Excel-ready
                UTF-8 CSV with scenario scores, identifiers, valuation, CoCT monthly rates, DMS 2015
                uses, development controls, and provenance.
              </li>
              <li>
                <span className="font-semibold text-surface-800">GIS GeoJSON</span>: RFC 7946
                FeatureCollection in EPSG:4326 [lng, lat] with parcel boundary polygons and full
                comparison attributes for QGIS or ArcGIS.
              </li>
              <li>
                <span className="font-semibold text-surface-800">PDF Dossier</span>: Branded A4
                landscape underwriting report with scenario ranking summary, side-by-side matrix,
                statutory notice, and provenance footer.
              </li>
            </ul>
          </section>

          {/* Statutory notice & provenance */}
          <div className="flex gap-2 rounded-xl border border-surface-200 bg-surface-100 px-3 py-2.5 text-[11px] leading-snug text-surface-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-state-success" aria-hidden="true" />
            <span>{dossier.statutoryDisclaimer}</span>
          </div>
        </div>

        {/* Action footer */}
        <div className="shrink-0 border-t border-surface-200 bg-surface-100 px-5 py-4 sm:px-6">
          <h3 className="mb-2.5 text-xs font-bold uppercase tracking-widest text-surface-700">
            Choose export format
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Button
              type="button"
              onClick={() => onExport('csv')}
              disabled={!hasEntries || isBusy}
              accessibleDescription={`Export comparison dossier as CSV to ${getComparisonExportFilename('csv', dateStamp)}`}
              className="min-h-[44px] justify-center gap-2"
            >
              {activeExportFormat === 'csv' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="text-xs font-bold">Export CSV</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              onClick={() => onExport('geojson')}
              disabled={!hasEntries || isBusy}
              accessibleDescription={`Export comparison dossier as GeoJSON to ${getComparisonExportFilename('geojson', dateStamp)}`}
              className="min-h-[44px] justify-center gap-2 border-surface-300"
            >
              {activeExportFormat === 'geojson' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="text-xs font-bold">Export GeoJSON</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              onClick={() => onExport('pdf')}
              disabled={!hasEntries || isBusy}
              accessibleDescription={`Export comparison dossier as PDF to ${getComparisonExportFilename('pdf', dateStamp)}`}
              className="min-h-[44px] justify-center gap-2 border-surface-300"
            >
              {activeExportFormat === 'pdf' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="text-xs font-bold">Export PDF</span>
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-surface-600" role="status" aria-live="polite">
              {activeExportFormat === 'pdf'
                ? 'Generating multi-parcel PDF underwriting dossier...'
                : activeExportFormat === 'geojson'
                  ? 'Building RFC 7946 GeoJSON FeatureCollection...'
                  : activeExportFormat === 'csv'
                    ? 'Preparing full-attribute CSV spreadsheet...'
                    : `Filename: capewise-underwriting-dossier-${dateStamp}.{csv|geojson|pdf}`}
            </p>
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="min-h-[44px] rounded-lg border border-surface-300 bg-surface-50 px-4 py-2 text-xs font-semibold text-surface-800 hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50"
            >
              Close
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
