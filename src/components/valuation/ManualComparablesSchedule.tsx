/**
 * ============================================================
 * FILE: src/components/valuation/ManualComparablesSchedule.tsx
 * PURPOSE:
 *   Shared accessible manual comparable sales entry and schedule
 *   component for MPRA Section 49 valuation objections. Allows
 *   property owners to add, edit, toggle, and remove verified
 *   Deeds Office comparable sales rows with inline validation.
 *
 * RESPONSIBILITIES:
 *   - Render explicit user-supplied provenance notices (never synthetic data)
 *   - Provide add, edit, toggle-selection, and delete controls for comparable rows
 *   - Validate erf string (supporting alphanumeric erven like 1042-RE), address,
 *     YYYY-MM-DD sale date, positive extent (m²), and positive sale price (ZAR)
 *   - Support 'standard' (ValuationAppealsPage) and 'compact' (ValuationAppealStudioDrawer)
 *     layout densities with WCAG 2.2 AA labels and semantic design tokens
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation appeal evidence editor consumed by
 *   src/pages/app/ValuationAppealsPage.tsx and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ManualComparablesScheduleProps
 *   - ManualComparablesSchedule (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react (useState, useId)
 *   - lucide-react (Plus, Pencil, Trash2, Check, X, AlertTriangle)
 *   - @/components/ui/Button
 *   - @/components/ui/Table
 *   - @/lib/comparableSalesValidation (validateComparableSale)
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input:
 *     comparables array, defaultSuburb, requiresComparables boolean, onChange callback
 *   Output:
 *     Updated ComparableAppealEvidence[] array with validated user-supplied entries
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace synthetic comparable sales tables across
 *     both valuation appeal workflows.
 * ============================================================
 */

import React, { useId, useState } from 'react';
import { Plus, Pencil, Trash2, Check, X, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Table, TableHead } from '@/components/ui/Table';
import {
  validateComparableSale,
  type ComparableSaleValidationErrors,
} from '@/lib/comparableSalesValidation';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export interface ManualComparablesScheduleProps {
  comparables: ComparableAppealEvidence[];
  onChange: (next: ComparableAppealEvidence[]) => void;
  defaultSuburb: string;
  requiresComparables: boolean;
  density?: 'standard' | 'compact';
}

interface DraftComparableFormState {
  erfNumber: string;
  address: string;
  saleDate: string;
  extentM2: string;
  salePriceZar: string;
  distanceMeters: string;
}

const EMPTY_DRAFT: DraftComparableFormState = {
  erfNumber: '',
  address: '',
  saleDate: '',
  extentM2: '',
  salePriceZar: '',
  distanceMeters: '',
};

const INPUT_BASE =
  'w-full border bg-elevated text-fg-primary placeholder:text-fg-secondary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

