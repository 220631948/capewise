/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * ============================================================
 * FILE: src/lib/arcgis.ts
 * PURPOSE:
 *   Client-side loader that fetches ArcGIS Feature Server layers and returns a
 *   sanitized GeoJSON FeatureCollection. Handles pagination (objectIds or
 *   resultOffset batching), retries with exponential backoff, and validates
 *   /re-pairs geometries against South African coordinate bounds.
 *
 * RESPONSIBILITIES:
 *   - Paginate /query requests in bounded chunks with retry/backoff
 *   - Sanitize, deduplicate, and re-pair Point geometries to SA bounds
 *   - Route requests through the backend /api/proxy endpoint
 *
 * ARCHITECTURE ROLE:
 *   Spatial data acquisition service feeding map layers; used when importing
 *   ArcGIS-hosted datasets into the CapeWise workspace.
 *
 * KEY ELEMENTS:
 *   - fetchArcGISLayerAsGeoJSON (exported async function)
 *   - proxiedFetch (internal helper)
 *
 * DEPENDENCIES:
 *   - Backend /api/proxy endpoint, ArcGIS REST query API
 *   - window.fetch, URLSearchParams, AbortSignal
 *
 * DATA FLOW:
 *   Input:
 *     layer url, outFields, optional bbox, onProgress callback, AbortSignal
 *   Output:
 *     GeoJSON FeatureCollection (EPSG:4326) with cleaned features
 *
 * CHANGE NOTES:
 *   - eslint-disable @typescript-eslint/no-explicit-any preserved at line 1
 *   - Hard cap of 100,000 features for province-wide datasets; 2,000 features for viewport-bounded queries
 *   - Supports progressive batch yielding via onBatch callback so MapLibre renders the first 1,000 features in <2s
 *   - Proxy fallback handling: absorbs data.fallback gracefully when external servers are unreachable
 *   - String error normalization: handles data.error string/object variants safely
 *   - 2026-09-04: Surface CoCT EGISViewer 499 Token Required and 500 Service not started
 *     as thrown errors so ActiveVectorLayer shows retryable banner instead of silent 0.
 *   - 2026-09-07: Added progressive onBatch callback and 2,500 viewport limit to eliminate 60s freeze on metro cadastre.
 *   - 2026-09-07: Bounded viewport queries to 500 features per chunk for optimal throughput (~1s initial render, 3-4s total).
 *   - 2026-09-09: Added safeParseJson and Accept headers in proxiedFetch to eliminate SyntaxError crashes on upstream HTML error responses.
 *   - 2026-12-13: 429 from /api/proxy stops the whole chunk/pagination loop
 *     instead of retrying; retries only burn more limiter tokens.
 *   - 2026-12-31: Inspect JSON `error` envelopes on non-2xx `/api/proxy`
 *     responses before throwing so normalized 502/503/400 responses preserve
 *     499 Token Required / 500 Service not started banners and avoid retrying
 *     permanent 400/404/498/499 errors.
 *   - 2026-12-24: Append incoming chunks in place, deduplicate and sanitize
 *     Point coordinates incrementally per chunk with a shared seenIds set, and
 *     deliver only newly arrived delta features to onBatch (eliminates O(B^2 * C) copies).
 *   - 2027-01-01: Distinguished caller AbortSignal cancellation from internal
 *     proxiedFetch UpstreamTimeoutError, added fast-fail primary fetch budget
 *     for mirrored layers, and set hadUpstreamFailure on HTTP 429 so callers
 *     trigger WCG mirror failover instead of returning silent 0 features.
 *
 * AI AGENT NOTES:
 *   - Geometry repair assumes South African extent (lon 16-33, lat -35..-22)
 *   - Yield batches progressively to prevent render latency spikes
 * ============================================================
 */
import { resolveApiUrl } from '../utils/apiConfig';

const PROXY_REQUEST_TIMEOUT_MS = 7000;
const FAST_FAIL_PROXY_TIMEOUT_MS = 5000;

export class UpstreamTimeoutError extends Error {
  constructor(message = 'Upstream GIS request timed out') {
    super(message);
    this.name = 'UpstreamTimeoutError';
  }
}

export interface FetchArcGISLayerOptions {
  /** Per-request timeout override in milliseconds. */
  requestTimeoutMs?: number;
  /** Maximum retry count for transient errors (defaults to 0 when fastFail is true, else 3). */
  maxRetries?: number;
  /**
   * When true (e.g. a secondary WCG mirror is configured), fail fast on the
   * first upstream timeout instead of swallowing countReq timeouts and running
   * sequential backoff retries.
   */
  fastFail?: boolean;
}

