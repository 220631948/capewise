/**
 * ============================================================
 * FILE: src/components/map/drawer/OsintTab.tsx
 * PURPOSE:
 *   Consolidated OSINT provenance, location verification, and analyst actions
 *   tab inside RightDetailDrawer. Replaces the unreachable standalone
 *   OsintDrawer component.
 *
 * RESPONSIBILITIES:
 *   - Render structured `_osint` provenance metadata (source, verification
 *     status, timestamps, notes, external source link)
 *   - Compute safe EPSG:4326 [lng, lat] anchor coordinates for Point,
 *     LineString, Polygon, MultiPolygon, and null geometries
 *   - Render external comparison links (Google Maps, OpenStreetMap) when valid
 *     coordinates exist
 *   - Filter `_osint` out of the raw metadata table
 *   - Wire Correct Location to OsintVerificationModal (guarded for Point + ID)
 *   - Wire Add Investigation Note to RightDetailDrawer's existing property
 *     notes surface when a parcel ID is available
 *   - Wire Export PDF Report to the lazy generatePropertyPDFReport helper
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded contextual tab inside RightDetailDrawer. Works for both
 *   parcel-backed records and standalone non-parcel OSINT features.
 *
 * KEY ELEMENTS:
 *   - OsintTab (exported React.FC)
 *   - OsintTabProps (exported interface)
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/Button, @/components/ui/useToast
 *   - @/utils/osintFeatureHelpers
 *   - @/utils/pdfGenerator (dynamic import on demand)
 *
 * DATA FLOW:
 *   Input: layerId, feature, optional fallbackLngLat, parcelId, callbacks
 *   Output: Structured provenance UI, modal launch, notes routing, PDF download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to consolidate OSINT inspection into RightDetailDrawer.
 *
 * AI AGENT NOTES:
 *   - Use semantic tokens from src/index.css only (no raw hex colors).
 *   - Keep pdfGenerator dynamically imported so initial map paint stays fast.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  ExternalLink,
  Crosshair,
  FileText,
  Download,
  Loader2,
  Database,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import {
  extractOsintAnchorLngLat,
  filterOsintRawMetadata,
  isSafeHttpUrl,
  isVerifiablePointFeature,
  parseOsintProvenance,
  resolveOsintFeatureId,
  type OsintFeatureLike,
} from '@/utils/osintFeatureHelpers';
import type { PropertyPDFData } from '@/utils/pdfGenerator';

export interface OsintTabProps {
  layerId: string;
  feature: OsintFeatureLike | null | undefined;
  fallbackLngLat?: [number, number] | { lng: number; lat: number } | null;
  parcelId?: string | null;
  onInitiateLocationCorrection?: () => void;
  onOpenNotes?: () => void;
  /** Optional dependency injection override for deterministic unit testing. */
  onGeneratePdf?: (data: PropertyPDFData) => Promise<void>;
  className?: string;
}

function formatLayerLabel(layerId: string): string {
  const cleaned = layerId.replace(/^layer-/, '').replace(/_/g, ' ').trim();
  return cleaned || 'Selected Feature';
}

function formatVerificationStatus(status: string): string {
  return status.replace(/[-_]+/g, ' ').trim();
}

