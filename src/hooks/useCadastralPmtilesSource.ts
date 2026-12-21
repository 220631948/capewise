/**
 * ============================================================
 * FILE: src/hooks/useCadastralPmtilesSource.ts
 * PURPOSE:
 *   Client-side source for PBI-051: fetches the cadastral PMTiles descriptor
 *   from GET /api/tiles/pmtiles/cadastre once per session, validates it, and
 *   returns a MapLibre-ready source spec. On any failure returns `null` so
 *   ActiveVectorLayer keeps rendering via the existing /api/tiles path.
 *
 * RESPONSIBILITIES:
 *   - Fetch the descriptor once per session, cache at module scope
 *   - Validate with parseCadastrePmtilesDescriptor before mounting
 *   - Return null when the kill switch is off or the archive is absent
 *   - Provide buildCadastralSourceSpec for pure source choice (testable)
 *
 * ARCHITECTURE ROLE:
 *   Bridges the server descriptor endpoint to the MapLibre pmtiles:// source.
 *   Uses pmtiles://https://<public base>/coct-cadastre-vYYYY-MM-DD.pmtiles
 *   via the protocol already registered at src/utils/maplibreConfig.ts:69-70.
 *
 * KEY ELEMENTS:
 *   - useCadastralPmtilesSource() -> CadastralSourceSpec | null
 *   - getCadastralPmtilesDescriptor (module-scoped memo)
 *   - buildCadastralSourceSpec (pure; lives in pmtilesDescriptor, re-exported)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState, useMemo)
 *   - ../services/tiles/pmtilesDescriptor
 *   - ../utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: descriptor endpoint URL (no credentials, no SAS, no auth header)
 *   Output: { kind: 'pmtiles', url: 'pmtiles://https://…', attribution, minzoom, maxzoom }
 *           or { kind: 'tiles', tiles: [ '/api/tiles/properties/...' ] } fallback
 *
 * CHANGE NOTES:
 *   - 2026-11-04 (PBI-051): public read-only descriptor; the client never
 *     reads AZURE_STORAGE_CONNECTION_STRING or a connection string.
 *
 * AI AGENT NOTES:
 *   - The pmtiles protocol is global and already registered; do not add
 *     protocol registration here.
 *   - Attribution comes from the descriptor; render it on the source.
 *   - Do not retry on failure: one fetch per session, then fall back.
 * ============================================================
 */

import { useEffect, useMemo, useState } from 'react';
import { resolveApiUrl } from '../utils/apiConfig';
import {
  buildCadastralSourceSpec,
  parseCadastrePmtilesDescriptor,
  type CadastralSourceSpec,
} from '../services/tiles/pmtilesDescriptor';
import type { CadastrePmtilesDescriptor } from '../types/pmtiles';

/** Module-scope descriptor cache: fetched once per session/module scope. */
let descriptorCache: unknown | null = null;
let descriptorLoading: Promise<unknown | null> | null = null;

/**
 * Fetch the descriptor once and cache it. Never retries: a transient failure
 * simply means the map stays on /api/tiles.
 */
async function fetchCadastralDescriptor(): Promise<unknown | null> {
  if (descriptorCache !== null || descriptorLoading) {
    return descriptorLoading ?? descriptorCache;
  }
  descriptorLoading = (async () => {
    try {
      const response = await fetch(resolveApiUrl('/api/tiles/pmtiles/cadastre'), {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    } finally {
      descriptorLoading = null;
    }
  })();
  descriptorCache = await descriptorLoading;
  return descriptorCache;
}

export interface UseCadastralPmtilesSourceResult {
  spec: CadastralSourceSpec | null;
  descriptor: unknown | null;
  loaded: boolean;
}

/**
 * Hook: resolve the cadastral source spec. Returns null spec when the
 * descriptor is unavailable, so ActiveVectorLayer keeps its tiles branch.
 */
export function useCadastralPmtilesSource(): UseCadastralPmtilesSourceResult {
  const [loaded, setLoaded] = useState(false);
  const [descriptor, setDescriptor] = useState(descriptorCache);

  useEffect(() => {
    fetchCadastralDescriptor().then((resolved) => {
      setDescriptor(resolved);
      setLoaded(true);
    });
  }, []);

  const spec = useMemo(() => {
    const fallbackTiles = resolveApiUrl('/api/tiles/properties/{z}/{x}/{y}.pbf');
    return buildCadastralSourceSpec(descriptor, fallbackTiles);
  }, [descriptor]);

  return { spec, descriptor, loaded };
}

/** Pure accessor: validate any descriptor payload without React. */
export function validateCadastralDescriptor(input: unknown): {
  ok: boolean;
  value: CadastrePmtilesDescriptor | null;
  code: string | null;
} {
  const parsed = parseCadastrePmtilesDescriptor(input);
  if ('code' in parsed) return { ok: false, value: null, code: parsed.code };
  return { ok: true, value: parsed.value, code: null };
}