function isCallerAbort(err: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof UpstreamTimeoutError || err?.name === 'UpstreamTimeoutError') {
    return false;
  }
  return err?.name === 'AbortError' || err?.message === 'Aborted';
}

async function proxiedFetch(
  url: string,
  options: RequestInit = {},
  timeoutMs = PROXY_REQUEST_TIMEOUT_MS
): Promise<{ response: Response; cleanup: () => void }> {
  const baseUrl = resolveApiUrl('/api/proxy');
  const proxyUrl = baseUrl.startsWith('http')
    ? new URL(baseUrl)
    : new URL(baseUrl, window.location.origin);
  proxyUrl.searchParams.set('url', url);

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutError = new UpstreamTimeoutError('Upstream GIS request timed out');
  const timeoutId = setTimeout(() => {
    timedOut = true;
    timeoutController.abort(timeoutError);
  }, timeoutMs);
  const callerSignal = options.signal;
  const onCallerAbort = () =>
    timeoutController.abort(callerSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  const cleanup = () => {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      cleanup();
      throw callerSignal.reason ?? new DOMException('Aborted', 'AbortError');
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const fetchOptions: RequestInit = {
    ...options,
    signal: timeoutController.signal,
    headers: {
      'Accept': 'application/json, text/plain, */*',
      ...(options.headers || {})
    }
  };

  try {
    const response = await fetch(proxyUrl.toString(), fetchOptions);
    return { response, cleanup };
  } catch (err) {
    cleanup();
    if (timedOut && !callerSignal?.aborted) {
      throw err instanceof UpstreamTimeoutError ? err : timeoutError;
    }
    throw err;
  }
}

async function safeParseJson(response: Response): Promise<any> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    return { fallback: true, features: [], error: 'Upstream returned HTML instead of JSON' };
  }
  const text = await response.text();
  if (!text || text.trim().startsWith('<')) {
    return { fallback: true, features: [], error: 'Upstream returned HTML/non-JSON content' };
  }
  try {
    return JSON.parse(text);
  } catch {
    return { fallback: true, features: [], error: 'Failed to parse JSON response' };
  }
}

class NonRetryableArcGisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableArcGisError';
  }
}

function buildArcGisPayloadError(
  data: any,
  url: string,
  httpStatus?: number
): Error | null {
  if (!data || data.fallback || !data.error) return null;
  const errStr =
    typeof data.error === 'string'
      ? data.error
      : data.error?.message || data.error?.description || 'Unknown ArcGIS error';
  const errCode = typeof data.error === 'object' ? data.error?.code : undefined;

  // Surface upstream outages instead of silent empty: Token Required (499)
  // and Service not started (500) must reach ActiveVectorLayer error banner.
  if (
    errCode === 499 ||
    errStr.includes('Token Required') ||
    errStr.includes('not started')
  ) {
    return new NonRetryableArcGisError(
      `CoCT EGISViewer unavailable (${errCode ?? 'upstream'}): ${errStr} for URL: ${url}. Toggle shows error with retry; see diagnostics.`
    );
  }

  if (
    errCode === 400 ||
    errCode === 404 ||
    errCode === 498 ||
    httpStatus === 400 ||
    httpStatus === 499
  ) {
    return new NonRetryableArcGisError(`ArcGIS Error: ${errStr}`);
  }

  return new Error(`ArcGIS Error: ${errStr}`);
}

function appendInPlace(target: any[], items: readonly any[]) {
  for (let i = 0; i < items.length; i++) {
    target.push(items[i]);
  }
}

/**
 * Deduplicate features by OBJECTID/id against a shared seenIds set and sanitize
 * Point coordinates to South African bounds (lon 16..33, lat -35..-22).
 */
