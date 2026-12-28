/**
 * ============================================================
 * FILE: src/components/analytics/SpatialQueryWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded browser Spatial Query Workbench for /app/analytics.
 *   Executes real geometric buffer proximity checks, polygon area &
 *   aspect calculations, and valuation threshold filtering using
 *   modular @turf/* subpackages over live CoCT suburb polygons or
 *   user-uploaded GeoJSON files.
 *
 * RESPONSIBILITIES:
 *   - Load live suburb polygons from GET /api/suburbs/choropleth or accept local GeoJSON uploads
 *   - Run real Turf operations via executeSpatialWorkbenchQuery()
 *   - Render exact computed counts, areas, distances, and aspect ratios in an accessible table
 *   - Download verified CSV and GeoJSON result files via downloadBlob()
 *   - Provide synchronized offline .py and .ipynb companion downloads
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded via React.lazy() in AnalyticsPage.tsx so @turf/* stays
 *   isolated in the deferred vendor-turf chunk (qa:lazy-chunks).
 *
 * KEY ELEMENTS:
 *   - SpatialQueryWorkbench (default + named export)
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/components/ui/Button, @/components/ui/InlineAlert
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/utils/formatters (formatZar)
 *   - @/utils/spatialWorkbenchEngine
 *
 * DATA FLOW:
 *   Input:  Optional preloaded choropleth FeatureCollection or uploaded .geojson file
 *   Output: Real Turf query results + downloadable CSV, GeoJSON, .py, and .ipynb artifacts
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace runTerminalSimulation and fabricated parcel logs.
 *
 * AI AGENT NOTES:
 *   - Never import '@turf/turf' barrel; all spatial math delegates to spatialWorkbenchEngine.ts.
 *   - Preserve CoCT provenanceBadge on every result row and downloaded file.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  Play,
  Download,
  Upload,
  Compass,
  Code2,
  Layers,
  CheckCircle2,
  FileJson,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { downloadBlob } from '@/utils/blobDownload';
import { formatZar } from '@/utils/formatters';
import {
  CAPE_TOWN_ANCHOR_PRESETS,
  executeSpatialWorkbenchQuery,
  formatWorkbenchCsv,
  formatWorkbenchGeoJson,
  generateOfflineJupyterNotebook,
  generateOfflinePythonScript,
  parseGeoJsonFeatureCollection,
  type SpatialWorkbenchOperation,
  type SpatialWorkbenchParams,
  type SpatialWorkbenchResult,
} from '@/utils/spatialWorkbenchEngine';
import type { SuburbChoroplethResponse } from '@/types/suburb';

export interface SpatialQueryWorkbenchProps {
  liveChoropleth: SuburbChoroplethResponse | null;
  choroplethUnavailableReason?: string | null;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB client safety cap

function formatAreaDisplay(areaSqm: number): string {
  if (!Number.isFinite(areaSqm) || areaSqm <= 0) return '—';
  if (areaSqm >= 1_000_000) {
    return `${(areaSqm / 1_000_000).toFixed(2)} km²`;
  }
  return `${Math.round(areaSqm).toLocaleString()} m²`;
}

function formatDistanceDisplay(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return '—';
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${meters.toFixed(1)} m`;
}

export const SpatialQueryWorkbench: React.FC<SpatialQueryWorkbenchProps> = ({
  liveChoropleth,
  choroplethUnavailableReason = null,
}) => {
  const [sourceMode, setSourceMode] = useState<'live_suburbs' | 'uploaded_geojson'>(() =>
    liveChoropleth ? 'live_suburbs' : 'uploaded_geojson',
  );
  const [uploadedCollection, setUploadedCollection] = useState<GeoJSON.FeatureCollection | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [operation, setOperation] = useState<SpatialWorkbenchOperation>('buffer_proximity');
  const [anchorPresetId, setAnchorPresetId] = useState<string>(CAPE_TOWN_ANCHOR_PRESETS[0].id);
  const [customLng, setCustomLng] = useState<string>('18.4241');
  const [customLat, setCustomLat] = useState<string>('-33.9249');
  const [bufferRadiusMeters, setBufferRadiusMeters] = useState<number>(3000);
  const [minValuationZar, setMinValuationZar] = useState<string>('');
  const [maxValuationZar, setMaxValuationZar] = useState<string>('8000000');

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<SpatialWorkbenchResult | null>(null);
  const [showCompanionCode, setShowCompanionCode] = useState<boolean>(false);

  const selectedPreset = useMemo(
    () => CAPE_TOWN_ANCHOR_PRESETS.find((p) => p.id === anchorPresetId) ?? null,
    [anchorPresetId],
  );

  const activeAnchorCoords = useMemo<[number, number]>(() => {
    if (anchorPresetId === 'custom') {
      return [Number(customLng), Number(customLat)];
    }
    return selectedPreset?.coordinates ?? CAPE_TOWN_ANCHOR_PRESETS[0].coordinates;
  }, [anchorPresetId, customLng, customLat, selectedPreset]);

  const activeParams = useMemo<SpatialWorkbenchParams>(() => {
    const parsedMin = minValuationZar.trim() !== '' ? Number(minValuationZar) : null;
    const parsedMax = maxValuationZar.trim() !== '' ? Number(maxValuationZar) : null;
    return {
      operation,
      anchorCoordinates: activeAnchorCoords,
      anchorLabel:
        anchorPresetId === 'custom'
          ? `Custom (${customLng}, ${customLat})`
          : (selectedPreset?.label ?? 'Cape Town CBD Station'),
      bufferRadiusMeters,
      minValuationZar: parsedMin !== null && Number.isFinite(parsedMin) ? parsedMin : null,
      maxValuationZar: parsedMax !== null && Number.isFinite(parsedMax) ? parsedMax : null,
      datasetLabel:
        sourceMode === 'uploaded_geojson'
          ? uploadedFileName || 'Uploaded GeoJSON'
          : 'Live CoCT Suburb Polygons',
    };
  }, [
    operation,
    activeAnchorCoords,
    anchorPresetId,
    customLng,
    customLat,
    selectedPreset,
    bufferRadiusMeters,
    minValuationZar,
    maxValuationZar,
    sourceMode,
    uploadedFileName,
  ]);

  const offlinePythonCode = useMemo(
    () => generateOfflinePythonScript(activeParams),
    [activeParams],
  );

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setUploadError(null);
    if (!file) return;

    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('Uploaded GeoJSON exceeds the 10 MB browser workbench limit.');
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseGeoJsonFeatureCollection(text);
      setUploadedCollection(parsed);
      setUploadedFileName(file.name);
      setSourceMode('uploaded_geojson');
      setResult(null);
    } catch (err: unknown) {
      setUploadedCollection(null);
      setUploadedFileName('');
      setUploadError(err instanceof Error ? err.message : 'Unable to parse GeoJSON file.');
    }
  };

  const handleRunWorkbench = async () => {
    setRunError(null);
    setIsRunning(true);

    try {
      const inputCollection: GeoJSON.FeatureCollection | null =
        sourceMode === 'uploaded_geojson'
          ? uploadedCollection
          : liveChoropleth
            ? {
                type: 'FeatureCollection',
                features: liveChoropleth.features,
              }
            : null;

      if (!inputCollection || inputCollection.features.length === 0) {
        throw new Error(
          sourceMode === 'uploaded_geojson'
            ? 'Upload a valid GeoJSON FeatureCollection before running the query.'
            : 'Live suburb polygons are unavailable. Upload a local GeoJSON file instead.',
        );
      }

      // Yield once so the browser paints the running state cleanly for large GeoJSON inputs
      await new Promise((resolvePromise) => {
        window.setTimeout(resolvePromise, 0);
      });

      const computed = executeSpatialWorkbenchQuery(inputCollection, activeParams);
      setResult(computed);
    } catch (err: unknown) {
      setRunError(err instanceof Error ? err.message : 'Spatial computation failed.');
      setResult(null);
    } finally {
      setIsRunning(false);
    }
  };

  const handleDownloadResultCsv = () => {
    if (!result) return;
    const csv = formatWorkbenchCsv(result);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `capewise_spatial_${result.operation}_results.csv`);
  };

  const handleDownloadResultGeoJson = () => {
    if (!result) return;
    const geojson = formatWorkbenchGeoJson(result);
    const blob = new Blob([geojson], { type: 'application/geo+json;charset=utf-8' });
    downloadBlob(blob, `capewise_spatial_${result.operation}_results.geojson`);
  };

  const handleDownloadPyScript = () => {
    const blob = new Blob([offlinePythonCode], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, `capewise_spatial_${operation}.py`);
  };

  const handleDownloadNotebook = () => {
    const notebookJson = generateOfflineJupyterNotebook(activeParams);
    const blob = new Blob([notebookJson], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, `capewise_spatial_${operation}.ipynb`);
  };

  const activeFeatureCount =
    sourceMode === 'uploaded_geojson'
      ? (uploadedCollection?.features.length ?? 0)
      : (liveChoropleth?.features.length ?? 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left Column: Dataset & Spatial Parameters */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm border border-state-success-border bg-state-success-bg text-state-success text-[10px] font-mono font-bold uppercase">
              <Compass className="h-3 w-3" aria-hidden="true" />
              Client-Side Turf GIS
            </span>
            <span className="text-[10px] font-mono text-surface-500">
              {activeFeatureCount.toLocaleString()} features loaded
            </span>
          </div>

          <div>
            <h2 className="text-base font-bold text-surface-900 font-display">
              Browser Spatial Query Workbench
            </h2>
            <p className="text-xs text-surface-600 mt-1 leading-relaxed">
              Execute real geometric buffer, intersection, area, and valuation filters directly in your browser using EPSG:4326 geometries, then download verified CSV and GeoJSON artifacts.
            </p>
          </div>

          {/* 1. Data Source */}
          <div className="space-y-2 pt-3 border-t border-surface-200">
            <span className="block text-xs font-bold text-surface-700">1. Input Geometry Source</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSourceMode('live_suburbs')}
                disabled={!liveChoropleth}
                className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  sourceMode === 'live_suburbs'
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-surface-200 bg-surface-50 text-surface-700 hover:border-primary-300 disabled:opacity-50'
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Live Suburbs
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('uploaded_geojson')}
                className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  sourceMode === 'uploaded_geojson'
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-surface-200 bg-surface-50 text-surface-700 hover:border-primary-300'
                }`}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Upload GeoJSON
              </button>
            </div>

            {!liveChoropleth && choroplethUnavailableReason && (
              <InlineAlert variant="warning" className="text-xs">
                <span>{choroplethUnavailableReason} Upload a local GeoJSON file to run spatial queries.</span>
              </InlineAlert>
            )}

            {sourceMode === 'uploaded_geojson' && (
              <div className="space-y-1.5 pt-1">
                <label
                  htmlFor="workbench-geojson-upload"
                  className="block text-xs font-semibold text-surface-600"
                >
                  Select local .geojson or .json file
                </label>
                <input
                  id="workbench-geojson-upload"
                  name="geojsonFile"
                  type="file"
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={handleFileUpload}
                  aria-label="Upload local GeoJSON file"
                  className="block w-full text-xs text-surface-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-surface-200 file:text-xs file:font-semibold file:bg-surface-100 file:text-surface-800 hover:file:bg-surface-200"
                />
                {uploadedFileName && uploadedCollection && (
                  <p className="text-[11px] text-state-success font-medium">
                    Loaded {uploadedFileName} ({uploadedCollection.features.length} features).
                  </p>
                )}
                {uploadError && (
                  <InlineAlert variant="error" className="text-xs">
                    <span>{uploadError}</span>
                  </InlineAlert>
                )}
              </div>
            )}
          </div>

          {/* 2. Spatial Operation */}
          <div className="space-y-3 pt-3 border-t border-surface-200">
            <div className="space-y-1.5">
              <label htmlFor="workbench-operation-select" className="block text-xs font-bold text-surface-700">
                2. Spatial Operation
              </label>
              <select
                id="workbench-operation-select"
                name="workbenchOperation"
                value={operation}
                onChange={(e) => setOperation(e.target.value as SpatialWorkbenchOperation)}
                aria-label="Select spatial workbench operation"
                className="w-full text-xs p-2.5 min-h-[44px] rounded-lg border border-border-control font-medium text-surface-800 bg-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="buffer_proximity">Buffer Proximity & Intersection Filter</option>
                <option value="polygon_metrics">Polygon Area & Bounding Aspect Metrics</option>
                <option value="valuation_filter">Valuation Threshold & Area Filter</option>
              </select>
            </div>

            {operation === 'buffer_proximity' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="workbench-anchor-select" className="block text-xs font-bold text-surface-700">
                    Transit / Landmark Anchor Point
                  </label>
                  <select
                    id="workbench-anchor-select"
                    name="anchorPreset"
                    value={anchorPresetId}
                    onChange={(e) => setAnchorPresetId(e.target.value)}
                    aria-label="Select transit or landmark anchor point"
                    className="w-full text-xs p-2.5 min-h-[44px] rounded-lg border border-border-control font-medium text-surface-800 bg-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    {CAPE_TOWN_ANCHOR_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="custom">Custom [Longitude, Latitude]</option>
                  </select>
                </div>

                {anchorPresetId === 'custom' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="workbench-custom-lng" className="block text-[11px] font-semibold text-surface-600">
                        Longitude
                      </label>
                      <input
                        id="workbench-custom-lng"
                        type="number"
                        step="0.0001"
                        value={customLng}
                        onChange={(e) => setCustomLng(e.target.value)}
                        className="w-full mt-1 px-2.5 py-2 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900"
                      />
                    </div>
                    <div>
                      <label htmlFor="workbench-custom-lat" className="block text-[11px] font-semibold text-surface-600">
                        Latitude
                      </label>
                      <input
                        id="workbench-custom-lat"
                        type="number"
                        step="0.0001"
                        value={customLat}
                        onChange={(e) => setCustomLat(e.target.value)}
                        className="w-full mt-1 px-2.5 py-2 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs">
                    <label htmlFor="workbench-buffer-radius" className="font-bold text-surface-700">
                      Buffer Radius (m)
                    </label>
                    <span className="font-mono font-bold text-primary-700 bg-primary-50 px-2 py-0.5 rounded-sm text-[11px]">
                      {bufferRadiusMeters.toLocaleString()} m
                    </span>
                  </div>
                  <input
                    id="workbench-buffer-radius"
                    name="bufferRadiusMeters"
                    type="range"
                    min="250"
                    max="15000"
                    step="250"
                    value={bufferRadiusMeters}
                    onChange={(e) => setBufferRadiusMeters(Number(e.target.value))}
                    aria-label="Buffer radius in meters"
                    className="w-full accent-primary-600 cursor-pointer"
                  />
                </div>
              </>
            )}

            {(operation === 'buffer_proximity' || operation === 'valuation_filter') && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="workbench-min-val" className="block text-[11px] font-bold text-surface-700">
                    Min Value (ZAR)
                  </label>
                  <input
                    id="workbench-min-val"
                    name="minValuationZar"
                    type="number"
                    min="0"
                    step="250000"
                    placeholder="Any"
                    value={minValuationZar}
                    onChange={(e) => setMinValuationZar(e.target.value)}
                    aria-label="Minimum valuation in ZAR"
                    className="w-full mt-1 px-2.5 py-2 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900"
                  />
                </div>
                <div>
                  <label htmlFor="workbench-max-val" className="block text-[11px] font-bold text-surface-700">
                    Max Value (ZAR)
                  </label>
                  <input
                    id="workbench-max-val"
                    name="maxValuationZar"
                    type="number"
                    min="0"
                    step="250000"
                    placeholder="Any"
                    value={maxValuationZar}
                    onChange={(e) => setMaxValuationZar(e.target.value)}
                    aria-label="Maximum valuation in ZAR"
                    className="w-full mt-1 px-2.5 py-2 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900"
                  />
                </div>
              </div>
            )}
          </div>

          {runError && (
            <InlineAlert variant="error" className="text-xs">
              <span>{runError}</span>
            </InlineAlert>
          )}

          {/* Run Action */}
          <div className="pt-2 space-y-2">
            <Button
              id="run-spatial-workbench-btn"
              type="button"
              onClick={handleRunWorkbench}
              loading={isRunning}
              className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-700 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 shadow-sm"
            >
              {!isRunning && <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              Run Browser Spatial Query
            </Button>
          </div>

          {/* Synchronized Offline Python Companion */}
          <div className="pt-3 border-t border-surface-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-surface-600 uppercase tracking-wider font-mono">
                Offline Python Companion
              </span>
              <button
                type="button"
                onClick={() => setShowCompanionCode((prev) => !prev)}
                className="min-h-6 text-xs font-semibold text-primary-600 hover:text-primary-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
              >
                {showCompanionCode ? 'Hide script' : 'Preview script'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownloadPyScript}
                className="min-h-[44px] border border-primary-200 hover:border-primary-400 text-primary-700 bg-primary-50/50 hover:bg-primary-50 rounded-lg py-2 px-3 font-semibold text-xs flex items-center justify-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download .py
              </button>
              <button
                type="button"
                onClick={handleDownloadNotebook}
                className="min-h-[44px] border border-state-success-border bg-state-success-bg text-state-success rounded-lg py-2 px-3 font-semibold text-xs flex items-center justify-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Notebook (.ipynb)
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Computed Results & Downloads */}
      <div className="lg:col-span-8 space-y-4">
        {/* Computed Summary Banner */}
        <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-surface-900 font-display flex items-center gap-2">
                Computed Spatial Results
                {result && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono bg-state-success-bg text-state-success border border-state-success-border px-2 py-0.5 rounded-sm font-bold">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    {result.matchedFeatureCount} matched in {result.durationMs} ms
                  </span>
                )}
              </h3>
              <p className="text-xs text-surface-600 mt-0.5">
                All areas, distances, and intersections are calculated directly in your browser from live geometries.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Button
                id="workbench-download-csv-btn"
                type="button"
                variant="outline"
                size="sm"
                disabled={!result || result.rows.length === 0}
                onClick={handleDownloadResultCsv}
                className="min-h-[44px] text-xs flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download CSV
              </Button>
              <Button
                id="workbench-download-geojson-btn"
                type="button"
                variant="outline"
                size="sm"
                disabled={!result || result.resultFeatureCollection.features.length === 0}
                onClick={handleDownloadResultGeoJson}
                className="min-h-[44px] text-xs flex items-center gap-1.5"
              >
                <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                Download GeoJSON
              </Button>
            </div>
          </div>

          {result ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-surface-100 border border-surface-200 rounded-lg p-3">
                  <span className="block text-[10px] font-mono uppercase text-surface-500">
                    Input Features
                  </span>
                  <span className="block text-lg font-bold font-mono text-surface-900 mt-1">
                    {result.inputFeatureCount.toLocaleString()}
                  </span>
                </div>
                <div className="bg-surface-100 border border-surface-200 rounded-lg p-3">
                  <span className="block text-[10px] font-mono uppercase text-surface-500">
                    Matched Features
                  </span>
                  <span className="block text-lg font-bold font-mono text-primary-700 mt-1">
                    {result.matchedFeatureCount.toLocaleString()}
                  </span>
                </div>
                <div className="bg-surface-100 border border-surface-200 rounded-lg p-3">
                  <span className="block text-[10px] font-mono uppercase text-surface-500">
                    Total Matched Area
                  </span>
                  <span className="block text-lg font-bold font-mono text-surface-900 mt-1">
                    {formatAreaDisplay(result.totalMatchedAreaSqm)}
                  </span>
                </div>
                <div className="bg-surface-100 border border-surface-200 rounded-lg p-3">
                  <span className="block text-[10px] font-mono uppercase text-surface-500">
                    Avg Distance
                  </span>
                  <span className="block text-lg font-bold font-mono text-surface-900 mt-1">
                    {formatDistanceDisplay(result.averageDistanceMeters)}
                  </span>
                </div>
              </div>

              {result.rows.length === 0 ? (
                <div className="py-10 text-center text-xs text-surface-500">
                  No features matched the active spatial and valuation constraints. Try expanding the buffer radius or widening the valuation range.
                </div>
              ) : (
                <div className="overflow-x-auto border border-surface-200 rounded-lg max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse tabular-nums">
                    <caption className="sr-only">
                      Computed spatial workbench results with feature name, area, distance, dimensions, valuation, and provenance badge.
                    </caption>
                    <thead className="bg-surface-100 sticky top-0">
                      <tr className="border-b border-surface-200 font-bold text-surface-700">
                        <th scope="col" className="p-3">Feature</th>
                        <th scope="col" className="p-3 text-right">Area</th>
                        <th scope="col" className="p-3 text-right">Distance</th>
                        <th scope="col" className="p-3 text-right">Aspect</th>
                        <th scope="col" className="p-3 text-right">Median Value</th>
                        <th scope="col" className="p-3">Provenance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-200 text-surface-700">
                      {result.rows.slice(0, 100).map((row) => (
                        <tr key={row.featureId} className="hover:bg-surface-100/60">
                          <th scope="row" className="p-3 font-semibold text-surface-900">
                            {row.name}
                          </th>
                          <td className="p-3 text-right font-mono">{formatAreaDisplay(row.areaSqm)}</td>
                          <td className="p-3 text-right font-mono">
                            {formatDistanceDisplay(row.distanceMeters)}
                          </td>
                          <td className="p-3 text-right font-mono">
                            {row.aspectRatio !== null ? `${row.aspectRatio.toFixed(2)}:1` : '—'}
                          </td>
                          <td className="p-3 text-right font-mono">
                            {row.medianValueZar !== null ? formatZar(row.medianValueZar) : '—'}
                          </td>
                          <td className="p-3 text-[11px] text-surface-600">{row.provenanceBadge}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {result.rows.length > 100 && (
                    <div className="p-2.5 text-[11px] text-surface-500 bg-surface-100 border-t border-surface-200">
                      Showing first 100 of {result.rows.length.toLocaleString()} matched rows. Download CSV or GeoJSON for the complete dataset.
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="py-14 text-center space-y-2 text-surface-500">
              <Compass className="h-8 w-8 mx-auto text-surface-400" aria-hidden="true" />
              <p className="text-xs font-medium text-surface-700">
                Configure your spatial parameters on the left and select &ldquo;Run Browser Spatial Query&rdquo;.
              </p>
              <p className="text-[11px] text-surface-500 max-w-md mx-auto">
                Every completed run computes exact Turf geometries in your browser and unlocks verified CSV and GeoJSON file downloads.
              </p>
            </div>
          )}
        </div>

        {/* Optional Synchronized Python Script Preview */}
        {showCompanionCode && (
          <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-primary-600" aria-hidden="true" />
                <h4 className="text-sm font-bold text-surface-900">
                  Synchronized Offline Python Companion (GeoPandas + Shapely)
                </h4>
              </div>
              <span className="text-[10px] font-mono bg-surface-100 text-surface-600 border border-surface-200 px-2 py-0.5 rounded-sm">
                python3
              </span>
            </div>
            <pre className="w-full max-h-[340px] overflow-auto p-4 bg-primary-950 text-primary-100 font-mono text-[11px] rounded-lg leading-relaxed whitespace-pre">
              <code>{offlinePythonCode}</code>
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};

export default SpatialQueryWorkbench;
