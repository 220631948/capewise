/**
 * ============================================================
 * FILE: src/components/environmental/SpectralVegetationSection.tsx
 * PURPOSE:
 *   Stateful 10-state container loading real Sentinel-2 L2A COG spectral
 *   indices (NDVI, NDWI, NBR + SCL quality) for the selected parcel from
 *   GET /api/raster/stac/sample.
 *
 * RESPONSIBILITIES:
 *   - Extract valid [lng, lat] coordinates from ErfRecord.
 *   - Delegate 7-state async fetch lifecycle, slow-network timer, stale guard,
 *     and AbortController cleanup to useParcelIntelligenceQuery.
 *   - Render NdviVegetationCard for ready, custom empty (with fallback
 *     metadata), and custom loading states, while delegating unauthorized,
 *     forbidden, offline, and error cards to ParcelSectionStatusCard.
 *
 * ARCHITECTURE ROLE:
 *   Stateful wrapper mounted inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - SpectralVegetationSection
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/components/ui/Button
 *   - @/hooks/useParcelIntelligenceQuery
 *   - @/components/ui/ParcelSectionStatusCard
 *   - ./NdviVegetationCard
 *   - @/services/earthObservation/spectralSampleClient
 *   - @/types/spatial, @/types/earthObservation
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: NdviVegetationCard with measured values or explicit fallback state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Refactored to reuse useParcelIntelligenceQuery and ParcelSectionStatusCard.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import React, { useContext, useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ErfRecord } from '@/types/spatial';
import type { SpectralSampleResult } from '@/types/earthObservation';
import { AuthContext } from '@/contexts/AuthContext';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { Button } from '@/components/ui/Button';
import { ParcelSectionStatusCard } from '@/components/ui/ParcelSectionStatusCard';
import { useParcelIntelligenceQuery } from '@/hooks/useParcelIntelligenceQuery';
import { cn } from '@/lib/utils';
import { NdviVegetationCard } from './NdviVegetationCard';
import {
  extractSpectralCenter,
  fetchSpectralSample,
  type SpectralSampleClientDeps,
} from '@/services/earthObservation/spectralSampleClient';

const SPECTRAL_STATUS_MESSAGES = {
  unauthorized: 'Sign in to inspect Sentinel-2 spectral indices for this parcel.',
  forbidden: 'Your account does not have access to satellite spectral sampling for this parcel.',
  offline: 'You appear to be offline. Sentinel-2 spectral metrics will load when your connection returns.',
};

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

  const { state, retry } = useParcelIntelligenceQuery<SpectralSampleResult>({
    enabled: lng !== null && lat !== null,
    deps: [lng, lat, authUid],
    fetcher: (signal) =>
      fetchSpectralSample([lng as number, lat as number], { ...clientDeps, signal }),
    fallbackErrorMessage: 'Sentinel-2 spectral sampling could not be loaded.',
  });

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

  return (
    <ParcelSectionStatusCard
      state={state}
      onRetry={retry}
      messages={SPECTRAL_STATUS_MESSAGES}
      forbiddenTestId="spectral-vegetation-forbidden"
      className={className}
    />
  );
};