export const OsintTab: React.FC<OsintTabProps> = ({
  layerId,
  feature,
  fallbackLngLat,
  parcelId,
  onInitiateLocationCorrection,
  onOpenNotes,
  onGeneratePdf,
  className,
}) => {
  const { toast } = useToast();
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const props = useMemo(
    () => (feature?.properties && typeof feature.properties === 'object' ? feature.properties : {}),
    [feature],
  );

  const provenance = useMemo(() => parseOsintProvenance(props._osint), [props._osint]);
  const anchorLngLat = useMemo(
    () => extractOsintAnchorLngLat(feature, fallbackLngLat),
    [feature, fallbackLngLat],
  );
  const stableFeatureId = useMemo(() => resolveOsintFeatureId(feature), [feature]);
  const canVerifyLocation = useMemo(
    () => isVerifiablePointFeature(feature) && stableFeatureId !== null,
    [feature, stableFeatureId],
  );
  const rawMetadataEntries = useMemo(() => filterOsintRawMetadata(props), [props]);

  const isVerified = Boolean(props.isVerified);
  const verifiedBy = typeof props.verifiedBy === 'string' && props.verifiedBy.trim() ? props.verifiedBy : null;
  const verifiedReason =
    typeof props.verifiedReason === 'string' && props.verifiedReason.trim() ? props.verifiedReason : null;
  const layerLabel = formatLayerLabel(layerId);
  const geometryType = feature?.geometry?.type ?? provenance?.geometryType ?? 'Unknown';
  const hasParcelNotes = Boolean(parcelId && onOpenNotes);

  const googleMapsUrl = anchorLngLat
    ? `https://www.google.com/maps/search/?api=1&query=${anchorLngLat[1]},${anchorLngLat[0]}`
    : null;
  const osmUrl = anchorLngLat
    ? `https://www.openstreetmap.org/?mlat=${anchorLngLat[1]}&mlon=${anchorLngLat[0]}#map=18/${anchorLngLat[1]}/${anchorLngLat[0]}`
    : null;

  const handleExportPdf = async () => {
    if (!anchorLngLat) {
      toast({
        title: 'Missing Valid Coordinates',
        description: 'A valid EPSG:4326 location anchor is required to export a PDF report.',
        variant: 'warning',
      });
      return;
    }

    try {
      setIsExportingPdf(true);
      const erfNumber = String(
        props.ERF_NO ?? props.erf_no ?? props.erfNumber ?? props.PARCEL_ID ?? stableFeatureId ?? 'N/A',
      );
      const suburb = String(
        props.SUBURB ?? props.suburb ?? props.OFC_SBRB_NAME ?? props.address ?? 'Cape Town Metro',
      );
      const zoningCode = String(
        props.ZONING ?? props.zoning ?? props.INT_ZONE_DESC ?? props.ZONING_CODE ?? 'N/A',
      );
      const rawValuation =
        props.VALUATION ?? props.valuation ?? props.lastValuation ?? props.MARKET_VALUE ?? null;
      const numericValuation =
        typeof rawValuation === 'number' && Number.isFinite(rawValuation) && rawValuation > 0
          ? rawValuation
          : null;
      const rawArea = props.SHAPE_Area ?? props.Shape_Area ?? props.AREA_SQM ?? props.areaSqm ?? null;
      const areaSqm =
        typeof rawArea === 'number' && Number.isFinite(rawArea) && rawArea > 0 ? rawArea : null;

      const pdfPayload: PropertyPDFData = {
        erfNumber,
        suburb,
        zoningCode,
        officialValue: numericValuation,
        lngLat: anchorLngLat,
        areaSqm,
        layerName: layerLabel,
        properties: props,
      };

      if (onGeneratePdf) {
        await onGeneratePdf(pdfPayload);
      } else {
        const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
        await generatePropertyPDFReport(pdfPayload);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate PDF report.';
      toast({
        title: 'PDF Export Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  if (!feature) {
    return (
      <div className={cn('bg-elevated border border-border-default rounded-xl p-4 text-center', className)}>
        <p className="text-xs text-fg-secondary">Select a map feature to inspect OSINT provenance.</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-4', className)} data-testid="osint-tab-panel">
      {/* Verification Status Banner */}
      {isVerified ? (
        <div
          data-testid="osint-verification-status"
          className="bg-state-success-bg text-state-success p-3.5 rounded-xl border border-state-success-border space-y-1.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Location Verified</span>
          </div>
          {verifiedBy && (
            <p className="text-xs text-fg-primary">
              Verified by analyst: <span className="font-mono font-semibold">{verifiedBy}</span>
            </p>
          )}
          {verifiedReason && (
            <p className="text-xs text-fg-secondary italic">&ldquo;{verifiedReason}&rdquo;</p>
          )}
        </div>
      ) : (
        <div
          data-testid="osint-verification-status"
          className="bg-state-warning-bg text-state-warning p-3.5 rounded-xl border border-state-warning-border space-y-1"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Pending Verification</span>
          </div>
          <p className="text-xs text-fg-secondary">
            Derived from open data ({layerLabel}) and pending spatial verification.
          </p>
        </div>
      )}

      {/* Structured OSINT Provenance */}
      <section
        aria-label="OSINT Provenance"
        data-testid="osint-provenance-section"
        className="bg-elevated p-3.5 rounded-xl border border-border-default space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <span>OSINT Provenance</span>
          </h3>
          {provenance?.verificationStatus && (
            <span className="text-[11px] font-medium capitalize px-2 py-0.5 rounded-md bg-muted text-fg-secondary border border-border-default">
              {formatVerificationStatus(provenance.verificationStatus)}
            </span>
          )}
        </div>

        {provenance ? (
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60">
              <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Source</dt>
              <dd className="font-semibold text-fg-primary break-words mt-0.5">
                {provenance.sourceName || provenance.sourceId || layerLabel}
              </dd>
            </div>
            <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60">
              <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Record ID</dt>
              <dd className="font-mono tabular-nums font-semibold text-fg-primary break-all mt-0.5">
                {provenance.recordId || stableFeatureId || 'Unavailable'}
              </dd>
            </div>
            <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60">
              <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Source Type</dt>
              <dd className="text-fg-primary capitalize mt-0.5">
                {provenance.sourceType || 'Open Data'}
              </dd>
            </div>
            <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60">
              <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Geometry</dt>
              <dd className="font-mono text-fg-primary mt-0.5">{geometryType}</dd>
            </div>
            {provenance.fetchedAt && (
              <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60 col-span-2">
                <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Fetched At</dt>
                <dd className="font-mono tabular-nums text-fg-primary mt-0.5">{provenance.fetchedAt}</dd>
              </div>
            )}
            {provenance.verificationNotes && (
              <div className="bg-muted/60 p-2 rounded-lg border border-border-default/60 col-span-2">
                <dt className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">Notes</dt>
                <dd className="text-fg-secondary mt-0.5 leading-relaxed">{provenance.verificationNotes}</dd>
              </div>
            )}
            {isSafeHttpUrl(provenance.sourceUrl) && (
              <div className="col-span-2">
                <a
                  href={provenance.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-border-default bg-muted/60 hover:bg-muted text-xs font-semibold text-primary-600 dark:text-primary-400 flex items-center justify-between transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <span>Inspect Source Endpoint</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </a>
              </div>
            )}
          </dl>
        ) : (
          <div className="text-xs text-fg-secondary bg-muted/60 p-2.5 rounded-lg border border-border-default/60">
            <p>
              Layer: <span className="font-semibold text-fg-primary capitalize">{layerLabel}</span> · Geometry:{' '}
              <span className="font-mono text-fg-primary">{geometryType}</span>
            </p>
            <p className="mt-1">No structured provenance metadata attached to this feature.</p>
          </div>
        )}
      </section>

      {/* Trusted External Comparison */}
      <section
        aria-label="Trusted Comparison"
        className="bg-elevated p-3.5 rounded-xl border border-border-default space-y-2.5"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <span>Trusted Comparison</span>
        </h3>

        {anchorLngLat && googleMapsUrl && osmUrl ? (
          <div className="space-y-2">
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3 py-2 rounded-lg border border-border-default bg-muted/60 hover:bg-muted text-xs font-semibold text-primary-600 dark:text-primary-400 flex items-center justify-between transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span>Google Maps</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
            <a
              href={osmUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3 py-2 rounded-lg border border-border-default bg-muted/60 hover:bg-muted text-xs font-semibold text-primary-600 dark:text-primary-400 flex items-center justify-between transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span>OpenStreetMap</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
            <p className="text-[11px] font-mono tabular-nums text-fg-secondary">
              Anchor (EPSG:4326): {anchorLngLat[1].toFixed(6)}, {anchorLngLat[0].toFixed(6)}
            </p>
          </div>
        ) : (
          <p className="text-xs text-fg-secondary bg-muted/60 p-2.5 rounded-lg border border-border-default/60">
            Valid coordinates are unavailable for external map comparison.
          </p>
        )}
      </section>

      {/* Analyst Actions */}
      <section
        aria-label="Analyst Actions"
        className="bg-elevated p-3.5 rounded-xl border border-border-default space-y-2.5"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">Analyst Actions</h3>

        <Button
          type="button"
          variant="primary"
          onClick={onInitiateLocationCorrection}
          disabled={!onInitiateLocationCorrection || !canVerifyLocation}
          className="w-full min-h-[44px] text-xs justify-start"
        >
          <Crosshair className="h-3.5 w-3.5 mr-2 shrink-0" aria-hidden="true" />
          Correct Location
        </Button>

        {!canVerifyLocation && (
          <p className="text-[11px] text-fg-secondary">
            {feature.geometry?.type !== 'Point'
              ? `Location overrides are only supported for Point features (current: ${geometryType}).`
              : 'Location overrides require valid EPSG:4326 coordinates and a stable feature ID.'}
          </p>
        )}

        <Button
          type="button"
          variant="outline"
          onClick={onOpenNotes}
          disabled={!hasParcelNotes}
          className="w-full min-h-[44px] text-xs justify-start"
        >
          <FileText className="h-3.5 w-3.5 mr-2 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          Add Investigation Note
        </Button>

        {!hasParcelNotes && (
          <p className="text-[11px] text-fg-secondary">
            Investigation notes are available for parcel-backed records.
          </p>
        )}

        <Button
          type="button"
          variant="outline"
          onClick={handleExportPdf}
          disabled={isExportingPdf || !anchorLngLat}
          className="w-full min-h-[44px] text-xs justify-start"
        >
          {isExportingPdf ? (
            <Loader2 className="h-3.5 w-3.5 mr-2 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-3.5 w-3.5 mr-2 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          )}
          {isExportingPdf ? 'Generating PDF Report...' : 'Export PDF Report'}
        </Button>
      </section>

      {/* Filtered Raw Metadata */}
      <section
        aria-label="Raw Metadata"
        data-testid="osint-raw-metadata"
        className="bg-elevated p-3.5 rounded-xl border border-border-default space-y-2"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">Raw Metadata</h3>
        {rawMetadataEntries.length === 0 ? (
          <p className="text-xs text-fg-secondary">No additional attributes recorded.</p>
        ) : (
          <div className="space-y-1.5">
            {rawMetadataEntries.map(([key, value]) => (
              <div
                key={key}
                className="flex justify-between items-start gap-2 border-b border-border-default/60 last:border-0 pb-1.5 last:pb-0"
              >
                <span className="text-[11px] text-fg-secondary break-all">{key}</span>
                <span className="text-xs font-medium font-mono text-fg-primary text-right break-words">
                  {value}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
