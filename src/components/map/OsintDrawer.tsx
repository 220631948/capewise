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
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('osint-drawer') for
 *     synchronous keyboard focus restoration on close and Escape dismissal.
 *   - Content is advisory; not authoritative legal/valuation data.
 *   - 2026-09-05 a11y: added tablist/tab semantics with aria-selected to view tabs.
 *   - 2026-12-28: Replaced window.print() with lazy pdf-lib vector PDF export via
 *     osintReportPdfBuilder with loading and error toast states.
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog,
 *     modal={false}, portal={false}, showOverlay={false}) with NonModalDrawerTitle
 *     for WCAG 2.2 SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 *
 * AI AGENT NOTES:
 *   - Tag unverified OSINT claims clearly in the UI.
 * ============================================================
 */
import React, { useCallback, useRef, useState } from 'react';
import { X, ExternalLink, ShieldCheck, Crosshair, FileText, Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { IconButton } from '@/components/ui/IconButton';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { cn } from '@/lib/utils';
import { useProfile } from '@/contexts/useProfile';
import { useToast } from '@/components/ui/useToast';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import { downloadPdfBytes } from '@/utils/blobDownload';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';

interface OsintDrawerProps {
  className?: string;
  isOpen: boolean;
  onClose: () => void;
  featureInfo: {layerId: string, feature: any} | null;
  onInitiateLocationCorrection: () => void;
  fallbackFocusSelector?: string;
}

export const OsintDrawer: React.FC<OsintDrawerProps> = ({
  className,
  isOpen,
  onClose,
  featureInfo,
  onInitiateLocationCorrection,
  fallbackFocusSelector,
}) => {
  const { profile: _profile } = useProfile();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'info' | 'verify'>('info');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const drawerOpen = Boolean(isOpen && featureInfo);
  const { restoreFocus } = useFocusRestoration({
    isOpen: drawerOpen,
    overlayId: 'osint-drawer',
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
    fallbackFocus: fallbackFocusSelector,
  });

  const handleClose = useCallback(() => {
    restoreFocus();
    onClose();
  }, [restoreFocus, onClose]);

  const layerId = featureInfo?.layerId ?? '';
  const feature = featureInfo?.feature;
  const props = feature?.properties || {};
  const isVerified = props.isVerified;

  const lat = feature?.geometry?.coordinates?.[1] ?? 0;
  const lng = feature?.geometry?.coordinates?.[0] ?? 0;

  const layerName = layerId.replace('layer-', '').replace(/_/g, ' ');

  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const brandingPromise = fetchActiveTenantBranding();
      const { buildOsintReportPdfBytes } = await import(
        '@/services/pdf/osintReportPdfBuilder'
      );
      const resolvedBranding = await brandingPromise;
      const pdfBytes = await buildOsintReportPdfBytes({
        layerId,
        layerName,
        properties: props,
        coordinates:
          typeof lng === 'number' && typeof lat === 'number' ? [lng, lat] : null,
        branding: resolvedBranding,
      });

      const layerSegment = layerName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Feature';
      const filename = buildBrandedFilename(
        resolvedBranding,
        `OSINT_${layerSegment}_Report.pdf`,
        {
          defaultFilename: `CapeWise_OSINT_${layerSegment}_Report.pdf`,
        }
      );

      downloadPdfBytes(pdfBytes, filename);
    } catch (err: unknown) {
      toast({
        title: 'OSINT PDF Export Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Unable to generate OSINT PDF report.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;

  return (
    <NonModalDrawer
      ref={containerRef}
      open={drawerOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      portal={false}
      showOverlay={false}
      fallbackFocusSelector={fallbackFocusSelector}
      className={cn("w-full sm:w-80 bg-surface-50 border-l border-surface-200 shadow-xl flex flex-col h-full z-controls transition-transform relative", className)}
    >
      <div className="h-14 flex items-center justify-between px-4 border-b border-surface-200 shrink-0 bg-surface-50">
        <NonModalDrawerTitle asChild>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="font-semibold text-surface-900 text-sm flex items-center gap-2 capitalize outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
          >
            <ShieldCheck className={cn("h-4 w-4", isVerified ? "text-state-success" : "text-surface-400")} />
            OSINT: {layerName}
          </h2>
        </NonModalDrawerTitle>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          icon={X}
          label={`Close OSINT ${layerName} drawer`}
          onClick={handleClose}
          className="text-surface-500 hover:text-surface-900 -mr-2"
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
          className="bg-surface-50 px-2 shrink-0 no-scrollbar"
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

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 bg-surface-50/50">
          <TabsContent value="info" className="mt-0 space-y-4">
              <div className="bg-surface-50 p-3 rounded-md border border-surface-200 shadow-sm">
                 <h3 className="text-xs font-semibold text-surface-900 uppercase tracking-wider mb-2">Raw Metadata</h3>
                 <div className="space-y-1">
                 {Object.entries(props).map(([key, value]) => {
                    if (key.startsWith("SHAPE") || key === "OBJECTID" || value === null || value === "") return null;
                    return (
                        <div key={key} className="flex justify-between items-start gap-2 border-b border-surface-100 last:border-0 pb-1 last:pb-0">
                           <span className="text-[10px] text-surface-500 break-all">{key}</span>
                           <span className="text-xs font-medium text-surface-900 text-right break-words">{String(value)}</span>
                        </div>
                    );
                 })}
                 </div>
              </div>
          </TabsContent>

          <TabsContent value="verify" className="mt-0 space-y-4">
              {isVerified ? (
                 <div className="bg-state-success-bg text-state-success p-3 rounded-md border border-state-success-border shadow-sm text-sm">
                    <ShieldCheck className="h-5 w-5 mb-2 text-state-success" />
                    <strong>Location Verified</strong>
                    <p className="text-xs mt-1">This feature has been verified by analyst: {props.verifiedBy}</p>
                    <p className="text-xs mt-1 italic">"{props.verifiedReason}"</p>
                 </div>
              ) : (
                 <div className="bg-state-warning-bg text-state-warning p-3 rounded-md border border-state-warning-border shadow-sm text-sm">
                    <strong>Pending Verification</strong>
                    <p className="text-xs mt-1">This feature is derived from open data and is pending spatial verification.</p>
                 </div>
              )}

              <div className="bg-surface-50 p-3 rounded-md border border-surface-200 shadow-sm space-y-2">
                 <h3 className="text-xs font-semibold text-surface-900 uppercase tracking-wider">Trusted Comparison</h3>
                 
                 <a href={googleMapsUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between text-xs font-medium text-primary-600 hover:text-primary-800 border bg-surface-50 px-2 py-1.5 rounded">
                    <span>Google Maps</span>
                    <ExternalLink className="h-3 w-3" />
                 </a>
                 <a href={osmUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between text-xs font-medium text-primary-600 hover:text-primary-800 border bg-surface-50 px-2 py-1.5 rounded">
                    <span>OpenStreetMap</span>
                    <ExternalLink className="h-3 w-3" />
                 </a>
                 <div className="text-[10px] text-surface-500 mt-1">
                    Compare location: {lat.toFixed(6)}, {lng.toFixed(6)}
                 </div>
              </div>

              <div className="bg-surface-50 p-3 rounded-md border border-surface-200 shadow-sm flex flex-col gap-2">
                 <h3 className="text-xs font-semibold text-surface-900 uppercase tracking-wider mb-1">Analyst Actions</h3>
                 <p className="text-[10px] text-surface-600 mb-1">Select an action to augment or export this record.</p>
                 <Button onClick={onInitiateLocationCorrection} className="w-full text-xs justify-start" variant="primary">
                    <Crosshair className="h-3 w-3 mr-2" /> Correct Location
                 </Button>
                 <div className="p-2 border border-primary-100 bg-primary-50 rounded text-[10px] text-primary-700 leading-tight mb-1">
                    Click "Correct Location" to open the location correction dialog.
                 </div>
                  <Button className="w-full text-xs justify-start" variant="outline" onClick={() => toast({ title: "Note Functionality", description: "Add Investigation Note functionality initiated.", variant: "info" })}>
                     <FileText className="h-3 w-3 mr-2 text-primary-500" /> Add Investigation Note
                  </Button>
                 <Button
                    className="w-full text-xs justify-start"
                    variant="outline"
                    disabled={isExportingPdf}
                    onClick={() => void handleExportPdf()}
                 >
                    {isExportingPdf ? (
                      <Loader2 className="h-3 w-3 mr-2 animate-spin text-primary-500" aria-hidden="true" />
                    ) : (
                      <Download className="h-3 w-3 mr-2 text-state-error" aria-hidden="true" />
                    )}
                    {isExportingPdf ? 'Exporting PDF…' : 'Export PDF Report'}
                 </Button>
              </div>
          </TabsContent>
        </div>
      </Tabs>
    </NonModalDrawer>
  );
};
