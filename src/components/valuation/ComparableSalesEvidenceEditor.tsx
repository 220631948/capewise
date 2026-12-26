/**
 * ============================================================
 * FILE: src/components/valuation/ComparableSalesEvidenceEditor.tsx
 * PURPOSE:
 *   Shared verified comparable sales evidence editor consumed by both
 *   the Valuation Appeals console (ValuationAppealsPage) and the map
 *   appeal drawer (ValuationAppealStudioDrawer). Combines real cadastre
 *   neighbor templates from useCadastreComparables with explicit user
 *   entry of verified Deeds Office sale prices, transfer dates, and
 *   source references.
 *
 * RESPONSIBILITIES:
 *   - Discover nearby real cadastre parcels via useCadastreComparables
 *     without fabricating street addresses, sale prices, or transfer dates
 *   - Prefill geometry/identifier fields (erf, real address, suburb,
 *     extent, geodesic distance) when a user selects a nearby parcel
 *   - Support manual entry, editing, removal, and export-selection toggle
 *     of verified comparable sales rows
 *   - Enforce required verified fields (erf number, positive sale price,
 *     valid sale date, positive extent, and evidence source reference)
 *     before saving or selecting a row for MPRA Section 49 export
 *   - Support 'compact' (drawer) and 'standard' (page) density layouts
 *     using CapeWise design tokens and WCAG 2.2 AA label/alert bindings
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation appeal evidence view consumed by
 *   src/pages/app/ValuationAppealsPage.tsx and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ComparableSaleDraft interface
 *   - validateComparableDraft, cadastreCandidateToDraft, isComparableRowExportable
 *   - ComparableSalesEvidenceEditor component
 *
 * DEPENDENCIES:
 *   - react (useId, useState, useMemo)
 *   - lucide-react icons
 *   - @/hooks/useCadastreComparables (useCadastreComparables, CadastreComparable, SubjectParcelInput)
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input:
 *     subjectParcel metadata, current ComparableAppealEvidence[], density
 *   Output:
 *     Updated ComparableAppealEvidence[] via onChange callback
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to replace fabricated comparable sales schedules
 *     with truthful user-entered and cadastre-assisted evidence.
 * ============================================================
 */

import React, { useId, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, MapPin, Check, X } from 'lucide-react';
import {
  useCadastreComparables,
  type CadastreComparable,
  type SubjectParcelInput,
} from '@/hooks/useCadastreComparables';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export type ComparableEditorDensity = 'compact' | 'standard';

export interface ComparableSaleDraft {
  id: string | null;
  erfNumber: string;
  address: string;
  suburb: string;
  saleDate: string;
  extentM2: string;
  salePriceZar: string;
  distanceMeters: string;
  evidenceSource: string;
}

export interface ComparableDraftValidation {
  isValid: boolean;
  errors: Partial<Record<keyof ComparableSaleDraft, string>>;
}

export interface ComparableSalesEvidenceEditorProps {
  subjectParcel: SubjectParcelInput;
  comparables: ComparableAppealEvidence[];
  onChange: (next: ComparableAppealEvidence[]) => void;
  density?: ComparableEditorDensity;
  /** Optional injected cadastre suggestions for deterministic tests. */
  cadastreSuggestionsOverride?: CadastreComparable[];
  /** Enable remote CoCT FeatureServer hydration (default: true). */
  enableRemoteFallback?: boolean;
}

export function createEmptyComparableDraft(defaultSuburb = ''): ComparableSaleDraft {
  return {
    id: null,
    erfNumber: '',
    address: '',
    suburb: defaultSuburb,
    saleDate: '',
    extentM2: '',
    salePriceZar: '',
    distanceMeters: '',
    evidenceSource: '',
  };
}

/**
 * Prefills a comparable draft from a real cadastre neighbor parcel.
 * Never invents street addresses, sale prices, transfer dates, or source notes.
 */
