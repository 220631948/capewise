/**
 * ============================================================
 * FILE: src/components/valuation/ComparableSalesManager.tsx
 * PURPOSE:
 *   Verified comparable sales manager for MPRA Section 49 / Section 54
 *   objection and VAB appeal preparation. Supports CSV import (Deeds Office,
 *   Lightstone, and standard transfer exports), manual entry with mandatory
 *   source reference, filtering, date-adjusted R/m² peer metrics relative to
 *   GV2025 (2025-07-01), and selection of up to 12 comparables for PDF export.
 *
 * RESPONSIBILITIES:
 *   - Import verified transfer CSVs via file upload and surface row-level rejections
 *   - Collect manual comparable sales with mandatory sourceReference, saleDate,
 *     extentM2, salePriceZar, and distanceMeters
 *   - Filter comparables by max distance and max age from 2025-07-01
 *   - Display raw and date-adjusted R/m² and peer median summary strip
 *   - Enforce max 12 selected comparables for Section 7 of the PDF packet
 *
 * ARCHITECTURE ROLE:
 *   Shared component mounted in both ValuationAppealsPage (/app/appeals) and
 *   ValuationAppealStudioDrawer (in compact density mode).
 * ============================================================
 */

import React, { useId, useMemo, useRef, useState } from 'react';
import { Upload, Plus, Trash2, FileSpreadsheet, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Table, TableHead } from '@/components/ui/Table';
import {
  COMPARABLE_CSV_TEMPLATE,
  GV2025_VALUATION_DATE,
  MAX_SELECTED_COMPARABLES,
  buildManualComparable,
  computeComparablePeerMetrics,
  computeDateAdjustedComparable,
  parseComparableSalesCsv,
  type CsvRowRejection,
} from '@/services/valuationComparablesService';
import { downloadBlob } from '@/utils/blobDownload';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export interface ComparableSalesManagerProps {
  comparables: ComparableAppealEvidence[];
  onChange: (next: ComparableAppealEvidence[]) => void;
  defaultSuburb: string;
  subjectValuationZar: number;
  subjectExtentM2: number;
  annualTrendPct: number;
  density?: 'standard' | 'compact';
  onApplyImpliedValue?: (impliedZar: number) => void;
}

