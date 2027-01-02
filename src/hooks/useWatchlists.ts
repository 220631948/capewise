/**
 * ============================================================
 * FILE: src/hooks/useWatchlists.ts
 * PURPOSE:
 *   Manages property watchlists persisted in the Firestore `watchlists`
 *   collection and subscribes to real-time match logs for the current user.
 *   Provides create/update/delete for watchlists and read-marking for matches.
 *   All mutations are optimistic with rollback on failure so the UI stays
 *   responsive and never shows a ghost entry that failed to persist.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to user-scoped watchlists and match_logs via onSnapshot
 *   - Create, update, and delete watchlists (optimistic + rollback)
 *   - Mark a match log entry as read
 *   - Track an `alertsEnabled` flag per watchlist for alert notifications
 *
 * ARCHITECTURE ROLE:
 *   Watchlist and match-notification data-access hook backing alerts UI.
 *
 * KEY ELEMENTS:
 *   - WatchlistFilters, Watchlist, MatchLog interfaces
 *   - useWatchlists()
 *   - createWatchlist / updateWatchlist / deleteWatchlist / markMatchLogRead
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, doc, deleteDoc, onSnapshot)
 *   - ../lib/firebase (db)
 *   - ../lib/safeFirestore (setDoc, updateDoc)
 *   - ../contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user uid
 *   Output:
 *     watchlists and matchLogs lists; writes to `watchlists` / `match_logs`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Unified SpatialAoi to support bounding boxes (`type: 'bbox'`),
 *     radius, and polygon geometries; added canonical register normalization
 *     helpers mapping legacy `zoning` -> `coct_property_zoning` and legacy
 *     `filters.bbox` -> `{ type: 'bbox', bbox }` on read.
 *   - 2026-12-29: Extended WatchlistFilters with optional EPSG:4326 `bbox` tuple
 *     and `externalRegisters` (`building_plans`, `zoning`), and extended MatchLog
 *     with `sourceRegister`, `changeSummary`, `retrievedAt`, and `changeHash`.
 *   - 2026-12-27: Added optional areaMin and areaMax site area bounds to WatchlistFilters.
 *   - 2026-12-24: Extended WatchlistFilters with optional allotmentAreas, zonings,
 *     municipalities, and propertyTypes arrays while preserving legacy fields.
 *   - 2026-11-06: Added `alertsEnabled` to Watchlist schema; all mutations are
 *     now optimistic with rollback on failure so a failed write never leaves a
 *     ghost entry in the local list. Errors are re-thrown so the page layer
 *     can surface a destructive toast.
 *   - Uses raw onSnapshot subscriptions (not useSafeFirestoreListener)
 *   - Timestamps stored as ISO strings
 *
 * AI AGENT NOTES:
 *   - Optimistic rollback restores the exact previous list snapshot; the
 *     page layer is responsible for toasting success/failure.
 *   - `alertsEnabled` defaults to false on create.
 *   - Tenancy is enforced by ownerUid scoping + firestore.rules (owner-only
 *     read/write on /watchlists).
 */

