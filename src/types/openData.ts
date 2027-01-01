/**
 * ============================================================
 * FILE: src/types/openData.ts
 * PURPOSE:
 *   Type definitions and domain contracts for municipal and provincial
 *   Open Data Portal datasets. Encapsulates metadata, endpoint specifications,
 *   geometry classifications, and symbology parameters for spatial layers
 *   ingested from City of Cape Town and Western Cape Government ArcGIS REST services.
 *
 * RESPONSIBILITIES:
 *   - Define OpenDatasetCategory and OpenDatasetGeometryType unions
 *   - Define OpenDatasetItem contract representing verified ArcGIS datasets
 *   - Define OpenDatasetFeaturePayload for GeoJSON feature interchange
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contract consumed by openDataCatalogService,
 *   OpenDataPortalExplorerModal, MapPage layer ingestion, and SourcesPage catalog.
 *
 * KEY ELEMENTS:
 *   - OpenDatasetCategory: 'cadastre' | 'zoning' | 'valuation' | 'environmental' | 'services' | 'infrastructure' | 'civic'
 *   - OpenDatasetGeometryType: 'point' | 'line' | 'polygon' | 'table'
 *   - OpenDatasetItem interface with metadata and endpoints
 *   - OpenDatasetFeaturePayload interface
 *
 * DEPENDENCIES:
 *   - geojson (FeatureCollection, Feature, Geometry)
 *
 * DATA FLOW:
 *   Input:
 *     Raw ArcGIS service endpoints and metadata
 *   Output:
 *     Type-safe open dataset descriptors consumed across WebGIS and tabular workbenches
 *
 * CHANGE NOTES:
 *   - Initial creation supporting CCT ArcGIS Organization nyYfO9SxHU2ChQd9 and WCG services
 *   - Enforces EPSG:4326 spatial boundary invariants
 *
 * AI AGENT NOTES:
 *   - All spatial coordinates must conform to standard WGS84 [lng, lat]
 *   - Never hardcode private API keys; all external endpoints must route via /api/proxy
 * ============================================================
 */

import type { FeatureCollection } from 'geojson';

export type OpenDatasetCategory =
  | 'cadastre'
  | 'zoning'
  | 'valuation'
  | 'environmental'
  | 'services'
  | 'infrastructure'
  | 'civic';

export type OpenDatasetGeometryType = 'point' | 'line' | 'polygon' | 'table';

export type OpenDataQueryMode = 'preview' | 'map' | 'spreadsheet' | 'export';

export type OpenDataTruncationReason = 'safety_cap' | 'upstream_transfer_limit';

export interface DatasetCapabilities {
  isSpatial: boolean;
  isTabular: boolean;
  canAddToMap: boolean;
  canExportGeoJson: boolean;
  canExportCsv: boolean;
  canOpenSpreadsheet: boolean;
}

export interface OpenDatasetItem {
  id: string;
  title: string;
  category: OpenDatasetCategory;
  description: string;
  serviceUrl: string;
  layerId: number;
  geometryType: OpenDatasetGeometryType;
  attribution: string;
  updateCycle: string;
  license: string;
  color: string;
  recordCountEstimate: string;
  featured: boolean;
  tags: string[];
  keyFields: string[];
  sourcePortal: 'City of Cape Town ODP' | 'Western Cape Government' | 'CapeWise Internal';
}

export interface OpenDatasetFeaturePayload {
  datasetId: string;
  datasetTitle: string;
  featureCollection: FeatureCollection;
  fetchedAt: string;
  recordCount: number;
  geometryType: OpenDatasetGeometryType;
  color: string;
  exceededTransferLimit?: boolean;
  truncated?: boolean;
  truncationReason?: OpenDataTruncationReason;
  pagesFetched?: number;
  rawRecordCount?: number;
}

export type OpenDatasetTableRow = Record<string, unknown>;

export interface OpenDatasetTablePayload {
  datasetId: string;
  datasetTitle: string;
  rows: OpenDatasetTableRow[];
  fetchedAt: string;
  recordCount: number;
  geometryType: 'table';
  color: string;
  attribution: string;
  license: string;
  sourcePortal: OpenDatasetItem['sourcePortal'];
  exceededTransferLimit?: boolean;
}

