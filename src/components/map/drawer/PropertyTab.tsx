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
 *   - react, lucide-react (Layers, Building2, MapPin, Tag, Map, Mountain, FileStack, ChevronRight, ShieldCheck, Compass)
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
 *   - 2026-11-11 (Priority 1A): Embedded compact DossierTierComparisonTable wired to
 *     onOpenCommercialCheckout with static redacted Sea Point SAMPLE PDF preview link.
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx (Phase 3 decomposition).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: purged non-compliant emerald/blue/amber
 *     classes in favor of state-success/state-warning/primary tokens; applied text-[10px]
 *     font-bold uppercase tracking-wider micro-labels; formatted metric numbers and dimensions
 *     with tabular-nums font-mono text-xs font-semibold; enforced min-44px touch targets on disclosures.
 *   - 2026-11-29 (unslop pass 8): L7 — the cadastral geometry metrics are no longer
 *     equal halves: Area leads at two-thirds width with Zoning DMS compact beside it
 *     (Elevation keeps its full-width row); L18 raised the two remaining 9px
 *     sub-chrome chips (POPIA Compliant, provenance verification status) to 11px.
 *   - 2026-12-28: Removed CBD coordinate fallback in PDF export, aligned Area resolution
 *     across SHAPE.STArea()/SHAPE_Area/areaSqm/extentM2/extentSqm, and replaced literal
 *     Category/Description zoning placeholders with unavailable labels.
 *   - 2026-12-30: Wired AccessibilityScorecardCard to live POST /api/accessibility/scorecard
 *     fetches with Bearer authentication and AbortController cleanup on parcel change/unmount.
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-*, primary-*, and state-* scales only
 *   - All clickable targets >= 44px min-height for WCAG 2.5.5
 * ============================================================
 */

import React, { useContext, useEffect, useState } from 'react';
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
import { AuthContext } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { cn, scrubPopiaData } from '@/lib/utils';
import { DossierTierComparisonTable } from '@/components/commercial/DossierTierComparisonTable';
import { useToast } from '@/components/ui/useToast';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import type { DrawerTabComponentProps } from './types';

export function resolveParcelAreaSqm(feature: DrawerTabComponentProps['feature']): number | null {
  const featAny = feature as unknown as Record<string, unknown>;
  const areaRaw = (feature.properties?.['SHAPE.STArea()'] as number | undefined)
    ?? (feature.properties?.SHAPE_Area as number | undefined)
    ?? feature.areaSqm
    ?? (feature.properties?.extentM2 as number | undefined)
    ?? (featAny.extentM2 as number | undefined)
    ?? (featAny.extentSqm as number | undefined)
    ?? null;
  return typeof areaRaw === 'number' && Number.isFinite(areaRaw) && areaRaw > 0
    ? Math.round(areaRaw)
    : null;
}

export function resolveParcelCoordinates(
  feature: DrawerTabComponentProps['feature']
): [number, number] | null {
  const featAny = feature as unknown as Record<string, unknown>;
  const rawLng = feature.center?.lng
    ?? (featAny.centroidLng as number | undefined)
    ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[0] as number | undefined) : undefined);
  const rawLat = feature.center?.lat
    ?? (featAny.centroidLat as number | undefined)
    ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[1] as number | undefined) : undefined);
  if (
    typeof rawLng === 'number' &&
    typeof rawLat === 'number' &&
    Number.isFinite(rawLng) &&
    Number.isFinite(rawLat) &&
    !(rawLng === 0 && rawLat === 0) &&
    rawLng >= -180 &&
    rawLng <= 180 &&
    rawLat >= -90 &&
    rawLat <= 90
  ) {
    return [rawLng, rawLat];
  }
  return null;
}

