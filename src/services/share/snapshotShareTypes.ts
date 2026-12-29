/**
 * ============================================================
 * FILE: src/services/share/snapshotShareTypes.ts
 * PURPOSE:
 *   Shared domain contracts for signed, expiring, revocable read-only
 *   snapshot share links (/share/compare/:token and /share/map/:token).
 *
 * RESPONSIBILITIES:
 *   - Define snapshot payload shapes for comparison and saved-map snapshots
 *   - Define sanitized white-label branding payload returned to external viewers
 *   - Define authenticated create/list/revoke and public resolve API contracts
 *   - Define allowed expiry presets and bounds
 *
 * ARCHITECTURE ROLE:
 *   Pure shared types module consumed by server routes, snapshotShareService,
 *   snapshotShareClient, SnapshotShareDialog, and public /share/* pages.
 *
 * KEY ELEMENTS:
 *   - SnapshotKind, SnapshotBranding, CompareSnapshotPayload, MapSnapshotPayload
 *   - SnapshotRecord, SnapshotSummary, PublicSnapshotPayload
 *   - SNAPSHOT_EXPIRY_PRESETS, DEFAULT_SNAPSHOT_EXPIRY_HOURS
 *
 * DEPENDENCIES:
 *   - @/services/comparisonDossierService (ComparisonDossierEntry, ScenarioWeights)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial types for read-only tokenized snapshot share links.
 * ============================================================
 */

import type {
  ComparisonDossierEntry,
  ScenarioWeights,
} from '../comparisonDossierService.ts';

export type SnapshotKind = 'compare' | 'map';

export const MIN_SNAPSHOT_EXPIRY_HOURS = 1;
export const MAX_SNAPSHOT_EXPIRY_HOURS = 24 * 30; // 30 days
export const DEFAULT_SNAPSHOT_EXPIRY_HOURS = 24 * 7; // 7 days

export interface SnapshotExpiryPreset {
  readonly label: string;
  readonly hours: number;
}

export const SNAPSHOT_EXPIRY_PRESETS: readonly SnapshotExpiryPreset[] = [
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 24 * 7 },
  { label: '14 days', hours: 24 * 14 },
  { label: '30 days', hours: 24 * 30 },
] as const;

/**
 * Sanitized white-label branding frozen onto a snapshot at creation time.
 * Deliberately omits internal tenant identifiers (tenantId, updatedByUserId).
 */
export interface SnapshotBranding {
  agencyName: string;
  primaryColorHex: string;
  secondaryColorHex: string;
  logoUrl: string | null;
  customDisclaimer: string;
  isWhiteLabeled: boolean;
}

export interface CompareSnapshotPayload {
  parcelIds: string[];
  areaIds: string[];
  weights: ScenarioWeights;
  entries: ComparisonDossierEntry[];
}

export interface MapSnapshotViewport {
  /** EPSG:4326 longitude in [-180, 180], never [0, 0]. */
  longitude: number;
  /** EPSG:4326 latitude in [-85.0511, 85.0511], never [0, 0]. */
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface MapSnapshotPayload {
  savedMapId: string | null;
  title: string;
  description: string;
  viewport: MapSnapshotViewport;
  activeLayers: string[];
  baseMap: string;
}

export type SnapshotPayload = CompareSnapshotPayload | MapSnapshotPayload;

/**
 * Internal Firestore document shape stored at /shared_snapshots/{id}.
 * Never serialized directly to unauthenticated callers.
 */
export interface SnapshotRecord {
  id: string;
  kind: SnapshotKind;
  tenantId: string;
  createdByUid: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedByUid: string | null;
  title: string;
  payload: SnapshotPayload;
  branding: SnapshotBranding;
}

/**
 * Authenticated summary returned when listing a tenant's snapshots.
 */
export interface SnapshotSummary {
  id: string;
  kind: SnapshotKind;
  title: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface CreateCompareSnapshotInput {
  kind: 'compare';
  title?: string;
  expiresInHours?: number;
  payload: CompareSnapshotPayload;
}

export interface CreateMapSnapshotInput {
  kind: 'map';
  title?: string;
  expiresInHours?: number;
  payload: MapSnapshotPayload;
}

export type CreateSnapshotInput = CreateCompareSnapshotInput | CreateMapSnapshotInput;

export interface CreateSnapshotResponse {
  success: true;
  snapshotId: string;
  token: string;
  sharePath: string;
  kind: SnapshotKind;
  title: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * Sanitized public response returned by GET /api/share/snapshots/:token.
 * Contains zero internal tenant identifiers or user credentials.
 */
export interface PublicSnapshotResponse {
  kind: SnapshotKind;
  title: string;
  createdAt: string;
  expiresAt: string;
  payload: SnapshotPayload;
  branding: SnapshotBranding;
}
