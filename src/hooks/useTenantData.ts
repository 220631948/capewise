/**
 * ============================================================
 * FILE: src/hooks/useTenantData.ts
 * PURPOSE:
 *   Uploads tenant-owned GIS overlay files (.geojson, .json, .kml, .kmz,
 *   and zipped Shapefile .zip) to the shared server-side normalization
 *   endpoint (`POST /api/import/gis/normalize`), which performs archive
 *   security checks, South African CRS reprojection, topology validation,
 *   tenant-scoped Firestore persistence, and optional background CoCT
 *   cadastre + zoning enrichment.
 *
 * RESPONSIBILITIES:
 *   - Upload GeoJSON, KML, KMZ, and zipped Shapefile overlays via
 *     authenticated multipart FormData (`fetchWithAuthRetry`).
 *   - Surface structured validation results, CRS reprojection metadata,
 *     and optional background CoCT enrichment job IDs.
 *
 * ARCHITECTURE ROLE:
 *   Shared client ingestion hook for map overlay uploaders
 *   (`AddLayerDialog.tsx` and `LayerPanel.tsx`).
 *
 * KEY ELEMENTS:
 *   - TenantLayer, ValidationResult, GisOverlayUploadResult interfaces
 *   - useTenantData(), importGeoJSON(file, tenantId, options)
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *
 * DATA FLOW:
 *   Input:
 *     GIS File (.geojson, .json, .kml, .kmz, .zip) + optional layerName & enrichWithCoct
 *   Output:
 *     Persisted tenant-scoped layerId, optional background jobId, CRS info,
 *     and validationResults summary.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Switched from client-only GeoJSON parsing to the shared
 *     server normalizer (`POST /api/import/gis/normalize`) supporting
 *     GeoJSON, KML, KMZ, and zipped Shapefiles with optional CoCT enrichment.
 *
 * AI AGENT NOTES:
 *   - Never send caller-supplied tenantId/ownerId as authorization authority;
 *     the server derives identity strictly from verified Firebase auth claims.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import { fetchWithAuthRetry } from '@/utils/apiConfig';

export interface TenantLayer {
  id: string;
  name: string;
  tenantId: string;
  featureCount: number;
}

export interface ValidationResult {
  total: number;
  valid: number;
  invalidCount?: number;
  missingErfNumber: number;
  missingMunicipality: number;
  missingZoning: number;
  errors: string[];
}

export interface GisOverlayCrsInfo {
  name: string;
  epsg: string | null;
  reprojected: boolean;
  southOriented: boolean;
}

export interface GisOverlayUploadResult {
  layerId: string | null;
  jobId: string | null;
  layerName: string;
  fileName: string;
  format: 'geojson' | 'kml' | 'kmz' | 'shapefile';
  crs: GisOverlayCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  invalidCount: number;
  validationSummary: ValidationResult;
  warning?: string;
}

export interface ImportGisOverlayOptions {
  layerName?: string;
  enrichWithCoct?: boolean;
}

export const SUPPORTED_GIS_OVERLAY_ACCEPT =
  '.geojson,.json,.kml,.kmz,.zip,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/zip';

export function useTenantData() {
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationResults, setValidationResults] = useState<ValidationResult | null>(null);
  const [lastUploadResult, setLastUploadResult] = useState<GisOverlayUploadResult | null>(null);

  const importGeoJSON = useCallback(
    async (
      file: File,
      _tenantId?: string,
      options?: ImportGisOverlayOptions,
    ): Promise<GisOverlayUploadResult> => {
      setIsImporting(true);
      setError(null);
      setValidationResults(null);
      setLastUploadResult(null);

      try {
        if (file.name.trim().toLowerCase().endsWith('.shp')) {
          throw new Error(
            'Shapefiles must be uploaded as a .zip archive containing the .shp, .dbf, and .prj files.',
          );
        }

        const { stripGisExtension } = await import('@/utils/gisImportNormalizer');
        const formData = new FormData();
        formData.append('file', file, file.name);
        if (options?.layerName && options.layerName.trim()) {
          formData.append('layerName', options.layerName.trim());
        }
        if (options?.enrichWithCoct) {
          formData.append('enrichWithCoct', 'true');
        }

        const res = await fetchWithAuthRetry('/api/import/gis/normalize', {
          method: 'POST',
          body: formData,
        });

        const body = (await res.json()) as Partial<GisOverlayUploadResult> & {
          error?: { code?: string; message?: string };
        };

        if (!res.ok) {
          throw new Error(body?.error?.message || `Layer upload failed (HTTP ${res.status}).`);
        }

        const result: GisOverlayUploadResult = {
          layerId: body.layerId ?? null,
          jobId: body.jobId ?? null,
          layerName: body.layerName ?? stripGisExtension(file.name),
          fileName: body.fileName ?? file.name,
          format: body.format ?? 'geojson',
          crs: body.crs ?? {
            name: 'WGS 84 (EPSG:4326)',
            epsg: 'EPSG:4326',
            reprojected: false,
            southOriented: false,
          },
          totalFeatureCount: body.totalFeatureCount ?? 0,
          validFeatureCount: body.validFeatureCount ?? 0,
          invalidCount: body.invalidCount ?? 0,
          validationSummary: body.validationSummary ?? {
            total: body.totalFeatureCount ?? 0,
            valid: body.validFeatureCount ?? 0,
            invalidCount: body.invalidCount ?? 0,
            missingErfNumber: 0,
            missingMunicipality: 0,
            missingZoning: 0,
            errors: [],
          },
          ...(body.warning ? { warning: body.warning } : {}),
        };

        setValidationResults(result.validationSummary);
        setLastUploadResult(result);
        return result;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to import GIS layer.';
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setIsImporting(false);
      }
    },
    [],
  );

  return { importGeoJSON, isImporting, error, validationResults, lastUploadResult };
}
