/**
 * ============================================================
 * FILE: src/components/disposals/DisposalUnderwritingDrawer.tsx
 * PURPOSE:
 *   Slide-over underwriting inspector for a selected municipal disposal
 *   parcel on /app/disposals. Displays live HousingSuitabilityService
 *   breakdowns, DevelopmentRightsService DMS 2015 bulk & parking outputs,
 *   coctFY2025() municipal rates, UdzTaxService Section 13quat eligibility,
 *   one-click Promote to Deal action, and sealed MATR Bid Underwriting Brief
 *   PDF export verifiable at /verify.
 *
 * RESPONSIBILITIES:
 *   - Render fail-closed "Unavailable" states for UNMATCHED_CADASTRE or
 *     missing statutory fields (zoning, erf extent, reserve price)
 *   - Display live MCDA criteria with explicit "Unavailable" badges
 *   - Trigger one-click Promote to Deal via useDeals().createDeal()
 *   - Lazily build and cryptographically seal a MATR Bid Underwriting Brief PDF
 *   - Surface City of Cape Town Open Data Policy attribution, commercial
 *     clearance status, and mandatory GV2025 & MATR disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Detail underwriting drawer composed inside src/pages/app/DisposalsPage.tsx.
 *
 * KEY ELEMENTS:
 *   - DisposalUnderwritingDrawer
 *   - DisposalUnderwritingDrawerProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/components/ui/Button
 *   - @/types/disposals
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input:  selected MunicipalDisposalRecord, provenance, commercialClearance, action handlers
 *   Output: Deal creation trigger, sealed PDF download + /verify link
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/disposals underwriting handoff.
 *
 * AI AGENT NOTES:
 *   - Use semantic tokens only (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never use surface-950 inside /app/* surfaces.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import {
  X,
  Briefcase,
  FileDown,
  ShieldCheck,
  AlertTriangle,
  Building2,
  Train,
  Landmark,
  ExternalLink,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { formatZar } from '@/utils/formatters';
import type {
  DisposalCommercialClearance,
  DisposalProvenance,
  MatrBidBriefSealResponse,
  MunicipalDisposalRecord,
} from '@/types/disposals';

export interface DisposalUnderwritingDrawerProps {
  record: MunicipalDisposalRecord | null;
  provenance: DisposalProvenance | null;
  commercialClearance: DisposalCommercialClearance | null;
  onClose: () => void;
  onPromoteToDeal: (record: MunicipalDisposalRecord) => Promise<void>;
  onExportBidBrief: (record: MunicipalDisposalRecord) => Promise<void>;
  isPromoting: boolean;
  isExportingPdf: boolean;
  promotedDealId: string | null;
  lastSealResult: MatrBidBriefSealResponse | null;
}

function formatMetric(value: number | null | undefined, suffix = ''): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unavailable';
  return `${Math.round(value).toLocaleString('en-ZA')}${suffix}`;
}

function formatZarOrUnavailable(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'Unavailable';
  return formatZar(value, { fallback: 'Unavailable' });
}

function formatCriterionLabel(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

export const DisposalUnderwritingDrawer: React.FC<DisposalUnderwritingDrawerProps> = ({
  record,
  provenance,
  commercialClearance,
  onClose,
  onPromoteToDeal,
  onExportBidBrief,
  isPromoting,
  isExportingPdf,
  promotedDealId,
  lastSealResult,
}) => {
  if (!record) return null;

  const isMatched = record.cadastreMatchStatus === 'MATCHED';
  const uw = record.underwriting;
  const udz = record.spatialContext.udz;
  const rates = uw.ratesEstimate;
  const hs = uw.housingSuitability;

  return (
    <aside
      aria-label={`Underwriting details for Erf ${record.erfNumber}`}
      className="flex flex-col gap-5 rounded-xl border border-surface-200 bg-surface-50 p-5 shadow-md"
      data-testid="disposal-underwriting-drawer"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-surface-200 pb-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-surface-900">
              Erf {record.erfNumber} — {record.suburb}
            </h2>
            {isMatched ? (
              <span className="inline-flex items-center rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-0.5 text-xs font-semibold text-surface-900">
                MATCHED
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-state-warning/40 bg-state-warning/15 px-2.5 py-0.5 text-xs font-semibold text-surface-900">
                <AlertTriangle className="h-3.5 w-3.5 text-state-warning" aria-hidden="true" />
                UNMATCHED_CADASTRE
              </span>
            )}
          </div>
          <p className="text-sm text-surface-600">
            {record.address ?? 'Cadastral street address unavailable'} · Method:{' '}
            <span className="font-medium text-surface-800">{record.disposalMethod}</span>
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close underwriting drawer"
          className="min-h-[44px] min-w-[44px] shrink-0"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      {/* Unmatched warning */}
      {!isMatched && (
        <div
          role="alert"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3.5 text-sm text-surface-900"
        >
          <p className="font-semibold">Cadastre boundary unmatched</p>
          <p className="mt-1 text-xs text-surface-700">
            This disposal row could not be matched to an authoritative City of Cape Town cadastre
            parcel and is excluded from map plotting. Bulk rights, reserve price per bulk square
            meter, municipal rates, and spatial scores display Unavailable rather than estimated
            values.
          </p>
        </div>
      )}

      {/* Primary Handoff Actions */}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="primary"
          onClick={() => void onPromoteToDeal(record)}
          disabled={isPromoting}
          className="min-h-[44px] gap-2"
        >
          <Briefcase className="h-4 w-4" aria-hidden="true" />
          <span>{isPromoting ? 'Promoting to Deals...' : 'Promote to Deal'}</span>
        </Button>

        <Button
          type="button"
          variant="outline"
          onClick={() => void onExportBidBrief(record)}
          disabled={isExportingPdf}
          className="min-h-[44px] gap-2"
        >
          <FileDown className="h-4 w-4" aria-hidden="true" />
          <span>
            {isExportingPdf ? 'Sealing MATR Brief...' : 'Export Sealed MATR Bid Brief (PDF)'}
          </span>
        </Button>
      </div>

      {/* Post-action feedback links */}
      {promotedDealId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-state-success/40 bg-state-success/10 px-3.5 py-2.5 text-xs text-surface-900">
          <span>Deal created with MATR checklist and reserve price metadata.</span>
          <Link
            to="/app/deals"
            className="inline-flex min-h-[32px] items-center gap-1 font-semibold text-primary-700 underline hover:text-primary-800 focus-ring"
          >
            Open Deal Board
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}

      {lastSealResult && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-300 bg-primary-50/60 px-3.5 py-2.5 text-xs text-surface-900">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary-700" aria-hidden="true" />
            <span>
              Sealed MATR Brief:{' '}
              <strong className="font-mono">{lastSealResult.shortCode}</strong>
            </span>
          </div>
          <Link
            to={lastSealResult.verificationPath}
            className="inline-flex min-h-[32px] items-center gap-1 font-semibold text-primary-700 underline hover:text-primary-800 focus-ring"
          >
            Verify on /verify
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Key Underwriting Metrics Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-surface-600">
            <Building2 className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
            <span>DMS 2015 Bulk & Reserve</span>
          </div>
          <dl className="mt-2 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Reserve Price</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {formatZarOrUnavailable(record.reservePriceZar)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Zoning Code</dt>
              <dd className="font-semibold text-surface-900">
                {record.zoningCode ?? 'Unavailable'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Erf Extent</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {formatMetric(record.erfAreaSqm, ' m²')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Max Permissible GFA</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {formatMetric(uw.maxGfaSqm, ' m²')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Reserve / Bulk m²</dt>
              <dd className="font-semibold tabular-nums text-primary-700">
                {formatZarOrUnavailable(uw.reservePricePerBulkSqmZar)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Coverage Ceiling</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {formatMetric(uw.coveragePct, '%')}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-surface-600">
            <Landmark className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
            <span>Rates (FY2025), Transit & UDZ</span>
          </div>
          <dl className="mt-2 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Monthly Rates (FY2025)</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {rates ? formatZar(rates.monthlyPropertyRatesZar) : 'Unavailable'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Monthly Utility Overhead</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {rates ? formatZar(rates.totalMonthlyUtilityEstimateZar) : 'Unavailable'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Parking Zone Relief</dt>
              <dd className="font-semibold text-surface-900">
                {record.spatialContext.parkingZone ?? 'Unavailable'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Baseline Parking Bays</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {formatMetric(uw.parkingBaysRequired, ' bays')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Nearest MyCiTi Stop</dt>
              <dd className="font-semibold tabular-nums text-surface-900">
                {record.spatialContext.nearestTransitDistanceM !== null
                  ? `${record.spatialContext.nearestTransitDistanceM.toLocaleString('en-ZA')} m`
                  : 'Unavailable'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-surface-600">Section 13quat UDZ</dt>
              <dd className="font-semibold text-surface-900">
                {udz ? (udz.isEligible ? `Eligible (${udz.zoneName})` : 'Outside UDZ') : 'Unavailable'}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Live Housing Suitability Breakdown */}
      <div className="rounded-lg border border-surface-200 bg-surface-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-surface-900">
            <Train className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>Live Housing Suitability Criteria</span>
          </div>
          {hs ? (
            <span className="rounded-md bg-primary-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-primary-800">
              Score: {hs.compositeScore}/100 ({hs.tier})
            </span>
          ) : (
            <span className="rounded-md bg-surface-200 px-2.5 py-1 text-xs font-medium text-surface-700">
              Unavailable
            </span>
          )}
        </div>

        {hs ? (
          <ul className="mt-3 divide-y divide-surface-200">
            {hs.breakdown.map((item) => (
              <li key={item.criterion} className="flex flex-wrap items-start justify-between gap-2 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-surface-900">
                    {formatCriterionLabel(item.criterion)}
                  </p>
                  <p className="mt-0.5 text-surface-600">{item.contributionNote}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono font-semibold tabular-nums text-surface-800">
                    {item.status === 'unavailable' ? 'Unavailable' : `${item.rawScore}/100`}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      item.status === 'favourable'
                        ? 'bg-state-success/15 text-surface-900'
                        : item.status === 'restrictive'
                          ? 'bg-state-warning/15 text-surface-900'
                          : 'bg-surface-200 text-surface-700'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-surface-600">
            Housing suitability criteria are Unavailable without a verified cadastre match.
          </p>
        )}
      </div>

      {/* Attribution & Disclaimers */}
      <div className="space-y-2 rounded-lg border border-surface-200 bg-surface-100/70 p-3.5 text-xs text-surface-600">
        {commercialClearance && !commercialClearance.approved && (
          <p className="font-medium text-surface-900">{commercialClearance.notice}</p>
        )}
        <p>
          <strong className="text-surface-800">Attribution:</strong>{' '}
          {provenance?.attribution ??
            'City of Cape Town Open Data Portal — City of Cape Town Open Data Policy (approved 3 December 2020).'}
        </p>
        <p>
          <strong className="text-surface-800">GV2025 Notice:</strong>{' '}
          {provenance?.disclaimers.gv2025 ??
            'Indicative municipal rates derived via CoCT FY2025 tariff schedule. Verify against the official City of Cape Town Valuation Roll.'}
        </p>
        <p>
          <strong className="text-surface-800">MATR Notice:</strong>{' '}
          {provenance?.disclaimers.matr ??
            'Advisory screening brief only under Municipal Asset Transfer Regulations (MATR); not legal or tender advice and not a bid submission.'}
        </p>
      </div>
    </aside>
  );
};
