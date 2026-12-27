/**
 * ============================================================
 * FILE: src/components/valuation/ComparableEvidenceManager.tsx
 * PURPOSE:
 *   Shared comparable sales evidence schedule and Deeds Office lookup
 *   panel for both ValuationAppealsPage and ValuationAppealStudioDrawer.
 *
 * RESPONSIBILITIES:
 *   - Trigger authenticated Deeds Office & municipal roll evidence lookup
 *   - Display provider status, cache/quota telemetry, and provenance badges
 *   - Allow toggling verified provider comparable sales on/off for MPRA PDFs
 *   - Allow adding and removing manually declared comparable sales with
 *     deed/transfer references when provider coverage is partial or unavailable
 *   - Adhere strictly to CapeWise design tokens (surface-50..900, primary-*, state-*)
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI component mounted in ValuationAppealsPage.tsx and
 *   ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ComparableEvidenceManager component
 *   - ProvenanceTierBadge helper
 *   - Inline manual comparable sale entry form
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Button
 *   - @/types/valuationAppeal
 *   - @/types/confidence
 *
 * DATA FLOW:
 *   Input: comparables[], lookupResult, isLookingUp, lookupError, subjectSuburb, subjectRollValueZar
 *   Output: callbacks onTriggerLookup, onToggleComparable, onAddManualComparable, onRemoveComparable
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Deeds Office & Lightstone valuation feed integration.
 *
 * AI AGENT NOTES:
 *   - Never use raw hex colors, slate-*, zinc-*, indigo-*, white, or black classes.
 *   - Never fabricate fallback comparable rows; render explicit empty state with manual entry option.
 * ============================================================
 */

