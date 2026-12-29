/**
 * ============================================================
 * FILE: src/components/compare/LiveCompareColumn.tsx
 * PURPOSE:
 *   Renders a single side-by-side comparison column driven by a canonical
 *   `ComparisonDossierEntry` snapshot. Displays cadastral, CoCT DMS 2015
 *   planning controls, market & municipal rates, spatial context, user notes,
 *   and provenance metadata in stacked cards without local duplicate fetches.
 *
 * RESPONSIBILITIES:
 *   - Render summary, planning/DMS 2015, market/rates, context, notes, and
 *     provenance cards from the shared `ComparisonDossierEntry`
 *   - Surface DMS 2015 primary uses, consent uses, development controls
 *     (maxFloorFactor, maxCoveragePct, maxHeightM), and indicative statutory notice
 *   - Render computed monthly municipal rates and utility estimates
 *   - Allow item removal via the onRemove callback
 *
 * ARCHITECTURE ROLE:
 *   Presentational column renderer inside `/app/compare`; consumes hydrated
 *   dossier state owned by `CompareContext` and assembled by `ComparePage`.
 *
 * KEY ELEMENTS:
 *   - LiveCompareColumnProps
 *   - LiveCompareColumn (exported React.FC)
 *   - ComparisonCard and DataRow helpers
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (CompareItem, CompareItemType)
 *   - @/services/comparisonDossierService (ComparisonDossierEntry, ScenarioScore,
 *     normalizeParcelToDossierEntry, COCT_DMS_2015_STATUTORY_DISCLAIMER)
 *   - @/components/ui (ProvenanceCard, Skeleton); lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     item, entry (ComparisonDossierEntry), optional score/liveData/isLoading,
 *     getIcon, getProjectName, onRemove
 *   Output:
 *     Rendered comparison column aligned with scenario scores and exports
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added LIVE AREA badge, GV2025 suburb valuation metrics,
 *     and area provenance/retry rendering for hydrated `type: 'area'` items.
 *   - 2026-12-26: Removed component-local `getLiveErfRecordById` fetches and
 *     hardcoded `null` Permitted Uses; now renders directly from
 *     `ComparisonDossierEntry` including DMS 2015 rules and computed rates.
 *   - 2026-12-26: Added optional `onRetry` callback and accessible error notice
 *     with Retry control when parcel loading fails.
 *
 * AI AGENT NOTES:
 *   - Do not reintroduce local `getLiveErfRecordById` calls here; hydration
 *     lives in `CompareContext` + `comparisonDossierService`.
 * ============================================================
 */
import React, { useMemo } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { CompareItem, CompareItemType } from '@/contexts/CompareContext';
import {
  COCT_DMS_2015_STATUTORY_DISCLAIMER,
  normalizeParcelToDossierEntry,
  type ComparisonDossierEntry,
  type ScenarioScore,
} from '@/services/comparisonDossierService';
import { Button, IconButton, ProvenanceCard, Skeleton } from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { captureDeletionFocusContext, scheduleRestoreDeletionFocus } from '@/lib/focusFallback';
import type { NormalizedCompareParcelData } from '@/utils/compareParcelData';

export interface LiveCompareColumnProps {
  item: CompareItem;
  entry?: ComparisonDossierEntry;
  score?: ScenarioScore;
  liveData?: NormalizedCompareParcelData | null;
  isLoading?: boolean;
  getIcon: (type: CompareItemType) => React.ReactNode;
  getProjectName: (projectId?: string | null) => string;
  onRemove: (id: string) => void;
  onRetry?: (id: string) => void;
  fallbackFocusRef?: React.RefObject<HTMLElement | null>;
}

const ComparisonCard = ({ children }: { children: React.ReactNode }) => (
  <div className="bg-surface-50 border border-surface-200 rounded-lg p-4 shadow-sm h-[220px] overflow-y-auto flex flex-col gap-3">
    {children}
  </div>
);

