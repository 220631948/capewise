/**
 * ============================================================
 * FILE: src/components/valuation/VerifiedComparablesEditor.tsx
 * PURPOSE:
 *   Shared accessible manual comparable sales editor for MPRA
 *   Section 49 valuation objections. Replaces read-only synthetic
 *   comparable tables with user-entered verified arm's-length
 *   comparable sales carrying mandatory Deeds Office or source
 *   references.
 *
 * RESPONSIBILITIES:
 *   - Allow users to add, edit, remove, and select/deselect
 *     verified comparable sales rows (Erf number, street address,
 *     sale date, extent m², sale price ZAR, deed/source reference,
 *     and optional distance in meters)
 *   - Validate every row via validateComparableRow() before saving
 *   - Compute rate per m² automatically from sale price and extent
 *   - Display clear guidance when Overstated Market Value is cited
 *     without at least one verified comparable sale
 *   - Support `standard` (page) and `compact` (drawer) density modes
 *     using CapeWise semantic Tailwind CSS v4 tokens only
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation evidence component consumed by
 *   src/pages/app/ValuationAppealsPage.tsx (`standard`) and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx (`compact`).
 *
 * KEY ELEMENTS:
 *   - VerifiedComparablesEditorProps
 *   - VerifiedComparablesEditor component
 *
 * DEPENDENCIES:
 *   - react (useState, useId)
 *   - lucide-react (Plus, Pencil, Trash2, Check, X, AlertTriangle)
 *   - @/components/ui/Button
 *   - @/lib/comparableEvidenceValidation
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input: comparables[], onChange(), defaultSuburb, subjectRollValuationZar,
 *     requiresMarketEvidence, density
 *   Output: Updated ComparableAppealEvidence[] array with sourceReference
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to enforce manual verified comparable sales entry
 *     with mandatory deed or source references across Section 49 flows.
 * ============================================================
 */

import React, { useState, useId } from 'react';
import { Plus, Pencil, Trash2, Check, X, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  validateComparableRow,
  type ComparableEvidenceFieldErrors,
} from '@/lib/comparableEvidenceValidation';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export interface VerifiedComparablesEditorProps {
  comparables: ComparableAppealEvidence[];
  onChange: (next: ComparableAppealEvidence[]) => void;
  defaultSuburb: string;
  subjectRollValuationZar?: number | null;
  requiresMarketEvidence: boolean;
  density?: 'standard' | 'compact';
}

interface DraftComparableForm {
  erfNumber: string;
  address: string;
  saleDate: string;
  extentM2: string;
  salePriceZar: string;
  sourceReference: string;
  distanceMeters: string;
}

const EMPTY_DRAFT: DraftComparableForm = {
  erfNumber: '',
  address: '',
  saleDate: '',
  extentM2: '',
  salePriceZar: '',
  sourceReference: '',
  distanceMeters: '',
};

const INPUT_BASE =
  'w-full border bg-elevated text-fg-primary placeholder:text-fg-secondary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

