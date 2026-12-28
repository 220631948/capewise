/**
 * ============================================================
 * FILE: src/components/valuation/ComparableEvidenceManager.tsx
 * PURPOSE:
 *   Shared verified comparable sales evidence management workflow for
 *   MPRA Section 49 objections, consumed by ValuationAppealsPage and
 *   ValuationAppealStudioDrawer.
 *
 * RESPONSIBILITIES:
 *   - Display verified comparable sales with explicit provenance badges
 *     distinguishing automated Deeds Office records from user-attested entries
 *   - Surface statutory compliance flags for sales outside 1,000m radius or
 *     365 days from the GV2025 base date (2025-07-01)
 *   - Provide an accessible form to add, toggle, and remove user-attested
 *     comparable sales when automated Deeds records are unavailable
 *   - Render an explicit fail-closed empty state when no comparables exist
 *
 * ARCHITECTURE ROLE:
 *   Reusable domain UI component shared between /app/appeals and the map
 *   ValuationAppealStudioDrawer.
 *
 * KEY ELEMENTS:
 *   - ComparableEvidenceManager (exported React.FC)
 *   - ComparableEvidenceManagerProps
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Button, @/components/ui/Table
 *   - @/services/coctValuationRollService (evaluateComparableStatutoryCompliance, GV2025_BASE_DATE)
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input: comparables array, subject valuation/suburb, callbacks onAdd/onToggle/onRemove
 *   Output: Updated verified ComparableAppealEvidence entries with provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace fabricated comparable sales schedules
 *     with a fail-closed, user-attested and Deeds-Office-badged evidence flow.
 *
 * AI AGENT NOTES:
 *   - Never fabricate or auto-populate synthetic comparable sales.
 *   - Keep checkboxes >= 24px (h-6 w-6) to satisfy no-undersized-custom-controls.
 * ============================================================
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, Plus, Trash2, ShieldCheck, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Table, TableHead } from '@/components/ui/Table';
import {
  evaluateComparableStatutoryCompliance,
  GV2025_BASE_DATE,
} from '@/services/coctValuationRollService';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export interface ComparableEvidenceManagerProps {
  comparables: ComparableAppealEvidence[];
  subjectSuburb: string;
  subjectValuationZar: number;
  requiresComparables: boolean;
  compact?: boolean;
  onAddComparable: (entry: ComparableAppealEvidence) => void;
  onToggleComparable: (id: string) => void;
  onRemoveComparable: (id: string) => void;
}

export const ComparableEvidenceManager: React.FC<ComparableEvidenceManagerProps> = ({
  comparables,
  subjectSuburb,
  subjectValuationZar,
  requiresComparables,
  compact = false,
  onAddComparable,
  onToggleComparable,
  onRemoveComparable,
}) => {
  const headingId = useId();
  const erfInputId = useId();
  const addressInputId = useId();
  const saleDateInputId = useId();
  const salePriceInputId = useId();
  const extentInputId = useId();
  const distanceInputId = useId();
  const deedRefInputId = useId();

  const [isAdding, setIsAdding] = useState(false);
  const [erfNumber, setErfNumber] = useState('');
  const [address, setAddress] = useState('');
  const [saleDate, setSaleDate] = useState('2025-04-15');
  const [salePrice, setSalePrice] = useState('');
  const [extentM2, setExtentM2] = useState('');
  const [distanceMeters, setDistanceMeters] = useState('');
  const [deedReference, setDeedReference] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const selectedCount = comparables.filter((c) => c.selected).length;

  const handleSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanErf = erfNumber.trim().replace(/^erf\s*/i, '');
    const cleanAddress = address.trim();
    const parsedPrice = Number(salePrice);
    const parsedExtent = Number(extentM2);
    const parsedDistance = Number(distanceMeters);

    if (!cleanErf) {
      setFormError('Enter the comparable parcel Erf number (e.g. 1042-RE).');
      return;
    }
    if (!cleanAddress) {
      setFormError('Enter the street address of the comparable sale.');
      return;
    }
    if (!saleDate || Number.isNaN(Date.parse(saleDate))) {
      setFormError('Enter a valid sale registration date (YYYY-MM-DD).');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 10000) {
      setFormError('Enter a valid arm’s length sale price in ZAR.');
      return;
    }
    if (!Number.isFinite(parsedExtent) || parsedExtent <= 0) {
      setFormError('Enter a positive parcel extent in m².');
      return;
    }
    if (!Number.isFinite(parsedDistance) || parsedDistance < 0) {
      setFormError('Enter a valid distance in meters from the subject property.');
      return;
    }

    const ratePerM2Zar = Math.round(parsedPrice / parsedExtent);
    const varianceFromSubjectPercent =
      subjectValuationZar > 0
        ? Number((((parsedPrice - subjectValuationZar) / subjectValuationZar) * 100).toFixed(1))
        : 0;

    const newEntry: ComparableAppealEvidence = {
      id: `user-comp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      erfNumber: cleanErf,
      address: cleanAddress,
      suburb: subjectSuburb,
      saleDate,
      salePriceZar: Math.round(parsedPrice),
      extentM2: Math.round(parsedExtent),
      ratePerM2Zar,
      distanceMeters: Math.round(parsedDistance),
      varianceFromSubjectPercent,
      selected: true,
      source: 'USER_ATTESTED',
      ...(deedReference.trim() ? { deedReference: deedReference.trim() } : {}),
    };

    onAddComparable(newEntry);
    setErfNumber('');
    setAddress('');
    setSalePrice('');
    setExtentM2('');
    setDistanceMeters('');
    setDeedReference('');
    setFormError(null);
    setIsAdding(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={headingId} className={compact ? 'text-xs font-semibold text-fg-primary' : 'text-base font-semibold text-surface-900'}>
            Comparable Market Sales Evidence Schedule
          </h2>
          <p className="mt-0.5 text-xs text-surface-600 dark:text-surface-400">
            Attach verified Deeds Office transfers or user-attested arm&apos;s length sales (statutory benchmark: ≤1,000m &amp; ≤365 days from {GV2025_BASE_DATE}).
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setIsAdding((prev) => !prev);
            setFormError(null);
          }}
          className="flex items-center gap-1.5"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isAdding ? 'Cancel' : 'Add Verified Sale'}</span>
        </Button>
      </div>

      {isAdding && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-primary-500/30 bg-surface-50 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-900">
              Add User-Attested Comparable Sale
            </span>
            <span className="rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 text-[10px] font-semibold text-primary-700 dark:text-primary-300">
              User-Attested
            </span>
          </div>

          {formError && (
            <p role="alert" className="text-xs text-state-error font-medium">
              {formError}
            </p>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor={erfInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Erf Number *
              </label>
              <input
                id={erfInputId}
                type="text"
                value={erfNumber}
                onChange={(e) => setErfNumber(e.target.value)}
                placeholder="e.g. 1042-RE"
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={addressInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Street Address *
              </label>
              <input
                id={addressInputId}
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={`e.g. 14 Main Road, ${subjectSuburb}`}
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={saleDateInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Sale Date *
              </label>
              <input
                id={saleDateInputId}
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={salePriceInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Sale Price (ZAR) *
              </label>
              <input
                id={salePriceInputId}
                type="number"
                min={10000}
                step={10000}
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                placeholder="e.g. 3850000"
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={extentInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Extent (m²) *
              </label>
              <input
                id={extentInputId}
                type="number"
                min={1}
                value={extentM2}
                onChange={(e) => setExtentM2(e.target.value)}
                placeholder="e.g. 680"
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={distanceInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
                Distance from Subject (m) *
              </label>
              <input
                id={distanceInputId}
                type="number"
                min={0}
                value={distanceMeters}
                onChange={(e) => setDistanceMeters(e.target.value)}
                placeholder="e.g. 320"
                className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div>
            <label htmlFor={deedRefInputId} className="block text-[11px] font-medium text-surface-700 mb-1">
              Title Deed / Transfer Reference (Optional)
            </label>
            <input
              id={deedRefInputId}
              type="text"
              value={deedReference}
              onChange={(e) => setDeedReference(e.target.value)}
              placeholder="e.g. T12345/2025"
              className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save Comparable Sale
            </Button>
          </div>
        </form>
      )}

      {comparables.length === 0 ? (
        <div
          role="status"
          className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-3.5 text-xs text-surface-700 space-y-1.5"
        >
          <div className="flex items-center gap-2 font-semibold text-state-warning">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>No Verified Comparable Sales Loaded</span>
          </div>
          <p className="leading-relaxed">
            Automated Deeds Office transfers are not provisioned for this parcel. CapeWise does not fabricate comparable sales above a sworn Section 50 declaration.
            {requiresComparables
              ? ' Add at least one verified arm’s length comparable sale above before exporting an Overstated Market Value (Section 49(1)(a)) objection PDF.'
              : ' You may optionally add verified comparable sales to strengthen your objection.'}
          </p>
        </div>
      ) : compact ? (
        <div className="space-y-2">
          {comparables.map((comp) => {
            const compliance = evaluateComparableStatutoryCompliance(comp);
            const isUserAttested = comp.source === 'USER_ATTESTED';
            return (
              <div
                key={comp.id}
                className={`p-2.5 rounded-lg border text-xs flex items-start justify-between gap-2 ${
                  comp.selected
                    ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                    : 'border-border-default bg-muted/40'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    aria-label={`Include Erf ${comp.erfNumber} comparable sale`}
                    checked={comp.selected}
                    onChange={() => onToggleComparable(comp.id)}
                    className="mt-0.5 h-6 w-6 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-fg-primary flex flex-wrap items-center gap-1.5">
                      <span>Erf {comp.erfNumber} · {comp.address}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          isUserAttested
                            ? 'bg-primary-500/10 text-primary-700 dark:text-primary-300'
                            : 'bg-state-success-bg text-state-success'
                        }`}
                      >
                        {isUserAttested ? (
                          <UserCheck className="h-2.5 w-2.5" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                        )}
                        {isUserAttested ? 'User-Attested' : 'Deeds Office'}
                      </span>
                    </div>
                    <div className="text-[10px] text-surface-500 mt-0.5">
                      Sale: {comp.saleDate} · {comp.extentM2} m² · {comp.distanceMeters}m away
                      {comp.deedReference ? ` · Ref: ${comp.deedReference}` : ''}
                    </div>
                    {!compliance.isCompliant && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {compliance.flags.map((flag) => (
                          <span
                            key={flag}
                            className="inline-flex items-center gap-1 rounded bg-state-warning-bg px-1.5 py-0.5 text-[10px] font-semibold text-state-warning"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                            {flag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-start gap-2 shrink-0">
                  <div className="text-right">
                    <div className="font-mono font-semibold text-fg-primary">
                      R {comp.salePriceZar.toLocaleString('en-ZA')}
                    </div>
                    <div className="text-[10px] text-surface-500 font-mono">
                      R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                    </div>
                  </div>
                  {isUserAttested && (
                    <button
                      type="button"
                      onClick={() => onRemoveComparable(comp.id)}
                      aria-label={`Remove Erf ${comp.erfNumber} comparable sale`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-surface-500 hover:bg-state-error-bg hover:text-state-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Table
          aria-labelledby={headingId}
          wrapperClassName="mt-2"
          className="w-full text-left text-xs text-surface-700"
        >
          <thead className="border-b border-surface-200 bg-surface-200/40 text-[11px] uppercase tracking-wider text-surface-600">
            <tr>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Use</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Erf &amp; Address</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Source</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Date</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Sale Price</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Rate / m²</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Distance</TableHead>
              <TableHead className="h-auto px-2 py-2.5 font-bold text-inherit">Action</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60">
            {comparables.map((comp) => {
              const compliance = evaluateComparableStatutoryCompliance(comp);
              const isUserAttested = comp.source === 'USER_ATTESTED';
              return (
                <tr key={comp.id} className="hover:bg-surface-200/30">
                  <td className="px-2 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Include Erf ${comp.erfNumber} comparable sale`}
                      checked={comp.selected}
                      onChange={() => onToggleComparable(comp.id)}
                      className="h-6 w-6 rounded border-border-control accent-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </td>
                  <td className="px-2 py-2.5 font-medium text-surface-900">
                    <div>
                      {comp.address} (Erf {comp.erfNumber})
                    </div>
                    {comp.deedReference && (
                      <div className="text-[10px] font-mono text-surface-500">Ref: {comp.deedReference}</div>
                    )}
                    {!compliance.isCompliant && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {compliance.flags.map((flag) => (
                          <span
                            key={flag}
                            className="inline-flex items-center gap-1 rounded bg-state-warning-bg px-1.5 py-0.5 text-[10px] font-semibold text-state-warning"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                            {flag}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isUserAttested
                          ? 'bg-primary-500/10 text-primary-700 dark:text-primary-300'
                          : 'bg-state-success-bg text-state-success'
                      }`}
                    >
                      {isUserAttested ? 'User-Attested' : 'Deeds Office'}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-surface-600">{comp.saleDate}</td>
                  <td className="px-2 py-2.5 font-semibold text-surface-900">
                    R {comp.salePriceZar.toLocaleString('en-ZA')}
                  </td>
                  <td className="px-2 py-2.5 font-mono text-surface-600 dark:text-surface-400">
                    R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                  </td>
                  <td className="px-2 py-2.5 text-surface-600">{comp.distanceMeters}m</td>
                  <td className="px-2 py-2.5">
                    {isUserAttested ? (
                      <button
                        type="button"
                        onClick={() => onRemoveComparable(comp.id)}
                        aria-label={`Remove Erf ${comp.erfNumber} comparable sale`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-surface-500 hover:bg-state-error-bg hover:text-state-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : (
                      <span className="text-[10px] text-surface-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {requiresComparables && selectedCount === 0 && comparables.length > 0 && (
        <p role="alert" className="text-xs font-medium text-state-error">
          Select at least one verified comparable sale to substantiate the Overstated Market Value ground.
        </p>
      )}
    </div>
  );
};
