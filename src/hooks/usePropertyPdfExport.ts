/**
 * ============================================================
 * FILE: src/hooks/usePropertyPdfExport.ts
 * PURPOSE:
 *   Centralized React hook for single-parcel PDF report exports across
 *   all /app/map triggers (PropertyTab, RightDetailDrawer, FeaturePopup).
 *
 * RESPONSIBILITIES:
 *   - Validate parcel coordinates with extractValidLngLat before lazy-importing
 *     the PDF generator, blocking missing or Null-Island coordinates with a
 *     destructive toast (never fabricating fallback coordinates)
 *   - Prevent duplicate concurrent exports via useAsyncAction re-entrancy locking
 *   - Expose reactive isExporting state for disabling triggers and showing spinners
 *   - Surface consistent success and destructive error toasts via useToast
 *   - Preserve the dynamic import('@/utils/pdfGenerator') boundary so pdf-lib
 *     stays out of eager client chunks
 *
 * ARCHITECTURE ROLE:
 *   Shared export hook consumed by map drawer tabs, detail drawer menu, and
 *   feature popups.
 *
 * KEY ELEMENTS:
 *   - PropertyPdfExportInput interface
 *   - UsePropertyPdfExportOptions interface
 *   - UsePropertyPdfExportReturn interface
 *   - resolveParcelExportLngLat()
 *   - usePropertyPdfExport()
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - @/hooks/useAsyncAction
 *   - @/components/ui/useToast
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - @/utils/pdfGenerator (type-only import + dynamic import at execution time)
 *
 * DATA FLOW:
 *   Input:
 *     PropertyPdfExportInput (with raw lngLat candidate) + optional onExport override
 *   Output:
 *     { exportPropertyPdf, isExporting, error, reset }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created centralized property PDF export hook composing
 *     useAsyncAction and extractValidLngLat.
 *
 * AI AGENT NOTES:
 *   - Keep '@/utils/pdfGenerator' strictly type-only at top-level and dynamic
 *     import() inside the action to preserve qa:lazy-chunks.
 *   - Never introduce Cape Town CBD or [0, 0] coordinate fallbacks here.
 * ============================================================
 */

import { useCallback } from 'react';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { useToast } from '@/components/ui/useToast';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_EXACT,
} from '@/utils/coordinateGuards';
import type { PropertyPDFData } from '@/utils/pdfGenerator';

export interface PropertyPdfExportInput extends Omit<PropertyPDFData, 'lngLat'> {
  /** Raw coordinate candidate (`[lng, lat]`, `{ lng, lat }`, or null/undefined). */
  lngLat?: unknown;
}

export interface UsePropertyPdfExportOptions {
  /**
   * Optional custom export handler (e.g. FeaturePopup's `onGeneratePdf` prop or
   * deterministic test override). When omitted, dynamically imports and calls
   * `generatePropertyPDFReport` from `@/utils/pdfGenerator`.
   */
  onExport?: (payload: PropertyPDFData) => Promise<void>;
}

export interface UsePropertyPdfExportReturn {
  exportPropertyPdf: (input: PropertyPdfExportInput) => Promise<boolean>;
  isExporting: boolean;
  error: Error | null;
  reset: () => void;
}

/**
 * Extracts a validated `[lng, lat]` tuple from a parcel feature record without
 * ever fabricating fallback coordinates.
 */
export function resolveParcelExportLngLat(feature: unknown): [number, number] | null {
  if (!feature || typeof feature !== 'object') {
    return null;
  }
  const feat = feature as Record<string, unknown>;
  const fromCenter = extractValidLngLat(feat.center, NULL_ISLAND_EPSILON_EXACT);
  if (fromCenter) {
    return fromCenter;
  }
  if (feat.centroidLng !== undefined && feat.centroidLat !== undefined) {
    return extractValidLngLat(
      [feat.centroidLng, feat.centroidLat],
      NULL_ISLAND_EPSILON_EXACT,
    );
  }
  return null;
}

export function usePropertyPdfExport(
  options: UsePropertyPdfExportOptions = {},
): UsePropertyPdfExportReturn {
  const { toast } = useToast();
  const { onExport } = options;

  const { execute, isPending, error, reset } = useAsyncAction(
    async (payload: PropertyPDFData) => {
      if (onExport) {
        await onExport(payload);
        return true;
      }
      const { generatePropertyPDFReport } = await import('@/utils/pdfGenerator');
      await generatePropertyPDFReport(payload);
      return true;
    },
    {
      errorTitle: 'PDF export failed',
      errorDescription: (err) =>
        err.message || 'Unable to generate the PDF report. Please try again.',
      showErrorToast: true,
      onSuccess: (_result, payload) => {
        const erfLabel = payload.erfNumber ? `ERF ${payload.erfNumber}` : 'this parcel';
        toast({
          title: 'Report generated',
          description: `PDF summary ready for ${erfLabel}.`,
          variant: 'default',
        });
      },
    },
  );

  const exportPropertyPdf = useCallback(
    async (input: PropertyPdfExportInput): Promise<boolean> => {
      const validLngLat = extractValidLngLat(input.lngLat, NULL_ISLAND_EPSILON_EXACT);
      if (!validLngLat) {
        toast({
          title: 'Coordinates unavailable',
          description: 'Parcel coordinates are unavailable for generating a PDF report.',
          variant: 'destructive',
        });
        return false;
      }

      const payload: PropertyPDFData = {
        ...input,
        lngLat: validLngLat,
      };

      const result = await execute(payload);
      return result === true;
    },
    [execute, toast],
  );

  return {
    exportPropertyPdf,
    isExporting: isPending,
    error,
    reset,
  };
}
