/**
 * ============================================================
 * FILE: src/components/report/ParcelPrintReportController.tsx
 * PURPOSE:
 *   On-demand print controller wrapping `useReactToPrint` and the hidden
 *   `PropertyPDFReport` document so `ParcelDetailPage` only downloads
 *   `react-to-print`, `PropertyPDFReport`, `dossierModel`, and
 *   `HeritageService` when the user clicks Export PDF Dossier.
 *
 * RESPONSIBILITIES:
 *   - Mount `PropertyPDFReport` inside a hidden print container with a ref
 *   - Trigger `useReactToPrint` once per monotonically increasing `requestId`
 *   - Guard against duplicate prints on re-renders or StrictMode double-effects
 *   - Notify parent via `onPrintComplete` / `onPrintError` for clean state recovery
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded print helper consumed exclusively by `ParcelDetailPage`
 *   via `React.lazy` when the user requests a printable PDF dossier.
 *
 * KEY ELEMENTS:
 *   - ParcelPrintReportController component (named export)
 *   - ParcelPrintReportControllerProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - react-to-print
 *   - @/components/report/PropertyPDFReport
 *
 * DATA FLOW:
 *   Input:
 *     requestId, properties, lngLat, layerId, onPrintComplete, onPrintError
 *   Output:
 *     Hidden printable DOM node + browser print dialog trigger
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted from ParcelDetailPage to defer react-to-print
 *     and PropertyPDFReport until explicit Export PDF Dossier click.
 * ============================================================
 */

import React, { useEffect, useRef } from 'react';
import { useReactToPrint } from 'react-to-print';
import { PropertyPDFReport } from '@/components/report/PropertyPDFReport';
import { A4_PRINT_PAGE_STYLE } from '@/utils/printStyles';

export interface ParcelPrintReportControllerProps {
  requestId: number;
  properties: Record<string, unknown>;
  lngLat: [number, number];
  layerId: string;
  onPrintComplete?: () => void;
  onPrintError?: (error: Error) => void;
}

export const ParcelPrintReportController: React.FC<ParcelPrintReportControllerProps> = ({
  requestId,
  properties,
  lngLat,
  layerId,
  onPrintComplete,
  onPrintError,
}) => {
  const reportRef = useRef<HTMLDivElement>(null);
  const lastHandledRequestIdRef = useRef<number>(0);

  const onPrintCompleteRef = useRef(onPrintComplete);
  onPrintCompleteRef.current = onPrintComplete;

  const onPrintErrorRef = useRef(onPrintError);
  onPrintErrorRef.current = onPrintError;

  const handlePrint = useReactToPrint({
    contentRef: reportRef,
    pageStyle: A4_PRINT_PAGE_STYLE,
    onAfterPrint: () => {
      onPrintCompleteRef.current?.();
    },
    onPrintError: (_errorLocation, error) => {
      onPrintErrorRef.current?.(
        error instanceof Error ? error : new Error('Unable to prepare printable PDF dossier.')
      );
    },
  });

  useEffect(() => {
    if (requestId <= 0 || lastHandledRequestIdRef.current === requestId) {
      return;
    }

    lastHandledRequestIdRef.current = requestId;

    if (!reportRef.current) {
      onPrintErrorRef.current?.(new Error('Printable report container is not ready.'));
      return;
    }

    try {
      handlePrint();
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error('Unable to prepare printable PDF dossier.');
      onPrintErrorRef.current?.(error);
    }
  }, [requestId, handlePrint]);

  return (
    <div className="hidden">
      <PropertyPDFReport
        ref={reportRef}
        properties={properties}
        lngLat={lngLat}
        layerId={layerId}
      />
    </div>
  );
};