import React, { useId, useState } from 'react';
import {
  Database,
  Plus,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Trash2,
  FileText,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { DataConfidenceTier } from '@/types/confidence';
import type {
  ComparableAppealEvidence,
  ValuationEvidenceLookupResponse,
} from '@/types/valuationAppeal';

interface ComparableEvidenceManagerProps {
  comparables: ComparableAppealEvidence[];
  subjectSuburb: string;
  subjectRollValueZar: number;
  lookupResult: ValuationEvidenceLookupResponse | null;
  isLookingUp: boolean;
  lookupError: string | null;
  onTriggerLookup: () => void;
  onToggleComparable: (id: string) => void;
  onAddManualComparable: (comp: ComparableAppealEvidence) => void;
  onRemoveComparable: (id: string) => void;
  density?: 'standard' | 'compact';
}

export const ComparableEvidenceManager: React.FC<ComparableEvidenceManagerProps> = ({
  comparables,
  subjectSuburb,
  subjectRollValueZar,
  lookupResult,
  isLookingUp,
  lookupError,
  onTriggerLookup,
  onToggleComparable,
  onAddManualComparable,
  onRemoveComparable,
  density = 'standard',
}) => {
  const formIdPrefix = useId();
  const [showManualForm, setShowManualForm] = useState(false);
  const [erfNumber, setErfNumber] = useState('');
  const [address, setAddress] = useState('');
  const [saleDate, setSaleDate] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [extentM2, setExtentM2] = useState('');
  const [distanceMeters, setDistanceMeters] = useState('250');
  const [transferReference, setTransferReference] = useState('');
  const [sourceNote, setSourceNote] = useState('Title Deed Extract');
  const [formError, setFormError] = useState<string | null>(null);

  const isCompact = density === 'compact';

  const handleManualSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const cleanErf = erfNumber.replace(/^erf\s*/i, '').trim();
    const cleanAddress = address.trim();
    const cleanDate = saleDate.trim();
    const cleanRef = transferReference.trim();
    const parsedPrice = Number(salePrice.replace(/[^0-9.]/g, ''));
    const parsedExtent = Number(extentM2.replace(/[^0-9.]/g, ''));
    const parsedDist = Number(distanceMeters.replace(/[^0-9.]/g, '')) || 0;

    if (!cleanErf || !cleanAddress) {
      setFormError('Erf number and street address are required.');
      return;
    }
    if (!cleanDate || !Number.isFinite(Date.parse(cleanDate))) {
      setFormError('Enter a valid registration or sale date (YYYY-MM-DD).');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setFormError('Enter a valid sale price in ZAR.');
      return;
    }
    if (!Number.isFinite(parsedExtent) || parsedExtent <= 0) {
      setFormError('Enter a valid site extent in m².');
      return;
    }
    if (!cleanRef) {
      setFormError('Enter the Deeds Office transfer reference or title deed number (e.g. T12345/2025).');
      return;
    }

    const nowIso = new Date().toISOString();
    const providerLabel = sourceNote.trim() || 'Manual User Entry';
    const ratePerM2Zar = Math.round(parsedPrice / parsedExtent);
    const varianceFromSubjectPercent =
      subjectRollValueZar > 0
        ? Number((((parsedPrice - subjectRollValueZar) / subjectRollValueZar) * 100).toFixed(1))
        : 0;

    const newComp: ComparableAppealEvidence = {
      id: `manual-${cleanErf}-${Date.now().toString(36)}`,
      erfNumber: cleanErf,
      address: cleanAddress,
      suburb: subjectSuburb,
      saleDate: cleanDate,
      salePriceZar: Math.round(parsedPrice),
      extentM2: Math.round(parsedExtent),
      ratePerM2Zar,
      distanceMeters: Math.max(0, Math.round(parsedDist)),
      varianceFromSubjectPercent,
      selected: true,
      transferReference: cleanRef,
      deedNumber: cleanRef,
      providerName: providerLabel,
      retrievedAt: nowIso,
      sourceType: 'manual_user_entry',
      provenanceTier: DataConfidenceTier.ESTIMATED,
      provenance: {
        tier: DataConfidenceTier.ESTIMATED,
        sourceType: 'manual_user_entry',
        providerName: providerLabel,
        transferReference: cleanRef,
        deedNumber: cleanRef,
        retrievedAt: nowIso,
      },
    };

    onAddManualComparable(newComp);
    setErfNumber('');
    setAddress('');
    setSaleDate('');
    setSalePrice('');
    setExtentM2('');
    setTransferReference('');
    setShowManualForm(false);
  };

  return (
    <div className="space-y-3">
      {/* Header + Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`${isCompact ? 'text-xs' : 'text-base'} font-semibold text-surface-900`}>
            Comparable Sales Evidence Schedule
          </h3>
          <p className="text-xs text-surface-600">
            Verified Deeds Office transfers or manually declared title deed extracts attached to Section 7.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onTriggerLookup}
            disabled={isLookingUp}
            className="flex items-center gap-1.5"
          >
            {isLookingUp ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isLookingUp ? 'Looking up...' : 'Lookup Deeds & Roll'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowManualForm((prev) => !prev)}
            className="flex items-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showManualForm ? 'Cancel Entry' : 'Add Manual Sale'}</span>
          </Button>
        </div>
      </div>

      {/* Provider Lookup Status Banner */}
      {lookupError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Evidence lookup unavailable</p>
            <p className="mt-0.5">{lookupError} You may enter verified sales manually below.</p>
          </div>
        </div>
      )}

      {lookupResult && !lookupError && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
            lookupResult.status === 'ok'
              ? 'border-state-success-border bg-state-success-bg text-state-success'
              : lookupResult.status === 'quota_exceeded' || lookupResult.status === 'provider_unconfigured'
                ? 'border-state-warning-border bg-state-warning-bg text-state-warning'
                : 'border-primary-500/30 bg-primary-500/10 text-surface-800'
          }`}
        >
          {lookupResult.status === 'ok' ? (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <div className="flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {lookupResult.provider.name}
                {lookupResult.cache.hit ? ' (Cached)' : ''}
              </span>
              {lookupResult.quota && (
                <span className="font-mono text-[11px]">
                  Quota: {lookupResult.quota.used}/{lookupResult.quota.limit} used
                </span>
              )}
            </div>
            {lookupResult.message && <p>{lookupResult.message}</p>}
            {lookupResult.status === 'partial' && lookupResult.unavailableFields.length > 0 && (
              <p>
                Partial coverage — unavailable from provider:{' '}
                <span className="font-mono">{lookupResult.unavailableFields.join(', ')}</span>.
                Supplement missing fields manually.
              </p>
            )}
            <p className="font-mono text-[10px] opacity-80">
              Retrieved: {lookupResult.retrievedAt}
            </p>
          </div>
        </div>
      )}

      {/* Manual Comparable Sale Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleManualSubmit}
          className="space-y-3 rounded-xl border border-surface-300 bg-surface-50 p-3.5 text-xs"
        >
          <div className="font-semibold text-surface-900">
            Add Verified Manual Comparable Sale (Title Deed / Rates Extract)
          </div>
          {formError && (
            <p role="alert" className="text-xs font-medium text-state-error">
              {formError}
            </p>
          )}
          <div className={`grid gap-2.5 ${isCompact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'}`}>
            <div>
              <label htmlFor={`${formIdPrefix}-erf`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Erf Number *
              </label>
              <input
                id={`${formIdPrefix}-erf`}
                type="text"
                value={erfNumber}
                onChange={(e) => setErfNumber(e.target.value)}
                placeholder="e.g. 1055"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className={isCompact ? 'col-span-2' : 'sm:col-span-2'}>
              <label htmlFor={`${formIdPrefix}-address`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Street Address *
              </label>
              <input
                id={`${formIdPrefix}-address`}
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. 14 Kloof Road, Sea Point"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-ref`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Deed / Transfer Ref *
              </label>
              <input
                id={`${formIdPrefix}-ref`}
                type="text"
                value={transferReference}
                onChange={(e) => setTransferReference(e.target.value)}
                placeholder="e.g. T12345/2025"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs font-mono text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-date`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Sale / Reg Date *
              </label>
              <input
                id={`${formIdPrefix}-date`}
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-price`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Sale Price (ZAR) *
              </label>
              <input
                id={`${formIdPrefix}-price`}
                type="number"
                min={10000}
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                placeholder="e.g. 3450000"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-extent`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Extent (m²) *
              </label>
              <input
                id={`${formIdPrefix}-extent`}
                type="number"
                min={10}
                value={extentM2}
                onChange={(e) => setExtentM2(e.target.value)}
                placeholder="e.g. 540"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-dist`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Distance (m)
              </label>
              <input
                id={`${formIdPrefix}-dist`}
                type="number"
                min={0}
                value={distanceMeters}
                onChange={(e) => setDistanceMeters(e.target.value)}
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <label htmlFor={`${formIdPrefix}-source`} className="block text-[11px] font-medium text-surface-700 mb-1">
                Source Attribution
              </label>
              <input
                id={`${formIdPrefix}-source`}
                type="text"
                value={sourceNote}
                onChange={(e) => setSourceNote(e.target.value)}
                placeholder="Title Deed Extract"
                className="w-full rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowManualForm(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Add Comparable Sale
            </Button>
          </div>
        </form>
      )}

      {/* Comparable List or Honest Empty State */}
      {comparables.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-4 text-center text-xs text-surface-600">
          <FileText className="mx-auto mb-1.5 h-5 w-5 text-surface-400" aria-hidden="true" />
          <p className="font-medium text-surface-800">No comparable sales attached yet</p>
          <p className="mt-1">
            Run a Deeds Office lookup above or add verified comparable transfers manually. CapeWise never invents placeholder sales.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {comparables.map((comp) => {
            const isVerifiedProvider = comp.sourceType === 'provider';
            const tierLabel = comp.provenanceTier ?? (isVerifiedProvider ? DataConfidenceTier.VERIFIED : DataConfidenceTier.ESTIMATED);
            return (
              <div
                key={comp.id}
                className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 text-xs transition-colors ${
                  comp.selected
                    ? 'border-primary-500 bg-primary-500/5'
                    : 'border-surface-200 bg-surface-50'
                }`}
              >
                <label
                  htmlFor={`comp-select-${comp.id}`}
                  className="flex flex-1 cursor-pointer items-start gap-2.5"
                >
                  <Checkbox
                    id={`comp-select-${comp.id}`}
                    checked={comp.selected}
                    onCheckedChange={() => onToggleComparable(comp.id)}
                    aria-label={`Include Erf ${comp.erfNumber} comparable sale`}
                    className="mt-0.5"
                  />
                  <div className="space-y-1">
                    <div className="font-semibold text-surface-900">
                      Erf {comp.erfNumber} · {comp.address}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-surface-600">
                      <span>Sale: {comp.saleDate}</span>
                      <span>·</span>
                      <span>{comp.extentM2} m²</span>
                      {comp.distanceMeters > 0 && (
                        <>
                          <span>·</span>
                          <span>{comp.distanceMeters}m</span>
                        </>
                      )}
                      {comp.transferReference && (
                        <>
                          <span>·</span>
                          <span className="font-mono font-medium text-primary-700 dark:text-primary-300">
                            Ref: {comp.transferReference}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isVerifiedProvider
                            ? 'bg-state-success-bg text-state-success border border-state-success-border'
                            : 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                        }`}
                      >
                        {tierLabel} · {comp.providerName || (isVerifiedProvider ? 'Licensed Feed' : 'Manual Entry')}
                      </span>
                    </div>
                  </div>
                </label>

                <div className="flex items-start gap-2 text-right">
                  <div>
                    <div className="font-mono font-semibold text-surface-900">
                      R {comp.salePriceZar.toLocaleString('en-ZA')}
                    </div>
                    <div className="font-mono text-[10px] text-surface-600">
                      R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                    </div>
                  </div>
                  {comp.sourceType === 'manual_user_entry' && (
                    <button
                      type="button"
                      onClick={() => onRemoveComparable(comp.id)}
                      aria-label={`Remove manual comparable Erf ${comp.erfNumber}`}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 text-surface-500 hover:bg-surface-200 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