function sanitizeAndDeduplicateChunk(features: readonly any[], seenIds: Set<unknown>): any[] {
  const cleaned: any[] = [];
  for (let i = 0; i < features.length; i++) {
    const feature = features[i];
    if (!feature) continue;

    const id = feature.properties?.OBJECTID || feature.properties?.id;
    if (id !== undefined) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }

    if (!feature.geometry) continue;

    // Check if Point type and sanitize
    if (feature.geometry.type === 'Point') {
      if (!Array.isArray(feature.geometry.coordinates) || feature.geometry.coordinates.length < 2) {
        continue;
      }
      let [lon, lat] = feature.geometry.coordinates;

      // Handle flipped coordinates (assuming SA bounds)
      if (lat > 0 && lon < 0) {
        // Both signs flipped
        feature.geometry.coordinates = [-lon, -lat];
        lon = feature.geometry.coordinates[0];
        lat = feature.geometry.coordinates[1];
      } else if (lat > 16 && lon < -22) {
        // Swapped lon and lat
        feature.geometry.coordinates = [lat, lon];
        lon = feature.geometry.coordinates[0];
        lat = feature.geometry.coordinates[1];
      } else if (lon >= 16 && lon <= 33 && lat >= 22 && lat <= 35) {
        // Missing negative sign on latitude
        feature.geometry.coordinates = [lon, -lat];
        lon = feature.geometry.coordinates[0];
        lat = feature.geometry.coordinates[1];
      } else if (lat >= 16 && lat <= 33 && lon >= 22 && lon <= 35) {
        // Swapped and missing negative sign
        feature.geometry.coordinates = [lat, -lon];
        lon = feature.geometry.coordinates[0];
        lat = feature.geometry.coordinates[1];
      }

      // Final bounds check for South Africa to avoid ocean placements (0,0 etc)
      if (lon >= 16 && lon <= 33 && lat >= -35 && lat <= -22) {
        cleaned.push(feature);
      }
      continue;
    }

    // Allow Polygons/Lines to pass through for now, or could check centroid
    cleaned.push(feature);
  }

  return cleaned;
}