const DataRow = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5">
    <span className="text-[11px] font-medium text-surface-500 uppercase tracking-tight">{label}</span>
    <span className="text-sm text-surface-900 leading-snug">{value}</span>
  </div>
);

const MissingValue = () => (
  <span className="italic text-surface-400">Not available from source</span>
);

function formatControlsSummary(entry: ComparisonDossierEntry): string | null {
  const rules = entry.dmsRules;
  if (!rules) return null;
  const parts: string[] = [];
  if (rules.maxFloorFactor !== null) parts.push(`FAR ${rules.maxFloorFactor}`);
  if (rules.maxCoveragePct !== null) parts.push(`Coverage ${rules.maxCoveragePct}%`);
  if (rules.maxHeightM !== null) parts.push(`Height ${rules.maxHeightM}m`);
  return parts.length > 0 ? parts.join(' • ') : null;
}

export const LiveCompareColumn: React.FC<LiveCompareColumnProps> = ({
  item,
  entry: suppliedEntry,
  score,
  liveData: liveDataProp,
  isLoading: isLoadingProp,
  getIcon,
  getProjectName,
  onRemove,
  onRetry,
  fallbackFocusRef,
}) => {
  const entry = useMemo(() => {
    if (suppliedEntry) return suppliedEntry;
    if (liveDataProp !== undefined) {
      return normalizeParcelToDossierEntry({
        ...item,
        data: liveDataProp ?? undefined,
      });
    }
    return normalizeParcelToDossierEntry(item);
  }, [suppliedEntry, liveDataProp, item]);

  const isLoading = isLoadingProp ?? entry.hydrationStatus === 'loading';
  const hasHydrationError =
    !isLoading && (entry.hydrationStatus === 'error' || Boolean(entry.hydrationError));
  const isHydratedLive =
    (entry.type === 'parcel' || entry.type === 'area') &&
    (entry.hydrationStatus === 'hydrated' || entry.hydrationStatus === 'partial') &&
    entry.provenance.verificationStatus !== 'unverified';

  const valueOrDefault = (val: React.ReactNode) => val || <MissingValue />;
  const controlsSummary = formatControlsSummary(entry);

  return (
    <div className="w-[300px] sm:w-[350px] shrink-0 flex flex-col gap-6">
      {/* Column Header */}
      <div
        className={`bg-surface-50 border text-center border-surface-200 rounded-lg p-4 shadow-sm relative group h-[72px] flex flex-col items-center justify-center ${
          isHydratedLive ? 'border-state-success-border bg-state-success/10' : ''
        }`}
      >
        <IconButton
          type="button"
          size="compact"
          icon={X}
          label="Remove from comparison"
          onClick={(e) => {
            const focusContext = captureDeletionFocusContext(e.currentTarget);
            onRemove(item.id);
            scheduleRestoreDeletionFocus(focusContext, () => fallbackFocusRef?.current ?? null);
          }}
          className="absolute -top-2 -right-2 bg-surface-50 border border-surface-200 rounded-full text-surface-400 hover:text-state-error shadow-sm reveal-on-hover-or-focus"
        />
        <div className="flex items-center justify-center gap-2 mb-1">
          {getIcon(item.type)}
          <span
            className={`text-xs font-semibold uppercase tracking-wider ${
              isHydratedLive ? 'text-state-success' : 'text-surface-500'
            }`}
          >
            {isHydratedLive
              ? entry.type === 'area'
                ? 'LIVE AREA'
                : 'LIVE PARCEL'
              : item.type.replace('-', ' ')}
          </span>
          {score && score.total !== null && (
            <span className="rounded-full bg-primary-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-primary-700 dark:text-primary-300">
              #{score.rank} • {score.total}/100
            </span>
          )}
        </div>
        <h3 className="font-semibold text-surface-900 truncate w-full text-center" title={entry.title}>
          {entry.title}
        </h3>
      </div>

      {/* Summary */}
      <ComparisonCard>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            {hasHydrationError && (
              <InlineAlert variant="error" className="p-2.5 text-xs">
                <p className="leading-snug">
                  {entry.hydrationError ||
                    (entry.type === 'area'
                      ? 'Unable to load live municipal suburb record.'
                      : 'Unable to load live municipal parcel record.')}
                </p>
                {onRetry && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRetry(item.id)}
                    className="mt-1.5 h-7 px-2.5 text-xs"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Retry
                  </Button>
                )}
              </InlineAlert>
            )}
            <DataRow label="Identifier" value={valueOrDefault(entry.erfNumber || entry.id)} />
            <DataRow
              label="Location Context"
              value={valueOrDefault(entry.address || entry.suburb || entry.allotmentArea)}
            />
            <DataRow label="Project" value={getProjectName(item.projectId)} />
          </>
        )}
      </ComparisonCard>

      {/* Planning & DMS 2015 Zoning */}
      <ComparisonCard>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : entry.zoningCode || entry.zoningName ? (
          <>
            <DataRow
              label="Base Zone"
              value={
                entry.zoningCode && entry.zoningName && entry.zoningName !== entry.zoningCode
                  ? `${entry.zoningCode} — ${entry.zoningName}`
                  : valueOrDefault(entry.zoningCode || entry.zoningName)
              }
            />
            <DataRow label="Zoning Category" value={valueOrDefault(entry.zoningCategory)} />
            <DataRow
              label="DMS 2015 Primary Uses"
              value={
                entry.dmsRules && entry.dmsRules.primaryUses.length > 0 ? (
                  entry.dmsRules.primaryUses.join(', ')
                ) : (
                  <MissingValue />
                )
              }
            />
            <DataRow
              label="DMS 2015 Consent Uses"
              value={
                entry.dmsRules && entry.dmsRules.consentUses.length > 0 ? (
                  entry.dmsRules.consentUses.slice(0, 6).join(', ')
                ) : (
                  <span className="italic text-surface-400">None listed</span>
                )
              }
            />
            {controlsSummary && (
              <DataRow label="Development Controls" value={controlsSummary} />
            )}
            <p className="text-[11px] leading-snug text-surface-500 border-t border-surface-200 pt-2">
              {entry.dmsRules?.statutoryNotice || COCT_DMS_2015_STATUTORY_DISCLAIMER}
            </p>
          </>
        ) : (
          <>
            <DataRow
              label="Zoning Rules"
              value="Zoning and planning rules are not yet connected to a verified source."
            />
            <DataRow label="DMS 2015 Primary Uses" value={<MissingValue />} />
            <p className="text-[11px] leading-snug text-surface-500 border-t border-surface-200 pt-2">
              {COCT_DMS_2015_STATUTORY_DISCLAIMER}
            </p>
          </>
        )}
      </ComparisonCard>

      {/* Market & Municipal Rates */}
      <ComparisonCard>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : entry.type === 'area' &&
          (entry.valuationZar !== null ||
            entry.zarPerSqm != null ||
            entry.propertyCount != null ||
            entry.valueChangePct != null) ? (
          <>
            {entry.valuationZar !== null && (
              <DataRow
                label="Median Valuation (GV2025)"
                value={`R ${Math.round(entry.valuationZar).toLocaleString('en-ZA')}`}
              />
            )}
            {entry.zarPerSqm != null && (
              <DataRow
                label="Median Rate per m²"
                value={`R ${Math.round(entry.zarPerSqm).toLocaleString('en-ZA')} / m²`}
              />
            )}
            {entry.propertyCount != null && (
              <DataRow
                label="Rated Properties (GV2025)"
                value={entry.propertyCount.toLocaleString('en-ZA')}
              />
            )}
            {entry.valueChangePct != null && (
              <DataRow
                label="Valuation Roll Change"
                value={`${entry.valueChangePct >= 0 ? '+' : ''}${entry.valueChangePct.toFixed(1)}%`}
              />
            )}
          </>
        ) : entry.valuationZar !== null ? (
          <>
            <DataRow
              label="Official Valuation"
              value={`R ${Math.round(entry.valuationZar).toLocaleString('en-ZA')}`}
            />
            {entry.monthlyRatesZar !== null && (
              <DataRow
                label="Monthly Municipal Rates"
                value={`R ${Math.round(entry.monthlyRatesZar).toLocaleString('en-ZA')} / mo`}
              />
            )}
            {entry.totalMonthlyUtilityEstimateZar !== null && (
              <DataRow
                label="Total Utility + Rates Est."
                value={`R ${Math.round(entry.totalMonthlyUtilityEstimateZar).toLocaleString('en-ZA')} / mo`}
              />
            )}
            {entry.valuationBand && (
              <DataRow label="CoCT Valuation Band" value={entry.valuationBand} />
            )}
          </>
        ) : (
          <DataRow
            label="Market Status"
            value={entry.hydrationError ? `Partial data: ${entry.hydrationError}` : 'No market valuation available from source.'}
          />
        )}
      </ComparisonCard>

      {/* Context & Accessibility */}
      <ComparisonCard>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <DataRow
              label="Suburb / Allotment"
              value={valueOrDefault(entry.suburb || entry.allotmentArea)}
            />
            <DataRow label="Municipality" value={valueOrDefault(entry.municipality)} />
            {entry.center && (
              <DataRow
                label="Coordinates (EPSG:4326)"
                value={`[${entry.center.lng.toFixed(4)}, ${entry.center.lat.toFixed(4)}]`}
              />
            )}
            {entry.type === 'area' && entry.propertyCount != null ? (
              <DataRow
                label="Rated Properties (GV2025)"
                value={entry.propertyCount.toLocaleString('en-ZA')}
              />
            ) : (
              <DataRow
                label="Area (m²)"
                value={
                  entry.extentM2 !== null ? (
                    `${Math.round(entry.extentM2).toLocaleString('en-ZA')} m²`
                  ) : (
                    <MissingValue />
                  )
                }
              />
            )}
          </>
        )}
      </ComparisonCard>

      {/* Notes */}
      <ComparisonCard>
        <DataRow label="Notes" value={entry.notes || 'No user notes available.'} />
      </ComparisonCard>

      {/* Provenance */}
      <ComparisonCard>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="space-y-2">
            <ProvenanceCard
              source={{
                id: entry.provenance.sourceId,
                sourceId: entry.provenance.sourceId,
                name: entry.provenance.sourceName,
                websiteUrl: isHydratedLive
                  ? entry.type === 'area'
                    ? 'https://odp-cctegis.opendata.arcgis.com/'
                    : 'https://odp.capetown.gov.za/'
                  : '#',
                category: isHydratedLive
                  ? entry.type === 'area'
                    ? 'market'
                    : 'cadastre'
                  : 'registry',
                coverage: entry.municipality || 'City of Cape Town',
                isPublic: isHydratedLive,
                purposeDesc: isHydratedLive
                  ? entry.type === 'area'
                    ? 'Verified GV2025 suburb valuation roll metrics.'
                    : 'Verified live municipal record powering scoring and exports.'
                  : 'Awaiting live municipal verification.',
                licenseNote: isHydratedLive
                  ? entry.type === 'area'
                    ? 'CCT Open Data License'
                    : 'Public Domain'
                  : 'Pending',
                qualityBadge: isHydratedLive ? 'Verified' : 'unknown',
              }}
            />
            <div className="text-[11px] text-surface-500 space-y-0.5 pt-1 border-t border-surface-200">
              <p>
                <span className="font-semibold text-surface-700">Verification:</span>{' '}
                {entry.provenance.verificationStatus}
              </p>
              <p className="font-mono">
                <span className="font-sans font-semibold text-surface-700">Retrieved:</span>{' '}
                {entry.provenance.retrievedAt.slice(0, 19).replace('T', ' ')} UTC
              </p>
            </div>
          </div>
        )}
      </ComparisonCard>
    </div>
  );
};
