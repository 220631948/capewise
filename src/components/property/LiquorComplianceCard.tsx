/**
 * ============================================================
 * FILE: src/components/property/LiquorComplianceCard.tsx
 * PURPOSE:
 *   Collapsible hospitality liquor compliance card mounted inside
 *   StrHospitalityWorkbenchTab (lazy-loaded str_hospitality tab on
 *   ParcelDetailPage). Surfaces deterministic DMS 2015 alcohol use
 *   rights, WCLA Section 36 zoning prerequisites, CoCT 2013 By-law
 *   Category 1–4 trading hours, and read-only 500m CoCT ODP municipal
 *   proximity counts with explicit partial-screening disclaimers.
 *
 * RESPONSIBILITIES:
 *   - Render collapsible section with accessible aria-expanded / aria-controls
 *   - Display DMS 2015 alcohol land-use breakdown and WCLA Section 36 guidance
 *   - Display CoCT 2013 Liquor By-law Category 1–4 trading hours and Section 6 rules
 *   - Query read-only 500m municipal proximity counts (schools, health, suburbWards)
 *     and fail closed to UNVERIFIED on network or coordinate errors
 *   - Clearly label 500m counts as partial WCLA Section 34 screening
 *
 * ARCHITECTURE ROLE:
 *   UI component bundled inside the lazy StrHospitalityWorkbenchTab chunk.
 *   Uses exclusively semantic design tokens from src/index.css.
 *
 * KEY ELEMENTS:
 *   - LiquorComplianceCard (named React.FC export)
 *   - LiquorComplianceCardProps
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/liquorComplianceService
 *   - @/services/permitwise/liquorProximityService
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: liquorScreening (LiquorScreeningResult), coordinates ([lng, lat] | null),
 *     erfNumber, suburb, optional proximityQueryFn override for testing
 *   Output: Collapsible compliance card with deterministic zoning/hours + live 500m counts
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for PermitWise and hospitality tab liquor screening.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css (bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, state-*).
 *   - Keep all buttons >= 44px touch height with visible focus-visible ring.
 *   - Never render raw section symbols; spell out "Section".
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Wine,
} from 'lucide-react';
import type {
  LiquorScreeningResult,
  LiquorScreeningStatus,
} from '@/services/permitwise/liquorComplianceService';
import {
  DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS,
  WCLA_SECTION_34_PARTIAL_DISCLAIMER,
  queryLiquorMunicipalProximity,
  type LiquorMunicipalProximityResult,
} from '@/services/permitwise/liquorProximityService';
import type { RegulatoryStatus } from '@/services/permitwise/dms2015RulesMatrix';

export interface LiquorComplianceCardProps {
  liquorScreening: LiquorScreeningResult;
  coordinates?: [number, number] | null;
  erfNumber?: string | null;
  suburb?: string | null;
  defaultExpanded?: boolean;
  proximityQueryFn?: typeof queryLiquorMunicipalProximity;
}

function getLiquorStatusStyle(status: LiquorScreeningStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info-border',
        label: 'Additional Use (Conditional)',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use Required (Section 42(i))',
      };
    case 'REZONING_REQUIRED':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning Required (Section 42(a))',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
        label: 'Zoning Unavailable (Fail-Closed)',
      };
  }
}

function getRegulatoryUseBadge(status: RegulatoryStatus): {
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'PRIMARY_RIGHT':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Primary Right',
      };
    case 'ADDITIONAL_USE':
      return {
        badgeClass: 'bg-state-info-bg text-state-info border border-state-info-border',
        label: 'Additional Use',
      };
    case 'CONSENT_REQUIRED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Consent Use',
      };
    case 'REZONING_REQUIRED':
    default:
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Rezoning Required',
      };
  }
}

export const LiquorComplianceCard: React.FC<LiquorComplianceCardProps> = ({
  liquorScreening,
  coordinates = null,
  erfNumber = null,
  suburb = null,
  defaultExpanded = true,
  proximityQueryFn = queryLiquorMunicipalProximity,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [proximity, setProximity] = useState<LiquorMunicipalProximityResult | null>(null);
  const [isLoadingProximity, setIsLoadingProximity] = useState<boolean>(false);

  const coordLng = coordinates ? coordinates[0] : null;
  const coordLat = coordinates ? coordinates[1] : null;

  const runProximityLookup = useCallback(
    async (signal?: AbortSignal) => {
      if (coordLng === null || coordLat === null) {
        const result = await proximityQueryFn(null, {
          radiusMeters: DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS,
          ...(signal ? { signal } : {}),
        });
        if (!signal?.aborted) {
          setProximity(result);
        }
        return;
      }

      setIsLoadingProximity(true);
      try {
        const result = await proximityQueryFn([coordLng, coordLat], {
          radiusMeters: DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS,
          ...(signal ? { signal } : {}),
        });
        if (!signal?.aborted) {
          setProximity(result);
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoadingProximity(false);
        }
      }
    },
    [coordLng, coordLat, proximityQueryFn],
  );

  useEffect(() => {
    if (!isExpanded) return;
    const controller = new AbortController();
    void runProximityLookup(controller.signal);
    return () => {
      controller.abort();
    };
  }, [isExpanded, runProximityLookup]);

  const statusStyle = getLiquorStatusStyle(liquorScreening.status);

  return (
    <section
      aria-labelledby="liquor-compliance-heading"
      className="bg-elevated rounded-lg border border-border-default shadow-sm overflow-hidden"
    >
      {/* Collapsible Card Header */}
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls="liquor-screening-panel"
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full min-h-[44px] px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-muted/60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus-ring)]"
      >
        <div className="min-w-0 flex-1">
          <h2
            id="liquor-compliance-heading"
            className="text-lg font-semibold text-fg-primary flex items-center gap-2"
          >
            <Wine className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
            <span>Liquor Licensing, Trading Hours &amp; 500m Municipal Proximity</span>
          </h2>
          <p className="text-xs text-fg-secondary mt-1">
            CoCT DMS 2015 alcohol use rights, CoCT 2013 Liquor By-law trading hours, and partial WCLA Section 34 municipal counts
            {erfNumber ? ` for ERF ${erfNumber}` : ''}
            {suburb ? ` (${suburb})` : ''}.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${statusStyle.badgeClass}`}
          >
            {liquorScreening.status === 'PERMITTED_PRIMARY' ||
            liquorScreening.status === 'PERMITTED_ADDITIONAL' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{statusStyle.label}</span>
          </span>
          {isExpanded ? (
            <ChevronUp className="w-5 h-5 text-fg-secondary shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-5 h-5 text-fg-secondary shrink-0" aria-hidden="true" />
          )}
        </div>
      </button>

      {/* Collapsible Content */}
      {isExpanded && (
        <div
          id="liquor-screening-panel"
          className="px-6 pb-6 pt-2 border-t border-border-default space-y-5"
        >
          {/* 1. DMS 2015 Zoning Rights & WCLA Section 36 Prerequisite */}
          {liquorScreening.status === 'ZONING_UNAVAILABLE' ? (
            <div
              role="status"
              className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3 text-sm text-state-warning"
            >
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-bold">Zoning Unavailable — Fail-Closed Liquor Screening</p>
                <p className="text-xs">{liquorScreening.summary}</p>
                <p className="text-xs">{liquorScreening.wclaSection36Prerequisite.requiredEvidence}</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Alcohol Zoning & WCLA Section 36 */}
              <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
                    <span>DMS 2015 Alcohol Rights &amp; WCLA Section 36</span>
                  </span>
                  <span className="font-mono text-xs font-bold text-primary-700">
                    Zone: {liquorScreening.zoningCode}
                  </span>
                </div>

                <p className="text-xs text-fg-primary leading-relaxed">
                  {liquorScreening.summary}
                </p>

                <div className="rounded-md border border-border-default bg-elevated p-3 space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    {liquorScreening.wclaSection36Prerequisite.statutoryReference}
                  </p>
                  <p className="text-xs text-fg-primary">
                    {liquorScreening.wclaSection36Prerequisite.requiredEvidence}
                  </p>
                </div>

                {liquorScreening.useBreakdown.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                      Alcohol Land-Use Matrix
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {liquorScreening.useBreakdown.map((entry) => {
                        const badge = getRegulatoryUseBadge(entry.regulatoryStatus);
                        return (
                          <div
                            key={entry.useName}
                            className="rounded-md border border-border-default bg-elevated p-2.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-fg-primary">
                                {entry.useName}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span
                                className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ${badge.badgeClass}`}
                              >
                                {badge.label}
                              </span>
                              <span className="font-mono text-[11px] text-fg-secondary">
                                {entry.policyReference}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* CoCT 2013 Liquor By-law Trading Hours */}
              <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-primary-600" aria-hidden="true" />
                    <span>CoCT 2013 By-law Trading Hours</span>
                  </span>
                  {liquorScreening.tradingHours && (
                    <span className="inline-flex items-center rounded-full bg-primary-tint border border-primary-tint px-2.5 py-0.5 font-mono text-xs font-bold text-fg-primary-tint">
                      Category {liquorScreening.tradingHours.categoryNumber}
                    </span>
                  )}
                </div>

                {liquorScreening.tradingHours ? (
                  <div className="space-y-3">
                    <p className="text-xs font-semibold text-fg-primary">
                      {liquorScreening.tradingHours.categoryLabel}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-md border border-border-default bg-elevated p-3 space-y-1">
                        <span className="block text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                          On-Consumption Default
                        </span>
                        <span className="block font-mono text-xs font-bold text-fg-primary">
                          {liquorScreening.tradingHours.onConsumptionStandard}
                        </span>
                      </div>
                      <div className="rounded-md border border-border-default bg-elevated p-3 space-y-1">
                        <span className="block text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                          Off-Consumption Default
                        </span>
                        <span className="block font-mono text-xs font-bold text-fg-primary">
                          {liquorScreening.tradingHours.offConsumptionStandard}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-md border border-border-default bg-elevated p-3 space-y-1.5 text-xs text-fg-primary">
                      <p className="font-semibold text-fg-primary">
                        Section 6 Extended Trading &amp; WCLA Section 59
                      </p>
                      <p className="text-fg-secondary leading-relaxed">
                        {liquorScreening.tradingHours.extendedTradingSection6}
                      </p>
                      <p className="text-[11px] text-fg-secondary">
                        {liquorScreening.tradingHours.wclaSection59Note}
                      </p>
                      <p className="font-mono text-[11px] text-fg-secondary pt-1 border-t border-border-default">
                        {liquorScreening.tradingHours.bylawReference}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-fg-secondary">
                    Municipal trading-hours category unavailable without verified zoning.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 2. 500m Municipal Proximity Screening (Partial WCLA Section 34) */}
          <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  500m Municipal Proximity Counts (Partial WCLA Section 34)
                </span>
              </div>
              <div className="flex items-center gap-2">
                {proximity && (
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                      proximity.status === 'VERIFIED_PARTIAL'
                        ? 'bg-state-info-bg text-state-info border border-state-info-border'
                        : 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                    }`}
                  >
                    {proximity.status === 'VERIFIED_PARTIAL'
                      ? 'PARTIAL MUNICIPAL CHECK'
                      : 'UNVERIFIED'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void runProximityLookup()}
                  disabled={isLoadingProximity}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isLoadingProximity ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isLoadingProximity ? 'Querying 500m…' : 'Refresh 500m Counts'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  key: 'schools',
                  title: 'Municipal Schools (500m)',
                  layer: proximity?.schools ?? null,
                },
                {
                  key: 'health',
                  title: 'Health Facilities (500m)',
                  layer: proximity?.health ?? null,
                },
                {
                  key: 'suburbWards',
                  title: 'Municipal Wards (500m)',
                  layer: proximity?.suburbWards ?? null,
                },
              ].map(({ key, title, layer }) => (
                <div
                  key={key}
                  className="rounded-md border border-border-default bg-elevated p-3 space-y-1"
                >
                  <span className="block text-[11px] font-semibold text-fg-secondary">
                    {title}
                  </span>
                  <span className="block font-mono text-lg font-extrabold text-fg-primary">
                    {isLoadingProximity
                      ? '…'
                      : layer && layer.status === 'VERIFIED' && layer.count !== null
                        ? String(layer.count)
                        : 'UNVERIFIED'}
                  </span>
                  <span className="block text-[11px] text-fg-secondary">
                    {layer?.status === 'VERIFIED'
                      ? 'CoCT Open Data Portal'
                      : layer?.error || 'Awaiting verified municipal query'}
                  </span>
                </div>
              ))}
            </div>

            {/* Explicit Partial WCLA Section 34 Coverage Disclaimer */}
            <div
              role="note"
              className="rounded-md border border-state-warning-border bg-state-warning-bg p-3 flex items-start gap-2.5 text-xs text-state-warning"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-bold">
                  Partial WCLA Section 34 Screening — Unscreened Sensitive Institutions
                </p>
                <p className="leading-relaxed">
                  {proximity?.disclaimer ?? WCLA_SECTION_34_PARTIAL_DISCLAIMER}
                </p>
              </div>
            </div>
          </div>

          {/* Statutory Advisory Disclaimer */}
          <div className="rounded-md border border-border-default bg-muted/50 p-3 text-[11px] text-fg-secondary flex items-start gap-2">
            <Info className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{liquorScreening.statutoryDisclaimer}</p>
          </div>
        </div>
      )}
    </section>
  );
};
