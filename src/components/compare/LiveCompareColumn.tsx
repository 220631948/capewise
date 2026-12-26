/**
 * ============================================================
 * FILE: src/components/compare/LiveCompareColumn.tsx
 * PURPOSE:
 *   Renders a single side-by-side comparison column for one compare item.
 *   Consumes centrally hydrated City of Cape Town ERF records and
 *   displays cadastral, planning (including indicative DMS 2015 permitted
 *   and consent uses), market/rates, context, notes, and provenance data
 *   in stacked cards.
 *
 * RESPONSIBILITIES:
 *   - Render hydrated parcel data and loading skeletons passed from ComparePage.
 *   - Resolve indicative CoCT DMS 2015 primary and consent uses from base zoning.
 *   - Compute statutory CoCT monthly municipal rates and utility estimates.
 *   - Show a provenance card for the data source and allow item removal.
 *
 * ARCHITECTURE ROLE:
 *   Presentational column renderer inside the property comparison workflow;
 *   receives normalized compare parcel data from ComparePage/CompareContext.
 *
 * KEY ELEMENTS:
 *   - LiveCompareColumn (exported, typed LiveCompareColumnProps).
 *   - ComparisonCard and DataRow presentational helpers.
 *
 * DEPENDENCIES:
 *   - @/utils/compareParcelData (normalizeCompareParcelRecord, resolveCompareDmsRules).
 *   - @/services/SpatialComputationService (calculateValuation).
 *   - @/components/ui (ProvenanceCard, Skeleton); lucide-react.
 *
 * DATA FLOW:
 *   Input:
 *     item, liveData, isLoading, getIcon, getProjectName, onRemove props.
 *   Output:
 *     Rendered comparison column without isolated component-local fetching.
 *
 * CHANGE NOTES:
 *   - Centralized hydration lifted to ComparePage / CompareContext.
 *   - Permitted uses resolved via getDmsZoningRules with statutory indicative notice.
 *   - Municipal rates computed from normalized valuationZar / marketValuation.
 *
 * AI AGENT NOTES:
 *   - Never invent missing municipal values; display statutory DMS 2015 indicative notice.
 * ============================================================
 */
import React from 'react';
import { X } from 'lucide-react';
import type { CompareItem, CompareItemType } from '@/contexts/CompareContext';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { ProvenanceCard, Skeleton } from '@/components/ui';
import {
  normalizeCompareParcelRecord,
  resolveCompareDmsRules,
  type NormalizedCompareParcelData,
} from '@/utils/compareParcelData';

export interface LiveCompareColumnProps {
  item: CompareItem & { notes?: string };
  liveData?: NormalizedCompareParcelData | null;
  isLoading?: boolean;
  getIcon: (type: CompareItemType) => React.ReactNode;
  getProjectName: (projectId?: string) => string;
  onRemove: (id: string) => void;
}

const ComparisonCard = ({ children }: { children: React.ReactNode; className?: string }) => (
  <div className="bg-surface-50 border border-surface-200 rounded-lg p-4 shadow-sm h-[200px] overflow-y-auto flex flex-col gap-3">
     {children}
  </div>
);

const DataRow = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex flex-col gap-1">
    <span className="text-xs font-medium text-surface-500 uppercase tracking-tight">{label}</span>
    <span className="text-sm text-surface-900 leading-snug">{value}</span>
  </div>
);