import { useState, useEffect, useCallback } from 'react';
import { collection, query, where, doc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { setDoc, updateDoc } from '../lib/safeFirestore';
import { useOptionalAuth } from '../contexts/AuthContext';
import {
  NULL_ISLAND_EPSILON_1E4,
  isNullIsland,
  isValidLatitude,
  isValidLongitude,
  validateWgs84Bbox,
  type Wgs84Bbox,
} from '../utils/coordinateGuards';

export type MonitoredRegister =
  | 'building_plans'
  | 'hpoz_gazette'
  | 'coct_property_zoning'
  | 'erf_valuations';

export const CANONICAL_MONITORED_REGISTERS: readonly MonitoredRegister[] = [
  'building_plans',
  'hpoz_gazette',
  'coct_property_zoning',
  'erf_valuations',
] as const;

export type MonitoringCadence = 'daily' | 'weekly' | 'paused';

export type AlertRiskTier = 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
export type AlertTriageStatus = 'completed' | 'fallback';
export type WebhookChannelFormat = 'slack' | 'json';
export type WebhookDeliveryStatus = 'sent' | 'skipped' | 'failed';

export const ALERT_RISK_TIERS: readonly AlertRiskTier[] = ['HIGH', 'MEDIUM', 'LOW', 'INFO'] as const;

export const ALERT_RISK_TIER_LABELS: Record<AlertRiskTier, string> = {
  HIGH: 'High Risk',
  MEDIUM: 'Medium Risk',
  LOW: 'Low Risk',
  INFO: 'Info',
};

export const ALERT_RISK_THRESHOLD_LABELS: Record<AlertRiskTier, string> = {
  HIGH: 'High risk only',
  MEDIUM: 'Medium risk & above',
  LOW: 'Low risk & above',
  INFO: 'All alerts (Info & above)',
};

export const WEBHOOK_CHANNEL_FORMAT_LABELS: Record<WebhookChannelFormat, string> = {
  slack: 'Slack Webhook',
  json: 'Generic JSON Webhook',
};

export interface WatchlistWebhookConfig {
  enabled: boolean;
  url: string;
  format: WebhookChannelFormat;
  minRiskTier: AlertRiskTier;
}

const BLOCKED_WEBHOOK_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function isPrivateOrReservedIpv4Literal(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv6Literal(host: string): boolean {
  if (!host.includes(':')) return false;
  const normalized = host.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (mapped.includes('.')) {
      return isPrivateOrReservedIpv4Literal(mapped);
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIpv4Literal(ipv4);
      }
    }
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (/^fe[89ab]/i.test(normalized)) return true;
  if (normalized.startsWith('ff')) return true;
  return false;
}

/**
 * Validates a watchlist webhook URL to allow only HTTPS endpoints on public
 * hosts and block localhost, internal domains, and private/link-local IPs.
 */
export function validateWatchlistWebhookUrl(rawUrl: string): {
  valid: boolean;
  error?: string;
} {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return { valid: false, error: 'Enter an HTTPS webhook URL when external delivery is enabled.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'Webhook URL is too long (max 2048 characters).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid HTTPS webhook URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Webhook URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Webhook URL must not include embedded credentials.' };
  }

  const bareHost = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!bareHost) {
    return { valid: false, error: 'Webhook URL must include a valid public host.' };
  }
  if (
    BLOCKED_WEBHOOK_HOSTNAMES.has(bareHost) ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.local') ||
    bareHost.endsWith('.internal')
  ) {
    return { valid: false, error: 'Webhook URL must target a public host.' };
  }

  if (isPrivateOrReservedIpv4Literal(bareHost) || isPrivateOrReservedIpv6Literal(bareHost)) {
    return { valid: false, error: 'Webhook URL cannot target private or link-local IP addresses.' };
  }

  if (!bareHost.includes('.') && !bareHost.includes(':')) {
    return { valid: false, error: 'Webhook URL must use a public domain name.' };
  }

  return { valid: true };
}

export function buildAlertInvestigationPrompt(log: MatchLog, watchlistName?: string): string {
  if (typeof log.suggestedPrompt === 'string' && log.suggestedPrompt.trim().length > 0) {
    return log.suggestedPrompt.trim();
  }
  const registerLabel = formatMonitoredRegisterLabel(log.sourceRegister);
  const area = log.allotmentArea?.trim() || 'Cape Town';
  const contextParts: string[] = [];
  if (registerLabel) contextParts.push(`register: ${registerLabel}`);
  if (watchlistName?.trim()) contextParts.push(`watchlist: ${watchlistName.trim()}`);
  const contextSuffix = contextParts.length > 0 ? ` (${contextParts.join(', ')})` : '';
  if (log.changeSummary?.trim()) {
    return `Run a planning and regulatory due-diligence analysis for ERF ${log.erfNumber} in ${area}${contextSuffix}. Assess the impact of this change: ${log.changeSummary.trim()}`;
  }
  return `Run a planning, zoning, and valuation due-diligence analysis for ERF ${log.erfNumber} in ${area}${contextSuffix}.`;
}

export interface BboxSpatialAoi {
  type: 'bbox';
  /** EPSG:4326 [minLng, minLat, maxLng, maxLat] */
  bbox: Wgs84Bbox;
}

export interface PolygonSpatialAoi {
  type: 'polygon';
  /** EPSG:4326 [lng, lat] rings */
  rings: Array<Array<[number, number]>>;
}

export interface RadiusSpatialAoi {
  type: 'radius';
  /** EPSG:4326 [lng, lat] center point */
  center: [number, number];
  /** Radius in meters (> 0 and <= 50,000) */
  radiusMeters: number;
}

export type SpatialAoi = BboxSpatialAoi | PolygonSpatialAoi | RadiusSpatialAoi;