export function cadastreCandidateToDraft(
  candidate: CadastreComparable,
  fallbackSuburb = ''
): ComparableSaleDraft {
  return {
    id: null,
    erfNumber: candidate.erfNumber,
    address: candidate.address ? candidate.address.trim() : '',
    suburb: candidate.suburb?.trim() || fallbackSuburb,
    saleDate: '',
    extentM2:
      typeof candidate.areaSqm === 'number' && candidate.areaSqm > 0
        ? String(Math.round(candidate.areaSqm))
        : '',
    salePriceZar: '',
    distanceMeters:
      typeof candidate.distanceMeter === 'number' && Number.isFinite(candidate.distanceMeter)
        ? String(Math.round(candidate.distanceMeter))
        : '',
    evidenceSource: '',
  };
}

export function validateComparableDraft(draft: ComparableSaleDraft): ComparableDraftValidation {
  const errors: Partial<Record<keyof ComparableSaleDraft, string>> = {};
  const erf = draft.erfNumber.replace(/^erf\s*/i, '').trim();
  const saleDate = draft.saleDate.trim();
  const salePrice = Number(draft.salePriceZar.replace(/[^0-9.]/g, ''));
  const extent = Number(draft.extentM2.replace(/[^0-9.]/g, ''));
  const source = draft.evidenceSource.trim();

  if (!erf) {
    errors.erfNumber = 'Erf number is required.';
  }
  if (!saleDate || !Number.isFinite(Date.parse(saleDate))) {
    errors.saleDate = 'Enter a valid verified transfer date.';
  }
  if (!Number.isFinite(salePrice) || salePrice <= 0) {
    errors.salePriceZar = 'Enter a verified sale price greater than R 0.';
  }
  if (!Number.isFinite(extent) || extent <= 0) {
    errors.extentM2 = 'Enter a valid site extent in m².';
  }
  if (source.length < 3) {
    errors.evidenceSource = 'Provide the evidence source (e.g. Deeds Office transfer ref).';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function isComparableRowExportable(row: ComparableAppealEvidence): boolean {
  const erf = row.erfNumber.replace(/^erf\s*/i, '').trim();
  const saleTime = row.saleDate ? Date.parse(row.saleDate) : Number.NaN;
  const source = (row.evidenceSource ?? '').trim();
  return (
    Boolean(erf) &&
    Number.isFinite(saleTime) &&
    Number.isFinite(row.salePriceZar) &&
    row.salePriceZar > 0 &&
    Number.isFinite(row.extentM2) &&
    row.extentM2 > 0 &&
    source.length >= 3
  );
}

const INPUT_BASE_CLASSES =
  'w-full border bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 placeholder:text-surface-400 dark:placeholder:text-surface-500 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

export const ComparableSalesEvidenceEditor: React.FC<ComparableSalesEvidenceEditorProps> = ({
  subjectParcel,
  comparables,
  onChange,
  density = 'standard',
  cadastreSuggestionsOverride,
  enableRemoteFallback = true,
}) => {
  const isCompact = density === 'compact';
  const defaultSuburb = subjectParcel.suburb || '';

  const [draft, setDraft] = useState<ComparableSaleDraft>(() =>
    createEmptyComparableDraft(defaultSuburb)
  );
  const [showErrors, setShowErrors] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);

  const erfInputId = useId();
  const addressInputId = useId();
  const suburbInputId = useId();
  const extentInputId = useId();
  const salePriceInputId = useId();
  const saleDateInputId = useId();
  const sourceInputId = useId();

  const cadastreHook = useCadastreComparables({
    subject: subjectParcel,
    radiusKm: 1.5,
    zoningMatchOnly: false,
    maxResults: 6,
    disabled: Boolean(cadastreSuggestionsOverride),
    enableRemoteFallback,
  });

  const nearbyCandidates = useMemo(
    () => cadastreSuggestionsOverride ?? cadastreHook.comparables,
    [cadastreSuggestionsOverride, cadastreHook.comparables]
  );

  const validation = useMemo(() => validateComparableDraft(draft), [draft]);

  const controlClasses = (hasError: boolean) =>
    `${INPUT_BASE_CLASSES} ${isCompact ? 'rounded p-1.5' : 'rounded-xl px-2.5 py-2'} ${
      hasError ? 'border-state-error' : 'border-surface-300 dark:border-surface-700'
    }`;

  const labelClasses = isCompact
    ? 'mb-0.5 block text-[10px] font-medium text-surface-600 dark:text-surface-400'
    : 'mb-1 block text-xs font-medium text-surface-700 dark:text-surface-300';

  const handleUseCandidate = (candidate: CadastreComparable) => {
    setDraft(cadastreCandidateToDraft(candidate, defaultSuburb));
    setShowErrors(false);
    setIsFormOpen(true);
  };

  const handleOpenManualForm = () => {
    setDraft(createEmptyComparableDraft(defaultSuburb));
    setShowErrors(false);
    setIsFormOpen(true);
  };

  const handleEditRow = (row: ComparableAppealEvidence) => {
    setDraft({
      id: row.id,
      erfNumber: row.erfNumber,
      address: row.address === 'Address not in cadastre' ? '' : row.address,
      suburb: row.suburb,
      saleDate: row.saleDate,
      extentM2: String(row.extentM2),
      salePriceZar: String(row.salePriceZar),
      distanceMeters: row.distanceMeters > 0 ? String(row.distanceMeters) : '',
      evidenceSource: row.evidenceSource ?? '',
    });
    setShowErrors(false);
    setIsFormOpen(true);
  };

  const handleRemoveRow = (id: string) => {
    onChange(comparables.filter((c) => c.id !== id));
    if (draft.id === id) {
      setDraft(createEmptyComparableDraft(defaultSuburb));
      setIsFormOpen(false);
    }
  };

  const handleToggleRow = (id: string) => {
    onChange(
      comparables.map((c) => {
        if (c.id !== id) return c;
        if (!c.selected && !isComparableRowExportable(c)) {
          return c;
        }
        return { ...c, selected: !c.selected };
      })
    );
  };

  const handleSaveDraft = () => {
    setShowErrors(true);
    if (!validation.isValid) return;

    const cleanErf = draft.erfNumber.replace(/^erf\s*/i, '').trim();
    const salePriceZar = Math.round(Number(draft.salePriceZar.replace(/[^0-9.]/g, '')));
    const extentM2 = Math.round(Number(draft.extentM2.replace(/[^0-9.]/g, '')));
    const parsedDist = Number(draft.distanceMeters.replace(/[^0-9.]/g, ''));
    const distanceMeters = Number.isFinite(parsedDist) && parsedDist > 0 ? Math.round(parsedDist) : 0;
    const ratePerM2Zar = Math.round(salePriceZar / Math.max(1, extentM2));
    const subjectVal = subjectParcel.municipalValuationZar ?? null;
    const varianceFromSubjectPercent =
      subjectVal && subjectVal > 0
        ? Number((((salePriceZar - subjectVal) / subjectVal) * 100).toFixed(1))
        : 0;

    const nextRow: ComparableAppealEvidence = {
      id: draft.id ?? `verified-comp-${cleanErf}-${Date.now().toString(36)}`,
      erfNumber: cleanErf,
      address: draft.address.trim() || 'Address not in cadastre',
      suburb: draft.suburb.trim() || defaultSuburb || 'Cape Town',
      saleDate: draft.saleDate.trim(),
      salePriceZar,
      extentM2,
      ratePerM2Zar,
      distanceMeters,
      varianceFromSubjectPercent,
      evidenceSource: draft.evidenceSource.trim(),
      selected: true,
    };

    if (draft.id) {
      onChange(comparables.map((c) => (c.id === draft.id ? nextRow : c)));
    } else {
      onChange([...comparables, nextRow]);
    }

    setDraft(createEmptyComparableDraft(defaultSuburb));
    setShowErrors(false);
    setIsFormOpen(false);
  };

  const selectedCount = comparables.filter((c) => c.selected).length;

  return (
    <div
      className={
        isCompact
          ? 'space-y-3'
          : 'rounded-2xl border border-surface-200 dark:border-surface-700 bg-surface-100/60 dark:bg-surface-800/30 p-5 shadow-sm space-y-4'
      }
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            className={
              isCompact
                ? 'text-xs font-semibold text-surface-900 dark:text-surface-100'
                : 'text-base font-semibold text-surface-900 dark:text-surface-100'
            }
          >
            Verified Comparable Sales Evidence
          </h2>
          <p className="mt-0.5 text-xs text-surface-600 dark:text-surface-400">
            Attach verified Deeds Office transfers or prefill nearby cadastre parcels and enter
            confirmed sale prices, dates, and source references.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenManualForm}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary-500/40 bg-primary-500/10 px-2.5 py-1.5 text-xs font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add Verified Sale</span>
        </button>
      </div>

      {/* Attached Comparable Sales Rows */}
      {comparables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 dark:border-surface-700 bg-surface-50/70 dark:bg-surface-900/40 p-3.5 text-xs text-surface-600 dark:text-surface-400">
          <p className="font-medium text-surface-800 dark:text-surface-200">
            No verified comparable sales attached yet.
          </p>
          <p className="mt-1">
            Select a nearby cadastre parcel below to prefill its erf number and extent, or click{' '}
            <span className="font-semibold">Add Verified Sale</span> to enter a registered transfer
            manually. You may also export without comparables (the PDF will note that no sales
            schedule is attached).
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-surface-600 dark:text-surface-400">
            {selectedCount} of {comparables.length} comparable{comparables.length === 1 ? '' : 's'}{' '}
            selected for MPRA PDF schedule
          </div>
          {comparables.map((row) => {
            const exportable = isComparableRowExportable(row);
            return (
              <div
                key={row.id}
                className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border p-2.5 text-xs transition-colors ${
                  row.selected
                    ? 'border-primary-500/50 bg-primary-500/5 dark:border-primary-500/40 dark:bg-primary-500/10'
                    : 'border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900/50'
                }`}
              >
                <label className="flex flex-1 min-w-[200px] items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    disabled={!exportable && !row.selected}
                    onChange={() => handleToggleRow(row.id)}
                    aria-label={`Include Erf ${row.erfNumber} in objection packet`}
                    className="mt-0.5 h-6 w-6 shrink-0 rounded border-surface-300 accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <div className="space-y-0.5">
                    <div className="font-semibold text-surface-900 dark:text-surface-100">
                      Erf {row.erfNumber} · {row.address}
                    </div>
                    <div className="text-[11px] text-surface-600 dark:text-surface-400">
                      {row.suburb} · Transfer: {row.saleDate} · {row.extentM2.toLocaleString('en-ZA')}{' '}
                      m²
                      {row.distanceMeters > 0 ? ` · ${row.distanceMeters}m away` : ''}
                    </div>
                    {row.evidenceSource && (
                      <div className="inline-block rounded bg-surface-200/80 dark:bg-surface-800 px-1.5 py-0.5 text-[10px] font-mono text-surface-700 dark:text-surface-300">
                        Source: {row.evidenceSource}
                      </div>
                    )}
                  </div>
                </label>

                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <div className="font-mono font-semibold text-surface-900 dark:text-surface-100">
                      R {row.salePriceZar.toLocaleString('en-ZA')}
                    </div>
                    <div className="font-mono text-[10px] text-surface-600 dark:text-surface-400">
                      R {row.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleEditRow(row)}
                      aria-label={`Edit comparable Erf ${row.erfNumber}`}
                      className="rounded-lg p-1.5 text-surface-600 dark:text-surface-400 hover:bg-surface-200 dark:hover:bg-surface-700 hover:text-surface-900 dark:hover:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(row.id)}
                      aria-label={`Remove comparable Erf ${row.erfNumber}`}
                      className="rounded-lg p-1.5 text-surface-600 dark:text-surface-400 hover:bg-state-error/15 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Add / Edit Form */}
      {isFormOpen && (
        <div className="rounded-xl border border-primary-500/40 bg-surface-50 dark:bg-surface-900/70 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-900 dark:text-surface-100">
              {draft.id ? `Edit Comparable Sale (Erf ${draft.erfNumber})` : 'Add Verified Comparable Sale'}
            </span>
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setShowErrors(false);
              }}
              aria-label="Close comparable sale form"
              className="rounded p-1 text-surface-500 hover:bg-surface-200 dark:hover:bg-surface-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className={isCompact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-3 sm:grid-cols-3'}>
            <div>
              <label htmlFor={erfInputId} className={labelClasses}>
                Erf Number <span className="text-state-error">*</span>
              </label>
              <input
                id={erfInputId}
                type="text"
                value={draft.erfNumber}
                onChange={(e) => setDraft((prev) => ({ ...prev, erfNumber: e.target.value }))}
                placeholder="e.g. 1034"
                aria-invalid={showErrors && Boolean(validation.errors.erfNumber)}
                className={controlClasses(showErrors && Boolean(validation.errors.erfNumber))}
              />
              {showErrors && validation.errors.erfNumber && (
                <p role="alert" className="mt-0.5 text-[10px] text-state-error">
                  {validation.errors.erfNumber}
                </p>
              )}
            </div>

            <div>
              <label htmlFor={extentInputId} className={labelClasses}>
                Extent (m²) <span className="text-state-error">*</span>
              </label>
              <input
                id={extentInputId}
                type="number"
                min={1}
                value={draft.extentM2}
                onChange={(e) => setDraft((prev) => ({ ...prev, extentM2: e.target.value }))}
                placeholder="e.g. 520"
                aria-invalid={showErrors && Boolean(validation.errors.extentM2)}
                className={controlClasses(showErrors && Boolean(validation.errors.extentM2))}
              />
              {showErrors && validation.errors.extentM2 && (
                <p role="alert" className="mt-0.5 text-[10px] text-state-error">
                  {validation.errors.extentM2}
                </p>
              )}
            </div>

            <div>
              <label htmlFor={suburbInputId} className={labelClasses}>
                Suburb
              </label>
              <input
                id={suburbInputId}
                type="text"
                value={draft.suburb}
                onChange={(e) => setDraft((prev) => ({ ...prev, suburb: e.target.value }))}
                placeholder={defaultSuburb || 'e.g. Claremont'}
                className={controlClasses(false)}
              />
            </div>

            <div className={isCompact ? 'col-span-2' : 'sm:col-span-3'}>
              <label htmlFor={addressInputId} className={labelClasses}>
                Street Address (if listed in Deeds / Cadastre)
              </label>
              <input
                id={addressInputId}
                type="text"
                value={draft.address}
                onChange={(e) => setDraft((prev) => ({ ...prev, address: e.target.value }))}
                placeholder="Leave blank if street address is not listed"
                className={controlClasses(false)}
              />
            </div>

            <div>
              <label htmlFor={salePriceInputId} className={labelClasses}>
                Verified Sale Price (ZAR) <span className="text-state-error">*</span>
              </label>
              <input
                id={salePriceInputId}
                type="number"
                min={10000}
                step={10000}
                value={draft.salePriceZar}
                onChange={(e) => setDraft((prev) => ({ ...prev, salePriceZar: e.target.value }))}
                placeholder="e.g. 2450000"
                aria-invalid={showErrors && Boolean(validation.errors.salePriceZar)}
                className={controlClasses(showErrors && Boolean(validation.errors.salePriceZar))}
              />
              {showErrors && validation.errors.salePriceZar && (
                <p role="alert" className="mt-0.5 text-[10px] text-state-error">
                  {validation.errors.salePriceZar}
                </p>
              )}
            </div>

            <div>
              <label htmlFor={saleDateInputId} className={labelClasses}>
                Transfer Date <span className="text-state-error">*</span>
              </label>
              <input
                id={saleDateInputId}
                type="date"
                value={draft.saleDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, saleDate: e.target.value }))}
                aria-invalid={showErrors && Boolean(validation.errors.saleDate)}
                className={controlClasses(showErrors && Boolean(validation.errors.saleDate))}
              />
              {showErrors && validation.errors.saleDate && (
                <p role="alert" className="mt-0.5 text-[10px] text-state-error">
                  {validation.errors.saleDate}
                </p>
              )}
            </div>

            <div className={isCompact ? 'col-span-2' : ''}>
              <label htmlFor={sourceInputId} className={labelClasses}>
                Evidence Source Reference <span className="text-state-error">*</span>
              </label>
              <input
                id={sourceInputId}
                type="text"
                value={draft.evidenceSource}
                onChange={(e) => setDraft((prev) => ({ ...prev, evidenceSource: e.target.value }))}
                placeholder="e.g. Deeds Office Transfer T12345/2025"
                aria-invalid={showErrors && Boolean(validation.errors.evidenceSource)}
                className={controlClasses(showErrors && Boolean(validation.errors.evidenceSource))}
              />
              {showErrors && validation.errors.evidenceSource && (
                <p role="alert" className="mt-0.5 text-[10px] text-state-error">
                  {validation.errors.evidenceSource}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setShowErrors(false);
              }}
              className="rounded-lg border border-surface-300 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-3 py-1.5 text-xs font-medium text-surface-700 dark:text-surface-300 hover:bg-surface-200 dark:hover:bg-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-surface-50 hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{draft.id ? 'Update Comparable' : 'Save Comparable'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Nearby Cadastre Parcel Suggestions (Geometry Templates) */}
      <div className="space-y-2 border-t border-surface-200 dark:border-surface-700 pt-3">
        <div className="flex items-center justify-between text-[11px] text-surface-600 dark:text-surface-400">
          <span className="flex items-center gap-1 font-semibold text-surface-800 dark:text-surface-200">
            <MapPin className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Nearby Cadastre Parcel Templates
          </span>
          <span>
            {cadastreHook.isLoadingOffline || cadastreHook.isHydratingRemote
              ? 'Loading nearby cadastre...'
              : `${nearbyCandidates.length} nearby parcel${nearbyCandidates.length === 1 ? '' : 's'}`}
          </span>
        </div>

        {nearbyCandidates.length === 0 ? (
          <p className="text-[11px] text-surface-500 dark:text-surface-400">
            No nearby cadastre templates loaded for this parcel. Use &ldquo;Add Verified Sale&rdquo;
            above to enter Deeds Office comparables directly.
          </p>
        ) : (
          <div className={isCompact ? 'space-y-1.5' : 'grid grid-cols-1 gap-2 sm:grid-cols-2'}>
            {nearbyCandidates.slice(0, isCompact ? 4 : 6).map((candidate) => (
              <div
                key={candidate.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900/50 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-surface-900 dark:text-surface-100">
                    Erf {candidate.erfNumber}
                    {candidate.address ? ` · ${candidate.address}` : ''}
                  </div>
                  <div className="truncate text-[10px] text-surface-600 dark:text-surface-400">
                    {candidate.suburb || 'Suburb not listed'}
                    {candidate.areaSqm ? ` · ${Math.round(candidate.areaSqm)} m²` : ''}
                    {` · ${Math.round(candidate.distanceMeter)}m`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleUseCandidate(candidate)}
                  className="shrink-0 rounded-md border border-primary-500/40 bg-primary-500/10 px-2 py-1 text-[11px] font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Use Template
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
