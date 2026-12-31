/**
 * ============================================================
 * FILE: src/components/environmental/SpectralVegetationSection.tsx
 * PURPOSE:
 *   Stateful 10-state container loading real Sentinel-2 L2A COG spectral
 * indices (NDVI, NDWI, NBR + SCL quality) for the selected parcel from
 *   GET /api/raster/stac/sample.
 *
 * RESPONSIBILITIES:
 * - Extract valid [lng, lat] coordinates from ErfRecord.
 * - Handle Loading, Slow network, Success, Unmeasured (cloud/no-scene),
 *     Empty (missing coords), Partial/Unavailable, Error, Retry, Unauthorized,
 *     Forbidden, and Offline states.
 * - Abort in-flight fetch and clear slow-network timer cleanly on unmount.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 * - SpectralVegetationSection
 *
 * DEPENDENCIES:
 * - react, lucide-react, @/components/ui/Button
 * - ./NdviVegetationCard
 * - @/services/earthObservation/spectralSampleClient
 * - @/types/spatial, @/types/earthObservation
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: NdviVegetationCard with measured values or explicit fallback state
 *
 * CHANGE NOTES:
 * - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { SpectralSampleResult } from '@/types/earthObservation';
import { AuthContext } from '@/contexts/AuthContext';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { NdviVegetationCard } from './NdviVegetationCard';
import {
  extractSpectralCenter,
  fetchSpectralSample,
  type SpectralSampleClientDeps,
} from '@/services/earthObservation/spectralSampleClient';

type SectionState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: SpectralSampleResult }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

function formatIsoDate(raw?: string): string | null {
 if (!raw) return null;
 const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
 return match ? match[1] : raw;
}

export interface SpectralVegetationSectionProps {
  feature: ErfRecord;
  isProvincialFarm?: boolean;
  fallbackSceneDate?: string | null;
  fallbackCloudCoverPct?: number | null;
  fallbackSceneId?: string | null;
  fallbackSceneCount?: number | null;
  fallbackPreviousSceneDate?: string | null;
  fallbackPreviousCloudCoverPct?: number | null;
  fallbackRetrievedAt?: string | null;
  fallbackUnavailableReason?: string | null;
  onRetryMetadata?: () => void;
  isMetadataLoading?: boolean;
  isLayerActive?: boolean;
  onToggleLayer?: () => void;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: SpectralSampleClientDeps;
  className?: string;
}

export const SpectralVegetationSection: React.FC<SpectralVegetationSectionProps> = ({
  feature,
  isProvincialFarm = false,
  fallbackSceneDate = null,
  fallbackCloudCoverPct = null,
  fallbackSceneId = null,
  fallbackSceneCount = null,
  fallbackPreviousSceneDate = null,
  fallbackPreviousCloudCoverPct = null,
  fallbackRetrievedAt = null,
  fallbackUnavailableReason = null,
  onRetryMetadata,
  isMetadataLoading = false,
  isLayerActive,
  onToggleLayer,
  onSignIn,
  onSignUp,
  onExportDossier,
  clientDeps,
  className,
}) => {
  const authCtx = useContext(AuthContext);
  const authUid = authCtx?.user?.uid ?? null;
  const center = useMemo(() => extractSpectralCenter(feature), [feature]);
 const lng = center?.[0] ?? null;
 const lat = center?.[1] ?? null;
 const [state, setState] = useState<SectionState>({ kind: 'loading', slow: false });
 const [reloadTick, setReloadTick] = useState(0);
 const runIdRef = useRef(0);

 const retry = useCallback(() => {
 setReloadTick((t) => t + 1);
  }, []);

 useEffect(() => {
 if (lng === null || lat === null) {
 setState({ kind: 'empty' });
 return;
    }

 const requestCenter: [number, number] = [lng, lat];
 const runId = ++runIdRef.current;
 const controller = new AbortController();
 setState({ kind: 'loading', slow: false });
 const slowTimer = setTimeout(() => {
 if (runIdRef.current === runId) {
 setState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    fetchSpectralSample(requestCenter, { ...clientDeps, signal: controller.signal })
      .then((outcome) => {
 clearTimeout(slowTimer);
 if (controller.signal.aborted || runIdRef.current !== runId) return;
 switch (outcome.kind) {
 case 'ok':
 case 'unmeasured':
 case 'unavailable':
 setState({ kind: 'ready', result: outcome.result });
 break;
 case 'unauthorized':
 setState({ kind: 'unauthorized' });
 break;
 case 'forbidden':
 setState({ kind: 'forbidden' });
 break;
 case 'offline':
 setState({ kind: 'offline' });
 break;
 case 'error':
 setState({ kind: 'error', message: outcome.message });
 break;
        }
      })
      .catch(() => {
 clearTimeout(slowTimer);
 if (controller.signal.aborted || runIdRef.current !== runId) return;
 setState({ kind: 'error', message: 'Sentinel-2 spectral sampling could not be loaded.' });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [lng, lat, reloadTick, authUid, clientDeps]);

 if (state.kind === 'ready') {
 const r = state.result;
 return (
      <div className={cn('space-y-2', className)}>
        <NdviVegetationCard
 ndviScore={r.indexComputed && r.ndvi ? r.ndvi.mean : null}
 ndwiScore={r.indexComputed && r.ndwi ? r.ndwi.mean : null}
 nbrScore={r.indexComputed && r.nbr ? r.nbr.mean : null}
 sceneDate={formatIsoDate(r.acquisitionDate) ?? formatIsoDate(fallbackSceneDate ?? undefined)}
 cloudCoverPct={r.cloudCoverPercent ?? fallbackCloudCoverPct ?? null}
 validPixels={r.scl?.validPixels ?? null}
 totalPixels={r.scl?.totalPixels ?? null}
 cloudMaskedPixels={r.scl?.cloudMaskedPixels ?? null}
 darkShadowPixels={r.scl?.darkShadowPixels ?? null}
 sceneId={r.sceneId ?? fallbackSceneId ?? null}
 unavailableReason={r.indexComputed ? null : (r.indexUnavailableReason ?? fallbackUnavailableReason ?? null)}
 isProvincialFarm={isProvincialFarm}
 previousSceneDate={formatIsoDate(fallbackPreviousSceneDate ?? undefined)}
 previousCloudCoverPct={fallbackPreviousCloudCoverPct ?? null}
 sceneCount={fallbackSceneCount ?? null}
 retrievedAt={fallbackRetrievedAt ?? null}
 onRetry={r.status === 'upstream_unavailable' ? () => { retry(); onRetryMetadata?.(); } : undefined}
 isLayerActive={isLayerActive}
 onToggleLayer={onToggleLayer}
        />
        {r.status === 'upstream_unavailable' && (
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={() => { retry(); onRetryMetadata?.(); }}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        )}
      </div>
    );
  }

 if (state.kind === 'empty') {
 return (
      <NdviVegetationCard
 sceneDate={formatIsoDate(fallbackSceneDate ?? undefined)}
 cloudCoverPct={fallbackCloudCoverPct ?? null}
 sceneId={fallbackSceneId ?? null}
 isProvincialFarm={isProvincialFarm}
 previousSceneDate={formatIsoDate(fallbackPreviousSceneDate ?? undefined)}
 previousCloudCoverPct={fallbackPreviousCloudCoverPct ?? null}
 sceneCount={fallbackSceneCount ?? null}
 retrievedAt={fallbackRetrievedAt ?? null}
 unavailableReason={fallbackUnavailableReason ?? 'Valid parcel coordinates are missing, so satellite spectral sampling cannot run.'}
 onRetry={onRetryMetadata}
 isLoading={isMetadataLoading}
 isLayerActive={isLayerActive}
 onToggleLayer={onToggleLayer}
 className={className}
      />
    );
  }

 if (state.kind === 'loading') {
 return (
      <div className={className}>
        <NdviVegetationCard isLoading />
        {state.slow && (
          <p className="mt-2 text-xs text-fg-secondary">
            Copernicus Sentinel-2 archive is responding slowly — still sampling pixels…
          </p>
        )}
      </div>
    );
  }

  if (state.kind === 'unauthorized') {
    const spectralTeaserMetrics: ProgressiveAuthGateMetric[] = [];
    const formattedDate = formatIsoDate(fallbackSceneDate ?? undefined);
    if (formattedDate) {
      spectralTeaserMetrics.push({ label: 'Latest scene', value: formattedDate, tone: 'info' });
    }
    if (typeof fallbackCloudCoverPct === 'number' && Number.isFinite(fallbackCloudCoverPct)) {
      spectralTeaserMetrics.push({
        label: 'Cloud cover',
        value: `${Math.round(fallbackCloudCoverPct)}%`,
        tone: fallbackCloudCoverPct <= 20 ? 'success' : 'neutral',
      });
    }
    if (typeof fallbackSceneCount === 'number' && fallbackSceneCount > 0) {
      spectralTeaserMetrics.push({
        label: '180d scenes',
        value: String(fallbackSceneCount),
        tone: 'neutral',
      });
    }

    return (
      <ProgressiveAuthGateCard
        title="Sentinel-2 Spectral Indices"
        description="Sign in to inspect Sentinel-2 NDVI, NDWI, and NBR spectral indices for this parcel."
        teaserMetrics={spectralTeaserMetrics.length > 0 ? spectralTeaserMetrics : undefined}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onExportDossier={onExportDossier}
        testId="spectral-vegetation-gate"
        className={className}
      />
    );
  }

  if (state.kind === 'forbidden') {
    return (
      <div
        className={cn(
          'rounded-xl border border-border-default bg-elevated p-4 flex items-start gap-3',
          className,
        )}
        data-testid="spectral-vegetation-forbidden"
      >
        <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
        <p className="text-sm text-fg-secondary">
          Your account does not have access to satellite spectral sampling for this parcel.
        </p>
      </div>
    );
  }

 if (state.kind === 'offline') {
 return (
      <div className="rounded-xl border border-border-default bg-elevated p-4">
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
          <p className="text-sm text-fg-secondary">
            You appear to be offline. Sentinel-2 spectral metrics will load when your connection returns.
          </p>
        </div>
        <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={retry}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
        </Button>
      </div>
    );
  }

 return (
    <div className="rounded-xl border border-state-error/40 bg-elevated p-4" role="alert">
      <p className="text-sm text-state-error">{state.message}</p>
      <Button variant="secondary" size="sm" className="mt-3 min-h-[44px]" onClick={retry}>
        <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
      </Button>
    </div>
  );
};
