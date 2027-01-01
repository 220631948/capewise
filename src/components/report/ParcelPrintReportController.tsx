/**
 * ============================================================
 * FILE: src/components/report/ParcelPrintReportController.tsx
 * PURPOSE:
 *   On-demand vector PDF export controller replacing `useReactToPrint`
 *   and hidden DOM printing so `ParcelDetailPage` dynamically generates
 *   a deterministic A4 vector PDF via `pdf-lib` with tenant branding
 *   only when the user clicks Export PDF Dossier.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import `buildPropertyReportPdfBytes` (keeping `pdf-lib`
 *     and `dossierModel` out of the initial client bundle)
 *   - Resolve active tenant branding via `fetchActiveTenantBranding`
 *   - Trigger once per monotonically increasing `requestId` without
 *     duplicate exports on re-renders or StrictMode double-effects
 *   - Download the generated A4 vector PDF with a branded filename
 *   - Notify parent via `onPrintComplete` / `onPrintError` for clean state recovery
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded export helper consumed by `ParcelDetailPage` via `React.lazy`
 *   when the user requests a parcel PDF dossier.
 *
 * KEY ELEMENTS:
 *   - ParcelPrintReportController component (named export)
 *   - ParcelPrintReportControllerProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - @/services/branding/clientBranding (fetchActiveTenantBranding)
 *   - @/services/branding/pdfBrandingAdapter (buildBrandedFilename)
 *   - @/utils/blobDownload (downloadPdfBytes)
 *   - @/components/report/PropertyPDFReport (dynamically imported: buildPropertyReportPdfBytes)
 *
 * DATA FLOW:
 *   Input:
 *     requestId, properties, lngLat, layerId, onPrintComplete, onPrintError
 *   Output:
 *     Deterministic light-paper A4 vector PDF download
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Replaced useReactToPrint + hidden PropertyPDFReport DOM
 *     with shared pdf-lib vector pipeline (buildPropertyReportPdfBytes).
 *   - 2026-12-26: Extracted from ParcelDetailPage to defer report export
 *     modules until explicit Export PDF Dossier click.
 * ============================================================
 */

import React, { useEffect, useRef } from 'react';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import { downloadPdfBytes } from '@/utils/blobDownload';

export interface ParcelPrintReportControllerProps {
  requestId: number;
  properties: Record<string, unknown>;
  lngLat: [number, number];
  layerId: string;
  previewOnly?: boolean;
  onPrintComplete?: () => void;
  onPrintError?: (error: Error) => void;
}

export const ParcelPrintReportController: React.FC<ParcelPrintReportControllerProps> = ({
  requestId,
  properties,
  lngLat,
  layerId,
  previewOnly = false,
  onPrintComplete,
  onPrintError,
}) => {
  const lastHandledRequestIdRef = useRef<number>(0);

  const onPrintCompleteRef = useRef(onPrintComplete);
  onPrintCompleteRef.current = onPrintComplete;

  const onPrintErrorRef = useRef(onPrintError);
  onPrintErrorRef.current = onPrintError;

  useEffect(() => {
    if (requestId <= 0 || lastHandledRequestIdRef.current === requestId) {
      return;
    }

    lastHandledRequestIdRef.current = requestId;
    let cancelled = false;

    const generateVectorPdf = async () => {
      try {
        const brandingPromise = previewOnly
          ? Promise.resolve(null)
          : fetchActiveTenantBranding();
        const { buildPropertyReportPdfBytes } = await import(
          '@/components/report/PropertyPDFReport'
        );
        const resolvedBranding = await brandingPromise;
        const pdfBytes = await buildPropertyReportPdfBytes({
          properties,
          lngLat,
          layerId,
          branding: resolvedBranding,
          previewOnly,
        });

        if (cancelled) return;

        const rawErf =
          properties.erfNumber ?? properties.ERF_NO ?? properties.OBJECTID ?? 'Parcel';
        const erfSegment = String(rawErf).replace(/[^a-zA-Z0-9_-]+/g, '') || 'Parcel';
        const baseFilename = previewOnly
          ? `ERF_${erfSegment}_Watermarked_Preview_Report.pdf`
          : `ERF_${erfSegment}_Property_Intelligence_Report.pdf`;
        const filename = buildBrandedFilename(
          resolvedBranding,
          baseFilename,
          {
            defaultFilename: `CapeWise_${baseFilename}`,
          }
        );

        downloadPdfBytes(pdfBytes, filename);
        onPrintCompleteRef.current?.();
      } catch (err: unknown) {
        if (cancelled) return;
        const error =
          err instanceof Error
            ? err
            : new Error('Unable to generate vector PDF property report.');
        onPrintErrorRef.current?.(error);
      }
    };

    void generateVectorPdf();

    return () => {
      cancelled = true;
    };
  }, [requestId, properties, lngLat, layerId, previewOnly]);

  return null;
};