export const ManualComparablesSchedule: React.FC<ManualComparablesScheduleProps> = ({
  comparables,
  onChange,
  defaultSuburb,
  requiresComparables,
  density = 'standard',
}) => {
  const headingId = useId();
  const erfInputId = useId();
  const addressInputId = useId();
  const saleDateInputId = useId();
  const extentInputId = useId();
  const priceInputId = useId();
  const distanceInputId = useId();

  const [draft, setDraft] = useState<DraftComparableFormState>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<ComparableSaleValidationErrors>({});

  const isCompact = density === 'compact';
  const selectedCount = comparables.filter((c) => c.selected).length;

  const inputClass = (hasError: boolean) =>
    `${INPUT_BASE} ${isCompact ? 'rounded px-2 py-1.5' : 'rounded-xl px-3 py-2'} ${
      hasError ? 'border-state-error' : 'border-border-default'
    }`;

  const labelClass = isCompact
    ? 'mb-0.5 block text-[10px] font-medium text-fg-secondary'
    : 'mb-1 block text-xs font-medium text-fg-secondary';

  const handleFieldChange = (field: keyof DraftComparableFormState, value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmitEntry = () => {
    const validation = validateComparableSale(
      {
        id: editingId ?? `manual-comp-${Date.now().toString(36)}-${comparables.length + 1}`,
        erfNumber: draft.erfNumber,
        address: draft.address,
        suburb: defaultSuburb,
        saleDate: draft.saleDate,
        extentM2: draft.extentM2,
        salePriceZar: draft.salePriceZar,
        distanceMeters: draft.distanceMeters || 0,
        selected: true,
      },
      defaultSuburb,
      comparables.length
    );

    if (!validation.isValid || !validation.sanitized) {
      setFormErrors(validation.errors);
      return;
    }

    if (editingId) {
      onChange(
        comparables.map((item) =>
          item.id === editingId
            ? { ...validation.sanitized!, id: editingId, selected: item.selected }
            : item
        )
      );
      setEditingId(null);
    } else {
      onChange([...comparables, validation.sanitized]);
    }

    setDraft(EMPTY_DRAFT);
    setFormErrors({});
  };

  const handleStartEdit = (comp: ComparableAppealEvidence) => {
    setEditingId(comp.id);
    setDraft({
      erfNumber: comp.erfNumber,
      address: comp.address,
      saleDate: comp.saleDate,
      extentM2: String(comp.extentM2),
      salePriceZar: String(comp.salePriceZar),
      distanceMeters: comp.distanceMeters > 0 ? String(comp.distanceMeters) : '',
    });
    setFormErrors({});
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setFormErrors({});
  };

  const handleRemove = (id: string) => {
    onChange(comparables.filter((c) => c.id !== id));
    if (editingId === id) {
      handleCancelEdit();
    }
  };

  const handleToggleSelect = (id: string) => {
    onChange(
      comparables.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c))
    );
  };

  return (
    <div
      className={
        isCompact
          ? 'space-y-3 rounded-xl border border-border-default bg-muted/40 p-3'
          : 'rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm space-y-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            id={headingId}
            className={isCompact ? 'text-xs font-semibold text-fg-primary' : 'text-base font-semibold text-surface-900'}
          >
            User-Supplied Comparable Sales Schedule (Deeds Office Evidence)
          </h2>
          <p className={isCompact ? 'mt-0.5 text-[11px] text-fg-secondary' : 'mt-1 text-xs text-surface-600 dark:text-surface-400'}>
            Enter arm&apos;s length Deeds Office transfers from your conveyancer or Deeds search. CapeWise does not fabricate comparable sales.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary-700 dark:text-primary-300">
          User-Supplied · {selectedCount} selected
        </span>
      </div>

      {requiresComparables && selectedCount === 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            At least one validated comparable sale must be added and selected before exporting an Overstated Market Value MPRA objection PDF.
          </p>
        </div>
      )}

      {/* Manual Entry / Edit Form */}
      <fieldset className="space-y-3 rounded-xl border border-border-default bg-elevated/60 p-3">
        <legend className="px-1 text-xs font-semibold text-fg-primary">
          {editingId ? 'Edit Comparable Sale Entry' : 'Add Verified Comparable Sale'}
        </legend>

        <div className={isCompact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-3 sm:grid-cols-3'}>
          <div>
            <label htmlFor={erfInputId} className={labelClass}>
              Erf Number <span className="text-state-error" aria-hidden="true">*</span>
            </label>
            <input
              id={erfInputId}
              type="text"
              value={draft.erfNumber}
              onChange={(e) => handleFieldChange('erfNumber', e.target.value)}
              placeholder="e.g. 1042-RE"
              aria-invalid={Boolean(formErrors.erfNumber)}
              aria-describedby={formErrors.erfNumber ? `${erfInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.erfNumber))}
            />
            {formErrors.erfNumber && (
              <p id={`${erfInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.erfNumber}
              </p>
            )}
          </div>

          <div className={isCompact ? 'col-span-2' : 'sm:col-span-2'}>
            <label htmlFor={addressInputId} className={labelClass}>
              Street Address & Suburb <span className="text-state-error" aria-hidden="true">*</span>
            </label>
            <input
              id={addressInputId}
              type="text"
              value={draft.address}
              onChange={(e) => handleFieldChange('address', e.target.value)}
              placeholder={`e.g. 14 Oak Avenue, ${defaultSuburb || 'Claremont'}`}
              aria-invalid={Boolean(formErrors.address)}
              aria-describedby={formErrors.address ? `${addressInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.address))}
            />
            {formErrors.address && (
              <p id={`${addressInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.address}
              </p>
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
              onChange={(e) => handleFieldChange('saleDate', e.target.value)}
              aria-invalid={Boolean(formErrors.saleDate)}
              aria-describedby={formErrors.saleDate ? `${saleDateInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.saleDate))}
            />
            {formErrors.saleDate && (
              <p id={`${saleDateInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.saleDate}
              </p>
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
              onChange={(e) => handleFieldChange('extentM2', e.target.value)}
              placeholder="e.g. 680"
              aria-invalid={Boolean(formErrors.extentM2)}
              aria-describedby={formErrors.extentM2 ? `${extentInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.extentM2))}
            />
            {formErrors.extentM2 && (
              <p id={`${extentInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.extentM2}
              </p>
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
              onChange={(e) => handleFieldChange('salePriceZar', e.target.value)}
              placeholder="e.g. 3850000"
              aria-invalid={Boolean(formErrors.salePriceZar)}
              aria-describedby={formErrors.salePriceZar ? `${priceInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.salePriceZar))}
            />
            {formErrors.salePriceZar && (
              <p id={`${priceInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.salePriceZar}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={distanceInputId} className={labelClass}>
              Distance (m, optional)
            </label>
            <input
              id={distanceInputId}
              type="number"
              min={0}
              step={10}
              value={draft.distanceMeters}
              onChange={(e) => handleFieldChange('distanceMeters', e.target.value)}
              placeholder="e.g. 250"
              aria-invalid={Boolean(formErrors.distanceMeters)}
              aria-describedby={formErrors.distanceMeters ? `${distanceInputId}-err` : undefined}
              className={inputClass(Boolean(formErrors.distanceMeters))}
            />
            {formErrors.distanceMeters && (
              <p id={`${distanceInputId}-err`} role="alert" className="mt-1 text-[11px] text-state-error">
                {formErrors.distanceMeters}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleSubmitEntry}
            className="flex items-center gap-1.5"
          >
            {editingId ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Update Comparable</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Comparable Sale</span>
              </>
            )}
          </Button>
          {editingId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCancelEdit}
              className="flex items-center gap-1.5"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </Button>
          )}
        </div>
      </fieldset>

      {/* Entered Comparables List / Table */}
      {comparables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-default bg-muted/30 px-4 py-5 text-center text-xs text-fg-secondary">
          No comparable sales entered yet. Add your verified Deeds Office comparable sales above to include them in Section 7 of the MPRA objection PDF.
        </div>
      ) : isCompact ? (
        <div className="space-y-1.5">
          {comparables.map((comp) => (
            <div
              key={comp.id}
              className={`rounded-lg border p-2.5 text-xs ${
                comp.selected
                  ? 'border-primary-500 bg-primary-500/5'
                  : 'border-border-default bg-elevated/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={comp.selected}
                    onChange={() => handleToggleSelect(comp.id)}
                    aria-label={`Include Erf ${comp.erfNumber} in objection PDF`}
                    className="mt-0.5 h-6 w-6 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <div>
                    <div className="font-semibold text-fg-primary">
                      Erf {comp.erfNumber} · {comp.address}
                    </div>
                    <div className="text-[10px] text-fg-secondary">
                      Sale: {comp.saleDate} · {comp.extentM2} m²
                      {comp.distanceMeters > 0 ? ` · ${comp.distanceMeters}m` : ''} · User-Supplied
                    </div>
                  </div>
                </label>
                <div className="text-right shrink-0">
                  <div className="font-mono font-semibold text-fg-primary">
                    R {comp.salePriceZar.toLocaleString('en-ZA')}
                  </div>
                  <div className="text-[10px] font-mono text-fg-secondary">
                    R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-end gap-2 border-t border-border-default/60 pt-1.5">
                <button
                  type="button"
                  onClick={() => handleStartEdit(comp)}
                  aria-label={`Edit comparable Erf ${comp.erfNumber}`}
                  className="inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-fg-secondary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleRemove(comp.id)}
                  aria-label={`Remove comparable Erf ${comp.erfNumber}`}
                  className="inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-state-error hover:bg-state-error-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Table
          aria-labelledby={headingId}
          wrapperClassName="mt-2"
          className="w-full text-left text-xs text-surface-700"
        >
          <thead className="border-b border-surface-200 bg-surface-200/40 text-[11px] uppercase tracking-wider text-surface-600">
            <tr>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Include</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Erf & Address</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Sale Date</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Extent</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Sale Price</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Rate / m²</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit text-right">Actions</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60">
            {comparables.map((comp) => (
              <tr key={comp.id} className="hover:bg-surface-200/30">
                <td className="px-2 py-2.5">
                  <input
                    type="checkbox"
                    checked={comp.selected}
                    onChange={() => handleToggleSelect(comp.id)}
                    aria-label={`Include Erf ${comp.erfNumber} in objection PDF`}
                    className="h-6 w-6 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </td>
                <td className="px-2 py-2.5 font-medium text-surface-900">
                  <div>{comp.address} (Erf {comp.erfNumber})</div>
                  <span className="inline-block mt-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-fg-secondary">
                    User-Supplied
                  </span>
                </td>
                <td className="px-2 py-2.5 text-surface-600 font-mono">{comp.saleDate}</td>
                <td className="px-2 py-2.5 text-surface-600 font-mono">{comp.extentM2.toLocaleString('en-ZA')} m²</td>
                <td className="px-2 py-2.5 font-semibold text-surface-900 font-mono">
                  R {comp.salePriceZar.toLocaleString('en-ZA')}
                </td>
                <td className="px-2 py-2.5 font-mono text-surface-600 dark:text-surface-400">
                  R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                </td>
                <td className="px-2 py-2.5 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(comp)}
                      aria-label={`Edit comparable Erf ${comp.erfNumber}`}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-surface-700 hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(comp.id)}
                      aria-label={`Remove comparable Erf ${comp.erfNumber}`}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-state-error hover:bg-state-error-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
};
