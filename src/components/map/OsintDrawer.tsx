/**
 * ============================================================
 * FILE: src/components/map/OsintDrawer.tsx
 * PURPOSE:
 *   Drawer that presents OSINT (open-source intelligence) insights for a
 *   selected feature, aggregating public-data observations into an actionable
 *   intelligence view.
 *
 * RESPONSIBILITIES:
 *   - Render OSINT insight sections for a feature
 *   - Support verification/saving of OSINT findings
 *   - Coordinate with the map selection state
 *
 * ARCHITECTURE ROLE:
 *   Intelligence presentation layer over the selected feature.
 *
 * KEY ELEMENTS:
 *   - OsintDrawer component
 *   - Feature OSINT model
 *   - Verification integration (OsintVerificationModal)
 *
 * DEPENDENCIES:
 *   - React
 *   - motion (drawer animation)
 *   - OSINT data source(s)
 *
 * DATA FLOW:
 *   Input:
 *     Selected feature + OSINT data.
 *   Output:
 *     Insight rendering; verification/save actions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened geometry anchor extraction for Point/LineString/Polygon/MultiPolygon/null
 *     geometries, parsed structured `_osint` provenance fields while omitting `_osint` from raw
 *     attributes, gated point-only coordinate overrides on Point + stable feature ID, replaced
 *     stub note toast and browser print stub with JSON export via downloadBlob, and aligned semantic tokens.
 *   - Content is advisory; not authoritative legal/valuation data.
 *   - 2026-09-05 a11y: added tablist/tab semantics with aria-selected to view tabs.
 *
 * AI AGENT NOTES:
 *   - Tag unverified OSINT claims clearly in the UI.
 * ============================================================
 */
