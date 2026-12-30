/**
 * ============================================================
 * FILE: src/components/property/ProvincialFarmComplianceCard.tsx
 * PURPOSE:
 *   Provincial Western Cape farm metadata, SALA Act 70 of 1970 restriction
 *   screening, DWS WARMS Section 21 checklist, and SG 21-digit PRCL_KEY /
 *   FARM_NAME lookup switcher for ParcelDetailPage.
 *
 * RESPONSIBILITIES:
 *   - Display PRCL_KEY, FARM_NAME, PORTION_NO, RD_name, DISTRICT, AREA_M2,
 *     and Chief Surveyor-General diagram link (CSG_link)
 *   - Display deterministic fail-closed SALA Act 70 of 1970 triggers
 *   - Display DWS WARMS & National Water Act Section 21 verification checklist
 *   - Allow searching and jumping to another provincial farm by PRCL_KEY or FARM_NAME
 *
 * ARCHITECTURE ROLE:
 *   Summary-tab agricultural due-diligence surface mounted inside ParcelDetailPage
 *   when the active parcel is a Western Cape provincial farm.
 *
 * KEY ELEMENTS:
 *   - ProvincialFarmComplianceCard (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/agriculturalComplianceService (evaluateAgriculturalCompliance)
 *   - @/services/provincialFarmService (searchProvincialFarms, ProvincialFarmRecord)
 *   - @/contexts/ParcelDetailContext (ParcelDetailRecord)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcel (ParcelDetailRecord), onSelectFarm (navigation callback)
 *   Output:
 *     Provincial farm metadata card, SALA + DWS WARMS checklists, and search results
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added catch error handling, inline error banner with retry
 *     action, and empty-results search feedback to the provincial farm switcher.
 *   - 2026-12-29: Created for Western Cape rural farm due diligence.
 *
 * AI AGENT NOTES:
 *   - Use semantic Tailwind v4 tokens only (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never display internal engineering jargon or governance markers.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  MapPin,
  ShieldAlert,
  Droplets,
  ExternalLink,
  Search,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { evaluateAgriculturalCompliance } from '@/services/agriculturalComplianceService';
import {
  searchProvincialFarms,
  type ProvincialFarmRecord,
} from '@/services/provincialFarmService';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';
import { cn } from '@/lib/utils';

export interface ProvincialFarmComplianceCardProps {
  parcel: ParcelDetailRecord;
  onSelectFarm?: (farm: ProvincialFarmRecord) => void;
  searchFarms?: typeof searchProvincialFarms;
  className?: string;
}

export const ProvincialFarmComplianceCard: React.FC<ProvincialFarmComplianceCardProps> = ({
  parcel,
  onSelectFarm,
  searchFarms = searchProvincialFarms,
  className,
}) => {
  const props = (parcel.properties ?? {}) as Record<string, unknown>;
  const prclKey = String(props.PRCL_KEY ?? parcel.prclKey ?? '').trim() || 'Unverified';
  const farmName = String(props.FARM_NAME ?? parcel.farmName ?? '').trim() || `Portion ${parcel.erfNumber}`;
  const portionNo = String(props.PORTION_NO ?? parcel.portionNo ?? parcel.erfNumber ?? '').trim() || 'Unverified';
  const rdName = String(props.RD_name ?? parcel.rdName ?? '').trim() || 'Unverified';
  const district = String(props.DISTRICT ?? props.DISTRICT_N ?? parcel.district ?? '').trim() || 'Western Cape';
  const municipality = String(props.MUNICNAME ?? props.MUNICIPALITY ?? parcel.municipality ?? '').trim() || district;
  const csgLink = String(props.CSG_link ?? parcel.csgLink ?? '').trim() || null;
  const areaM2Raw = Number(props.AREA_M2 ?? props.GEOM_AREA ?? parcel.areaSqm ?? parcel.extentM2 ?? NaN);
  const areaM2 = Number.isFinite(areaM2Raw) && areaM2Raw > 0 ? areaM2Raw : null;

  const compliance = useMemo(
    () =>
      evaluateAgriculturalCompliance({
        prclKey: prclKey !== 'Unverified' ? prclKey : null,
        farmName,
        portionNo,
        rdName: rdName !== 'Unverified' ? rdName : null,
        district,
        municipality,
        areaM2,
        zoningCode: parcel.zoning ?? null,
      }),
    [prclKey, farmName, portionNo, rdName, district, municipality, areaM2, parcel.zoning]
  );

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProvincialFarmRecord[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');

  const executeSearch = async (searchTerm: string) => {
    setIsSearching(true);
    setSearchError(null);
    setLastSearchedQuery(searchTerm);
    try {
      const matches = await searchFarms(searchTerm, 6);
      setResults(matches);
      setHasSearched(true);
    } catch {
      setResults([]);
      setHasSearched(true);
      setSearchError(
        'Unable to look up Western Cape farms right now. Check your connection and try again.'
      );
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearch = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    await executeSearch(query);
  };

  return (
    <div
      data-testid="provincial-farm-compliance-card"
      className={cn('space-y-6', className)}
    >
      {/* Provincial Farm SG21 Metadata Card */}
      <div className="bg-surface-50 rounded-xl border border-surface-200 p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-primary-600 block">
              Western Cape Provincial Cadastre
            </span>
            <h2 className="text-lg font-bold text-surface-900 mt-0.5">
              {farmName} — Portion {portionNo}
            </h2>
          </div>
          {csgLink && (
            <a
              href={csgLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-primary-500/30 bg-primary-500/10 text-primary-700 text-xs font-semibold hover:bg-primary-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              Chief Surveyor-General Diagram
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">SG21 Parcel Key (PRCL_KEY)</span>
            <span className="font-mono font-semibold text-surface-900 break-all">{prclKey}</span>
          </div>
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">Registration Division (RD_name)</span>
            <span className="font-semibold text-surface-900">{rdName}</span>
          </div>
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">District / Municipality</span>
            <span className="font-semibold text-surface-900 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-surface-500 shrink-0" aria-hidden="true" />
              {district} ({municipality})
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">Farm Extent (AREA_M2)</span>
            <span className="font-mono font-semibold text-surface-900">
              {areaM2 !== null
                ? `${Math.round(areaM2).toLocaleString('en-ZA')} m² (${(areaM2 / 10_000).toFixed(2)} ha)`
                : 'Unverified'}
            </span>
          </div>
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">Portion Number</span>
            <span className="font-mono font-semibold text-surface-900">{portionNo}</span>
          </div>
          <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
            <span className="text-[11px] uppercase font-bold text-surface-500 block">Farm Name</span>
            <span className="font-semibold text-surface-900">{farmName}</span>
          </div>
        </div>

        {/* Provincial Farm Quick-Search Switcher */}
        {onSelectFarm && (
          <div className="pt-3 border-t border-surface-200 space-y-2.5">
            <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
              <label htmlFor="provincial-farm-search" className="sr-only">
                Search Western Cape farm by PRCL_KEY or FARM_NAME
              </label>
              <input
                id="provincial-farm-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Western Cape farm by PRCL_KEY, FARM_NAME, RD_name, or DISTRICT..."
                className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-surface-50 text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <button
                type="submit"
                disabled={isSearching}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-surface-50 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                {isSearching ? 'Searching...' : 'Find Farm'}
              </button>
            </form>
            {searchError && (
              <div
                role="alert"
                data-testid="provincial-farm-search-error"
                className="rounded-lg border border-state-error-border bg-state-error-bg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-state-error"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">{searchError}</p>
                </div>
                <button
                  type="button"
                  disabled={isSearching}
                  onClick={() => {
                    void executeSearch(lastSearchedQuery);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-state-error-border bg-elevated text-fg-primary hover:bg-muted text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Retry
                </button>
              </div>
            )}
            {!isSearching && !searchError && hasSearched && results.length === 0 && (
              <div
                role="status"
                data-testid="provincial-farm-search-empty"
                className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary space-y-1"
              >
                <p className="font-semibold text-fg-primary">
                  No matching Western Cape farms found
                  {lastSearchedQuery.trim() ? ` for "${lastSearchedQuery.trim()}"` : ''}.
                </p>
                <p className="text-fg-muted">
                  Try searching by 21-digit parcel key, farm name, registration division, or district (for example, Beaufort West or Stellenbosch).
                </p>
              </div>
            )}
            {results.length > 0 && (
              <ul className="divide-y divide-surface-200 rounded-lg border border-surface-200 bg-surface-50">
                {results.map((farm) => (
                  <li key={farm.prclKey}>
                    <button
                      type="button"
                      onClick={() => onSelectFarm(farm)}
                      className="w-full text-left px-3 py-2.5 min-h-[44px] hover:bg-surface-100 flex items-center justify-between gap-2 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <span>
                        <strong className="text-surface-900">{farm.farmName}</strong> · Portion {farm.portionNo} ({farm.district})
                      </span>
                      <span className="font-mono text-surface-500">{farm.prclKey}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* SALA Act 70 of 1970 & DWS WARMS Compliance Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* SALA Screening */}
        <div className="bg-surface-50 rounded-xl border border-surface-200 p-6 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-surface-900">
                  SALA Act 70 of 1970 Screening
                </h3>
                <p className="text-xs text-surface-500">
                  Subdivision of Agricultural Land Act 70 of 1970
                </p>
              </div>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-state-warning/15 text-state-warning border border-state-warning/30 shrink-0">
              {compliance.sala.statusLabel}
            </span>
          </div>

          <ul className="space-y-2.5">
            {compliance.sala.triggers.map((trigger) => (
              <li
                key={trigger.code}
                className="p-3 rounded-lg bg-surface-100 border border-surface-200 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-surface-900">{trigger.label}</span>
                  <span
                    className={cn(
                      'text-[10px] font-bold uppercase px-2 py-0.5 rounded-full',
                      trigger.triggered
                        ? 'bg-state-warning/15 text-state-warning'
                        : 'bg-surface-200 text-surface-600'
                    )}
                  >
                    {trigger.triggered ? 'Triggered' : 'Verify'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-surface-500">{trigger.statutoryReference}</p>
                <p className="text-xs text-surface-700 leading-relaxed">{trigger.detail}</p>
              </li>
            ))}
          </ul>

          <div className="p-3 rounded-lg bg-state-warning/10 border border-state-warning/25 text-xs text-surface-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <p>{compliance.sala.advisoryNotice}</p>
          </div>
        </div>

        {/* DWS WARMS & National Water Act Section 21 Checklist */}
        <div className="bg-surface-50 rounded-xl border border-surface-200 p-6 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Droplets className="w-5 h-5 text-state-info shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-bold text-surface-900">
                  DWS WARMS &amp; NWA Section 21 Checklist
                </h3>
                <p className="text-xs text-surface-500">
                  National Water Act 36 of 1998 Water-Use Verification
                </p>
              </div>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-state-info/15 text-state-info border border-state-info/30 shrink-0">
              {compliance.warms.verifiedCount}/{compliance.warms.totalCount} Verified
            </span>
          </div>

          <ul className="space-y-2.5">
            {compliance.warms.items.map((item) => (
              <li
                key={item.id}
                className="p-3 rounded-lg bg-surface-100 border border-surface-200 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-surface-900 flex items-center gap-1.5">
                    {item.status === 'verified' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-state-warning shrink-0" aria-hidden="true" />
                    )}
                    {item.title}
                  </span>
                  <span className="text-[10px] font-mono font-bold uppercase text-surface-500 shrink-0">
                    {item.section} · {item.status}
                  </span>
                </div>
                <p className="text-xs text-surface-700 leading-relaxed">{item.requirement}</p>
              </li>
            ))}
          </ul>

          <div className="p-3 rounded-lg bg-state-info/10 border border-state-info/25 text-xs text-surface-800">
            <p>{compliance.warms.advisoryNotice}</p>
          </div>
        </div>
      </div>
    </div>
  );
};
