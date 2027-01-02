/**
 * ============================================================
 * FILE: src/components/map/drawer/SectionalUnitsTab.tsx
 * PURPOSE:
 *   RightDetailDrawer 'Scheme Units' tab. Renders live PostgreSQL-backed
 *   sectional-title scheme rosters fetched from `/api/schemes/:schemeId/units`,
 *   with a free/Pro entitlement split:
 *     * FREE (standard_user without Pro entitlement): exact unit count +
 *       blurred teaser + 'Upgrade to Pro to view roster' CTA. No PQ,
 *       valuation or door numbers are exposed.
 *     * Pro/Team: full searchable roster (Section #, Door #, Floor Area m²,
 *       PQ %, CoCT Roll Value, EUAs with statutory origin badges), computed
 *       Total PQ & integrity status, per-unit GV2025 rates gated on verified
 *       unit municipal roll valuations (MPRA s10(1)), and the STSMA
 *       s10(7)(a) & s10(7)(b) EUA disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Consume live scheme detail from `feature.sectionalScheme` or fetch
 *     `/api/schemes/:schemeId/units` on demand when Pro-entitled
 *   - Resolve tier via `useOptionalAuth()` role + `useEntitlement()`
 *   - Gate municipal rates strictly on each unit's verified `valuationZar`
 *     (never suppressing rates when parent erf valuation is 0/null)
 *   - Display computed `pqSum` and `pqIntegrityStatus` (never hardcoded 100.00%)
 *   - Render per-EUA statutory origin badges (`Notarial Deed` vs `BC Rule (Unrecorded)`)
 *   - Render the statutory STSMA Act 8 of 2011 s10(7)(a) & s10(7)(b) disclaimer
 *   - Listen for `'capewise:unit-selected'` window events from SectionalUnitsLayer
 *   - WCAG AA: keyboard-navigable rows, focus-ring, accessible labels,
 *     surface-* / primary-* / state-* design tokens only
 *
 * ARCHITECTURE ROLE:
 *   Tab component consumed by RightDetailDrawer via DrawerTabComponentProps.
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button, @/lib/utils (cn)
 *   - @/types/domain (ParcelRecord), ./types (DrawerTabComponentProps)
 *   - @/types/sectionalTitle (STSMA_EUA_DISCLAIMER, statutory types)
 *   - @/contexts/AuthContext (useOptionalAuth), @/hooks/useEntitlement (useEntitlement)
 *   - @/services/municipalRatesService (coctFY2025)
 *   - @/utils/apiConfig (resolveApiUrl), @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature) + live `/api/schemes/:schemeId/units`
 *   Output: Roster view / unit detail view; upgrade CTA click
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Consume pending unit selection from sectionalUnitSelection on
 *     lazy mount for the active feature.id, clear stale pending selections on
 *     parcel switch, filter incoming capewise:unit-selected events by parentErfId,
 *     and sync selectedUnitId from selectedSectionalUnitId prop with
 *     onClearSelectedSectionalUnit callback on back-to-roster/parcel switch.
 *   - 2026-12-28: Switched to live `/api/schemes/:schemeId/units` consumption,
 *     removed parent-erf valuation gating in favour of per-unit municipal roll
 *     valuations, replaced hardcoded 100.00% Total PQ with computed pqSum and
 *     pqIntegrityStatus, added per-EUA statutory origin badges, and surfaced
 *     the STSMA s10(7)(a) & s10(7)(b) disclaimer.
 *   - 2026-12-25: Reset selectedUnitId and searchQuery whenever feature.id changes
 *     and documented the per-parcel reset convention for drawer tabs.
 *   - 2026-11-30: Created SectionalUnitsTab as the 'Scheme Units' tab.
 *     Free/Pro roster split, blurred teaser, PQ% derived valuation,
 *     coctFY2025() rates, rates-unavailable advisory badge, unit detail
 *     drill-in, WCAG AA keyboard/focus treatment, token-safe surfaces.
 *   - 2026-11-30: Added 'capewise:unit-selected' window-event listener so
 *     SectionalUnitsLayer marker clicks open this tab's unit detail view.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Search, UserCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import type { DrawerTabComponentProps } from './types';
import {
  STSMA_EUA_DISCLAIMER,
  STATUTORY_PQ_SUM_MIN,
  STATUTORY_PQ_SUM_MAX,
  type EuaStatutoryOrigin,
  type PqIntegrityStatus,
  type RatesProvenance,
  type SectionalSchemeDetailResponse,
  type ValuationSource,
} from '@/types/sectionalTitle';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useEntitlement } from '@/hooks/useEntitlement';
import { coctFY2025 } from '@/services/municipalRatesService';
import { resolveApiUrl } from '@/utils/apiConfig';
import { formatZar } from '@/utils/formatters';
import {
  clearPendingSectionalUnitSelection,
  consumePendingSectionalUnitSelection,
} from '../sectionalUnitSelection';

export interface SectionalScheme {
  id: string;
  schemeNumber: string;
  name: string;
  parentErfId: string;
  totalSections: number;
  totalFloorAreaSqm: number;
  registrationDate: string;
  status: string;
  sections: SectionalUnit[];
  pqSum?: number;
  pqIntegrityStatus?: PqIntegrityStatus;
  euaDisclaimer?: string;
}

export interface SectionalUnit {
  id: string;
  schemeId: string;
  sectionNumber: number;
  doorNumber: string | null;
  floorAreaM2: number;
  participationQuota: number; // stored as fraction, e.g. 0.0236 = 2.36%
  floorLevel: string | null;
  useType: string;
  valuationZar: number | null;
  municipalValuationZar?: number | null;
  municipalRollYear?: number | null;
  valuationSource?: ValuationSource | null;
  monthlyRatesZar?: number | null;
  ratesProvenance?: RatesProvenance;
  exclusiveUseAreas: ExclusiveUseArea[];
}

export interface ExclusiveUseArea {
  id: string;
  euaType: string;
  euaIdentifier: string;
  floorAreaM2: number | null;
  statutoryOrigin?: EuaStatutoryOrigin;
}

export interface SectionalUnitsTier {
  kind: 'free' | 'pro';
  role: string;
  isProEntitled: boolean;
}

const ENTITLEMENT_FEATURE_KEY = 'sectional-units';

/** Resolve the sectional-units tier from role + Pro entitlement. */
function deriveTier(role: string | null | undefined, isProEntitled: boolean): SectionalUnitsTier {
  const normalizedRole = role || 'standard_user';
  const isPro = normalizedRole !== 'standard_user' || isProEntitled;
  return { kind: isPro ? 'pro' : 'free', role: normalizedRole, isProEntitled };
}

