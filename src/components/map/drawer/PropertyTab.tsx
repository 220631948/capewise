/**
 * ============================================================
 * FILE: src/components/map/drawer/PropertyTab.tsx
 * PURPOSE:
 *   Property overview, identity, cadastral attributes, and ownership
 *   details tab for the RightDetailDrawer. Extracted from the monolithic
 *   RightDetailDrawerContent for modularity and lazy-loading.
 *
 * RESPONSIBILITIES:
 *   - Render high-level property identification and cadastral attributes
 *   - Display POPIA-compliant ownership tenure and transfer history alerts
 *   - Display full source attributes expander and address validation
 *   - Host linked annotations preview and quick note actions
 *   - Support user drawings overview mode
 *
 * ARCHITECTURE ROLE:
 *   Default tab view inside RightDetailDrawer when inspecting a single parcel.
 *   Receives DrawerTabComponentProps from the parent composition root.
 *
 * KEY ELEMENTS:
 *   - PropertyTab (exported React.FC component)
 *   - PropertyOverviewCard integration
 *   - Ownership tenure & transfer history
 *   - Raw attributes details disclosure
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Layers, Building2, MapPin, Tag, Map, Mountain, FileStack, ChevronRight, MessageSquare)
 *   - @/components/ui/Button
 *   - @/components/property/PropertyOverviewCard
 *   - @/components/property/ParcelOverlaysList, ParcelNextActionPanel, ParcelNotesPanel
 *   - @/components/ownership/OwnershipChangeAlert
 *   - @/components/map/AddressValidationPanel
 *   - @/lib/utils (cn, scrubPopiaData)
 *   - ./types (DrawerTabComponentProps)
 *
 * DATA FLOW:
 *   Input: DrawerTabComponentProps (feature, elevation, annotations, callbacks)
 *   Output: Action events (AddDeal, Open Notes, Compare, Ask AI)
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-* and primary-* scales only
 *   - All clickable targets >= 44px min-height for WCAG 2.5.5
 * ============================================================
 */

import React from 'react';
import { 
  Building2, 
  Map, 
  Tag, 
  Mountain, 
  FileStack, 
  ChevronRight,
  ShieldCheck,
  Compass
} from 'lucide-react';
import { PropertyOverviewCard } from '@/components/property/PropertyOverviewCard';
import { NeighborhoodProfile } from '@/components/neighborhood/NeighborhoodProfile';
import { AddressValidationPanel } from '@/components/map/AddressValidationPanel';
import { OwnershipChangeAlert } from '@/components/ownership/OwnershipChangeAlert';
import { ParcelOverlaysList } from '@/components/property/ParcelOverlaysList';
import { ParcelNextActionPanel } from '@/components/property/ParcelNextActionPanel';
import { ParcelNotesPanel } from '@/components/property/ParcelNotesPanel';
import { AccessibilityScorecardCard } from '@/components/property/AccessibilityScorecardCard';
import { detectOwnershipChange } from '@/services/ownershipService';
import { cn, scrubPopiaData } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

