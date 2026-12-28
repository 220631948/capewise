/**
 * ============================================================
 * FILE: src/components/search/searchProvenance.ts
 * PURPOSE:
 *   Pure provenance and confidence-tier classification helpers for search hits
 *   rendered in OmniSearchPalette. Ensures synthetic fixtures, offline cached
 *   suburb shards, stale records, and geocoded places are never mislabeled as
 *   DataConfidenceTier.VERIFIED.
 *
 * RESPONSIBILITIES:
 *   - Resolve honest DataConfidenceTier for heterogeneous search hits
 *   - Format cached-provenance badge labels with sync date and staleness state
 *   - Provide truthful provenance source labels for ConfidenceBadge
 *
 * ARCHITECTURE ROLE:
 *   Shared pure UI provenance helper consumed by OmniSearchPalette and verified
 *   by unit tests without requiring a full browser mount.
 *
 * KEY ELEMENTS:
 *   - resolveSearchHitConfidenceTier
 *   - isOfflineCachedSearchHit
 *   - formatOfflineSyncBadgeLabel
 *   - resolveSearchHitSourceLabel
 *
 * DEPENDENCIES:
 *   - @/types/confidence (DataConfidenceTier)
 *
 * DATA FLOW:
 *   Input: Search hit object from OmniSearchPalette / useErfSearch
 *   Output: DataConfidenceTier, badge label string, and source attribution string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to fix VERIFIED mislabeling on offline/synthetic hits.
 *
 * AI AGENT NOTES:
 *   - Never return DataConfidenceTier.VERIFIED for offline, cached, stale, or
 *     synthetic hits.
 * ============================================================
 */

import { DataConfidenceTier } from '@/types/confidence';

export interface SearchHitProvenanceInput {
  id?: string;
  status?: string;
  provenance?: string | { confidenceTier?: DataConfidenceTier; verificationStatus?: string };
  recordProvenance?: string;
  _isGooglePlace?: boolean;
  _isInstantCadastre?: boolean;
  isOffline?: boolean;
  isSynthetic?: boolean;
  isStale?: boolean;
  syncedAt?: number;
  updatedAt?: string;
  sg26Code?: string;
  properties?: {
    isOfflineCadastre?: boolean;
    isSynthetic?: boolean;
    isStale?: boolean;
    recordProvenance?: string;
    syncedAt?: number;
    updatedAt?: string;
  };
}

export function isOfflineCachedSearchHit(hit: SearchHitProvenanceInput | null | undefined): boolean {
  if (!hit) return false;
  return Boolean(
    hit._isInstantCadastre ||
      hit.isOffline ||
      hit.provenance === 'offline_cadastre' ||
      hit.status === 'offline_cached' ||
      hit.status === 'cached_offline' ||
      hit.recordProvenance === 'live_synced_cache' ||
      hit.properties?.isOfflineCadastre ||
      hit.properties?.recordProvenance === 'live_synced_cache'
  );
}

export function isSyntheticSearchHit(hit: SearchHitProvenanceInput | null | undefined): boolean {
  if (!hit) return false;
  return Boolean(
    hit.isSynthetic ||
      hit.properties?.isSynthetic ||
      hit.provenance === 'synthetic_seed_fixture' ||
      hit.recordProvenance === 'synthetic_seed' ||
      hit.properties?.recordProvenance === 'synthetic_seed' ||
      hit.status === 'demo' ||
      hit.status === 'synthetic_erf' ||
      hit.id?.startsWith?.('erf-direct-')
  );
}

export function resolveSearchHitConfidenceTier(
  hit: SearchHitProvenanceInput | null | undefined
): DataConfidenceTier {
  if (!hit) return DataConfidenceTier.UNAVAILABLE;

  // Synthetic fixtures and unverified direct-Erf placeholders are never VERIFIED
  if (isSyntheticSearchHit(hit)) {
    return DataConfidenceTier.ESTIMATED;
  }

  // Google Places and postal/municipal area codes are estimated
  if (hit._isGooglePlace || hit.id?.startsWith?.('area-code-') || hit.status === 'municipal_area') {
    return DataConfidenceTier.ESTIMATED;
  }

  // Offline / cached suburb shards and stale records are never VERIFIED
  const isStale = Boolean(hit.isStale || hit.properties?.isStale);
  if (isOfflineCachedSearchHit(hit) || isStale) {
    return DataConfidenceTier.ESTIMATED;
  }

  // Only live statutory-verified records qualify for VERIFIED
  if (hit.status === 'statutory_verified') {
    return DataConfidenceTier.VERIFIED;
  }

  if (
    typeof hit.provenance === 'object' &&
    hit.provenance !== null &&
    hit.provenance.confidenceTier === DataConfidenceTier.VERIFIED &&
    hit.provenance.verificationStatus === 'statutory_verified'
  ) {
    return DataConfidenceTier.VERIFIED;
  }

  return DataConfidenceTier.ESTIMATED;
}

export function formatOfflineSyncBadgeLabel(
  hit: SearchHitProvenanceInput | null | undefined
): string {
  if (!hit) return 'Cached';
  const isStale = Boolean(hit.isStale || hit.properties?.isStale);
  const rawTs = hit.syncedAt ?? hit.properties?.syncedAt;
  const rawIso = hit.updatedAt ?? hit.properties?.updatedAt;

  let dateStr: string | null = null;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    dateStr = new Date(rawTs).toISOString().slice(0, 10);
  } else if (typeof rawIso === 'string' && !Number.isNaN(Date.parse(rawIso))) {
    dateStr = new Date(rawIso).toISOString().slice(0, 10);
  }

  if (isStale) {
    return dateStr ? `Cached (Stale · ${dateStr})` : 'Cached (Stale)';
  }
  return dateStr ? `Cached · ${dateStr}` : 'Cached';
}

export function resolveSearchHitSourceLabel(
  hit: SearchHitProvenanceInput | null | undefined
): string {
  if (!hit) return 'Unknown Source';
  if (hit._isGooglePlace) return 'Google Places';
  if (isSyntheticSearchHit(hit)) return 'Unverified Lookup';
  if (isOfflineCachedSearchHit(hit)) {
    return hit.isStale || hit.properties?.isStale
      ? 'Offline Suburb Shard (Stale)'
      : 'Offline Suburb Shard (Cached)';
  }
  return 'CoCT Cadastre';
}