export const MONITORED_REGISTER_LABELS: Record<MonitoredRegister, string> = {
  building_plans: 'Building Plan Approvals',
  hpoz_gazette: 'HPOZ Heritage Gazettes',
  coct_property_zoning: 'Property & Zoning',
  erf_valuations: 'ERF Valuations',
};

const CANONICAL_REGISTER_SET = new Set<string>(CANONICAL_MONITORED_REGISTERS);

export function normalizeMonitoredRegister(raw: unknown): MonitoredRegister | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === 'zoning') return 'coct_property_zoning';
  if (CANONICAL_REGISTER_SET.has(trimmed)) {
    return trimmed as MonitoredRegister;
  }
  return null;
}

export function normalizeMonitoredRegisters(raw: unknown): MonitoredRegister[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<MonitoredRegister>();
  for (const item of raw) {
    const normalized = normalizeMonitoredRegister(item);
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen);
}

export function formatMonitoredRegisterLabel(sourceRegister?: string): string | null {
  if (!sourceRegister) return null;
  const normalized = normalizeMonitoredRegister(sourceRegister);
  if (normalized) {
    return MONITORED_REGISTER_LABELS[normalized];
  }
  return sourceRegister;
}

export function normalizeWatchlistSpatialAoi(wl: Pick<Watchlist, 'spatialAoi' | 'filters'>): SpatialAoi | undefined {
  const direct = wl.spatialAoi ?? wl.filters?.spatialAoi;
  if (direct) return direct;
  if (wl.filters?.bbox && Array.isArray(wl.filters.bbox) && wl.filters.bbox.length === 4) {
    return { type: 'bbox', bbox: wl.filters.bbox };
  }
  return undefined;
}

export function normalizeWatchlistMonitoredRegisters(
  wl: Pick<Watchlist, 'monitoredRegisters' | 'filters'>
): MonitoredRegister[] {
  if (wl.monitoredRegisters && wl.monitoredRegisters.length > 0) {
    return normalizeMonitoredRegisters(wl.monitoredRegisters);
  }
  if (wl.filters?.monitoredRegisters && wl.filters.monitoredRegisters.length > 0) {
    return normalizeMonitoredRegisters(wl.filters.monitoredRegisters);
  }
  if (wl.filters?.externalRegisters && wl.filters.externalRegisters.length > 0) {
    return normalizeMonitoredRegisters(wl.filters.externalRegisters);
  }
  return [];
}

export const MONITORING_CADENCE_LABELS: Record<MonitoringCadence, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  paused: 'Paused',
};

const MAX_AOI_RADIUS_METERS = 50_000;

export function validateSpatialAoiInput(aoi: SpatialAoi | undefined): {
  valid: boolean;
  error?: string;
} {
  if (!aoi) {
    return { valid: true };
  }

  if (aoi.type === 'bbox') {
    const check = validateWgs84Bbox(aoi.bbox, NULL_ISLAND_EPSILON_1E4);
    if (!check.valid) {
      return { valid: false, error: check.reason };
    }
    return { valid: true };
  }

  if (aoi.type === 'radius') {
    if (!Array.isArray(aoi.center) || aoi.center.length < 2) {
      return { valid: false, error: 'Radius area requires valid longitude and latitude coordinates.' };
    }
    const [lng, lat] = aoi.center;
    if (!isValidLongitude(lng) || !isValidLatitude(lat)) {
      return { valid: false, error: 'Center coordinates must be finite WGS84 longitude (-180 to 180) and latitude (-90 to 90).' };
    }
    if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return { valid: false, error: 'Center coordinates cannot be [0, 0].' };
    }
    if (!Number.isFinite(aoi.radiusMeters) || aoi.radiusMeters <= 0 || aoi.radiusMeters > MAX_AOI_RADIUS_METERS) {
      return { valid: false, error: `Radius must be between 1 and ${MAX_AOI_RADIUS_METERS.toLocaleString()} meters.` };
    }
    return { valid: true };
  }

  if (aoi.type === 'polygon') {
    if (!Array.isArray(aoi.rings) || aoi.rings.length === 0) {
      return { valid: false, error: 'Polygon area requires at least one coordinate ring.' };
    }
    for (const ring of aoi.rings) {
      if (!Array.isArray(ring) || ring.length < 3) {
        return { valid: false, error: 'Polygon area requires at least 3 longitude, latitude vertices.' };
      }
      const distinct = new Set<string>();
      for (const coord of ring) {
        if (!Array.isArray(coord) || coord.length < 2) {
          return { valid: false, error: 'Every polygon vertex must be a [longitude, latitude] pair.' };
        }
        const [lng, lat] = coord;
        if (!isValidLongitude(lng) || !isValidLatitude(lat)) {
          return { valid: false, error: 'Polygon vertices must be finite WGS84 longitude (-180 to 180) and latitude (-90 to 90).' };
        }
        if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
          return { valid: false, error: 'Polygon vertices cannot include [0, 0] coordinates.' };
        }
        distinct.add(`${lng},${lat}`);
      }
      if (distinct.size < 3) {
        return { valid: false, error: 'Polygon area requires at least 3 distinct vertices.' };
      }
    }
    return { valid: true };
  }

  return { valid: false, error: 'Area of interest must be a bounding box, polygon, or radius.' };
}