function getSectionalScheme(feature: ParcelRecord): SectionalScheme | undefined {
  const feat = feature as unknown as Record<string, unknown>;
  const raw =
    feat.sectionalScheme ??
    (feat.properties as Record<string, unknown> | undefined)?.sectionalScheme;
  if (!raw || typeof raw !== 'object') return undefined;
  return raw as SectionalScheme;
}

function resolveUnitValuation(unit: SectionalUnit): number | null {
  const raw = unit.municipalValuationZar ?? unit.valuationZar ?? null;
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function computePqIntegrityStatus(pqSum: number): PqIntegrityStatus {
  if (pqSum < STATUTORY_PQ_SUM_MIN || pqSum > STATUTORY_PQ_SUM_MAX) {
    return 'PQ_SUM_INTEGRITY_VIOLATION';
  }
  if (Math.abs(pqSum - 1.0) > 0.00005) {
    return 'PQ_ROUNDING_DISCREPANCY';
  }
  return 'BALANCED';
}

function formatAreaM2(value: number): string {
  return `${Number(value).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m²`;
}

function formatPqPercent(participationQuota: number): string {
  return `${(Number(participationQuota) * 100).toFixed(2)}%`;
}

function formatEuaOriginLabel(origin?: EuaStatutoryOrigin): string {
  return origin === 'NOTARIAL_DEED_OF_CESSION' ? 'Notarial Deed' : 'BC Rule (Unrecorded)';
}

function formatPqStatusLabel(status: PqIntegrityStatus): string {
  switch (status) {
    case 'BALANCED':
      return 'Balanced';
    case 'PQ_ROUNDING_DISCREPANCY':
      return 'Rounding discrepancy';
    case 'PQ_SUM_INTEGRITY_VIOLATION':
      return 'PQ integrity violation';
  }
}

interface SectionalUnitsTabProps extends DrawerTabComponentProps {
  className?: string;
}

export const SectionalUnitsTab: React.FC<SectionalUnitsTabProps> = ({
  feature,
  selectedSectionalUnitId,
  onClearSelectedSectionalUnit,
  className,
}) => {
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(
    selectedSectionalUnitId ?? null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const featureId = String(feature.id);
  const prevFeatureIdRef = useRef<string | null>(null);
  const [liveDetail, setLiveDetail] = useState<SectionalSchemeDetailResponse | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  // Per-parcel reset convention: drawer tabs remain mounted across parcel
  // switches (RightDetailDrawerContent has no feature.id key), so any local
  // tab state must reset explicitly in a useEffect keyed on feature.id.
  // Also consumes any pending unit selection recorded before lazy mount for
  // this feature.id and discards stale selections from other parcels.
  useEffect(() => {
    const isParcelSwitch =
      prevFeatureIdRef.current !== null && prevFeatureIdRef.current !== featureId;
    prevFeatureIdRef.current = featureId;

    if (isParcelSwitch) {
      setLiveDetail(null);
    }

    const pendingUnitId = consumePendingSectionalUnitSelection(featureId);
    if (pendingUnitId !== null) {
      setSelectedUnitId(pendingUnitId);
      setSearchQuery('');
    } else if (isParcelSwitch) {
      setSelectedUnitId(null);
      setSearchQuery('');
      onClearSelectedSectionalUnit?.();
    }
  }, [featureId, onClearSelectedSectionalUnit]);

  // Sync map-selected unit ID prop on mount and update so first-click opens
  // the unit detail card immediately without relying solely on window events.
  useEffect(() => {
    if (selectedSectionalUnitId !== undefined) {
      setSelectedUnitId(selectedSectionalUnitId);
    }
  }, [selectedSectionalUnitId]);

  // Map integration: SectionalUnitsLayer dispatches 'capewise:unit-selected'
  // on marker click. Mirror the selected unit so the map click opens this
  // unit's detail card (replacing the roster).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{ unit?: { id?: string }; parentErfId?: string | null }>
      ).detail;
      const eventParentErfId = detail?.parentErfId;
      if (eventParentErfId != null && String(eventParentErfId) !== featureId) {
        return;
      }
      const unitId = detail?.unit?.id;
      if (unitId) {
        clearPendingSectionalUnitSelection();
        setSelectedUnitId(String(unitId));
      }
    };
    window.addEventListener('capewise:unit-selected', handler);
    return () => window.removeEventListener('capewise:unit-selected', handler);
  }, [featureId]);

  // No AuthProvider (e.g. standalone render): fail-closed to standard_user.
  const auth = useOptionalAuth();
  const role = auth?.role || 'standard_user';
  const sg26 =
    (feature as unknown as Record<string, unknown>).sg26Code ||
    (feature as unknown as Record<string, unknown>).erfNumber;
  const entitlement = useEntitlement({
    sg26: String(sg26 ?? ''),
    featureKey: ENTITLEMENT_FEATURE_KEY,
  });
  const isProEntitled = auth ? entitlement.isEntitled : false;
  const isCreditPackEntitled =
    Boolean(auth) &&
    entitlement.isEntitled &&
    entitlement.entitlementSource === 'credit_pack' &&
    entitlement.creditBalance !== null &&
    entitlement.creditBalance > 0;

  const tier = useMemo(() => deriveTier(role, isProEntitled), [role, isProEntitled]);
  const initialScheme = useMemo(() => getSectionalScheme(feature), [feature]);

  // On-demand fetch from /api/schemes/:schemeId/units if Pro-entitled and the
  // scheme arrived as a summary without pre-loaded units.
  useEffect(() => {
    if (
      !initialScheme?.id ||
      tier.kind !== 'pro' ||
      (initialScheme.sections && initialScheme.sections.length > 0) ||
      typeof fetch !== 'function'
    ) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLiveLoading(true);

    const fetchUnits = async () => {
      try {
        const token = auth?.user ? await auth.user.getIdToken() : null;
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {};
        const zoningParam = feature.zoning
          ? `?zoning=${encodeURIComponent(String(feature.zoning))}`
          : '';
        const res = await fetch(
          resolveApiUrl(`/api/schemes/${encodeURIComponent(initialScheme.id)}/units${zoningParam}`),
          { headers, signal: controller.signal },
        );
        if (!res.ok || cancelled) return;
        const detail = (await res.json()) as SectionalSchemeDetailResponse;
        if (!cancelled) setLiveDetail(detail);
      } catch {
        // Ignore abort / network errors; fallback to initialScheme summary
      } finally {
        if (!cancelled) setLiveLoading(false);
      }
    };

    void fetchUnits();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [initialScheme?.id, initialScheme?.sections, tier.kind, auth?.user, feature.zoning]);

  const scheme = useMemo<SectionalScheme | undefined>(() => {
    if (!initialScheme) return undefined;
    if (liveDetail && liveDetail.scheme.id === initialScheme.id) {
      return {
        ...initialScheme,
        ...liveDetail.scheme,
        sections: (liveDetail.units ?? []) as SectionalUnit[],
        pqSum: liveDetail.pqSum,
        pqIntegrityStatus: liveDetail.pqIntegrityStatus,
        euaDisclaimer: liveDetail.euaDisclaimer,
      };
    }
    return initialScheme;
  }, [initialScheme, liveDetail]);

  const sections = useMemo(() => scheme?.sections ?? [], [scheme]);

  const computedPqSum = useMemo<number | null>(() => {
    if (typeof scheme?.pqSum === 'number' && Number.isFinite(scheme.pqSum)) {
      return scheme.pqSum;
    }
    if (sections.length === 0) return null;
    const sum = sections.reduce((acc, s) => acc + (Number(s.participationQuota) || 0), 0);
    return Number(sum.toFixed(6));
  }, [scheme?.pqSum, sections]);

  const pqIntegrityStatus = useMemo<PqIntegrityStatus | null>(() => {
    if (scheme?.pqIntegrityStatus) return scheme.pqIntegrityStatus;
    if (computedPqSum === null) return null;
    return computePqIntegrityStatus(computedPqSum);
  }, [scheme?.pqIntegrityStatus, computedPqSum]);

  // Gate municipal roll availability strictly on per-unit municipal roll valuations (MPRA s10(1))
  const { ratedUnitsCount, pendingUnitsCount } = useMemo(() => {
    let rated = 0;
    let pending = 0;
    for (const unit of sections) {
      const val = resolveUnitValuation(unit);
      if (val !== null && unit.ratesProvenance !== 'PENDING') {
        rated += 1;
      } else {
        pending += 1;
      }
    }
    return { ratedUnitsCount: rated, pendingUnitsCount: pending };
  }, [sections]);

  const allUnitsPendingRoll = sections.length > 0 && ratedUnitsCount === 0;
  const euaDisclaimer = scheme?.euaDisclaimer || STSMA_EUA_DISCLAIMER;

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter(
      (s) =>
        String(s.sectionNumber).includes(q) ||
        (s.doorNumber ?? '').toLowerCase().includes(q) ||
        s.useType.toLowerCase().includes(q) ||
        s.exclusiveUseAreas.some((e) => e.euaIdentifier.toLowerCase().includes(q)),
    );
  }, [sections, searchQuery]);

  const schemeHeader = useMemo(() => {
    if (!scheme) return null;
    return (
      <section className="mb-4">
        <div className="bg-elevated/90 backdrop-blur-sm border border-border-default/80 rounded-xl p-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-3">
            <div>
              <h2 className="text-sm font-bold text-fg-primary">
                {scheme.name}
              </h2>
              <p className="text-[11px] font-mono text-fg-secondary uppercase tracking-wider">
                Scheme {scheme.schemeNumber} • {scheme.status}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-4 text-right sm:text-left">
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Registered
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {new Date(scheme.registrationDate).toLocaleDateString('en-ZA')}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Total sections
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {scheme.totalSections}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Total PQ
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    data-testid="scheme-total-pq"
                    className="tabular-nums font-mono text-sm font-semibold text-fg-primary"
                  >
                    {computedPqSum !== null ? formatPqPercent(computedPqSum) : '—'}
                  </span>
                  {pqIntegrityStatus && (
                    <span
                      data-pq-integrity-status={pqIntegrityStatus}
                      className={cn(
                        'inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border',
                        pqIntegrityStatus === 'BALANCED' &&
                          'bg-state-success/10 text-state-success border-state-success/30',
                        pqIntegrityStatus === 'PQ_ROUNDING_DISCREPANCY' &&
                          'bg-state-warning/10 text-state-warning border-state-warning/30',
                        pqIntegrityStatus === 'PQ_SUM_INTEGRITY_VIOLATION' &&
                          'bg-state-error/10 text-state-error border-state-error/30',
                      )}
                    >
                      {formatPqStatusLabel(pqIntegrityStatus)}
                    </span>
                  )}
                </div>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                  Floor area
                </span>
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  {formatAreaM2(scheme.totalFloorAreaSqm)}
                </span>
              </div>
            </div>
          </div>
          {isCreditPackEntitled && (
            <div
              data-testid="sectional-credit-pack-badge"
              className="flex items-center gap-2 px-2 py-1.5 bg-state-success-bg border border-state-success-border rounded-lg text-[11px] font-semibold text-state-success mb-2"
            >
              <span>
                Pro roster unlocked via prepaid workspace credits ({entitlement.creditBalance}{' '}
                {entitlement.creditBalance === 1 ? 'credit' : 'credits'} remaining)
              </span>
            </div>
          )}
          {allUnitsPendingRoll && (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] font-semibold text-state-warning">
              <span aria-label="Advisory">
                Rates unavailable (no per-unit municipal roll valuation under MPRA s10(1))
              </span>
            </div>
          )}
          {!allUnitsPendingRoll && pendingUnitsCount > 0 && (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-state-info/10 border border-state-info/30 rounded-lg text-[11px] font-semibold text-state-info">
              <span aria-label="Advisory">
                {pendingUnitsCount} unit{pendingUnitsCount !== 1 ? 's' : ''} pending CoCT municipal roll valuation
              </span>
            </div>
          )}
        </div>
      </section>
    );
  }, [
    scheme,
    computedPqSum,
    pqIntegrityStatus,
    isCreditPackEntitled,
    entitlement.creditBalance,
    allUnitsPendingRoll,
    pendingUnitsCount,
  ]);

  const freeTeaser = useCallback(() => {
    if (!scheme) return null;
    return (
      <section className="rounded-xl border border-border-default/80 bg-elevated/80 p-6 text-center shadow-sm">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted/60 mb-3 opacity-50 blur-sm">
          <UserCircle2 className="h-8 w-8 text-surface-400 dark:text-surface-500" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-fg-primary mb-1">
          Sectional scheme roster
        </h3>
        <p className="text-xs text-fg-secondary mb-4 leading-relaxed">
          This erf belongs to a registered sectional scheme with{' '}
          <span className="font-mono tabular-nums text-fg-secondary">
            {scheme.totalSections} unit{scheme.totalSections !== 1 ? 's' : ''}
          </span>{' '}
          registered. Unit roster, participation quotas and municipal roll valuations are Pro-tier content.
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            window.dispatchEvent(
              new CustomEvent('capewise:open-commercial-checkout', {
                detail: { feature: 'sectional-units', erf: feature.erfNumber },
              }),
            );
          }}
          className="min-h-[44px] w-full min-w-0 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span>Upgrade to Pro to view roster</span>
        </Button>
      </section>
    );
  }, [scheme, feature.erfNumber]);

  const rosterTable = useCallback(() => {
    return (
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 text-surface-400 absolute left-2.5 top-2.5" aria-hidden="true" />
            <input
              type="search"
              id="sectional-units-search"
              aria-label="Search units by section, door number, use type or EUA"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search units…"
              className="w-full min-h-[44px] pl-9 pr-3 text-xs bg-muted border border-border-control/80 rounded-lg text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          {filteredSections.length !== sections.length && (
            <span className="text-[11px] font-mono text-fg-secondary tabular-nums">
              {filteredSections.length} of {sections.length} units
            </span>
          )}
        </div>

        {liveLoading && sections.length === 0 && (
          <div className="p-4 text-center text-xs text-fg-secondary" role="status">
            Loading sectional title unit roster…
          </div>
        )}

        <div className="overflow-x-auto">
          <table role="grid" aria-label="Sectional scheme unit roster" className="w-full text-sm border-collapse">
            <thead>
              <tr>
                <th scope="col" className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Section #
                </th>
                <th scope="col" className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Door #
                </th>
                <th scope="col" className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Floor Area m²
                </th>
                <th scope="col" className="text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  PQ %
                </th>
                <th scope="col" className="text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Roll Value
                </th>
                <th scope="col" className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  EUAs
                </th>
                <th scope="col" className="text-right w-12 text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  &nbsp;
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/80">
              {filteredSections.map((unit) => {
                const unitVal = resolveUnitValuation(unit);
                const isPendingRoll = unitVal === null || unit.ratesProvenance === 'PENDING';
                const isSelected = selectedUnitId === unit.id;
                return (
                  <tr
                    key={unit.id}
                    aria-selected={isSelected}
                    className={cn(
                      'group text-xs transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-focus-ring',
                      isSelected
                        ? 'bg-primary-500/10 border-primary-500/20'
                        : 'hover:bg-muted/60',
                    )}
                  >
                    <td className="p-3 align-middle tabular-nums font-mono font-semibold text-fg-primary border-b border-border-default/60">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`Select section ${unit.sectionNumber}`}
                        onClick={() => setSelectedUnitId(unit.id)}
                        className="min-h-6 text-left font-mono font-semibold text-fg-primary hover:text-primary-500 cursor-pointer rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {unit.sectionNumber}
                      </button>
                    </td>
                    <td className="p-3 align-middle tabular-nums font-mono text-fg-secondary border-b border-border-default/60">
                      {unit.doorNumber ?? '—'}
                    </td>
                    <td className="p-3 align-middle tabular-nums font-mono text-fg-primary border-b border-border-default/60">
                      {formatAreaM2(unit.floorAreaM2)}
                    </td>
                    <td className="p-3 align-middle text-right tabular-nums font-mono font-semibold text-primary-600 dark:text-primary-400 border-b border-border-default/60">
                      {formatPqPercent(unit.participationQuota)}
                    </td>
                    <td className="p-3 align-middle text-right tabular-nums font-mono text-fg-primary border-b border-border-default/60">
                      {!isPendingRoll && unitVal !== null ? (
                        <div className="inline-flex flex-col items-end">
                          <span>{formatZar(unitVal, { fallback: '—' })}</span>
                          {unit.municipalRollYear && (
                            <span className="text-[10px] text-state-success font-semibold">
                              GV{unit.municipalRollYear}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[10px] font-semibold text-state-warning">
                          Pending roll
                        </span>
                      )}
                    </td>
                    <td className="p-3 align-middle text-fg-secondary border-b border-border-default/60">
                      {unit.exclusiveUseAreas.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {unit.exclusiveUseAreas.map((eua) => {
                            const isRegisteredDeed =
                              eua.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION';
                            return (
                              <span
                                key={eua.id}
                                className={cn(
                                  'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border',
                                  isRegisteredDeed
                                    ? 'bg-state-success/10 text-state-success border-state-success/30'
                                    : 'bg-state-warning/10 text-state-warning border-state-warning/30',
                                )}
                                title={formatEuaOriginLabel(eua.statutoryOrigin)}
                              >
                                <span>{eua.euaIdentifier}</span>
                                <span className="font-sans text-[10px] font-semibold">
                                  {formatEuaOriginLabel(eua.statutoryOrigin)}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="italic text-fg-secondary dark:text-surface-500">—</span>
                      )}
                    </td>
                    <td className="p-3 align-middle text-right border-b border-border-default/60">
                      <Button
                        type="button"
                        size="icon"
                        aria-label={`View details for section ${unit.sectionNumber}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedUnitId(unit.id);
                        }}
                        className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {filteredSections.length === 0 && !liveLoading && (
                <tr>
                  <td colSpan={7} className="p-4 text-center text-xs text-surface-500 italic">
                    No units match your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <p className="text-[11px] leading-relaxed text-fg-secondary bg-muted/50 border border-border-default/70 rounded-lg p-2.5">
          {euaDisclaimer}
        </p>
      </section>
    );
  }, [sections, filteredSections, searchQuery, selectedUnitId, liveLoading, euaDisclaimer]);

  const unitDetail = useMemo(() => {
    if (!selectedUnitId) return null;
    const unit = sections.find((s) => s.id === selectedUnitId);
    if (!unit) return null;

    const unitVal = resolveUnitValuation(unit);
    const unitRatesPending = unitVal === null || unit.ratesProvenance === 'PENDING';
    const monthlyRatesZar = unitRatesPending
      ? null
      : unit.monthlyRatesZar != null && Number.isFinite(unit.monthlyRatesZar)
        ? unit.monthlyRatesZar
        : coctFY2025(unitVal, feature.zoning ?? 'SR1').monthlyPropertyRatesZar;

    return (
      <section className="rounded-xl border border-border-default/80 bg-elevated/90 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setSelectedUnitId(null);
              onClearSelectedSectionalUnit?.();
            }}
            className="-mr-2 inline-flex items-center justify-center p-1.5 text-xs font-bold uppercase tracking-wider text-surface-500 hover:text-fg-primary rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            aria-label="Back to roster — sectional units"
          >
            <span className="flex items-center gap-1">
              <ChevronRight className="h-3 w-3 rotate-180" /> Back to roster
            </span>
          </button>
          <h3 className="text-sm font-bold text-fg-primary">
            Section {unit.sectionNumber}
          </h3>
        </div>
        <dl className="space-y-2">
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Door #</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.doorNumber ?? '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Floor area</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {formatAreaM2(unit.floorAreaM2)}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Participation quota</dt>
            <dd className="tabular-nums font-mono font-semibold text-primary-600 dark:text-primary-400">
              {formatPqPercent(unit.participationQuota)}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Use type</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.useType}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Floor level</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.floorLevel ?? '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">Municipal roll value</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unitVal !== null ? (
                <span>
                  {formatZar(unitVal, { fallback: '—' })}
                  {unit.municipalRollYear ? ` (GV${unit.municipalRollYear})` : ''}
                </span>
              ) : (
                <span className="text-state-warning font-semibold">Pending municipal roll</span>
              )}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">CoCT monthly rates (FY2025)</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unitRatesPending
                ? 'Pending municipal roll valuation (MPRA s10(1))'
                : monthlyRatesZar !== null && Number.isFinite(monthlyRatesZar) && monthlyRatesZar > 0
                  ? formatZar(monthlyRatesZar, { fallback: '—' })
                  : '—'}
            </dd>
          </div>
          <div className="flex flex-col gap-1.5 text-xs pb-1">
            <dt className="text-surface-500">Exclusive use areas</dt>
            <dd className="flex flex-wrap gap-1.5">
              {unit.exclusiveUseAreas.length > 0 ? (
                unit.exclusiveUseAreas.map((eua) => {
                  const isRegisteredDeed = eua.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION';
                  return (
                    <span
                      key={eua.id}
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border',
                        isRegisteredDeed
                          ? 'bg-state-success/10 text-state-success border-state-success/30'
                          : 'bg-state-warning/10 text-state-warning border-state-warning/30',
                      )}
                    >
                      <span>
                        {eua.euaIdentifier} ({eua.euaType})
                      </span>
                      <span className="font-sans text-[10px] font-semibold">
                        • {formatEuaOriginLabel(eua.statutoryOrigin)}
                      </span>
                    </span>
                  );
                })
              ) : (
                <span className="tabular-nums font-mono text-fg-primary">—</span>
              )}
            </dd>
          </div>
        </dl>
        <p className="text-[11px] leading-relaxed text-fg-secondary bg-muted/50 border border-border-default/70 rounded-lg p-2.5">
          {euaDisclaimer}
        </p>
      </section>
    );
  }, [selectedUnitId, sections, feature.zoning, euaDisclaimer, onClearSelectedSectionalUnit]);

  const rosterOrDetail = selectedUnitId ? unitDetail : (
    <>
      {schemeHeader}
      {tier.kind === 'free' ? freeTeaser() : rosterTable()}
    </>
  );

  return scheme ? (
    <div className={cn('flex flex-col gap-4', className)}>
      {rosterOrDetail}
    </div>
  ) : null;
};