export async function fetchArcGISLayerAsGeoJSON(
  url: string, 
  outFields: string = '*', 
  onProgress?: (loaded: number, total: number | null) => void,
  bbox?: [number, number, number, number] | null,
  signal?: AbortSignal,
  onBatch?: (features: any[]) => void,
  options?: FetchArcGISLayerOptions
) {
  const fastFail = Boolean(options?.fastFail);
  const requestTimeoutMs =
    options?.requestTimeoutMs ?? (fastFail ? FAST_FAIL_PROXY_TIMEOUT_MS : PROXY_REQUEST_TIMEOUT_MS);
  const maxRetries = options?.maxRetries ?? (fastFail ? 0 : 3);
  let totalCount: number | null = null;
  let objectIds: number[] = [];
  let hadUpstreamFailure = false;

  try {
     const countParams = new URLSearchParams({
       where: '1=1',
       returnIdsOnly: 'true',
       f: 'json'
     });

     if (bbox) {
       countParams.append('geometry', bbox.join(','));
       countParams.append('geometryType', 'esriGeometryEnvelope');
       countParams.append('inSR', '4326');
       countParams.append('spatialRel', 'esriSpatialRelIntersects');
     }

     const { response: countReq, cleanup: cleanupCount } = await proxiedFetch(`${url}/query`, {
       method: 'POST',
       headers: {
         'Content-Type': 'application/x-www-form-urlencoded'
       },
       body: countParams,
       signal
     }, requestTimeoutMs);
     let countData: any = null;
     try {
       if (countReq.status === 429) {
         return {
           type: 'FeatureCollection',
           features: [],
           totalCount: null,
           fallback: true,
         };
       }
       if (countReq.ok) {
         countData = await safeParseJson(countReq);
       }
     } finally {
       cleanupCount();
     }
      if (countData) {
        if (countData.objectIds && Array.isArray(countData.objectIds)) {
          objectIds = countData.objectIds;
          totalCount = objectIds.length;
        } else {
          // Fallback to get count only
          const countOnlyParams = new URLSearchParams(countParams.toString());
          countOnlyParams.set('returnCountOnly', 'true');
          countOnlyParams.delete('returnIdsOnly');
          try {
            const { response: countOnlyReq, cleanup: cleanupCountOnly } = await proxiedFetch(`${url}/query`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: countOnlyParams,
              signal
            }, requestTimeoutMs);
            try {
              if (countOnlyReq.status === 429) {
                return {
                  type: 'FeatureCollection',
                  features: [],
                  totalCount: null,
                  fallback: true,
                };
              }
              if (countOnlyReq.ok) {
                 const res = await safeParseJson(countOnlyReq);
                 if (res.count !== undefined) {
                    totalCount = res.count;
                 }
              }
            } finally {
              cleanupCountOnly();
            }
          } catch (countOnlyErr: any) {
              if (isCallerAbort(countOnlyErr, signal)) throw countOnlyErr;
              if (countOnlyErr instanceof UpstreamTimeoutError || countOnlyErr?.name === 'UpstreamTimeoutError') {
                hadUpstreamFailure = true;
                if (fastFail) {
                  return {
                    type: 'FeatureCollection',
                    features: [],
                    totalCount: null,
                    fallback: true,
                  };
                }
              }
              // Ignore non-timeout count error
          }
        }
      }
   } catch (e: any) {
      if (isCallerAbort(e, signal)) throw e;
      if (e instanceof UpstreamTimeoutError || e?.name === 'UpstreamTimeoutError') {
        hadUpstreamFailure = true;
        if (fastFail) {
          return {
            type: 'FeatureCollection',
            features: [],
            totalCount: null,
            fallback: true,
          };
        }
      }
   }

  // Viewport-bounded queries use 500-feature chunks for optimal throughput (~1s initial render, 3-4s total)
  const maxRecordCount = bbox ? 500 : 1000;
  // Viewport-bounded queries are capped to 2500 features to prevent browser freezing on metro-scale datasets
  const effectiveMaxFeatures = bbox ? 2500 : 100000;
  const allFeatures: any[] = [];
  const seenIds = new Set<unknown>();

  if (objectIds.length > 0) {
    // Query by IDs chunked
    const idsToFetch = objectIds.slice(0, effectiveMaxFeatures);
    
    // Batch processing with slightly more efficient loop. A 429 stops all
    // remaining chunks: the proxy limiter window is exhausted, so each further
    // POST would only burn another token and 429 again.
    let stopChunks = false;
    for (let i = 0; i < idsToFetch.length && !stopChunks; i += maxRecordCount) {
      const chunkIds = idsToFetch.slice(i, i + maxRecordCount);
      let retryCount = 0;
      let success = false;
      while (!success && retryCount <= maxRetries) {
         if (signal?.aborted) throw new Error('Aborted');
         try {
           const { response: req, cleanup: cleanupChunk } = await proxiedFetch(`${url}/query`, {
             method: 'POST',
             headers: {
               'Content-Type': 'application/x-www-form-urlencoded'
             },
             body: new URLSearchParams({
                objectIds: chunkIds.join(','),
                outFields: outFields,
                outSR: '4326',
                f: 'geojson'
             }),
             signal
           }, requestTimeoutMs);
           let data: any;
           try {
             if (!req.ok) {
               // 404 = layer gone; 429 = proxy rate limited — neither is retried.
               if (req.status === 429) {
                  hadUpstreamFailure = true;
                  stopChunks = true;
                  break;
               }
               if (req.status === 404) {
                  hadUpstreamFailure = true;
                  stopChunks = true;
                  break;
               }
               const errorData = await safeParseJson(req);
               const payloadErr = buildArcGisPayloadError(errorData, url, req.status);
               if (payloadErr) {
                  throw payloadErr;
               }
               if (req.status === 400 || req.status === 499) {
                  throw new NonRetryableArcGisError(`Failed to fetch layer: HTTP ${req.status} for URL: ${url}`);
               }
               throw new Error(`Failed to fetch layer: HTTP ${req.status} for URL: ${url}`);
             }
             data = await safeParseJson(req);
           } finally {
             cleanupChunk();
           }
           
           if (data.fallback) {
             hadUpstreamFailure = true;
             if (data.features && Array.isArray(data.features)) {
               const cleanedChunk = sanitizeAndDeduplicateChunk(data.features, seenIds);
               if (cleanedChunk.length > 0) {
                 appendInPlace(allFeatures, cleanedChunk);
                 if (onBatch) onBatch(cleanedChunk);
               }
             }
             success = true;
             break;
           }

           const payloadErr = buildArcGisPayloadError(data, url, req.status);
           if (payloadErr) {
             throw payloadErr;
           }

           if (data.features && Array.isArray(data.features)) {
             const cleanedChunk = sanitizeAndDeduplicateChunk(data.features, seenIds);
             if (cleanedChunk.length > 0) {
               appendInPlace(allFeatures, cleanedChunk);
             }
             if (onProgress) {
               onProgress(allFeatures.length, totalCount);
             }
             if (onBatch && cleanedChunk.length > 0) {
               onBatch(cleanedChunk);
             }
           }
           success = true;
         } catch (err: any) {
           if (isCallerAbort(err, signal)) throw err;
           if (err instanceof NonRetryableArcGisError || err.message?.includes('CoCT EGISViewer unavailable')) throw err;
           if (fastFail && (err instanceof UpstreamTimeoutError || err?.name === 'UpstreamTimeoutError')) {
             hadUpstreamFailure = true;
             stopChunks = true;
             break;
           }
           retryCount++;
           if (retryCount > maxRetries) {
             hadUpstreamFailure = true;
             if (fastFail) {
               stopChunks = true;
             }
             break;
           }
           await new Promise(res => setTimeout(res, 500 * Math.pow(2, retryCount)));
         }
      }
    }
  } else {
    // Standard pagination by offset
    let offset = 0;
    let hasMore = true;
    let retryCount = 0;

    while (hasMore && allFeatures.length < effectiveMaxFeatures) {
      if (signal?.aborted) throw new Error('Aborted');
      
      const queryParams = new URLSearchParams({
        where: '1=1',
        outFields: outFields,
        outSR: '4326',
        f: 'geojson',
        resultOffset: offset.toString(),
        resultRecordCount: maxRecordCount.toString()
      });

      if (bbox) {
        queryParams.append('geometry', bbox.join(','));
        queryParams.append('geometryType', 'esriGeometryEnvelope');
        queryParams.append('inSR', '4326');
        queryParams.append('spatialRel', 'esriSpatialRelIntersects');
      }

      try {
        const { response: req, cleanup: cleanupPage } = await proxiedFetch(`${url}/query`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: queryParams,
          signal
        }, requestTimeoutMs);
        let data: any;
        try {
          if (!req.ok) {
            // 429 = proxy rate limited; 404 = layer gone — stop paginating instead of retrying
            // (each retry burns another limiter token and 429s again).
            if (req.status === 404) {
               hadUpstreamFailure = true;
               hasMore = false;
               break;
            }
            if (req.status === 429) {
               hadUpstreamFailure = true;
               hasMore = false;
               break;
            }
            const errorData = await safeParseJson(req);
            const payloadErr = buildArcGisPayloadError(errorData, url, req.status);
            if (payloadErr) {
               throw payloadErr;
            }
            if (req.status === 400 || req.status === 499) {
               throw new NonRetryableArcGisError(`Failed to fetch layer: HTTP ${req.status} for URL: ${url}`);
            }
            throw new Error(`Failed to fetch layer: HTTP ${req.status} for URL: ${url}`);
          }
          data = await safeParseJson(req);
        } finally {
          cleanupPage();
        }
        
        if (data.fallback) {
          hadUpstreamFailure = true;
          if (data.features && Array.isArray(data.features)) {
            const cleanedChunk = sanitizeAndDeduplicateChunk(data.features, seenIds);
            if (cleanedChunk.length > 0) {
              appendInPlace(allFeatures, cleanedChunk);
              if (onBatch) onBatch(cleanedChunk);
            }
          }
          hasMore = false;
          break;
        }

        const payloadErr = buildArcGisPayloadError(data, url, req.status);
        if (payloadErr) {
          throw payloadErr;
        }

        if (!data.features || data.features.length === 0) {
          hasMore = false;
          break;
        }

        const cleanedChunk = sanitizeAndDeduplicateChunk(data.features, seenIds);
        if (cleanedChunk.length > 0) {
          appendInPlace(allFeatures, cleanedChunk);
        }
        retryCount = 0; // Reset retries on successful fetch

        if (onProgress) {
          onProgress(allFeatures.length, totalCount);
        }
        if (onBatch && cleanedChunk.length > 0) {
          onBatch(cleanedChunk);
        }

        if (data.exceededTransferLimit) {
          offset += maxRecordCount;
        } else if (data.features.length === maxRecordCount) {
           // Some older servers don't return exceededTransferLimit but still paginate
           offset += maxRecordCount;
        } else {
          hasMore = false;
        }
      } catch (err: any) {
        if (isCallerAbort(err, signal)) throw err;
        if (err instanceof NonRetryableArcGisError || err.message?.includes('CoCT EGISViewer unavailable')) throw err;
        if (err.message?.includes('Token Required') && !err.message?.includes('EGISViewer')) {
          throw new Error(`CoCT EGISViewer unavailable (upstream): ${err.message} for URL: ${url}. Toggle shows error with retry; see diagnostics.`, { cause: err });
        }
        if (fastFail && (err instanceof UpstreamTimeoutError || err?.name === 'UpstreamTimeoutError')) {
          hadUpstreamFailure = true;
          hasMore = false;
          break;
        }
        console.error(err);
        retryCount++;
        if (retryCount > maxRetries) {
          console.error('Max retries reached, aborting fetch.');
          hadUpstreamFailure = true;
          hasMore = false;
        } else {
          console.log(`Retrying chunk offset ${offset} (attempt ${retryCount} of ${maxRetries})...`);
          // Add exponential backoff
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount)));
        }
      }
    }
  }

  return {
    type: 'FeatureCollection',
    features: allFeatures,
    totalCount,
    ...(hadUpstreamFailure && allFeatures.length === 0 ? { fallback: true } : {}),
  };
}
