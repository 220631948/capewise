/**
 * ============================================================
 * FILE: src/services/mapPrintClient.ts
 * PURPOSE:
 *   Authenticated frontend client for POST /api/map/print-sheet.
 *   Submits viewport bounds, zoom, bearing, active layer IDs, paper
 *   size, orientation, DPI, optional statutory seal flag, and optional
 *   planning dossier summary to the backend print pipeline and downloads
 *   the server-composed PDF via src/utils/blobDownload.ts.
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Auth Bearer token to print requests
 *   - Detect offline browser state before issuing network calls
 *   - Surface slow-network notifications after a bounded threshold
 *   - Classify HTTP 401, 403, 429, 502 (partial layer failure), 504, and
 *     generic errors into structured, actionable user-facing error objects
 *   - Download binary application/pdf responses via downloadBlob()
 *
 * ARCHITECTURE ROLE:
 *   Shared client service consumed by PrintMapSheetModal.tsx (/app/map)
 *   and PlanningPage.tsx (/app/planning). Zero pdf-lib imports so client
 *   chunks stay small.
 *
 * KEY ELEMENTS:
 *   - MapPrintSheetRequest
 *   - MapPrintSheetResult
 *   - MapPrintSheetError
 *   - requestCartographicPrintSheet
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/lib/firebase (lazy auth token lookup)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

export type PrintPaperSize = 'A4' | 'A3';
export type PrintOrientation = 'portrait' | 'landscape';
export type PrintDpi = 150 | 300;

export interface UnavailableLayerDetail {
  layerId: string;
  layerName: string;
  reason: string;
}

export interface DossierSummaryPrintInput {
  title: string;
  geography: string;
  createdAt?: string;
  executiveSummary: string;
  spatialFindings: string[];
  evidenceCitations: Array<{
    sourceName: string;
    custodian: string;
    date: string;
    license: string;
  }>;
}

export interface MapPrintSheetRequest {
  bounds: [number, number, number, number];
  zoom: number;
  bearing: number;
  activeLayerIds: string[];
  title: string;
  subtitle?: string;
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  dpi?: PrintDpi;
  attestation?: boolean;
  allowPartialRender?: boolean;
  erfNumber?: string;
  suburb?: string;
  dossierSummary?: DossierSummaryPrintInput;
}

export interface MapPrintSheetResult {
  filename: string;
  blob: Blob;
  sealShortCode: string | null;
  sha256Digest: string | null;
  unavailableLayers: string[];
}

export type MapPrintErrorKind =
  | 'offline'
  | 'unauthorized'
  | 'forbidden'
  | 'partial_failure'
  | 'timeout'
  | 'rate_limited'
  | 'cancelled'
  | 'validation'
  | 'error';

export class MapPrintSheetError extends Error {
  readonly kind: MapPrintErrorKind;
  readonly code: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly unavailableLayers: UnavailableLayerDetail[];

  constructor(params: {
    message: string;
    kind: MapPrintErrorKind;
    code: string;
    status?: number;
    retryable?: boolean;
    unavailableLayers?: UnavailableLayerDetail[];
  }) {
    super(params.message);
    this.name = 'MapPrintSheetError';
    this.kind = params.kind;
    this.code = params.code;
    this.status = params.status;
    this.retryable = params.retryable ?? false;
    this.unavailableLayers = params.unavailableLayers ?? [];
  }
}

export interface MapPrintClientOptions {
  signal?: AbortSignal;
  slowThresholdMs?: number;
  onSlowNetwork?: () => void;
  autoDownload?: boolean;
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  downloadImpl?: (blob: Blob, filename: string) => void;
  isOnline?: () => boolean;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function extractFilenameFromHeaders(headers: Headers, fallback: string): string {
  const custom = headers.get('X-Capewise-Filename');
  if (custom && custom.trim()) return custom.trim();
  const disp = headers.get('Content-Disposition') || '';
  const match = /filename="?([^";\n]+)"?/i.exec(disp);
  if (match && match[1]) return match[1].trim();
  return fallback;
}

/**
 * Invokes POST /api/map/print-sheet, handles offline/slow-network/partial-failure states,
 * and triggers a browser PDF download via downloadBlob when autoDownload is enabled (default).
 */
