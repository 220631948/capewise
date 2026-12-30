/**
 * ============================================================
 * FILE: src/components/commercial/ProvincialFarmQuickScreener.tsx
 * PURPOSE:
 *   Reusable, compact, unauthenticated Western Cape provincial farm lookup
 *   and agricultural compliance quick-screener widget. Lets rural buyers
 *   search by PRCL_KEY, FARM_NAME, or DISTRICT, preview deterministic
 *   fail-closed SALA Act 70 of 1970 and DWS WARMS Section 21 results, and
 *   launch PROVINCIAL_FARM guest checkout.
 *
 * RESPONSIBILITIES:
 *   - Search seeded Western Cape provincial farms via searchProvincialFarms
 *   - Evaluate deterministic fail-closed SALA & DWS WARMS compliance via
 *     evaluateAgriculturalCompliance
 *   - Display statutory disclaimer and getPopiaWarrantyNotice()
 *   - Trigger PROVINCIAL_FARM checkout via onBuyDossier(farm)
 *   - Optionally focus a selected farm on /app/map via onFocusFarm(farm)
 *   - Support 'editorial' (/rates) and 'workspace' (/app/map) visual variants
 *     using semantic Tailwind v4 tokens only
 *
 * ARCHITECTURE ROLE:
 *   Shared unauthenticated rural screening widget mounted as a secondary
 *   section on RatesCalculatorPage (/rates) and inside LeftDiscoveryRail on
 *   MapPage (/app/map).
 *
 * KEY ELEMENTS:
 *   - ProvincialFarmQuickScreener (exported React.FC)
 *   - ProvincialFarmQuickScreenerProps
 *   - toProvincialFarmCheckoutMetadata (helper converting ProvincialFarmRecord)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/provincialFarmService (searchProvincialFarms, ProvincialFarmRecord)
 *   - @/services/agriculturalComplianceService (evaluateAgriculturalCompliance)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (type-only: ProvincialFarmCheckoutMetadata)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: user search query (PRCL_KEY / FARM_NAME / DISTRICT)
 *   Output: fail-closed SALA & DWS WARMS preview + onBuyDossier(farm) handoff
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for Western Cape provincial farm guest screening
 *     and PROVINCIAL_FARM checkout launch on /rates and /app/map.
 *
 * AI AGENT NOTES:
 *   - Never import provincialFarmDossierSeal.ts or node:crypto here.
 *   - Keep all copy free of internal engineering jargon and governance markers.
 *   - Use semantic Tailwind v4 tokens only (no raw hex, no surface-950).
 * ============================================================
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Search,
  MapPin,
  ShieldAlert,
  Droplets,
  FileText,
  Shield,
  AlertCircle,
  RefreshCw,
  Compass,
  Clock,
} from 'lucide-react';
import {
  searchProvincialFarms,
  type ProvincialFarmRecord,
} from '@/services/provincialFarmService';
import { evaluateAgriculturalCompliance } from '@/services/agriculturalComplianceService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import type { ProvincialFarmCheckoutMetadata } from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { cn } from '@/lib/utils';

export interface ProvincialFarmQuickScreenerProps {
  /** Visual styling variant: 'editorial' for /rates, 'workspace' for /app/map */
  variant?: 'editorial' | 'workspace';
  /** Triggered when the visitor clicks Buy Provincial Farm Dossier */
  onBuyDossier: (farm: ProvincialFarmRecord) => void;
  /** Optional callback to fly/focus the map viewport on the selected farm */
  onFocusFarm?: (farm: ProvincialFarmRecord) => void;
  className?: string;
}

export function toProvincialFarmCheckoutMetadata(
  farm: ProvincialFarmRecord
): ProvincialFarmCheckoutMetadata {
  return {
    prclKey: farm.prclKey,
    farmName: farm.farmName,
    portionNo: farm.portionNo,
    district: farm.district,
    municipality: farm.municipality,
    rdName: farm.rdName,
    areaM2: farm.areaM2,
    csgLink: farm.csgLink,
    coordinates: farm.coordinates,
  };
}

const QUICK_SEARCH_PRESETS = ['Stellenbosch', 'Paarl', 'Swartland', 'Overberg'] as const;