export type WatchlistExternalRegister = 'building_plans' | 'zoning';

export interface WatchlistFilters {
  minPrice?: number;
  maxPrice?: number;
  areaMin?: number;
  areaMax?: number;
  zoning?: string;
  zonings?: string[];
  allotmentArea?: string;
  allotmentAreas?: string[];
  municipalities?: string[];
  propertyTypes?: string[];
  spatialAoi?: SpatialAoi;
  monitoredRegisters?: MonitoredRegister[];
  monitoringCadence?: MonitoringCadence;
  bbox?: [number, number, number, number];
  externalRegisters?: WatchlistExternalRegister[];
}

export interface Watchlist {
  id: string;
  ownerUid: string;
  name: string;
  filters: WatchlistFilters;
  alertsEnabled: boolean;
  spatialAoi?: SpatialAoi;
  monitoredRegisters?: MonitoredRegister[];
  monitoringCadence?: MonitoringCadence;
  webhookConfig?: WatchlistWebhookConfig;
  createdAt?: string;
  updatedAt?: string;
}

export interface MatchLog {
  id: string;
  watchlistId: string;
  ownerUid: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: boolean;
  sourceRegister?: MonitoredRegister | WatchlistExternalRegister | string;
  changeSummary?: string;
  changeHash?: string;
  retrievedAt?: string;
  riskTier?: AlertRiskTier;
  aiImpactSummary?: string;
  suggestedPrompt?: string;
  triageStatus?: AlertTriageStatus;
  triageError?: string;
  triagedAt?: string;
  webhookDeliveryStatus?: WebhookDeliveryStatus;
  webhookDeliveredAt?: string;
  webhookDeliveryError?: string;
  webhookHttpStatus?: number;
}