export async function requestCartographicPrintSheet(
  payload: MapPrintSheetRequest,
  options: MapPrintClientOptions = {},
): Promise<MapPrintSheetResult> {
  const isOnlineFn = options.isOnline ?? defaultIsOnline;
  if (!isOnlineFn()) {
    throw new MapPrintSheetError({
      message: 'You appear to be offline. Map print sheets require an active connection to the print service.',
      kind: 'offline',
      code: 'OFFLINE',
      retryable: true,
    });
  }

  const getToken = options.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new MapPrintSheetError({
      message: 'Please sign in to generate and download print sheets.',
      kind: 'unauthorized',
      code: 'UNAUTHENTICATED',
      status: 401,
      retryable: false,
    });
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const downloadImpl = options.downloadImpl ?? downloadBlob;
  const slowThresholdMs = options.slowThresholdMs ?? 4000;
  const autoDownload = options.autoDownload ?? true;

  let slowTimer: ReturnType<typeof setTimeout> | null = null;
  if (options.onSlowNetwork && slowThresholdMs > 0) {
    slowTimer = setTimeout(() => {
      options.onSlowNetwork?.();
    }, slowThresholdMs);
  }

  try {
    const response = await fetchImpl(resolveApiUrl('/api/map/print-sheet'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/pdf',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...payload,
        responseFormat: 'binary',
      }),
      signal: options.signal,
    });

    if (!response.ok) {
      let body: Record<string, unknown> = {};
      try {
        body = (await response.json()) as Record<string, unknown>;
      } catch {
        // Non-JSON error response
      }

      const code = typeof body.code === 'string' ? body.code : `HTTP_${response.status}`;
      const message =
        typeof body.error === 'string' && body.error.trim()
          ? body.error.trim()
          : `Print request failed (HTTP ${response.status}).`;
      const unavailableLayers = Array.isArray(body.unavailableLayers)
        ? (body.unavailableLayers as UnavailableLayerDetail[])
        : [];

      if (response.status === 401) {
        throw new MapPrintSheetError({
          message,
          kind: 'unauthorized',
          code,
          status: 401,
          retryable: false,
        });
      }
      if (response.status === 403) {
        throw new MapPrintSheetError({
          message,
          kind: 'forbidden',
          code,
          status: 403,
          retryable: false,
        });
      }
      if (response.status === 400) {
        throw new MapPrintSheetError({
          message,
          kind: 'validation',
          code,
          status: 400,
          retryable: false,
        });
      }
      if (response.status === 429) {
        throw new MapPrintSheetError({
          message,
          kind: 'rate_limited',
          code,
          status: 429,
          retryable: true,
        });
      }
      if (response.status === 502 || code === 'PARTIAL_LAYER_FAILURE') {
        throw new MapPrintSheetError({
          message,
          kind: 'partial_failure',
          code,
          status: response.status,
          retryable: true,
          unavailableLayers,
        });
      }
      if (response.status === 504 || code === 'PRINT_TIMEOUT') {
        throw new MapPrintSheetError({
          message,
          kind: 'timeout',
          code,
          status: 504,
          retryable: true,
        });
      }

      throw new MapPrintSheetError({
        message,
        kind: 'error',
        code,
        status: response.status,
        retryable: Boolean(body.retryable ?? response.status >= 500),
        unavailableLayers,
      });
    }

    const fallbackName = `capewise_map_sheet_${payload.paperSize.toLowerCase()}_${payload.orientation}.pdf`;
    const filename = extractFilenameFromHeaders(response.headers, fallbackName);
    const sealShortCode = response.headers.get('X-Capewise-Seal-Code');
    const sha256Digest = response.headers.get('X-Capewise-Sha256');
    const unavailableHeader = response.headers.get('X-Capewise-Unavailable-Layers');
    const unavailableLayers = unavailableHeader
      ? unavailableHeader.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    const blob = await response.blob();
    if (autoDownload) {
      downloadImpl(blob, filename);
    }

    return {
      filename,
      blob,
      sealShortCode,
      sha256Digest,
      unavailableLayers,
    };
  } catch (err) {
    if (err instanceof MapPrintSheetError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new MapPrintSheetError({
        message: 'Print sheet generation was cancelled.',
        kind: 'cancelled',
        code: 'CANCELLED',
        retryable: true,
      });
    }
    throw new MapPrintSheetError({
      message: err instanceof Error ? err.message : 'Unable to reach the print service. Please retry.',
      kind: 'error',
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  } finally {
    if (slowTimer !== null) {
      clearTimeout(slowTimer);
    }
  }
}