import React, { useState } from 'react';
import { X, ExternalLink, ShieldCheck, Crosshair, Download, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/blobDownload';
import {
  extractFeatureAnchor,
  getFeatureGeometryType,
  isPointGeometry,
  parseOsintProvenance,
  resolveOsintFeatureId,
} from '@/utils/osintFeature';

interface OsintDrawerProps {
  className?: string;
  isOpen: boolean;
  onClose: () => void;
  featureInfo: { layerId: string; feature: any } | null;
  onInitiateLocationCorrection: () => void;
}

export const OsintDrawer: React.FC<OsintDrawerProps> = ({
  className,
  isOpen,
  onClose,
  featureInfo,
  onInitiateLocationCorrection,
}) => {
  const [activeTab, setActiveTab] = useState<'info' | 'verify'>('info');

  if (!isOpen || !featureInfo || !featureInfo.feature) return null;

  const { layerId, feature } = featureInfo;
  const props: Record<string, unknown> =
    feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
  const isVerified = Boolean(props.isVerified);

  const provenance = parseOsintProvenance(props._osint);
  const featureId = resolveOsintFeatureId(feature);
  const geometryType = getFeatureGeometryType(feature);
  const isPoint = isPointGeometry(feature);
  const anchor = extractFeatureAnchor(feature);
  const canCorrectLocation = isPoint && featureId !== null;

  const layerName = layerId.replace(/^layer-/, '').replace(/_/g, ' ');

  const anchorLng = anchor ? anchor[0] : null;
  const anchorLat = anchor ? anchor[1] : null;

  const googleMapsUrl =
    anchorLat !== null && anchorLng !== null
      ? `https://www.google.com/maps/search/?api=1&query=${anchorLat},${anchorLng}`
      : null;
  const osmUrl =
    anchorLat !== null && anchorLng !== null
      ? `https://www.openstreetmap.org/?mlat=${anchorLat}&mlon=${anchorLng}#map=18/${anchorLat}/${anchorLng}`
      : null;

  const rawAttributeEntries = Object.entries(props).filter(([key, value]) => {
    if (
      key === '_osint' ||
      key.startsWith('SHAPE') ||
      key === 'OBJECTID' ||
      value === null ||
      value === undefined ||
      value === ''
    ) {
      return false;
    }
    return true;
  });

  const provenanceRows: Array<{ label: string; value: string }> = provenance
    ? [
        { label: 'Source Name', value: provenance.sourceName ?? 'Unknown' },
        { label: 'Source Type', value: provenance.sourceType ?? 'Unspecified' },
        { label: 'Fetched At', value: provenance.fetchedAt ?? 'Unavailable' },
        {
          label: 'Verified At',
          value: provenance.verifiedAt ? provenance.verifiedAt : 'Not yet verified',
        },
        { label: 'Verification Status', value: provenance.verificationStatus ?? 'Unverified' },
        { label: 'Verification Notes', value: provenance.verificationNotes ?? 'None' },
      ]
    : [];

  const handleExportJson = () => {
    const exportedProperties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (key !== '_osint') {
        exportedProperties[key] = value;
      }
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      layerId,
      featureId,
      geometryType: geometryType ?? 'Unknown',
      anchorLngLat: anchor,
      provenance,
      properties: exportedProperties,
    };

    const safeLayer = layerId.replace(/[^a-zA-Z0-9_-]+/g, '-');
    const safeId = (featureId ?? 'feature').replace(/[^a-zA-Z0-9_-]+/g, '-');
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `osint-${safeLayer}-${safeId}.json`);
  };

  const overrideUnavailableReason = !isPoint
    ? `Location overrides are only available for Point features (current geometry: ${geometryType ?? 'none'}).`
    : !featureId
      ? 'This record has no stable identifier (OBJECTID or id), so a coordinate override cannot be saved.'
      : null;

  return (
    <div
      data-testid="osint-drawer"
      className={cn(
        'w-full sm:w-80 bg-elevated border-l border-border-default shadow-xl flex flex-col h-full z-controls transition-transform relative text-fg-primary',
        className,
      )}
    >
      <div className="h-14 flex items-center justify-between px-4 border-b border-border-default shrink-0 bg-elevated">
        <h2 className="font-semibold text-fg-primary text-sm flex items-center gap-2 capitalize">
          <ShieldCheck
            className={cn('h-4 w-4', isVerified ? 'text-state-success' : 'text-fg-secondary')}
          />
          OSINT: {layerName}
        </h2>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          icon={X}
          label={`Close OSINT ${layerName} drawer`}
          onClick={onClose}
          className="text-fg-secondary hover:text-fg-primary -mr-2"
        />
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as 'info' | 'verify')}
        className="flex flex-col flex-1 min-h-0"
      >
        <TabsList
          variant="underline"
          aria-label="OSINT views"
          className="bg-elevated px-2 shrink-0 no-scrollbar border-b border-border-default"
        >
          {(['info', 'verify'] as const).map((tabId) => (
            <TabsTrigger
              key={tabId}
              value={tabId}
              variant="underline"
              className="text-xs capitalize"
            >
              {tabId}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 bg-muted/40">
          <TabsContent value="info" className="mt-0 space-y-4">
            {provenance && (
              <div
                data-testid="osint-provenance-section"
                className="bg-elevated p-3 rounded-md border border-border-default shadow-sm"
              >
                <h3 className="text-xs font-semibold text-fg-primary uppercase tracking-wider mb-2">
                  OSINT Provenance
                </h3>
                <dl className="space-y-1.5">
                  {provenanceRows.map((row) => (
                    <div
                      key={row.label}
                      className="flex justify-between items-start gap-2 border-b border-border-default/60 last:border-0 pb-1.5 last:pb-0"
                    >
                      <dt className="text-[11px] text-fg-secondary shrink-0">{row.label}</dt>
                      <dd className="text-xs font-medium text-fg-primary text-right break-words">
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            <div
              data-testid="osint-raw-metadata-section"
              className="bg-elevated p-3 rounded-md border border-border-default shadow-sm"
            >
              <h3 className="text-xs font-semibold text-fg-primary uppercase tracking-wider mb-2">
                Feature Attributes
              </h3>
              {rawAttributeEntries.length > 0 ? (
                <div className="space-y-1">
                  {rawAttributeEntries.map(([key, value]) => (
                    <div
                      key={key}
                      className="flex justify-between items-start gap-2 border-b border-border-default/60 last:border-0 pb-1 last:pb-0"
                    >
                      <span className="text-[11px] text-fg-secondary break-all">{key}</span>
                      <span className="text-xs font-medium text-fg-primary text-right break-words">
                        {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-fg-secondary">No additional attributes available.</p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="verify" className="mt-0 space-y-4">
            {isVerified ? (
              <div className="bg-state-success-bg text-state-success p-3 rounded-md border border-state-success-border shadow-sm text-sm">
                <ShieldCheck className="h-5 w-5 mb-2 text-state-success" />
                <strong>Location Verified</strong>
                {props.verifiedBy ? (
                  <p className="text-xs mt-1">
                    This feature has been verified by analyst: {String(props.verifiedBy)}
                  </p>
                ) : null}
                {props.verifiedReason ? (
                  <p className="text-xs mt-1 italic">&ldquo;{String(props.verifiedReason)}&rdquo;</p>
                ) : null}
              </div>
            ) : (
              <div className="bg-state-warning-bg text-state-warning p-3 rounded-md border border-state-warning-border shadow-sm text-sm">
                <strong>Pending Verification</strong>
                <p className="text-xs mt-1">
                  This feature is derived from open data and is pending spatial verification.
                </p>
              </div>
            )}

            <div className="bg-elevated p-3 rounded-md border border-border-default shadow-sm space-y-2">
              <h3 className="text-xs font-semibold text-fg-primary uppercase tracking-wider">
                Trusted Comparison
              </h3>

              {googleMapsUrl && osmUrl && anchorLat !== null && anchorLng !== null ? (
                <>
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between text-xs font-medium text-primary-600 dark:text-primary-400 hover:text-primary-700 border border-border-default bg-elevated px-2.5 py-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span>Google Maps</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <a
                    href={osmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between text-xs font-medium text-primary-600 dark:text-primary-400 hover:text-primary-700 border border-border-default bg-elevated px-2.5 py-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span>OpenStreetMap</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <div className="text-[11px] text-fg-secondary mt-1 font-mono tabular-nums">
                    {isPoint ? 'Compare location' : 'Derived anchor'}: {anchorLat.toFixed(6)},{' '}
                    {anchorLng.toFixed(6)}
                  </div>
                </>
              ) : (
                <p className="text-xs text-fg-secondary">
                  No valid EPSG:4326 coordinates are available to generate external comparison links.
                </p>
              )}
            </div>

            <div className="bg-elevated p-3 rounded-md border border-border-default shadow-sm flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-fg-primary uppercase tracking-wider mb-1">
                Analyst Actions
              </h3>
              <p className="text-[11px] text-fg-secondary mb-1">
                Verify point coordinates or export this record&apos;s OSINT metadata.
              </p>
              <Button
                type="button"
                onClick={onInitiateLocationCorrection}
                disabled={!canCorrectLocation}
                className="w-full text-xs justify-start"
                variant="primary"
              >
                <Crosshair className="h-3.5 w-3.5 mr-2" /> Correct Location
              </Button>
              {overrideUnavailableReason ? (
                <div
                  role="note"
                  className="p-2 border border-state-warning-border bg-state-warning-bg rounded text-[11px] text-state-warning leading-tight flex items-start gap-1.5"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{overrideUnavailableReason}</span>
                </div>
              ) : (
                <div className="p-2 border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-950/40 rounded text-[11px] text-primary-700 dark:text-primary-300 leading-tight">
                  Click &ldquo;Correct Location&rdquo; to submit a verified coordinate override.
                </div>
              )}
              <Button
                type="button"
                className="w-full text-xs justify-start"
                variant="outline"
                onClick={handleExportJson}
              >
                <Download className="h-3.5 w-3.5 mr-2 text-primary-600 dark:text-primary-400" />
                Export OSINT JSON
              </Button>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
};