export function useWatchlists() {
  const { user = null } = useOptionalAuth() ?? {};
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [matchLogs, setMatchLogs] = useState<MatchLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const retry = useCallback(() => {
    setError(null);
    setIsLoading(true);
    setRetryCount(prev => prev + 1);
  }, []);

  useEffect(() => {
    if (!user) {
      setWatchlists([]);
      setMatchLogs([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    const qw = query(
      collection(db, 'watchlists'),
      where('ownerUid', '==', user.uid)
    );

    const qm = query(
      collection(db, 'match_logs'),
      where('ownerUid', '==', user.uid)
    );

    const unsubs: (() => void)[] = [];
    let watchlistsReady = false;
    let matchLogsReady = false;

    const finishIfReady = () => {
      if (watchlistsReady && matchLogsReady) {
        setIsLoading(false);
      }
    };

    unsubs.push(
      onSnapshot(qw, (snap) => {
        setWatchlists(snap.docs.map(d => ({ id: d.id, ...d.data() } as Watchlist)));
        watchlistsReady = true;
        finishIfReady();
      }, (err) => {
        console.warn("Watchlists listener error:", err.message);
        setError(err.message || 'Failed to load watchlists. Please try again.');
        watchlistsReady = true;
        setIsLoading(false);
      })
    );

    unsubs.push(
      onSnapshot(qm, (snap) => {
        setMatchLogs(snap.docs.map(d => ({ id: d.id, ...d.data() } as MatchLog)));
        matchLogsReady = true;
        finishIfReady();
      }, (err) => {
        console.warn("Match logs listener error:", err.message);
        setError(prev => prev || err.message || 'Failed to load match alerts. Please try again.');
        matchLogsReady = true;
        setIsLoading(false);
      })
    );

    return () => {
      unsubs.forEach(fn => fn());
    };
  }, [user, retryCount]);

  const createWatchlist = async (
    name: string,
    filters: WatchlistFilters,
    alertsEnabled = false,
    monitoringOptions?: {
      spatialAoi?: SpatialAoi;
      monitoredRegisters?: MonitoredRegister[];
      monitoringCadence?: MonitoringCadence;
      webhookConfig?: WatchlistWebhookConfig;
    }
  ): Promise<string> => {
    if (!user) throw new Error('Not authenticated');

    const effectiveAoi = monitoringOptions?.spatialAoi ?? filters.spatialAoi;
    const aoiCheck = validateSpatialAoiInput(effectiveAoi);
    if (!aoiCheck.valid) {
      throw new Error(aoiCheck.error || 'Invalid spatial area coordinates.');
    }

    const effectiveWebhook = monitoringOptions?.webhookConfig;
    if (effectiveWebhook?.enabled) {
      const urlCheck = validateWatchlistWebhookUrl(effectiveWebhook.url);
      if (!urlCheck.valid) {
        throw new Error(urlCheck.error || 'Invalid webhook URL.');
      }
    }

    const effectiveRegisters = monitoringOptions?.monitoredRegisters ?? filters.monitoredRegisters;
    const effectiveCadence = monitoringOptions?.monitoringCadence ?? filters.monitoringCadence;

    // Optimistic add
    const optimisticId = `opt-${Date.now()}`;
    const optimisticWatchlist: Watchlist = {
      id: optimisticId,
      ownerUid: user.uid,
      name,
      filters,
      alertsEnabled,
      ...(effectiveAoi ? { spatialAoi: effectiveAoi } : {}),
      ...(effectiveRegisters && effectiveRegisters.length > 0 ? { monitoredRegisters: effectiveRegisters } : {}),
      ...(effectiveCadence ? { monitoringCadence: effectiveCadence } : {}),
      ...(effectiveWebhook ? { webhookConfig: effectiveWebhook } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setWatchlists(prev => [...prev, optimisticWatchlist]);

    try {
      const newDocRef = doc(collection(db, 'watchlists'));
      await setDoc(newDocRef, { ...optimisticWatchlist, id: newDocRef.id });
      // Replace optimistic placeholder with the real server-assigned id
      setWatchlists(prev => prev.map(w => w.id === optimisticId ? { ...w, id: newDocRef.id } : w));
      return newDocRef.id;
    } catch (err) {
      // Rollback: remove the optimistic entry
      setWatchlists(prev => prev.filter(w => w.id !== optimisticId));
      throw err;
    }
  };

  const updateWatchlist = async (id: string, updates: Partial<Watchlist>): Promise<void> => {
    if (!user) throw new Error('Not authenticated');

    const candidateAoi = updates.spatialAoi ?? updates.filters?.spatialAoi;
    if (candidateAoi !== undefined) {
      const aoiCheck = validateSpatialAoiInput(candidateAoi);
      if (!aoiCheck.valid) {
        throw new Error(aoiCheck.error || 'Invalid spatial area coordinates.');
      }
    }

    if (updates.webhookConfig?.enabled) {
      const urlCheck = validateWatchlistWebhookUrl(updates.webhookConfig.url);
      if (!urlCheck.valid) {
        throw new Error(urlCheck.error || 'Invalid webhook URL.');
      }
    }

    const prevData = watchlists.find(w => w.id === id) ? { ...watchlists.find(w => w.id === id)! } : null;

    // Optimistic update
    setWatchlists(prev => prev.map(w => w.id === id ? { ...w, ...updates, updatedAt: new Date().toISOString() } : w));

    try {
      await updateDoc(doc(db, 'watchlists', id), { ...updates, updatedAt: new Date().toISOString() });
    } catch (err) {
      // Rollback: restore previous snapshot
      if (prevData) {
        setWatchlists(prev => prev.map(w => w.id === id ? prevData : w));
      }
      throw err;
    }
  };

  const deleteWatchlist = async (id: string): Promise<void> => {
    if (!user) throw new Error('Not authenticated');
    const prev = watchlists;
    const removed = prev.find(w => w.id === id);

    // Optimistic delete
    setWatchlists(prev => prev.filter(w => w.id !== id));

    try {
      await deleteDoc(doc(db, 'watchlists', id));
    } catch (err) {
      // Rollback: restore previous snapshot
      if (removed) {
        setWatchlists(prev);
      }
      throw err;
    }
  };

  const markMatchLogRead = async (id: string) => {
    if (!user) return;
    await updateDoc(doc(db, 'match_logs', id), { read: true });
  };

  return {
    watchlists,
    matchLogs,
    isLoading,
    error,
    retry,
    createWatchlist,
    updateWatchlist,
    deleteWatchlist,
    markMatchLogRead,
  };
}