export const PropertyTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  elevation,
  featureAnnotations,
  setIsAddDealOpen,
  setIsEditingNote,
  setActiveTab,
  handleCompareClick,
  isComparing,
  coctRatesResult,
  className,
}) => {
  return (
    <div className={cn("space-y-4 animate-in fade-in", className)}>
      {/* Enhanced Property Overview Card */}
      <PropertyOverviewCard
        feature={feature}
        onAddDeal={() => setIsAddDealOpen(true)}
        onAskAI={() => {
          window.dispatchEvent(new CustomEvent("capewise:open-gis-agent"));
          window.dispatchEvent(new CustomEvent("capewise:gis-agent:query", {
            detail: { query: `Analyze ERF ${feature.erfNumber || feature.id} in ${feature.allotmentArea || (feature as any).suburb || "Cape Town"} for zoning bulk and statutory rates` }
          }));
        }}
        onGenerateReport={async () => {
          if (feature) {
            const featAny = feature as any;
            const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
            await generatePropertyPDFReport({
              erfNumber: String(feature.erfNumber || feature.id || "N/A"),
              suburb: String(featAny.suburb || feature.allotmentArea || "Cape Town Metro"),
              zoningCode: String(feature.zoning || "N/A"),
              officialValue: feature.lastValuation || featAny.valuation || featAny.marketValueEstimate || null,
              lngLat: [feature.center?.lng || featAny.centroidLng || 18.4241, feature.center?.lat || featAny.centroidLat || -33.9249],
              areaSqm: featAny.extentSqm || featAny.areaSqm || null,
              properties: feature as Record<string, any>,
            });
          }
        }}
        onCompare={handleCompareClick}
        isComparing={feature ? isComparing(feature.id) : false}
        coctRatesResult={coctRatesResult}
      />

      {/* Primary Cadastral Details Card */}
      <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-4">
        <div className="space-y-1">
          <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Allotment Area</span>
          <p className="text-sm font-medium text-surface-900 dark:text-surface-100 truncate" title={feature.allotmentArea || 'Cape Town Metro'}>
            {feature.allotmentArea || 'Cape Town Metro'}
          </p>
        </div>

        {feature.address && (
          <div className="space-y-3">
            <div className="space-y-1">
              <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Site Address</span>
              <p className="text-sm font-medium text-surface-900 dark:text-surface-100 truncate" title={feature.address}>
                {feature.address}
              </p>
            </div>
            <AddressValidationPanel address={feature.address} />
          </div>
        )}

        {/* Ownership & Tenure */}
        <div className="space-y-1 border-t border-surface-200 dark:border-surface-800 pt-3">
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider flex items-center gap-1.5">
              <Building2 className="h-3 w-3" /> Ownership Details
            </span>
            <span className="text-[8px] uppercase font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 px-1 border border-emerald-100 dark:border-emerald-800 rounded">
              POPIA Compliant
            </span>
          </div>
          
          {feature.transactionHistory && detectOwnershipChange(feature.transactionHistory, feature.ownerType, feature.ownershipCategory) !== null && (
            <OwnershipChangeAlert event={detectOwnershipChange(feature.transactionHistory, feature.ownerType, feature.ownershipCategory)} className="mb-2 mt-2" />
          )}

          {feature.ownerName ? (
            <div className="space-y-1 mt-1">
              <p className="text-sm font-medium text-surface-900 dark:text-surface-100 truncate" title={scrubPopiaData(feature.ownerName) || ''}>
                {scrubPopiaData(feature.ownerName)}
              </p>
              <div className="text-[10px] text-surface-500 font-medium truncate max-w-[200px]" title={`Record type: ${feature.ownerType || 'Individual/Entity'}${feature.ownershipCategory ? ` • ${feature.ownershipCategory}` : ''}`}>
                Record type: {feature.ownerType || 'Individual/Entity'} {feature.ownershipCategory ? `• ${feature.ownershipCategory}` : ''}
              </div>
            </div>
          ) : (
            <p className="text-sm font-medium text-surface-500 mt-1">Restricted or not available</p>
          )}

          {feature.lastOwnershipChangeDate && (
            <div className="flex items-center gap-2 mt-2">
              <span className={cn(
                "text-[10px] px-2 py-0.5 rounded font-bold uppercase",
                new Date(feature.lastOwnershipChangeDate) > new Date(Date.now() - 24 * 30 * 24 * 60 * 60 * 1000)
                  ? "bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300"
                  : "bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-400"
              )}>
                {new Date(feature.lastOwnershipChangeDate) > new Date(Date.now() - 24 * 30 * 24 * 60 * 60 * 1000) ? 'Recent Transfer' : 'Long-term Tenure'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Cadastral Geometry Metrics */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-surface-50 dark:bg-surface-900 p-3 rounded-lg border border-surface-200 dark:border-surface-800">
          <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider flex items-center gap-1.5 mb-1">
            <Map className="h-3 w-3" /> Area
          </span>
          <p className="text-sm font-medium text-surface-900 dark:text-surface-100">
            {feature.properties?.['SHAPE.STArea()'] ? `${Math.round(feature.properties['SHAPE.STArea()'] as number)} m²` : 'Not available from source'}
          </p>
        </div>
        <div className="bg-surface-50 dark:bg-surface-900 p-3 rounded-lg border border-surface-200 dark:border-surface-800">
          <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider flex items-center gap-1.5 mb-1">
            <Tag className="h-3 w-3" /> Zoning DMS
          </span>
          <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-400">{feature.zoningCategory || 'Category'}</p>
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-300 truncate" title={feature.zoning || ''}>{feature.zoning || 'Description'}</p>
        </div>
        {elevation !== null && (
          <div className="bg-surface-50 dark:bg-surface-900 p-3 rounded-lg border border-surface-200 dark:border-surface-800 col-span-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mountain className="w-3.5 h-3.5 text-amber-600" />
              <span className="text-[10px] uppercase font-bold text-surface-400 tracking-widest leading-none">Elevation</span>
            </div>
            <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
              {elevation.toFixed(1)}m <span className="text-[10px] font-normal text-surface-400">AMSL</span>
            </span>
          </div>
        )}
      </div>

      {/* Registry-resolved overlays and workflow action cards */}
      <ParcelOverlaysList parcel={feature as unknown as Record<string, unknown>} className="mt-3" />
      <ParcelNextActionPanel parcel={feature as unknown as Record<string, unknown>} onCreateDeal={() => setIsAddDealOpen(true)} className="mt-3" />
      <ParcelNotesPanel parcel={feature as unknown as Record<string, unknown>} className="mt-3" />

      {/* PBI-053: 15-Minute City & Transit Accessibility Scorecard */}
      <AccessibilityScorecardCard scorecard={null} className="mt-3" />

      {/* Raw Source Attributes Expander */}
      <details className="group">
        <summary className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 flex items-center justify-between cursor-pointer list-none hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors">
          <div className="flex items-center gap-2">
            <FileStack className="h-3.5 w-3.5 text-surface-400" />
            <span className="text-xs font-semibold text-surface-700 dark:text-surface-300 uppercase tracking-tight">Full Source Attributes</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg max-h-60 overflow-y-auto space-y-2">
          {Object.entries(feature.properties || {}).map(([key, value]) => (
            <div key={key} className="flex flex-col border-b border-surface-100 dark:border-surface-800 pb-1.5 last:border-0 last:pb-0 min-w-0">
              <span className="text-[10px] uppercase font-bold text-surface-400 tracking-tight leading-none mb-1 truncate" title={key}>
                {key}
              </span>
              <span className="text-[11px] font-mono text-surface-900 dark:text-surface-100 break-all">{String(value)}</span>
            </div>
          ))}
        </div>
      </details>

      {/* Amenities & Neighborhood Profile */}
      <details className="group">
        <summary className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 flex items-center justify-between cursor-pointer list-none hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors">
          <div className="flex items-center gap-2">
            <Compass className="h-3.5 w-3.5 text-primary-500" />
            <span className="text-xs font-semibold text-surface-700 dark:text-surface-300 uppercase tracking-tight">Amenities & Neighborhood Profile</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 pt-2 border-t border-surface-200 dark:border-surface-800">
          <NeighborhoodProfile feature={feature} />
        </div>
      </details>

      {/* Cadastral Lineage & Data Provenance */}
      <details className="group">
        <summary className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 flex items-center justify-between cursor-pointer list-none hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span className="text-xs font-semibold text-surface-700 dark:text-surface-300 uppercase tracking-tight">Cadastral Lineage & Provenance</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 p-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg text-[11px] space-y-2">
          <div className="flex justify-between border-b border-surface-100 dark:border-surface-800 pb-1">
            <span className="text-surface-500">Source Name</span>
            <span className="font-semibold text-surface-900 dark:text-surface-100">{feature.provenance?.sourceName || 'City of Cape Town Open Data Portal (ODP)'}</span>
          </div>
          <div className="flex justify-between border-b border-surface-100 dark:border-surface-800 pb-1">
            <span className="text-surface-500">Record ID</span>
            <span className="font-mono text-surface-900 dark:text-surface-100">{feature.provenance?.recordId || feature.id}</span>
          </div>
          <div className="flex justify-between border-b border-surface-100 dark:border-surface-800 pb-1">
            <span className="text-surface-500">Verification Status</span>
            <span className={cn("font-bold uppercase text-[9px] px-1.5 py-0.5 rounded", feature.provenance?.verificationStatus === 'verified-source-record' ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300")}>
              {feature.provenance?.verificationStatus === 'verified-source-record' ? 'VERIFIED SOURCE' : 'OFFICIAL CADASTRE'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-surface-500">Fetched Timestamp</span>
            <span className="text-surface-700 dark:text-surface-300">{feature.provenance?.fetchedAt ? new Date(feature.provenance.fetchedAt).toLocaleString() : 'Live Cache Sync'}</span>
          </div>
        </div>
      </details>
    </div>
  );
};