export const LiveCompareColumn = ({
  item,
  liveData: liveDataProp,
  isLoading = false,
  getIcon,
  getProjectName,
  onRemove,
}: LiveCompareColumnProps) => {
   const liveData: NormalizedCompareParcelData | null =
     liveDataProp !== undefined
       ? liveDataProp
       : item.type === 'parcel'
         ? normalizeCompareParcelRecord(item.data)
         : null;

   const valueOrDefault = (val: React.ReactNode) =>
     val || <span className="italic text-surface-400">Not available from source</span>;

   const resolvedValuation = liveData ? (liveData.valuationZar ?? liveData.marketValuation) : null;
   const resolvedAreaSqm = liveData ? (liveData.areaSqm ?? liveData.extentM2) : null;
   const dmsRules = liveData
     ? resolveCompareDmsRules(liveData.zoningCode ?? liveData.zoning)
     : null;
   const primaryUsesText =
     dmsRules && dmsRules.primaryUses.length > 0
       ? dmsRules.primaryUses.map((u) => u.useName).join(', ')
       : null;
   const consentUsesText =
     dmsRules && dmsRules.consentUses.length > 0
       ? dmsRules.consentUses.map((u) => u.useName).join(', ')
       : null;

   return (
      <div className="w-[300px] sm:w-[350px] shrink-0 flex flex-col gap-6">
         {/* Column Header */}
         <div className={`bg-surface-50 border text-center border-surface-200 rounded-lg p-4 shadow-sm relative group h-[72px] flex flex-col items-center justify-center ${liveData ? 'border-state-success-border bg-state-success/10' : ''}`}>
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label="Remove from comparison"
              className="absolute -top-2 -right-2 bg-surface-50 border border-surface-200 rounded-full p-1 text-surface-400 hover:text-state-error shadow-sm reveal-on-hover-or-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="flex items-center justify-center gap-2 mb-1">
              {getIcon(item.type)}
              <span className={`text-xs font-semibold uppercase tracking-wider ${liveData ? 'text-state-success' : 'text-surface-500'}`}>
                 {liveData ? 'LIVE PARCEL' : item.type.replace('-', ' ')}
              </span>
            </div>
            <h3 className="font-semibold text-surface-900 truncate w-full text-center" title={item.title}>{item.title}</h3>
         </div>

         {/* Summary */}
         <ComparisonCard>
            {isLoading ? <Skeleton className="h-20 w-full" /> : (
              <>
               <DataRow label="Identifier" value={liveData ? (liveData.erfNumber || liveData.id || item.id) : "Not available from source"} />
               <DataRow label="Location Context" value={liveData ? (liveData.address || liveData.suburb || liveData.allotmentArea || "Not available from source") : "Not available from source"} />
               <DataRow label="Project" value={getProjectName(item.projectId ?? undefined)} />
              </>
            )}
         </ComparisonCard>

         {/* Planning */}
         <ComparisonCard>
            {isLoading ? <Skeleton className="h-20 w-full" /> : (
              <>
               {liveData ? (
                 <>
                  <DataRow label="Base Zone" value={valueOrDefault(liveData.zoning)} />
                  <DataRow label="Zoning Category" value={valueOrDefault(liveData.zoningCategory)} />
                  <DataRow
                    label="Permitted Uses"
                    value={
                      dmsRules ? (
                        <div className="flex flex-col gap-1">
                          <span>{primaryUsesText ?? 'Not available from source'}</span>
                          {consentUsesText && (
                            <span className="text-xs text-surface-600">
                              Consent uses: {consentUsesText}
                            </span>
                          )}
                          <span className="text-[11px] text-surface-500 italic">
                            {dmsRules.statutoryNotice}
                          </span>
                        </div>
                      ) : (
                        valueOrDefault(null)
                      )
                    }
                  />
                 </>
               ) : (
                 <>
                  <DataRow label="Zoning Rules" value="Zoning and planning rules are not yet connected to a verified source." />
                  <DataRow label="Zoning Category" value="Not available from source" />
                  <DataRow label="Permitted Uses" value="Not available from source" />
                 </>
               )}
              </>
            )}
         </ComparisonCard>

         {/* Market */}
         <ComparisonCard>
            {isLoading ? <Skeleton className="h-20 w-full" /> : liveData ? (
              <>
                <DataRow 
                  label="Official Valuation" 
                  value={resolvedValuation != null ? `R ${Number(resolvedValuation).toLocaleString()}` : "Not available"} 
                />
                {(() => {
                  if (resolvedValuation == null || resolvedValuation <= 0) return null;
                  const val = SpatialComputationService.calculateValuation({
                    valuation: resolvedValuation,
                    zoningCode: liveData.zoningCode || liveData.zoning || undefined,
                  });
                  return (
                    <>
                      <DataRow 
                        label="Monthly Municipal Rates" 
                        value={`R ${Math.round(val.monthlyPropertyRatesZar).toLocaleString()} / mo`} 
                      />
                      <DataRow 
                        label="Total Utility + Rates Est." 
                        value={`R ${Math.round(val.totalMonthlyUtilityEstimateZar).toLocaleString()} / mo`} 
                      />
                    </>
                  );
                })()}
              </>
            ) : (
              <DataRow label="Market Status" value="No market data connected yet." />
            )}
         </ComparisonCard>

         {/* Context */}
         <ComparisonCard>
            {isLoading ? <Skeleton className="h-20 w-full" /> : liveData ? (
              <>
                <DataRow label="Suburb / Allotment" value={valueOrDefault(liveData.suburb || liveData.allotmentArea)} />
                <DataRow label="Municipality" value={valueOrDefault(liveData.municipality)} />
                {liveData.center && (
                  <DataRow 
                    label="Coordinates (EPSG:4326)" 
                    value={`[${Number(liveData.center.lng).toFixed(4)}, ${Number(liveData.center.lat).toFixed(4)}]`} 
                  />
                )}
                {resolvedAreaSqm != null && (
                  <DataRow label="Area (m²)" value={Number(resolvedAreaSqm).toLocaleString()} />
                )}
              </>
            ) : (
              <DataRow label="Area Context" value="Context data not loaded." />
            )}
         </ComparisonCard>

         {/* Notes */}
         <ComparisonCard>
            <DataRow label="Notes" value={item.type === 'bookmark' && item.notes ? item.notes : "No user notes available."} />
         </ComparisonCard>

         {/* Provenance */}
         <ComparisonCard>
            {isLoading ? <Skeleton className="h-20 w-full" /> : liveData ? (
              <ProvenanceCard 
                 source={{
                   id: liveData.provenance?.sourceId || `cct_odp_${liveData.id || item.id}`,
                   sourceId: liveData.provenance?.sourceId || `cct_odp_${liveData.id || item.id}`,
                   name: liveData.provenance?.sourceName || "City of Cape Town ODP",
                   websiteUrl: "https://odp.capetown.gov.za/",
                   category: 'cadastre',
                   coverage: 'City of Cape Town',
                   isPublic: true,
                   purposeDesc: 'Used for live rendering.',
                   licenseNote: "Public Domain",
                   qualityBadge: "Verified"
                 }}
              />
            ) : (
              <ProvenanceCard 
                 source={{
                   id: "placeholder",
                   sourceId: "placeholder",
                   name: "No live source connected yet.",
                   websiteUrl: "#",
                   category: 'registry',
                   coverage: 'None',
                   isPublic: false,
                   purposeDesc: 'N/A',
                   licenseNote: "No License",
                   qualityBadge: "unknown"
                 }}
              />
            )}
         </ComparisonCard>
      </div>
   );
};