export function resolveParcelZoningLabels(feature: DrawerTabComponentProps['feature']): {
  category: string;
  code: string;
  rawCode: string | null;
} {
  const featAny = feature as unknown as Record<string, unknown>;
  const rawZoningCode = feature.zoning ?? (featAny.zoningCode as string | undefined);
  const rawCode =
    typeof rawZoningCode === 'string' && rawZoningCode.trim().length > 0
      ? rawZoningCode.trim()
      : null;
  const rawCategory =
    typeof feature.zoningCategory === 'string' && feature.zoningCategory.trim().length > 0
      ? feature.zoningCategory.trim()
      : null;
  return {
    category: rawCategory ?? 'Not available',
    code: rawCode ?? 'Zoning unavailable',
    rawCode,
  };
}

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
  onOpenCommercialCheckout,
  className,
}) => {
  const { toast } = useToast();
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authLoading = Boolean(authContext?.loading);
  const erfLabel = feature ? `ERF ${feature.erfNumber || feature.id}` : 'this parcel';
  const featAny = feature as unknown as Record<string, unknown>;
  const resolvedAreaSqm = resolveParcelAreaSqm(feature);
  const { category: zoningCategoryLabel, code: zoningCodeLabel, rawCode: rawZoningCodeLabel } =
    resolveParcelZoningLabels(feature);

  const parcelCoords = resolveParcelCoordinates(feature);
  const coordLng = parcelCoords ? parcelCoords[0] : null;
  const coordLat = parcelCoords ? parcelCoords[1] : null;
  const parcelSg26 = String(
    (featAny.sg26 as string | undefined) ||
      (feature.properties?.sg26Code as string | undefined) ||
      (feature.properties?.SG26 as string | undefined) ||
      feature.id ||
      feature.erfNumber ||
      '',
  ).trim();

  const [scorecard, setScorecard] = useState<AccessibilityScorecard | null>(null);
  const [isLoadingScorecard, setIsLoadingScorecard] = useState(false);
  const [scorecardError, setScorecardError] = useState<string | null>(null);

  useEffect(() => {
    if (coordLng === null || coordLat === null || !parcelSg26) {
      setScorecard(null);
      setScorecardError(null);
      setIsLoadingScorecard(false);
      return;
    }

    if (authLoading) {
      setIsLoadingScorecard(true);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setIsLoadingScorecard(true);
    setScorecardError(null);
    setScorecard(null);

    (async () => {
      try {
        const token = authUser?.getIdToken
          ? await authUser.getIdToken().catch(() => null)
          : ((await auth?.currentUser?.getIdToken?.().catch(() => null)) ?? null);
        if (!token) {
          if (!cancelled) {
            setScorecard(null);
            setScorecardError(
              'Sign in to load routed 15-minute accessibility scores for this parcel.',
            );
            setIsLoadingScorecard(false);
          }
          return;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const response = await fetch('/api/accessibility/scorecard', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            parcelSg26,
            origin: [coordLng, coordLat],
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as {
            message?: string;
            error?: string;
          };
          throw new Error(
            payload.message ||
              payload.error ||
              `Accessibility scorecard request failed (HTTP ${response.status}).`,
          );
        }

        const data = (await response.json()) as AccessibilityScorecard;
        if (!cancelled) {
          setScorecard(data);
        }
      } catch (err: unknown) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setScorecard(null);
        setScorecardError(
          err instanceof Error
            ? err.message
            : 'Unable to load accessibility scorecard for this parcel.',
        );
      } finally {
        if (!cancelled) {
          setIsLoadingScorecard(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [feature.id, parcelSg26, coordLng, coordLat, authUser, authLoading]);
  return (
    <div className={cn("space-y-4", className)}>
      {/* Enhanced Property Overview Card */}
      <PropertyOverviewCard
        feature={feature}
        onAddDeal={() => {
          setIsAddDealOpen(true);
          toast({
            title: "New deal details opened",
            description: `${erfLabel} pre-populated in the new-deal modal.`,
            variant: "default",
          });
        }}
        onAskAI={() => {
          toast({
            title: "Asking CapeWise AI",
            description: `Analyzing ${erfLabel} for zoning, bulk headroom, and statutory rates.`,
            variant: "default",
          });
          window.dispatchEvent(new CustomEvent("capewise:open-gis-agent"));
          window.dispatchEvent(new CustomEvent("capewise:gis-agent:query", {
            detail: { query: `Analyze ERF ${feature.erfNumber || feature.id} in ${feature.allotmentArea || (feature as any).suburb || "Cape Town"} for zoning bulk and statutory rates` }
          }));
        }}
        onGenerateReport={async () => {
          if (feature) {
            const pdfLngLat = resolveParcelCoordinates(feature);
            const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
            await generatePropertyPDFReport({
              erfNumber: String(feature.erfNumber || feature.id || "N/A"),
              suburb: String((featAny.suburb as string | undefined) || feature.allotmentArea || "Cape Town Metro"),
              zoningCode: String(rawZoningCodeLabel || "N/A"),
              officialValue:
                feature.lastValuation
                || (featAny.valuation as number | undefined)
                || (featAny.marketValueEstimate as number | undefined)
                || null,
              lngLat: pdfLngLat,
              areaSqm: resolvedAreaSqm,
              properties: feature as Record<string, any>,
            });
            toast({
              title: "Report generated",
              description: `PDF summary ready for ${erfLabel}.`,
              variant: "default",
            });
          }
        }}
        onCompare={handleCompareClick}
        isComparing={feature ? isComparing(feature.id) : false}
        coctRatesResult={coctRatesResult}
      />

      {/* Primary Cadastral Details Card */}
      <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-4 shadow-xs">
        <div className="space-y-1">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Allotment Area</span>
          <p className="text-sm font-semibold text-fg-primary truncate" title={feature.allotmentArea || 'Cape Town Metro'}>
            {feature.allotmentArea || 'Cape Town Metro'}
          </p>
        </div>

        {feature.address && (
          <div className="space-y-3">
            <div className="space-y-1">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Site Address</span>
              <p className="text-sm font-semibold text-fg-primary truncate" title={feature.address}>
                {feature.address}
              </p>
            </div>
            <AddressValidationPanel address={feature.address} />
          </div>
        )}

        {/* Ownership & Tenure */}
        <div className="space-y-1 border-t border-border-default/80 pt-3">
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider flex items-center gap-1.5">
              <Building2 className="h-3 w-3" /> Ownership Details
            </span>
            <span className="text-[11px] uppercase font-bold text-state-success bg-state-success/10 px-1.5 py-0.5 border border-state-success/20 rounded">
              POPIA Compliant
            </span>
          </div>
          
          {feature.transactionHistory && detectOwnershipChange(feature.transactionHistory, feature.ownerType, feature.ownershipCategory) !== null && (
            <OwnershipChangeAlert event={detectOwnershipChange(feature.transactionHistory, feature.ownerType, feature.ownershipCategory)} className="mb-2 mt-2" />
          )}

          {feature.ownerName ? (
            <div className="space-y-1 mt-1">
              <p className="text-sm font-semibold text-fg-primary truncate" title={scrubPopiaData(feature.ownerName) || ''}>
                {scrubPopiaData(feature.ownerName)}
              </p>
              <div className="text-[10px] text-surface-500 font-medium truncate max-w-[240px]" title={`Record type: ${feature.ownerType || 'Individual/Entity'}${feature.ownershipCategory ? ` • ${feature.ownershipCategory}` : ''}`}>
                Record type: {feature.ownerType || 'Individual/Entity'} {feature.ownershipCategory ? `• ${feature.ownershipCategory}` : ''}
              </div>
            </div>
          ) : (
            <p className="text-xs font-medium text-surface-500 mt-1">Restricted or not available</p>
          )}

          {feature.lastOwnershipChangeDate && (
            <div className="flex items-center gap-2 mt-2">
              <span className={cn(
                "text-[10px] px-2 py-0.5 rounded font-bold uppercase",
                new Date(feature.lastOwnershipChangeDate) > new Date(Date.now() - 24 * 30 * 24 * 60 * 60 * 1000)
                  ? "bg-primary-100 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300 border border-primary-200 dark:border-primary-800"
                  : "bg-muted text-fg-secondary border border-border-default"
              )}>
                {new Date(feature.lastOwnershipChangeDate) > new Date(Date.now() - 24 * 30 * 24 * 60 * 60 * 1000) ? 'Recent Transfer' : 'Long-term Tenure'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Cadastral Geometry Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 bg-elevated/80 backdrop-blur-xs p-3 rounded-xl border border-border-default/80">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider flex items-center gap-1.5 mb-1">
            <Map className="h-3 w-3" /> Area
          </span>
          <p className="tabular-nums font-mono text-xs font-semibold text-fg-primary">
            {resolvedAreaSqm != null ? `${resolvedAreaSqm.toLocaleString()} m²` : 'Not available from source'}
          </p>
        </div>
        <div className="bg-elevated/80 backdrop-blur-xs p-3 rounded-xl border border-border-default/80">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider flex items-center gap-1.5 mb-1">
            <Tag className="h-3 w-3" /> Zoning DMS
          </span>
          <p className="tabular-nums font-mono text-xs font-bold text-primary-700 dark:text-primary-300">
            {zoningCategoryLabel ?? 'Not available'}
          </p>
          <p className="text-xs font-medium text-fg-secondary truncate" title={zoningCodeLabel ?? 'Zoning unavailable'}>
            {zoningCodeLabel ?? 'Zoning unavailable'}
          </p>
        </div>
        {elevation !== null && (
          <div className="bg-elevated/80 backdrop-blur-xs p-3 rounded-xl border border-border-default/80 col-span-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mountain className="w-3.5 h-3.5 text-state-warning" />
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider leading-none">Elevation</span>
            </div>
            <span className="tabular-nums font-mono text-xs font-semibold text-fg-primary">
              {elevation.toFixed(1)}m <span className="text-[10px] font-normal text-fg-secondary font-sans">AMSL</span>
            </span>
          </div>
        )}
      </div>

      {/* Compact dossier tier comparison & static sample preview */}
      <DossierTierComparisonTable
        variant="compact"
        onSelectTier={onOpenCommercialCheckout}
        className="mt-3"
      />

      {/* Registry-resolved overlays and workflow action cards */}
      <ParcelOverlaysList parcel={feature as unknown as Record<string, unknown>} className="mt-3" />
      <ParcelNextActionPanel parcel={feature as unknown as Record<string, unknown>} onCreateDeal={() => setIsAddDealOpen(true)} className="mt-3" />
      <ParcelNotesPanel parcel={feature as unknown as Record<string, unknown>} className="mt-3" />

      {/* PBI-053: 15-Minute City & Transit Accessibility Scorecard */}
      <AccessibilityScorecardCard
        scorecard={scorecard}
        isLoading={isLoadingScorecard}
        error={scorecardError}
        className="mt-3"
      />

      {/* Raw Source Attributes Expander */}
      <details className="group">
        <summary className="min-h-[44px] bg-elevated/90 p-3 rounded-xl border border-border-default/80 flex items-center justify-between cursor-pointer list-none hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring select-none">
          <div className="flex items-center gap-2">
            <FileStack className="h-3.5 w-3.5 text-surface-400" />
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-tight">Full Source Attributes</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 p-3 bg-elevated/80 border border-border-default/80 rounded-xl max-h-60 overflow-y-auto space-y-2">
          {Object.entries(feature.properties || {}).map(([key, value]) => (
            <div key={key} className="flex flex-col border-b border-border-default pb-1.5 last:border-0 last:pb-0 min-w-0">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider leading-none mb-1 truncate" title={key}>
                {key}
              </span>
              <span className="tabular-nums font-mono text-xs text-fg-primary break-all">{String(value)}</span>
            </div>
          ))}
        </div>
      </details>

      {/* Amenities & Neighborhood Profile */}
      <details className="group">
        <summary className="min-h-[44px] bg-elevated/90 p-3 rounded-xl border border-border-default/80 flex items-center justify-between cursor-pointer list-none hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring select-none">
          <div className="flex items-center gap-2">
            <Compass className="h-3.5 w-3.5 text-primary-500" />
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-tight">Amenities & Neighborhood Profile</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 pt-2 border-t border-border-default/80">
          <NeighborhoodProfile feature={feature} />
        </div>
      </details>

      {/* Cadastral Lineage & Data Provenance */}
      <details className="group">
        <summary className="min-h-[44px] bg-elevated/90 p-3 rounded-xl border border-border-default/80 flex items-center justify-between cursor-pointer list-none hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring select-none">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-state-success" />
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-tight">Cadastral Lineage & Provenance</span>
          </div>
          <ChevronRight className="h-4 w-4 text-surface-400 transition-transform group-open:rotate-90" />
        </summary>
        <div className="mt-2 p-3 bg-elevated/80 border border-border-default/80 rounded-xl text-xs space-y-2">
          <div className="flex justify-between border-b border-border-default pb-1.5">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Source Name</span>
            <span className="font-semibold text-fg-primary">{feature.provenance?.sourceName || 'City of Cape Town Open Data Portal (ODP)'}</span>
          </div>
          <div className="flex justify-between border-b border-border-default pb-1.5">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Record ID</span>
            <span className="tabular-nums font-mono text-xs font-semibold text-fg-primary">{feature.provenance?.recordId || feature.id}</span>
          </div>
          <div className="flex justify-between border-b border-border-default pb-1.5 items-center">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Verification Status</span>
            <span className={cn(
              "font-bold uppercase text-[11px] px-1.5 py-0.5 rounded",
              feature.provenance?.verificationStatus === 'verified-source-record'
                ? "bg-state-success/15 text-state-success border border-state-success/30"
                : "bg-state-warning/15 text-state-warning border border-state-warning/30"
            )}>
              {feature.provenance?.verificationStatus === 'verified-source-record' ? 'VERIFIED SOURCE' : 'OFFICIAL CADASTRE'}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Fetched Timestamp</span>
            <span className="tabular-nums font-mono text-[11px] text-fg-secondary">{feature.provenance?.fetchedAt ? new Date(feature.provenance.fetchedAt).toLocaleString() : 'Live Cache Sync'}</span>
          </div>
        </div>
      </details>
    </div>
  );
};