export const ComparableSalesManager: React.FC<ComparableSalesManagerProps> = ({
  comparables,
  onChange,
  defaultSuburb,
  subjectValuationZar,
  subjectExtentM2,
  annualTrendPct,
  density = 'standard',
  onApplyImpliedValue,
}) => {
  const fileInputId = useId();
  const defaultSourceInputId = useId();
  const maxDistanceId = useId();
  const maxMonthsId = useId();
  const erfInputId = useId();
  const addressInputId = useId();
  const suburbInputId = useId();
  const saleDateInputId = useId();
  const salePriceInputId = useId();
  const extentInputId = useId();
  const distanceInputId = useId();
  const sourceRefInputId = useId();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [showManualForm, setShowManualForm] = useState(false);
  const [defaultCsvSource, setDefaultCsvSource] = useState('');
  const [csvRejections, setCsvRejections] = useState<CsvRowRejection[]>([]);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);

  // Filters
  const [maxDistanceMeters, setMaxDistanceMeters] = useState<number>(2000);
  const [maxAgeMonths, setMaxAgeMonths] = useState<number>(24);

  // Manual entry form state
  const [erfNumber, setErfNumber] = useState('');
  const [address, setAddress] = useState('');
  const [suburb, setSuburb] = useState(defaultSuburb);
  const [saleDate, setSaleDate] = useState('2025-03-15');
  const [salePriceZar, setSalePriceZar] = useState('');
  const [extentM2, setExtentM2] = useState('');
  const [distanceMeters, setDistanceMeters] = useState('');
  const [sourceReference, setSourceReference] = useState('');

  // Recompute date-adjusted metrics whenever subject values or annual trend change
  const adjustedComparables = useMemo(
    () =>
      comparables.map((c) =>
        computeDateAdjustedComparable(
          c,
          subjectValuationZar,
          subjectExtentM2,
          annualTrendPct,
          GV2025_VALUATION_DATE
        )
      ),
    [comparables, subjectValuationZar, subjectExtentM2, annualTrendPct]
  );

  const filteredComparables = useMemo(() => {
    const baseMs = Date.parse(`${GV2025_VALUATION_DATE}T00:00:00.000Z`);
    const maxAgeMs = maxAgeMonths * 30.44 * 24 * 60 * 60 * 1000;
    return adjustedComparables.filter((c) => {
      if (c.distanceMeters > maxDistanceMeters) return false;
      const saleMs = Date.parse(`${c.saleDate.slice(0, 10)}T00:00:00.000Z`);
      if (Number.isFinite(saleMs) && Math.abs(baseMs - saleMs) > maxAgeMs) return false;
      return true;
    });
  }, [adjustedComparables, maxDistanceMeters, maxAgeMonths]);

  const peerMetrics = useMemo(
    () =>
      computeComparablePeerMetrics(
        adjustedComparables,
        subjectValuationZar,
        subjectExtentM2,
        annualTrendPct,
        GV2025_VALUATION_DATE
      ),
    [adjustedComparables, subjectValuationZar, subjectExtentM2, annualTrendPct]
  );

  const selectedCount = useMemo(
    () => comparables.filter((c) => c.selected).length,
    [comparables]
  );

  const handleToggleSelect = (id: string) => {
    const target = comparables.find((c) => c.id === id);
    if (!target) return;
    if (!target.selected && selectedCount >= MAX_SELECTED_COMPARABLES) {
      setImportNotice(
        `Maximum of ${MAX_SELECTED_COMPARABLES} comparables can be attached to the PDF Section 7 schedule.`
      );
      return;
    }
    setImportNotice(null);
    onChange(comparables.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c)));
  };

  const handleRemoveComparable = (id: string) => {
    onChange(comparables.filter((c) => c.id !== id));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseComparableSalesCsv(text, {
        defaultSuburb,
        defaultSourceReference: defaultCsvSource.trim() || undefined,
        subjectValuationZar,
        subjectExtentM2,
        annualTrendPct,
      });

      setCsvRejections(parsed.rejected);
      if (parsed.valid.length > 0) {
        const remainingSlots = Math.max(0, MAX_SELECTED_COMPARABLES - selectedCount);
        const importedWithCaps = parsed.valid.map((item, idx) => ({
          ...item,
          selected: idx < remainingSlots,
        }));
        onChange([...comparables, ...importedWithCaps]);
        setImportNotice(
          `Imported ${parsed.valid.length} verified transfer(s) from ${file.name}${
            parsed.rejected.length > 0 ? ` (${parsed.rejected.length} row(s) rejected).` : '.'
          }`
        );
      } else {
        setImportNotice(
          `No valid transfer rows were imported from ${file.name}. Check the row validation issues below.`
        );
      }
    } catch {
      setImportNotice('Failed to read the selected CSV file.');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([COMPARABLE_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, 'capewise_verified_comparables_template.csv');
  };

  const handleManualSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setManualError(null);
    const { comparable, error } = buildManualComparable(
      {
        erfNumber,
        address,
        suburb: suburb || defaultSuburb,
        saleDate,
        salePriceZar: Number(salePriceZar),
        extentM2: Number(extentM2),
        distanceMeters: Number(distanceMeters),
        sourceReference,
      },
      {
        subjectValuationZar,
        subjectExtentM2,
        annualTrendPct,
      }
    );

    if (error || !comparable) {
      setManualError(error || 'Please complete all mandatory comparable fields.');
      return;
    }

    const withCap: ComparableAppealEvidence = {
      ...comparable,
      selected: selectedCount < MAX_SELECTED_COMPARABLES,
    };
    onChange([...comparables, withCap]);
    setErfNumber('');
    setAddress('');
    setSalePriceZar('');
    setExtentM2('');
    setDistanceMeters('');
    setSourceReference('');
    setShowManualForm(false);
    setImportNotice(`Added verified transfer Erf ${withCap.erfNumber} (${withCap.sourceReference}).`);
  };

  const isCompact = density === 'compact';

  return (
    <div className="space-y-4">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3
            id="verified-comparable-sales-heading"
            className={isCompact ? 'text-xs font-semibold text-fg-primary' : 'text-base font-semibold text-surface-900'}
          >
            Verified Comparable Sales Schedule ({selectedCount}/{MAX_SELECTED_COMPARABLES} selected)
          </h3>
          <p className="mt-0.5 text-xs text-surface-600 dark:text-surface-400">
            Import Deeds Office or Lightstone CSV exports, or enter verified transfers manually. Date-adjusted R/m² is anchored to GV2025 ({GV2025_VALUATION_DATE}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadTemplate}
            className="flex items-center gap-1.5 text-xs"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CSV Template</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowManualForm((prev) => !prev)}
            className="flex items-center gap-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showManualForm ? 'Cancel Entry' : 'Add Manual Transfer'}</span>
          </Button>
        </div>
      </div>

      {/* CSV Upload Bar */}
      <div className="rounded-xl border border-surface-200 bg-surface-50 p-3 space-y-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor={defaultSourceInputId}
              className="block text-xs font-medium text-surface-700 mb-1"
            >
              Default Source Reference (optional if CSV has source column)
            </label>
            <input
              id={defaultSourceInputId}
              type="text"
              value={defaultCsvSource}
              onChange={(e) => setDefaultCsvSource(e.target.value)}
              placeholder="e.g. Lightstone Transfer Export 2025-06"
              className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label
              htmlFor={fileInputId}
              className="block text-xs font-medium text-surface-700 mb-1"
            >
              Import Transfer CSV (Deeds Office / Lightstone)
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="block w-full rounded-lg border border-border-control bg-surface-50 px-2 py-1 text-xs text-surface-800 placeholder:text-fg-placeholder placeholder:opacity-100 file:mr-2 file:rounded file:border-0 file:bg-primary-500/15 file:px-2 file:py-1 file:text-xs file:font-medium file:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <Upload className="h-4 w-4 shrink-0 text-surface-500" aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>

      {/* Import feedback & rejections */}
      {importNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-primary-500/30 bg-primary-500/10 p-2.5 text-xs text-surface-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
          <span>{importNotice}</span>
        </div>
      )}

      {csvRejections.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-surface-800 space-y-1"
        >
          <div className="flex items-center gap-1.5 font-semibold text-state-warning">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{csvRejections.length} CSV row(s) rejected by validation</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-surface-700">
            {csvRejections.slice(0, 5).map((rej, idx) => (
              <li key={`${rej.rowNumber}-${idx}`}>
                Row {rej.rowNumber}: {rej.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Manual Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleManualSubmit}
          className="rounded-xl border border-primary-500/30 bg-surface-50 p-3.5 space-y-3"
        >
          <div className="text-xs font-semibold text-surface-900">
            Add Verified Comparable Transfer
          </div>
          {manualError && (
            <p role="alert" className="text-xs font-medium text-state-error">
              {manualError}
            </p>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor={erfInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Erf Number *
              </label>
              <input
                id={erfInputId}
                type="text"
                required
                value={erfNumber}
                onChange={(e) => setErfNumber(e.target.value)}
                placeholder="e.g. 1428"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={addressInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Street Address *
              </label>
              <input
                id={addressInputId}
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. 18 Wale Street"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={suburbInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Suburb *
              </label>
              <input
                id={suburbInputId}
                type="text"
                required
                value={suburb}
                onChange={(e) => setSuburb(e.target.value)}
                placeholder="e.g. Bo-Kaap"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={saleDateInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Sale / Transfer Date *
              </label>
              <input
                id={saleDateInputId}
                type="date"
                required
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                placeholder="YYYY-MM-DD"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={salePriceInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Sale Price (ZAR) *
              </label>
              <input
                id={salePriceInputId}
                type="number"
                min={10000}
                required
                value={salePriceZar}
                onChange={(e) => setSalePriceZar(e.target.value)}
                placeholder="e.g. 3450000"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={extentInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Land Extent (m²) *
              </label>
              <input
                id={extentInputId}
                type="number"
                min={10}
                required
                value={extentM2}
                onChange={(e) => setExtentM2(e.target.value)}
                placeholder="e.g. 495"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={distanceInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Distance from Subject (m) *
              </label>
              <input
                id={distanceInputId}
                type="number"
                min={0}
                required
                value={distanceMeters}
                onChange={(e) => setDistanceMeters(e.target.value)}
                placeholder="e.g. 240"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={sourceRefInputId} className="block text-xs font-medium text-surface-700 mb-1">
                Source Reference (Title Deed / Lightstone Ref) *
              </label>
              <input
                id={sourceRefInputId}
                type="text"
                required
                value={sourceReference}
                onChange={(e) => setSourceReference(e.target.value)}
                placeholder="e.g. T14892/2025"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="submit" size="sm" variant="primary">
              Add Verified Transfer
            </Button>
          </div>
        </form>
      )}

      {/* Peer Summary Strip */}
      {comparables.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-primary-500/25 bg-primary-500/5 p-3 text-xs sm:grid-cols-4">
          <div>
            <span className="text-surface-600 block">Selected Peers</span>
            <span className="font-bold text-surface-900">
              {peerMetrics.selectedCount} / {MAX_SELECTED_COMPARABLES}
            </span>
          </div>
          <div>
            <span className="text-surface-600 block">Median Adj. R/m²</span>
            <span className="font-mono font-bold text-surface-900">
              {peerMetrics.medianAdjustedRatePerM2Zar !== null
                ? `R ${peerMetrics.medianAdjustedRatePerM2Zar.toLocaleString('en-ZA')}/m²`
                : 'N/A'}
            </span>
          </div>
          <div>
            <span className="text-surface-600 block">Subject GV2025 R/m²</span>
            <span className="font-mono font-bold text-surface-900">
              {peerMetrics.subjectRatePerM2Zar !== null
                ? `R ${peerMetrics.subjectRatePerM2Zar.toLocaleString('en-ZA')}/m²`
                : 'N/A'}
            </span>
          </div>
          <div className="flex flex-col justify-between">
            <span className="text-surface-600 block">Implied Subject Value</span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono font-bold text-primary-700 dark:text-primary-300">
                {peerMetrics.impliedSubjectValueZar !== null
                  ? `R ${peerMetrics.impliedSubjectValueZar.toLocaleString('en-ZA')}`
                  : 'N/A'}
              </span>
              {onApplyImpliedValue && peerMetrics.impliedSubjectValueZar !== null && (
                <button
                  type="button"
                  onClick={() => onApplyImpliedValue(peerMetrics.impliedSubjectValueZar!)}
                  className="rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold text-surface-50 hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[24px]"
                >
                  Apply
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filter Controls */}
      {comparables.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <label htmlFor={maxDistanceId} className="text-surface-600">
              Max Distance (m):
            </label>
            <input
              id={maxDistanceId}
              type="number"
              min={100}
              max={10000}
              step={100}
              value={maxDistanceMeters}
              onChange={(e) => setMaxDistanceMeters(Math.max(100, Number(e.target.value) || 2000))}
              placeholder="2000"
              className="w-24 rounded-lg border border-border-control bg-surface-50 px-2 py-1 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor={maxMonthsId} className="text-surface-600">
              Max Age (months from 2025-07-01):
            </label>
            <input
              id={maxMonthsId}
              type="number"
              min={3}
              max={60}
              value={maxAgeMonths}
              onChange={(e) => setMaxAgeMonths(Math.max(3, Number(e.target.value) || 24))}
              placeholder="24"
              className="w-20 rounded-lg border border-border-control bg-surface-50 px-2 py-1 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <span className="text-surface-500">
            Time-adjustment rate: {annualTrendPct.toFixed(2)}%/yr
          </span>
        </div>
      )}

      {/* Empty State or Table/List */}
      {comparables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-5 text-center space-y-1.5">
          <p className="text-xs font-semibold text-surface-800">
            No Verified Comparable Sales Attached
          </p>
          <p className="text-xs text-surface-600 max-w-md mx-auto">
            CapeWise does not fabricate comparable sales. Upload a Deeds Office or Lightstone transfer CSV export, or add verified transfers manually to substantiate an Overstated Market Value (Section 49(1)(a)) objection.
          </p>
        </div>
      ) : isCompact ? (
        <div className="space-y-1.5">
          {filteredComparables.map((comp) => (
            <div
              key={comp.id}
              className={`rounded-lg border p-2.5 text-xs flex items-center justify-between gap-2 ${
                comp.selected
                  ? 'border-primary-500 bg-primary-500/5'
                  : 'border-border-default bg-muted/40'
              }`}
            >
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <Checkbox
                  id={`comp-compact-${comp.id}`}
                  checked={comp.selected}
                  onCheckedChange={() => handleToggleSelect(comp.id)}
                  aria-label={`Include Erf ${comp.erfNumber} in PDF schedule`}
                />
                <label htmlFor={`comp-compact-${comp.id}`} className="min-w-0 cursor-pointer">
                  <div className="font-semibold text-fg-primary break-words">
                    Erf {comp.erfNumber} · {comp.address}
                  </div>
                  <div className="text-[11px] text-surface-500">
                    {comp.saleDate} · {comp.extentM2} m² · {comp.distanceMeters}m · {comp.sourceReference}
                  </div>
                </label>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono font-semibold text-fg-primary">
                  R {comp.salePriceZar.toLocaleString('en-ZA')}
                </div>
                <div className="text-[11px] font-mono text-primary-600 dark:text-primary-400">
                  Adj: R {(comp.adjustedRatePerM2Zar ?? comp.ratePerM2Zar).toLocaleString('en-ZA')}/m²
                </div>
              </div>
              <button
                type="button"
                aria-label={`Remove comparable Erf ${comp.erfNumber}`}
                onClick={() => handleRemoveComparable(comp.id)}
                className="rounded p-1.5 text-surface-500 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[28px] min-w-[28px]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Table
          aria-labelledby="verified-comparable-sales-heading"
          wrapperClassName="mt-2"
          className="w-full text-left text-xs text-surface-700"
        >
          <thead className="border-b border-surface-200 bg-surface-200/40 text-[11px] uppercase tracking-wider text-surface-600">
            <tr>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Include</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Erf & Address</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Sale Date</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Sale Price</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Raw R/m²</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Adj. R/m²</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Dist.</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Source Ref</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Action</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60">
            {filteredComparables.map((comp) => (
              <tr key={comp.id} className="hover:bg-surface-200/30">
                <td className="px-2 py-2.5">
                  <Checkbox
                    aria-label={`Include Erf ${comp.erfNumber} in PDF schedule`}
                    checked={comp.selected}
                    onCheckedChange={() => handleToggleSelect(comp.id)}
                  />
                </td>
                <td className="px-2 py-2.5 font-medium text-surface-900">
                  {comp.address} (Erf {comp.erfNumber})
                </td>
                <td className="px-2 py-2.5 text-surface-600">{comp.saleDate}</td>
                <td className="px-2 py-2.5 font-semibold text-surface-900">
                  R {comp.salePriceZar.toLocaleString('en-ZA')}
                </td>
                <td className="px-2 py-2.5 font-mono text-surface-600">
                  R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                </td>
                <td className="px-2 py-2.5 font-mono font-semibold text-primary-700 dark:text-primary-300">
                  R {(comp.adjustedRatePerM2Zar ?? comp.ratePerM2Zar).toLocaleString('en-ZA')}/m²
                </td>
                <td className="px-2 py-2.5 text-surface-600">{comp.distanceMeters}m</td>
                <td className="px-2 py-2.5 font-mono text-surface-700">
                  {comp.sourceReference || 'Verified'}
                </td>
                <td className="px-2 py-2.5">
                  <button
                    type="button"
                    aria-label={`Remove Erf ${comp.erfNumber}`}
                    onClick={() => handleRemoveComparable(comp.id)}
                    className="rounded p-1 text-surface-500 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[28px] min-w-[28px]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
};