export const ProvincialFarmQuickScreener: React.FC<ProvincialFarmQuickScreenerProps> = ({
  variant = 'editorial',
  onBuyDossier,
  onFocusFarm,
  className,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProvincialFarmRecord[]>([]);
  const [selectedFarm, setSelectedFarm] = useState<ProvincialFarmRecord | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const isEditorial = variant === 'editorial';
  const provincialTier = DOSSIER_TIERS.PROVINCIAL_FARM;

  const runSearch = useCallback(async (rawTerm: string) => {
    setIsSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const matches = await searchProvincialFarms(rawTerm.trim(), 6);
      setResults(matches);
      setSelectedFarm((prev) => {
        if (prev && matches.some((m) => m.prclKey === prev.prclKey)) {
          return prev;
        }
        return matches.length > 0 ? matches[0] : null;
      });
    } catch {
      setSearchError('Unable to load Western Cape farm parcels right now. Please try again.');
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  }, []);

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handlePresetClick = (preset: string) => {
    setQuery(preset);
    void runSearch(preset);
  };

  const compliance = useMemo(() => {
    if (!selectedFarm) return null;
    return evaluateAgriculturalCompliance({
      prclKey: selectedFarm.prclKey,
      farmName: selectedFarm.farmName,
      portionNo: selectedFarm.portionNo,
      rdName: selectedFarm.rdName,
      district: selectedFarm.district,
      municipality: selectedFarm.municipality,
      areaM2: selectedFarm.areaM2,
      zoningCode: 'Agricultural',
    });
  }, [selectedFarm]);

  const triggeredSalaCount = compliance
    ? compliance.sala.triggers.filter((t) => t.triggered).length
    : 0;

  return (
    <section
      aria-labelledby={`provincial-farm-screener-heading-${variant}`}
      data-testid="provincial-farm-quick-screener"
      className={cn(
        'rounded-xl border border-border-default bg-elevated text-fg-primary space-y-4',
        isEditorial ? 'p-5 sm:p-6' : 'p-3.5',
        className
      )}
    >
      {/* Header */}
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-state-success">
          <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Western Cape Rural Cadastre
        </div>
        <h2
          id={`provincial-farm-screener-heading-${variant}`}
          className={cn(
            'font-bold text-fg-primary',
            isEditorial ? 'text-base sm:text-lg' : 'text-sm'
          )}
        >
          Western Cape Provincial Farm Lookup &amp; Compliance Screener
        </h2>
        <p className="text-xs leading-relaxed text-fg-secondary">
          Evaluating an agricultural portion outside Cape Town? Search by SG21 PRCL_KEY, farm name,
          or district to preview fail-closed SALA Act 70 of 1970 triggers and DWS WARMS Section 21
          water-use checks, then order a sealed {provincialTier.shortLabel} dossier without signing in.
        </p>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div className={cn('flex gap-2', isEditorial ? 'flex-col sm:flex-row' : 'flex-col')}>
          <label htmlFor={`farm-quick-search-${variant}`} className="sr-only">
            Search Western Cape farm by PRCL_KEY, FARM_NAME, or DISTRICT
          </label>
          <input
            id={`farm-quick-search-${variant}`}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PRCL_KEY, farm name, or district (e.g. Stellenbosch)…"
            className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-muted text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary"
          >
            {isSearching ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isSearching ? 'Searching…' : 'Screen Farm'}</span>
          </button>
        </div>

        {/* Quick district presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-fg-secondary">
            Try district:
          </span>
          {QUICK_SEARCH_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => handlePresetClick(preset)}
              className="inline-flex items-center min-h-[44px] px-2.5 py-1 rounded-md border border-border-default bg-muted text-xs font-medium text-fg-secondary hover:text-fg-primary hover:bg-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              {preset}
            </button>
          ))}
        </div>
      </form>

      {/* Error State */}
      {searchError && (
        <div
          role="alert"
          className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 flex items-start justify-between gap-2 text-xs text-state-error"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{searchError}</span>
          </div>
          <button
            type="button"
            onClick={() => void runSearch(query)}
            className="shrink-0 min-h-[44px] px-2.5 rounded-md border border-state-error/40 font-semibold hover:bg-state-error/15 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Empty State */}
      {hasSearched && !isSearching && !searchError && results.length === 0 && (
        <div className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary">
          No Western Cape farm parcels matched &ldquo;{query.trim()}&rdquo;. Try searching by
          district (e.g. Stellenbosch, Paarl, Swartland) or SG21 PRCL_KEY.
        </div>
      )}

      {/* Matching Farm Selector List */}
      {results.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
            Matching Western Cape Farms ({results.length})
          </p>
          <ul className="divide-y divide-border-default rounded-lg border border-border-default bg-muted/50 overflow-hidden">
            {results.map((farm) => {
              const isSelected = selectedFarm?.prclKey === farm.prclKey;
              return (
                <li key={farm.prclKey}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedFarm(farm)}
                    className={cn(
                      'w-full text-left px-3 py-2 min-h-[44px] flex flex-wrap items-center justify-between gap-2 text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                      isSelected
                        ? 'bg-primary-500/15 text-fg-primary'
                        : 'hover:bg-muted text-fg-secondary hover:text-fg-primary'
                    )}
                  >
                    <span className="min-w-0">
                      <strong className="text-fg-primary">
                        {farm.farmName}
                      </strong>{' '}
                      · Ptn {farm.portionNo} ({farm.municipality})
                    </span>
                    <span className="font-mono text-[11px] text-fg-secondary">
                      {farm.prclKey}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Selected Farm Screening Preview */}
      {selectedFarm && compliance && (
        <div
          data-testid="provincial-farm-screening-preview"
          className="rounded-lg border border-border-default bg-muted/60 p-4 space-y-3.5"
        >
          {/* Selected Farm Identity */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-bold text-fg-primary">
                {selectedFarm.farmName} — Portion {selectedFarm.portionNo}
              </p>
              <p className="text-xs text-fg-secondary">
                {selectedFarm.district} · {selectedFarm.municipality}
                {selectedFarm.areaM2 !== null
                  ? ` · ${(selectedFarm.areaM2 / 10_000).toFixed(2)} ha`
                  : ''}
              </p>
              <p className="text-[11px] font-mono break-all text-fg-secondary">
                PRCL_KEY: {selectedFarm.prclKey}
              </p>
            </div>

            {onFocusFarm && selectedFarm.coordinates && (
              <button
                type="button"
                onClick={() => onFocusFarm(selectedFarm)}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg border border-border-default bg-elevated text-xs font-semibold text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                <Compass className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                <span>Zoom to Farm</span>
              </button>
            )}
          </div>

          {/* Fail-closed SALA & DWS WARMS Summary Grid */}
          <div className={cn('grid gap-3', isEditorial ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1')}>
            {/* SALA Act 70 of 1970 */}
            <div className="rounded-lg border border-state-warning/30 bg-elevated p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-state-warning">
                  <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                  SALA Act 70 of 1970
                </span>
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-state-warning/15 text-state-warning">
                  {triggeredSalaCount}/{compliance.sala.triggers.length} Triggers
                </span>
              </div>
              <p className="text-xs font-semibold text-fg-primary">
                {compliance.sala.statusLabel}
              </p>
              <ul className="space-y-1">
                {compliance.sala.triggers.slice(0, 3).map((trigger) => (
                  <li
                    key={trigger.code}
                    className="text-[11px] flex items-center justify-between gap-2 text-fg-secondary"
                  >
                    <span className="truncate">{trigger.label}</span>
                    <span className="shrink-0 font-mono text-[10px] uppercase text-state-warning">
                      {trigger.triggered ? 'Triggered' : 'Verify'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* DWS WARMS Section 21 */}
            <div className="rounded-lg border border-state-info/30 bg-elevated p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-state-info">
                  <Droplets className="w-4 h-4 shrink-0" aria-hidden="true" />
                  DWS WARMS &amp; NWA Section 21
                </span>
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-state-info/15 text-state-info">
                  {compliance.warms.verifiedCount}/{compliance.warms.totalCount} Verified
                </span>
              </div>
              <p className="text-xs font-semibold text-fg-primary">
                Manual DWS Confirmation Required
              </p>
              <ul className="space-y-1">
                {compliance.warms.items.slice(0, 3).map((item) => (
                  <li
                    key={item.id}
                    className="text-[11px] flex items-center justify-between gap-2 text-fg-secondary"
                  >
                    <span className="inline-flex items-center gap-1 truncate">
                      <Clock className="w-3 h-3 text-state-warning shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] uppercase">
                      {item.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* CTA + Fail-Closed Agricultural Tariff Note */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <p className="text-[11px] leading-relaxed text-fg-secondary">
              Agricultural municipal tariffs remain fail-closed (R0 indicative) pending local
              municipality verification. Sealed PDF includes full SALA &amp; DWS WARMS checklists.
            </p>
            <button
              type="button"
              onClick={() => onBuyDossier(selectedFarm)}
              className="shrink-0 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Buy Provincial Farm Dossier (R{provincialTier.priceZar})</span>
            </button>
          </div>
        </div>
      )}

      {/* POPIA Warranty Notice */}
      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-fg-secondary">
        <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{getPopiaWarrantyNotice()}</span>
      </p>
    </section>
  );
};