export const VerifiedComparablesEditor: React.FC<VerifiedComparablesEditorProps> = ({
  comparables,
  onChange,
  defaultSuburb,
  subjectRollValuationZar,
  requiresMarketEvidence,
  density = 'standard',
}) => {
  const isCompact = density === 'compact';
  const headingId = useId();
  const erfInputId = useId();
  const addressInputId = useId();
  const saleDateInputId = useId();
  const extentInputId = useId();
  const priceInputId = useId();
  const sourceRefInputId = useId();
  const distanceInputId = useId();

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftComparableForm>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<ComparableEvidenceFieldErrors>({});

  const selectedValidCount = comparables.filter(
    (c) => c.selected !== false && validateComparableRow(c).isValid
  ).length;

  const openAddForm = () => {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setErrors({});
    setIsFormOpen(true);
  };

  const openEditForm = (row: ComparableAppealEvidence) => {
    setEditingId(row.id);
    setDraft({
      erfNumber: row.erfNumber,
      address: row.address,
      saleDate: row.saleDate,
      extentM2: String(row.extentM2),
      salePriceZar: String(row.salePriceZar),
      sourceReference: row.sourceReference || '',
      distanceMeters: row.distanceMeters > 0 ? String(row.distanceMeters) : '',
    });
    setErrors({});
    setIsFormOpen(true);
  };

  const cancelForm = () => {
    setIsFormOpen(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setErrors({});
  };

  const handleSaveDraft = () => {
    const extentNum = Number(draft.extentM2);
    const priceNum = Number(draft.salePriceZar);
    const distanceNum = draft.distanceMeters.trim() ? Number(draft.distanceMeters) : 0;

    const validation = validateComparableRow({
      erfNumber: draft.erfNumber,
      address: draft.address,
      saleDate: draft.saleDate,
      extentM2: extentNum,
      salePriceZar: priceNum,
      sourceReference: draft.sourceReference,
    });

    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    const cleanExtent = Math.round(extentNum);
    const cleanPrice = Math.round(priceNum);
    const ratePerM2Zar = Math.round(cleanPrice / Math.max(1, cleanExtent));
    const varianceFromSubjectPercent =
      subjectRollValuationZar && subjectRollValuationZar > 0
        ? Number((((cleanPrice - subjectRollValuationZar) / subjectRollValuationZar) * 100).toFixed(1))
        : 0;

    const record: ComparableAppealEvidence = {
      id: editingId ?? `user-comp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      erfNumber: draft.erfNumber.replace(/^erf\s*/i, '').trim(),
      address: draft.address.trim(),
      suburb: defaultSuburb,
      saleDate: draft.saleDate.trim(),
      salePriceZar: cleanPrice,
      extentM2: cleanExtent,
      ratePerM2Zar,
      distanceMeters: Number.isFinite(distanceNum) && distanceNum >= 0 ? Math.round(distanceNum) : 0,
      varianceFromSubjectPercent,
      sourceReference: draft.sourceReference.trim(),
      selected: true,
    };

    if (editingId) {
      onChange(comparables.map((c) => (c.id === editingId ? record : c)));
    } else {
      onChange([...comparables, record]);
    }
    cancelForm();
  };

  const handleToggleSelect = (id: string) => {
    onChange(
      comparables.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c))
    );
  };

  const handleRemove = (id: string) => {
    onChange(comparables.filter((c) => c.id !== id));
    if (editingId === id) {
      cancelForm();
    }
  };

  const labelClass = isCompact
    ? 'mb-0.5 block text-[10px] font-medium text-fg-secondary'
    : 'mb-1 block text-xs font-medium text-fg-secondary';
  const inputSpacing = isCompact ? 'rounded p-2' : 'rounded-xl px-3 py-2';
  const inputClass = (hasErr?: boolean) =>
    `${INPUT_BASE} ${inputSpacing} ${hasErr ? 'border-state-error' : 'border-border-control'}`;

  return (
    <div
      aria-labelledby={headingId}
      className={
        isCompact
          ? 'space-y-2.5 rounded-xl border border-border-default bg-muted/40 p-3'
          : 'rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm space-y-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            id={headingId}
            className={isCompact ? 'text-xs font-semibold text-fg-primary' : 'text-base font-semibold text-surface-900'}
          >
            Verified Comparable Market Sales Schedule
          </h2>
          <p className={isCompact ? 'mt-0.5 text-[11px] text-fg-secondary' : 'mt-1 text-xs text-surface-600'}>
            Enter arm&apos;s-length comparable sales from Deeds Office transfers, Lightstone, or agent records with a verifiable deed or source reference.
          </p>
        </div>
        {!isFormOpen && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openAddForm}
            className="flex items-center gap-1.5 shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Comparable Sale</span>
          </Button>
        )}
      </div>

      {/* Inline guidance banner when market-value ground requires verified comparables */}
      {requiresMarketEvidence && selectedValidCount === 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-surface-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
          <p>
            At least one verified comparable sale with a Deeds Office or source reference is required to export an Overstated Market Value (Section 49(1)(a)) objection.
          </p>
        </div>
      )}

      {/* Add / Edit Comparable Form */}
      {isFormOpen && (
        <div className="rounded-xl border border-primary-500/30 bg-surface-50 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-900">
              {editingId ? 'Edit Verified Comparable Sale' : 'Add Verified Comparable Sale'}
            </span>
            <button
              type="button"
              onClick={cancelForm}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-lg p-1 text-surface-500 hover:bg-surface-200 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Cancel comparable sale entry"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className={isCompact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
            <div>
              <label htmlFor={erfInputId} className={labelClass}>
                Erf Number <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={erfInputId}
                type="text"
                value={draft.erfNumber}
                onChange={(e) => setDraft((prev) => ({ ...prev, erfNumber: e.target.value }))}
                placeholder="e.g. 1054"
                aria-invalid={Boolean(errors.erfNumber)}
                className={inputClass(Boolean(errors.erfNumber))}
              />
              {errors.erfNumber && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.erfNumber}</p>
              )}
            </div>

            <div>
              <label htmlFor={saleDateInputId} className={labelClass}>
                Sale Date <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={saleDateInputId}
                type="date"
                value={draft.saleDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, saleDate: e.target.value }))}
                aria-invalid={Boolean(errors.saleDate)}
                className={inputClass(Boolean(errors.saleDate))}
              />
              {errors.saleDate && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.saleDate}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor={addressInputId} className={labelClass}>
                Street Address <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={addressInputId}
                type="text"
                value={draft.address}
                onChange={(e) => setDraft((prev) => ({ ...prev, address: e.target.value }))}
                placeholder={`e.g. 14 Oak Avenue, ${defaultSuburb}`}
                aria-invalid={Boolean(errors.address)}
                className={inputClass(Boolean(errors.address))}
              />
              {errors.address && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.address}</p>
              )}
            </div>

            <div>
              <label htmlFor={extentInputId} className={labelClass}>
                Extent (m²) <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={extentInputId}
                type="number"
                min={1}
                step={1}
                value={draft.extentM2}
                onChange={(e) => setDraft((prev) => ({ ...prev, extentM2: e.target.value }))}
                placeholder="e.g. 520"
                aria-invalid={Boolean(errors.extentM2)}
                className={inputClass(Boolean(errors.extentM2))}
              />
              {errors.extentM2 && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.extentM2}</p>
              )}
            </div>

            <div>
              <label htmlFor={priceInputId} className={labelClass}>
                Sale Price (ZAR) <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={priceInputId}
                type="number"
                min={1}
                step={10000}
                value={draft.salePriceZar}
                onChange={(e) => setDraft((prev) => ({ ...prev, salePriceZar: e.target.value }))}
                placeholder="e.g. 3450000"
                aria-invalid={Boolean(errors.salePriceZar)}
                className={inputClass(Boolean(errors.salePriceZar))}
              />
              {errors.salePriceZar && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.salePriceZar}</p>
              )}
            </div>

            <div>
              <label htmlFor={sourceRefInputId} className={labelClass}>
                Deed / Source Reference <span className="text-state-error" aria-hidden="true">*</span>
              </label>
              <input
                id={sourceRefInputId}
                type="text"
                value={draft.sourceReference}
                onChange={(e) => setDraft((prev) => ({ ...prev, sourceReference: e.target.value }))}
                placeholder="e.g. T48210/2025 or Lightstone Ref #8841"
                aria-invalid={Boolean(errors.sourceReference)}
                className={inputClass(Boolean(errors.sourceReference))}
              />
              {errors.sourceReference && (
                <p role="alert" className="mt-1 text-[11px] text-state-error">{errors.sourceReference}</p>
              )}
            </div>

            <div>
              <label htmlFor={distanceInputId} className={labelClass}>
                Distance from Subject (m, optional)
              </label>
              <input
                id={distanceInputId}
                type="number"
                min={0}
                step={10}
                value={draft.distanceMeters}
                onChange={(e) => setDraft((prev) => ({ ...prev, distanceMeters: e.target.value }))}
                placeholder="e.g. 280"
                className={inputClass(false)}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={cancelForm}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleSaveDraft} className="flex items-center gap-1">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{editingId ? 'Save Changes' : 'Add to Schedule'}</span>
            </Button>
          </div>
        </div>
      )}

      {/* List of user-entered comparable rows */}
      {comparables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 bg-surface-50/70 p-4 text-center text-xs text-surface-600">
          No verified comparable sales added yet. Click <span className="font-semibold text-surface-800">Add Comparable Sale</span> to record real Deeds Office or agent-supplied transfers.
        </div>
      ) : (
        <div className="space-y-2">
          {comparables.map((comp) => {
            const rowValid = validateComparableRow(comp).isValid;
            return (
              <div
                key={comp.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs transition-colors ${
                  comp.selected
                    ? 'border-primary-500/40 bg-primary-500/5'
                    : 'border-surface-200 bg-surface-50'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <label className="inline-flex min-h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      checked={comp.selected}
                      onChange={() => handleToggleSelect(comp.id)}
                      aria-label={`Include Erf ${comp.erfNumber} comparable sale in packet`}
                      className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </label>
                  <div className="min-w-0">
                    <div className="font-semibold text-surface-900 truncate">
                      Erf {comp.erfNumber} · {comp.address}
                    </div>
                    <div className="mt-0.5 text-[11px] text-surface-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>Sale: {comp.saleDate}</span>
                      <span>· {comp.extentM2.toLocaleString('en-ZA')} m²</span>
                      {comp.distanceMeters > 0 && <span>· {comp.distanceMeters}m</span>}
                      <span className="font-mono text-primary-700 dark:text-primary-300">
                        Ref: {comp.sourceReference || 'Missing'}
                      </span>
                    </div>
                    {!rowValid && (
                      <p role="alert" className="mt-0.5 text-[11px] text-state-error">
                        Incomplete entry — edit to add required fields and a deed/source reference.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div className="font-mono font-semibold text-surface-900">
                      R {comp.salePriceZar.toLocaleString('en-ZA')}
                    </div>
                    <div className="text-[11px] font-mono text-surface-600">
                      R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(comp)}
                      aria-label={`Edit comparable Erf ${comp.erfNumber}`}
                      className="rounded-lg p-1.5 text-surface-600 hover:bg-surface-200 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[32px] min-w-[32px] flex items-center justify-center"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(comp.id)}
                      aria-label={`Remove comparable Erf ${comp.erfNumber}`}
                      className="rounded-lg p-1.5 text-surface-600 hover:bg-state-error/10 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[32px] min-w-[32px] flex items-center justify-center"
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
    </div>
  );
};
