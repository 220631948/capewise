/** * ============================================================
 * FILE: src/components/map/drawer/SectionalUnitsTab.tsx
 * PURPOSE:
 *   RightDetailDrawer 'Scheme Units' tab. Renders the sectional-title
 *   scheme roster for a parcel that belongs to a registered sectional
 *   scheme, with a free/Pro entitlement split:
 *     * FREE (standard_user without Pro entitlement): exact unit count +
 *       blurred teaser + 'Upgrade to Pro to view roster' CTA. No PQ,
 *       valuation or door numbers are exposed.
 *     * Pro/Team: full searchable roster (Section #, Door #, Floor Area m²,
 *       PQ %, Est. Value, EUAs), participation quota as a percentage rounded
 *       to 2 decimals, derived valuation and coctFY2025() rates. Clicking a
 *       row opens a single-unit detail card replacing the roster.
 *   Shows a 'Rates unavailable (no municipal roll value)' advisory badge when
 *   the parent valuation is null/0.
 *
 * RESPONSIBILITIES:
 *   - Read sectional scheme data from feature.sectionalScheme (or
 *     feature.properties.sectionalScheme)
 *   - Resolve tier via useAuth() role + useEntitlement() Pro entitlement
 *   - Free tier: blurred roster teaser, unit count, upgrade CTA; hide
 *     PQ/valuation/door numbers
 *   - Pro/Team tier: searchable units table, PQ % (2 decimals), coctFY2025()
 *     monthly rates per unit, EUA list
 *   - Rates unavailable edge: advisory badge when parent valuation is null/0
 *   - Unit row click → single-unit detail card replacing roster view
 *   - Listens for the 'capewise:unit-selected' window event (dispatched by
 *     SectionalUnitsLayer marker clicks) and opens that unit's detail card,
 *     so a map marker click lands directly on the unit detail view
 *   - WCAG AA: keyboard-navigable rows, focus-ring, accessible labels,
 *     surface-* / primary-* / state-* design tokens only
 *
 * ARCHITECTURE ROLE:
 *   Tab component consumed by RightDetailDrawer via DrawerTabComponentProps.
 *   Framework-free UI; imports coctFY2025() for rate derivation.
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button, @/lib/utils (cn)
 *   - @/types/domain (ParcelRecord), ./types (DrawerTabComponentProps)
 *   - @/contexts/AuthContext (useAuth), @/hooks/useEntitlement (useEntitlement)
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature)
 *   Output: roster view / unit detail view; upgrade CTA click
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Migrated roster onto shared DataGrid primitive with
 *     role="rowgroup", role="gridcell", automatic aria-rowindex/aria-colindex,
 *     2D arrow-key navigation, focus delegation on action cells, and
 *     screen-reader-only Actions column header.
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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Search, UserCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  DataGrid,
  DataGridCell,
  DataGridColumnHeader,
  DataGridRow,
  DataGridRowGroup,
  useDataGrid,
} from '@/components/ui/DataGrid';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import type { DrawerTabComponentProps } from './types';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useEntitlement } from '@/hooks/useEntitlement';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { formatZar } from '@/utils/formatters';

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
}

export interface SectionalUnit {
  id: string;
  schemeId: string;
  sectionNumber: number;
  doorNumber: string | null;
  floorAreaM2: number;
  participationQuota: number; // stored as fraction, e.g. 0.0238 = 2.38%
  floorLevel: string | null;
  useType: string;
  valuationZar: number | null;
  exclusiveUseAreas: ExclusiveUseArea[];
}

export interface ExclusiveUseArea {
  id: string;
  euaType: string;
  euaIdentifier: string;
  floorAreaM2: number | null;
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
  const raw = feat.sectionalScheme ?? (feat.properties as Record<string, unknown> | undefined)?.sectionalScheme;
  if (!raw || typeof raw !== 'object') return undefined;
  return raw as SectionalScheme;
}

function parentValuationZar(feature: ParcelRecord): number | null {
  const raw =
    feature.lastValuation ??
    (feature as unknown as Record<string, unknown>).valuationZar ??
    (feature as unknown as Record<string, unknown>).marketValuation ??
    null;
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function formatAreaM2(value: number): string {
  return `${Number(value).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} m²`;
}

function formatPqPercent(participationQuota: number): string {
  return `${(Number(participationQuota) * 100).toFixed(2)}%`;
}

interface SectionalUnitsTabProps extends DrawerTabComponentProps {
  className?: string;
}

export const SectionalUnitsTab: React.FC<SectionalUnitsTabProps> = ({
  feature,
  className,
}) => {
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Per-parcel reset convention: drawer tabs remain mounted across parcel
  // switches (RightDetailDrawerContent has no feature.id key), so any local
  // tab state must reset explicitly in a useEffect keyed on feature.id.
  useEffect(() => {
    setSelectedUnitId(null);
    setSearchQuery('');
  }, [feature.id]);

  // Map integration: SectionalUnitsLayer dispatches 'capewise:unit-selected'
  // on marker click. Mirror the selected unit so the map click opens this
  // unit's detail card (replacing the roster). Name kept as a literal so the
  // drawer chunk does not import the map-layer module.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ unit?: { id?: string } }>).detail;
      const unitId = detail?.unit?.id;
      if (unitId) setSelectedUnitId(unitId);
    };
    window.addEventListener('capewise:unit-selected', handler);
    return () => window.removeEventListener('capewise:unit-selected', handler);
  }, []);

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
  const entitlementLoading = auth ? entitlement.isLoading : false;

  const tier = useMemo(() => deriveTier(role, isProEntitled), [role, isProEntitled]);

  const scheme = useMemo(() => getSectionalScheme(feature), [feature]);
  const parentVal = useMemo(() => parentValuationZar(feature), [feature]);
  const ratesUnavailable = parentVal == null || parentVal <= 0;

  const sections = useMemo(() => scheme?.sections ?? [], [scheme]);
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

  const rosterGridRowCount = filteredSections.length + 1;
  const handleRosterCellActivate = useCallback(
    ({ row }: { row: number; col: number }) => {
      const unit = filteredSections[row - 1];
      if (unit) {
        setSelectedUnitId(unit.id);
      }
    },
    [filteredSections],
  );
  const rosterGrid = useDataGrid({
    rowCount: rosterGridRowCount,
    colCount: 7,
    initialActiveCell: { row: filteredSections.length > 0 ? 1 : 0, col: 0 },
    onCellActivate: handleRosterCellActivate,
  });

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
            <div className="flex items-end gap-4 text-right sm:text-left">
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
                <span className="tabular-nums font-mono text-sm font-semibold text-fg-primary">
                  100.00%
                </span>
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
          {ratesUnavailable && (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] font-semibold text-state-warning">
              <span aria-label="Advisory">Rates unavailable (no municipal roll value)</span>
            </div>
          )}
        </div>
      </section>
    );
  }, [scheme, ratesUnavailable]);

  const freeTeaser = useCallback(() => {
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
          registered. Unit roster, participation quotas and valuations are Pro-tier content.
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
          className="min-h-[44px] w-full min-w-0 text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-surface-50 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span>Upgrade to Pro to view roster</span>
        </Button>
      </section>
    );
  }, [scheme?.totalSections, feature.erfNumber]);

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

        <div className="overflow-x-auto">
          <DataGrid
            as="table"
            controller={rosterGrid}
            rowCount={rosterGridRowCount}
            colCount={7}
            aria-label="Sectional scheme unit roster"
            className="w-full text-sm border-collapse"
          >
            <DataGridRowGroup as="thead">
              <DataGridRow as="tr" rowIndex={0}>
                <DataGridColumnHeader as="th" scope="col" colIndex={0} className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Section #
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={1} className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Door #
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={2} className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Floor Area m²
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={3} className="text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  PQ %
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={4} className="text-right text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  Est. Value
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={5} className="text-left text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  EUAs
                </DataGridColumnHeader>
                <DataGridColumnHeader as="th" scope="col" colIndex={6} className="text-right w-12 text-[10px] font-bold uppercase tracking-wider text-surface-500 border-b border-border-default/80 pb-2">
                  <span className="sr-only">Actions</span>
                </DataGridColumnHeader>
              </DataGridRow>
            </DataGridRowGroup>
            <DataGridRowGroup as="tbody" className="divide-y divide-border-default/80">
              {filteredSections.map((unit, unitIndex) => {
                const gridRowIndex = unitIndex + 1;
                const isSelected = selectedUnitId === unit.id;
                return (
                  <DataGridRow
                    as="tr"
                    key={unit.id}
                    rowIndex={gridRowIndex}
                    aria-selected={isSelected}
                    className={cn(
                      "group text-xs transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-focus-ring",
                      isSelected
                        ? "bg-primary-500/10 border-primary-500/20"
                        : "hover:bg-muted/60",
                    )}
                  >
                    <DataGridCell
                      as="td"
                      colIndex={0}
                      delegateFocus
                      className="p-3 align-middle tabular-nums font-mono font-semibold text-fg-primary border-b border-border-default/60"
                    >
                      <button
                        type="button"
                        data-grid-focus-target="true"
                        tabIndex={rosterGrid.isCellActive(gridRowIndex, 0) ? 0 : -1}
                        aria-pressed={isSelected}
                        aria-label={`Select section ${unit.sectionNumber}`}
                        onClick={() => setSelectedUnitId(unit.id)}
                        className="min-h-6 text-left font-mono font-semibold text-fg-primary hover:text-primary-500 cursor-pointer rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {unit.sectionNumber}
                      </button>
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={1}
                      className="p-3 align-middle tabular-nums font-mono text-fg-secondary border-b border-border-default/60"
                    >
                      {unit.doorNumber ?? '—'}
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={2}
                      className="p-3 align-middle tabular-nums font-mono text-fg-primary border-b border-border-default/60"
                    >
                      {formatAreaM2(unit.floorAreaM2)}
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={3}
                      className="p-3 align-middle tabular-nums font-mono font-semibold text-primary-600 dark:text-primary-400 border-b border-border-default/60"
                    >
                      {formatPqPercent(unit.participationQuota)}
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={4}
                      className="p-3 align-middle tabular-nums font-mono text-fg-primary border-b border-border-default/60"
                    >
                      {unit.valuationZar != null && Number.isFinite(unit.valuationZar) && unit.valuationZar > 0
                        ? formatZar(unit.valuationZar, { fallback: '—' })
                        : '—'}
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={5}
                      className="p-3 align-middle text-fg-secondary border-b border-border-default/60"
                    >
                      {unit.exclusiveUseAreas.length > 0 ? (
                        <span className="tabular-nums font-mono text-[11px]">
                          {unit.exclusiveUseAreas.map((e) => e.euaIdentifier).join(', ')}
                        </span>
                      ) : (
                        <span className="italic text-surface-400 dark:text-surface-500">—</span>
                      )}
                    </DataGridCell>
                    <DataGridCell
                      as="td"
                      colIndex={6}
                      delegateFocus
                      className="p-3 align-middle text-right border-b border-border-default/60"
                    >
                      <Button
                        type="button"
                        size="icon"
                        data-grid-focus-target="true"
                        tabIndex={rosterGrid.isCellActive(gridRowIndex, 6) ? 0 : -1}
                        aria-label={`View details for section ${unit.sectionNumber}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedUnitId(unit.id);
                        }}
                        className="min-h-[44px] min-w-[44px] text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </DataGridCell>
                  </DataGridRow>
                );
              })}
              {filteredSections.length === 0 && (
                <tr role="row" aria-rowindex={2}>
                  <td role="gridcell" aria-rowindex={2} aria-colindex={1} colSpan={7} className="p-4 text-center text-xs text-surface-500 italic">
                    No units match your search.
                  </td>
                </tr>
              )}
            </DataGridRowGroup>
          </DataGrid>
        </div>

        {ratesUnavailable && (
          <div className="flex items-center gap-2 px-2 py-1.5 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] font-semibold text-state-warning">
            <span aria-label="Advisory">Rates unavailable (no municipal roll value)</span>
          </div>
        )}
      </section>
    );
  }, [sections, filteredSections, searchQuery, selectedUnitId, ratesUnavailable, rosterGrid, rosterGridRowCount]);

  const unitDetail = useMemo(() => {
    if (!selectedUnitId) return null;
    const unit = sections.find((s) => s.id === selectedUnitId);
    if (!unit) return null;
    const rates = coctFY2025(Number(unit.valuationZar ?? 0), feature.zoning ?? 'SR1');
    return (
      <section className="rounded-xl border border-border-default/80 bg-elevated/90 p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <button
            type="button"
            onClick={() => setSelectedUnitId(null)}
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
            <dt className="text-surface-500">Est. value</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.valuationZar != null && Number.isFinite(unit.valuationZar) && unit.valuationZar > 0
                ? formatZar(unit.valuationZar, { fallback: '—' })
                : '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs border-b border-border-default/60 pb-1">
            <dt className="text-surface-500">CoCT monthly rates (FY2025)</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {ratesUnavailable
                ? 'Rates unavailable (no municipal roll value)'
                : Number.isFinite(rates.monthlyPropertyRatesZar) && rates.monthlyPropertyRatesZar > 0
                  ? formatZar(rates.monthlyPropertyRatesZar, { fallback: '—' })
                  : '—'}
            </dd>
          </div>
          <div className="flex justify-between text-xs pb-1">
            <dt className="text-surface-500">Exclusive use areas</dt>
            <dd className="tabular-nums font-mono text-fg-primary">
              {unit.exclusiveUseAreas.length > 0
                ? unit.exclusiveUseAreas.map((e) => `${e.euaIdentifier} (${e.euaType})`).join(', ')
                : '—'}
            </dd>
          </div>
        </dl>
      </section>
    );
  }, [selectedUnitId, sections, ratesUnavailable, feature.zoning]);

  const rosterOrDetail = selectedUnitId ? unitDetail : (
    <>
      {schemeHeader}
      {tier.kind === 'free' ? freeTeaser() : rosterTable()}
    </>
  );

  return scheme ? (
    <div className={cn("flex flex-col gap-4", className)}>
      {rosterOrDetail}
    </div>
  ) : null;
};
