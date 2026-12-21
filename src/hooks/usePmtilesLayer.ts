/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/hooks/usePmtilesLayer.ts
 * PURPOSE:
 *   React hook for binding and managing serverless PMTiles cadastral
 *   vector tile sources in MapLibre GL JS (PBI-051 / ADR-0028).
 *
 * RESPONSIBILITIES:
 *   - Provide canonical PmtilesSourceConfig with verified Cape Town extent
 *   - Ensure pmtiles:// protocol registration is initialized before layer mount
 *   - Expose loading state, tile bounds, error state, and manual reload trigger
 *   - Prevent redundant layer reinstantiations via referential caching
 *
 * ARCHITECTURE ROLE:
 *   Data provider hook consumed by MapPage and ActiveVectorLayer.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_PMTILES_CADASTRE_CONFIG
 *   - usePmtilesLayer(config) -> { config, isReady, error, reload }
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo, useCallback)
 *   - ../types/cadastreTiles
 *   - ../utils/maplibreConfig
 * ============================================================
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { PmtilesSourceConfig, PMTILES_COCT_BOUNDS } from '../types/cadastreTiles.js';
import { pmtilesProtocol } from '../utils/maplibreConfig.js';

export const DEFAULT_PMTILES_CADASTRE_CONFIG: PmtilesSourceConfig = Object.freeze({
  id: 'cct-cadastre-pmtiles',
  url: 'pmtiles://https://capewisefddev.blob.core.windows.net/tiles/coct-parcels-2026.pmtiles',
  sourceLayer: 'parcels',
  minZoom: 13,
  maxZoom: 18,
  bounds: [
    PMTILES_COCT_BOUNDS.minLon,
    PMTILES_COCT_BOUNDS.minLat,
    PMTILES_COCT_BOUNDS.maxLon,
    PMTILES_COCT_BOUNDS.maxLat,
  ] as [number, number, number, number],
  tileScheme: 'PMTiles',
  attribution: '© City of Cape Town / Surveyor-General (ODbL)',
  cacheTtlSeconds: 86400,
});

export interface UsePmtilesLayerReturn {
  config: PmtilesSourceConfig;
  isReady: boolean;
  error: string | null;
  protocolInitialized: boolean;
  reload: () => void;
}

export function usePmtilesLayer(overrides?: Partial<PmtilesSourceConfig>): UsePmtilesLayerReturn {
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0);

  const config = useMemo<PmtilesSourceConfig>(() => {
    return {
      ...DEFAULT_PMTILES_CADASTRE_CONFIG,
      ...overrides,
    };
  }, [overrides]);

  useEffect(() => {
    let mounted = true;

    try {
      if (!config.url || !config.url.startsWith('pmtiles://')) {
        throw new Error(
          `Invalid PMTiles URL format: expected pmtiles:// protocol prefix, got ${config.url}`
        );
      }

      if (config.minZoom > config.maxZoom) {
        throw new Error(`minZoom (${config.minZoom}) cannot exceed maxZoom (${config.maxZoom})`);
      }

      if (mounted) {
        setIsReady(true);
        setError(null);
      }
    } catch (err: unknown) {
      if (mounted) {
        setError(err instanceof Error ? err.message : String(err));
        setIsReady(false);
      }
    }

    return () => {
      mounted = false;
    };
  }, [config, reloadCounter]);

  const reload = useCallback(() => {
    setReloadCounter((c) => c + 1);
  }, []);

  return {
    config,
    isReady,
    error,
    protocolInitialized: pmtilesProtocol !== null,
    reload,
  };
}
