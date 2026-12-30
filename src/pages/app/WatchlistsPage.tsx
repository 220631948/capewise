/**
 * ============================================================
 * FILE: src/pages/app/WatchlistsPage.tsx
 * PURPOSE:
 *   Watchlists & alerts page for monitoring properties that match saved
 *   criteria (price, allotment area, zoning). Supports creating/deleting
 *   watchlists, toggling alerts per watchlist, and reviewing match logs
 *   that navigate to the map. All mutations are optimistic with rollback
 *   and surface destructive toasts on failure.
 *
 * RESPONSIBILITIES:
 *   - List watchlists and recent match logs
 *   - Create watchlists with price/area/zoning criteria + alerts toggle
 *   - Toggle alertsEnabled on existing watchlists (optimistic + rollback)
 *   - Delete watchlists (optimistic + rollback)
 *   - Mark match logs as read
 *   - Navigate to the map with an ERF search on log click
 *
 * ARCHITECTURE ROLE:
 *   Route-level page in the /app section; UI layer over the useWatchlists hook.
 *
 * KEY ELEMENTS:
 *   - WatchlistsPage component (named export)
 *   - handleCreate watchlist creation with alerts toggle
 *   - handleToggleAlerts alerts flip with rollback
 *   - handleDelete watchlist deletion with rollback
 *   - handleReadAndGo match-log navigation
 *
 * DEPENDENCIES:
 *   - @/hooks/useWatchlists
 *   - @/components/ui (Button, Card, Input)
 *   - @/components/ui/useToast (toast for success/failure feedback)
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore watchlists/match logs via useWatchlists; create form inputs
 *   Output:
 *     Watchlist CRUD and read-marking writes; map navigation; toasts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added WGS84 bounding-box AOI inputs with coordinateGuards
 *     validation, external register selection (Building Plans / Zoning),
 *     per-watchlist "Check Now" manual monitoring action via
 *     POST /api/watchlists/monitor/run, and source provenance display on alerts.
 *   - 2026-12-27: Replaced color-only unread alert dots with StatusBadge
 *     ("Unread" / "Read") pills pairing semantic tokens with distinct icons.
 *   - 2026-12-24: Delegated deferred Undo deletes to DestructiveActionContext
 *     (DEFAULT_UNDO_DELAY_MS = Infinity; commits on toast close lifecycle or
 *     unmount flush, WCAG 2.2 SC 2.2.1 G198).
 *   - 2026-12-24: Added in-place watchlist editing (calling updateWatchlist),
 *     structured CoCT DMS zoning selector, /api/suburbs + static Cape Town suburb
 *     suggestions for allotment area, and View on Map card navigation with URL
 *     filter query params.
 *   - 2026-12-21: Guarded watchlist deletion with destructive ConfirmDialog and
 *     deferred soft-delete backed by an Undo ToastAction; flushes uncancelled
 *     pending deletes on unmount.
 *   - 2026-12-21: Added one-click Cape Town starter watchlist templates to the
 *     zero-watchlists empty state that prefill the create form.
 *   - 2026-11-06: Added alertsEnabled toggle per watchlist; optimistic create
 *     / toggle / delete with rollback and destructive toasts on failure.
 *   - Map navigation passes typed lookup_erf handoff in router state via buildErfLookupHandoff
 *   - 2026-09-04 UI/UX: loading state exposes role=status for assistive tech.
 *
 * AI AGENT NOTES:
 *   - Watchlist criteria fields are optional; undefined fields are omitted
 *   - Errors from useWatchlists are re-thrown; this page toasts them as
 *     destructive (variant: 'destructive') so a failed mutation is obvious.
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { IconButton } from '@/components/ui/IconButton';
import {
  useWatchlists,
  DEFAULT_WATCHLIST_EVENT_TYPES,
  MONITORED_REGISTER_LABELS,
  MONITORING_CADENCE_LABELS,
  validateSpatialAoiInput,
  type DigestFrequency,
  type MonitoredRegister,
  type MonitoringCadence,
  type SpatialAoi,
  type Watchlist,
  type WatchlistDeliveryConfig,
  type WatchlistEventType,
  type WatchlistExternalRegister,
  type WatchlistFilters,
} from '@/hooks/useWatchlists';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { Bell, Search, Plus, Trash2, Activity, MapPin, Loader2, Pencil, Mail, Webhook, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { StatusBadge, type StatusBadgeState } from '@/components/ui/StatusBadge';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { DEFAULT_UNDO_DELAY_MS, useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router';
import { useToast } from '@/components/ui/useToast';
import { Switch } from '@/components/ui/Switch';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { buildErfLookupHandoff } from '@/lib/mapNavigationState';
import { CAPE_TOWN_MUNICIPAL_AREAS } from '@/utils/capeTownMunicipalSearch';
import { COCT_DMS_ZONING_OPTIONS } from '@/utils/zoningLookup';
import { validateWgs84Bbox } from '@/utils/coordinateGuards';

const SUBURB_FETCH_TIMEOUT_MS = 4000;

const STATIC_CAPE_TOWN_SUBURBS: readonly string[] = Array.from(
  new Set(
    CAPE_TOWN_MUNICIPAL_AREAS.flatMap((area) =>
      area.suburb
        .split('&')
        .map((part) => part.trim().toUpperCase())
        .filter(Boolean)
    )
  )
).sort();

const STANDARD_ZONING_CODES = new Set(COCT_DMS_ZONING_OPTIONS.map((opt) => opt.code));

export const WATCHLIST_EVENT_OPTIONS: ReadonlyArray<{
  type: WatchlistEventType;
  label: string;
  badgeState: StatusBadgeState;
}> = [
  { type: 'building_plan_approved', label: 'Building Plan Approved', badgeState: 'success' },
  { type: 'building_plan_submitted', label: 'Building Plan Submitted', badgeState: 'info' },
  { type: 'building_plan_commenced', label: 'Construction Commenced', badgeState: 'info' },
  { type: 'building_plan_completed', label: 'Construction Completed', badgeState: 'success' },
  { type: 'zoning_changed', label: 'Zoning Change', badgeState: 'warning' },
  { type: 'hpoz_changed', label: 'HPOZ Status Change', badgeState: 'warning' },
  { type: 'valuation_changed', label: 'Valuation Update', badgeState: 'info' },
  { type: 'parcel_matched', label: 'New Parcel Match', badgeState: 'neutral' },
];

function getEventOption(eventType?: WatchlistEventType) {
  return (
    WATCHLIST_EVENT_OPTIONS.find((opt) => opt.type === eventType) ?? {
      type: 'parcel_matched' as WatchlistEventType,
      label: 'Parcel Match',
      badgeState: 'neutral' as StatusBadgeState,
    }
  );
}

function generateWebhookSecret(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const ALL_MONITORED_REGISTERS: readonly MonitoredRegister[] = [
  'building_plans',
  'hpoz_gazette',
  'coct_property_zoning',
  'erf_valuations',
] as const;

type AoiMode = 'none' | 'radius' | 'polygon';

interface WatchlistFormState {
  name: string;
  minPrice: string;
  maxPrice: string;
  areaMin: string;
  areaMax: string;
  allotmentArea: string;
  zoning: string;
  alertsEnabled: boolean;
  eventTypes: WatchlistEventType[];
  inApp: boolean;
  emailDigest: DigestFrequency;
  webhookEnabled: boolean;
  webhookUrl: string;
  aoiMode: AoiMode;
  aoiCenterLng: string;
  aoiCenterLat: string;
  aoiRadiusMeters: string;
  aoiPolygonCoords: string;
  monitoredRegisters: MonitoredRegister[];
  monitoringCadence: MonitoringCadence;
  minLng: string;
  minLat: string;
  maxLng: string;
  maxLat: string;
  externalRegisters: WatchlistExternalRegister[];
}

const EMPTY_WATCHLIST_FORM: WatchlistFormState = {
  name: '',
  minPrice: '',
  maxPrice: '',
  areaMin: '',
  areaMax: '',
  allotmentArea: '',
  zoning: '',
  alertsEnabled: true,
  eventTypes: [...DEFAULT_WATCHLIST_EVENT_TYPES],
  inApp: true,
  emailDigest: 'daily',
  webhookEnabled: false,
  webhookUrl: '',
  aoiMode: 'none',
  aoiCenterLng: '',
  aoiCenterLat: '',
  aoiRadiusMeters: '500',
  aoiPolygonCoords: '',
  monitoredRegisters: [],
  monitoringCadence: 'paused',
  minLng: '',
  minLat: '',
  maxLng: '',
  maxLat: '',
  externalRegisters: ['building_plans', 'zoning'],
};

const REGISTER_LABELS: Record<WatchlistExternalRegister, string> = {
  building_plans: 'Building Plans',
  zoning: 'Zoning',
};

function parsePolygonCoordsText(raw: string): Array<[number, number]> | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const coords: Array<[number, number]> = [];
  for (const line of lines) {
    const parts = line.split(/[,\s]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    coords.push([lng, lat]);
  }
  return coords;
}

function formatPolygonCoordsText(rings: Array<Array<[number, number]>>): string {
  const outer = rings[0] ?? [];
  return outer.map(([lng, lat]) => `${lng}, ${lat}`).join('\n');
}

function parseSpatialAoiFromForm(form: WatchlistFormState): {
  aoi?: SpatialAoi;
  error?: string;
} {
  if (form.aoiMode === 'none') {
    return {};
  }
  if (form.aoiMode === 'radius') {
    if (!form.aoiCenterLng.trim() || !form.aoiCenterLat.trim() || !form.aoiRadiusMeters.trim()) {
      return { error: 'Enter longitude, latitude, and radius in meters for a radius area.' };
    }
    const aoi: SpatialAoi = {
      type: 'radius',
      center: [Number(form.aoiCenterLng), Number(form.aoiCenterLat)],
      radiusMeters: Number(form.aoiRadiusMeters),
    };
    const check = validateSpatialAoiInput(aoi);
    if (!check.valid) {
      return { error: check.error };
    }
    return { aoi };
  }
  const ring = parsePolygonCoordsText(form.aoiPolygonCoords);
  if (!ring) {
    return { error: 'Enter at least 3 longitude, latitude pairs (one per line) for a polygon area.' };
  }
  const aoi: SpatialAoi = {
    type: 'polygon',
    rings: [ring],
  };
  const check = validateSpatialAoiInput(aoi);
  if (!check.valid) {
    return { error: check.error };
  }
  return { aoi };
}

function getRegisterLabel(register?: string): string {
  if (!register) return '';
  if (register === 'building_plans') return 'Building Plans';
  if (register === 'zoning') return 'Zoning';
  return MONITORED_REGISTER_LABELS[register as MonitoredRegister] ?? register;
}

export interface WatchlistMonitorRunResponse {
  checkedWatchlists: number;
  createdMatchLogs: number;
}

async function defaultRunWatchlistMonitor(watchlistId: string): Promise<WatchlistMonitorRunResponse> {
  let token: string | null = null;
  try {
    const { auth } = await import('@/lib/firebase');
    token = (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    token = null;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch('/api/watchlists/monitor/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({ watchlistId }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    checkedWatchlists?: number;
    createdMatchLogs?: number;
  };

  if (!response.ok) {
    throw new Error(payload.error || `Monitoring check failed (HTTP ${response.status}).`);
  }

  return {
    checkedWatchlists: payload.checkedWatchlists ?? 0,
    createdMatchLogs: payload.createdMatchLogs ?? 0,
  };
}

export function buildWatchlistMapUrl(filters: WatchlistFilters): string {
  const params = new URLSearchParams();
  if (filters.allotmentAreas && filters.allotmentAreas.length > 0) {
    filters.allotmentAreas.forEach((area) => {
      if (area.trim()) params.append('allotmentArea', area.trim());
    });
  } else if (filters.allotmentArea?.trim()) {
    params.set('allotmentArea', filters.allotmentArea.trim());
  }

  if (filters.zonings && filters.zonings.length > 0) {
    filters.zonings.forEach((z) => {
      if (z.trim()) params.append('zoning', z.trim());
    });
  } else if (filters.zoning?.trim()) {
    params.set('zoning', filters.zoning.trim());
  }

  if (filters.municipalities && filters.municipalities.length > 0) {
    filters.municipalities.forEach((m) => {
      if (m.trim()) params.append('location', m.trim());
    });
  }

  if (filters.propertyTypes && filters.propertyTypes.length > 0) {
    filters.propertyTypes.forEach((t) => {
      if (t.trim()) params.append('type', t.trim());
    });
  }

  if (filters.areaMin != null && Number.isFinite(filters.areaMin) && filters.areaMin >= 0) {
    params.set('areaMin', String(filters.areaMin));
  }
  if (filters.areaMax != null && Number.isFinite(filters.areaMax) && filters.areaMax >= 0) {
    params.set('areaMax', String(filters.areaMax));
  }
  if (filters.minPrice != null && !Number.isNaN(filters.minPrice)) {
    params.set('priceMin', String(filters.minPrice));
  }
  if (filters.maxPrice != null && !Number.isNaN(filters.maxPrice)) {
    params.set('priceMax', String(filters.maxPrice));
  }

  const qs = params.toString();
  return qs ? `/app/map?${qs}` : '/app/map';
}

export interface WatchlistsPageProps {
  watchlistsHook?: typeof useWatchlists;
  deleteDelayMs?: number;
  suburbFetcher?: () => Promise<string[]>;
  monitorRunner?: (watchlistId: string) => Promise<WatchlistMonitorRunResponse>;
}

export const STARTER_WATCHLIST_TEMPLATES = [
  {
    label: 'Camps Bay SR1 Homes',
    description: 'CAMPS BAY · SR1 · R5M–R15M',
    values: {
      name: 'Camps Bay SR1 Homes',
      minPrice: '5000000',
      maxPrice: '15000000',
      allotmentArea: 'CAMPS BAY',
      zoning: 'SR1',
      alertsEnabled: true,
    },
  },
  {
    label: 'Sea Point GR4 Development',
    description: 'SEA POINT · GR4 · R3M+',
    values: {
      name: 'Sea Point GR4 Development',
      minPrice: '3000000',
      maxPrice: '',
      allotmentArea: 'SEA POINT',
      zoning: 'GR4',
      alertsEnabled: true,
    },
  },
  {
    label: 'Claremont Family Parcels',
    description: 'CLAREMONT · SR1 · R2.5M–R6M',
    values: {
      name: 'Claremont Family Parcels',
      minPrice: '2500000',
      maxPrice: '6000000',
      allotmentArea: 'CLAREMONT',
      zoning: 'SR1',
      alertsEnabled: true,
    },
  },
] as const;

export const WatchlistsPage = ({
  watchlistsHook = useWatchlists,
  deleteDelayMs = DEFAULT_UNDO_DELAY_MS,
  suburbFetcher,
  monitorRunner = defaultRunWatchlistMonitor,
}: WatchlistsPageProps = {}) => {
  useRouteMeta({ title: 'Watchlists & Alerts — CapeWise GIS' });
  const { watchlists, matchLogs, isLoading, error, retry, createWatchlist, deleteWatchlist, updateWatchlist, markMatchLogRead } = watchlistsHook();
  const { toast } = useToast();
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const [isCreating, setIsCreating] = useState(false);
  const [editingWatchlist, setEditingWatchlist] = useState<Watchlist | null>(null);
  const [newWatchlist, setNewWatchlist] = useState<WatchlistFormState>(EMPTY_WATCHLIST_FORM);
  const [aoiError, setAoiError] = useState<string | null>(null);
  const [bboxError, setBboxError] = useState<string | null>(null);
  const [checkingWatchlistId, setCheckingWatchlistId] = useState<string | null>(null);
  const [liveSuburbs, setLiveSuburbs] = useState<string[]>([]);
  const navigate = useNavigate();
  const alertIds = useActionLabelIds('watchlist-alert');

  useEffect(() => {
    if (!isCreating) return;
    let cancelled = false;
    const controller = new AbortController();

    const loadSuburbs = async () => {
      try {
        if (suburbFetcher) {
          const names = await suburbFetcher();
          if (!cancelled && Array.isArray(names) && names.length > 0) {
            setLiveSuburbs(
              names
                .map((s) => (typeof s === 'string' ? s.trim().toUpperCase() : ''))
                .filter(Boolean)
            );
          }
          return;
        }
        if (typeof fetch !== 'function') return;
        let combinedSignal: AbortSignal = controller.signal;
        try {
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof AbortSignal.any === 'function' &&
            typeof AbortSignal.timeout === 'function'
          ) {
            combinedSignal = AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(SUBURB_FETCH_TIMEOUT_MS),
            ]);
          }
        } catch {
          combinedSignal = controller.signal;
        }
        const response = await fetch('/api/suburbs?pageSize=500', {
          signal: combinedSignal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { suburbs?: Array<{ suburb?: string }> };
        if (!cancelled && Array.isArray(data.suburbs)) {
          const names = data.suburbs
            .map((item) => (typeof item?.suburb === 'string' ? item.suburb.trim().toUpperCase() : ''))
            .filter(Boolean);
          if (names.length > 0) {
            setLiveSuburbs(names);
          }
        }
      } catch {
        // Silently fall back to static Cape Town suburb names
      }
    };

    void loadSuburbs();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isCreating, suburbFetcher]);

  const suburbSuggestions = useMemo(() => {
    const merged = new Set<string>(STATIC_CAPE_TOWN_SUBURBS);
    for (const name of liveSuburbs) {
      merged.add(name);
    }
    return Array.from(merged).sort();
  }, [liveSuburbs]);

  const customZoningValue = useMemo(() => {
    const trimmed = newWatchlist.zoning.trim();
    if (!trimmed) return null;
    return STANDARD_ZONING_CODES.has(trimmed) ? null : trimmed;
  }, [newWatchlist.zoning]);

  const parseFormBbox = (form: WatchlistFormState): { bbox: [number, number, number, number] | null; error: string | null } => {
    const rawValues = [form.minLng.trim(), form.minLat.trim(), form.maxLng.trim(), form.maxLat.trim()];
    const hasAny = rawValues.some((v) => v.length > 0);
    if (!hasAny) {
      return { bbox: null, error: null };
    }
    if (rawValues.some((v) => v.length === 0)) {
      return {
        bbox: null,
        error: 'Enter all four bounding-box coordinates (West Lon, South Lat, East Lon, North Lat) or leave all blank.',
      };
    }
    const parsed = rawValues.map((v) => Number(v));
    const validation = validateWgs84Bbox(parsed);
    if (!validation.valid) {
      return { bbox: null, error: validation.reason };
    }
    return { bbox: validation.bbox, error: null };
  };

  const buildFiltersFromForm = (
    form: WatchlistFormState,
    validatedBbox: [number, number, number, number] | null,
    existing?: WatchlistFilters,
    parsedAoi?: SpatialAoi
  ): WatchlistFilters => {
    const next: WatchlistFilters = {};
    const minPriceParsed = form.minPrice.trim() ? Number.parseInt(form.minPrice, 10) : NaN;
    const maxPriceParsed = form.maxPrice.trim() ? Number.parseInt(form.maxPrice, 10) : NaN;
    const areaMinParsed = form.areaMin.trim() ? Number.parseFloat(form.areaMin) : NaN;
    const areaMaxParsed = form.areaMax.trim() ? Number.parseFloat(form.areaMax) : NaN;
    if (!Number.isNaN(minPriceParsed)) next.minPrice = minPriceParsed;
    if (!Number.isNaN(maxPriceParsed)) next.maxPrice = maxPriceParsed;
    if (!Number.isNaN(areaMinParsed) && areaMinParsed >= 0) next.areaMin = areaMinParsed;
    if (!Number.isNaN(areaMaxParsed) && areaMaxParsed >= 0) next.areaMax = areaMaxParsed;
    if (form.allotmentArea.trim()) {
      next.allotmentArea = form.allotmentArea.trim();
    }
    if (form.zoning.trim()) {
      next.zoning = form.zoning.trim();
    }
    if (validatedBbox) {
      next.bbox = validatedBbox;
      if (form.externalRegisters.length > 0) {
        next.externalRegisters = [...form.externalRegisters];
      }
    }
    if (existing?.municipalities && existing.municipalities.length > 0) {
      next.municipalities = existing.municipalities;
    }
    if (existing?.propertyTypes && existing.propertyTypes.length > 0) {
      next.propertyTypes = existing.propertyTypes;
    }
    if (parsedAoi) {
      next.spatialAoi = parsedAoi;
    }
    if (form.monitoredRegisters.length > 0) {
      next.monitoredRegisters = [...form.monitoredRegisters];
    }
    if (parsedAoi || form.monitoredRegisters.length > 0 || form.monitoringCadence !== 'paused') {
      next.monitoringCadence = form.monitoringCadence;
    }
    return next;
  };

  const buildDeliveryFromForm = (
    form: WatchlistFormState,
    existing?: WatchlistDeliveryConfig
  ): WatchlistDeliveryConfig => {
    const trimmedUrl = form.webhookUrl.trim();
    const webhookActive = Boolean(form.webhookEnabled && trimmedUrl);
    return {
      inApp: form.inApp,
      emailDigest: form.emailDigest,
      webhookEnabled: webhookActive,
      ...(webhookActive
        ? {
            webhookUrl: trimmedUrl,
            webhookSecret: existing?.webhookSecret || generateWebhookSecret(),
          }
        : {}),
    };
  };

  const resetForm = () => {
    setIsCreating(false);
    setEditingWatchlist(null);
    setNewWatchlist(EMPTY_WATCHLIST_FORM);
    setAoiError(null);
    setBboxError(null);
  };

  const handleStartEdit = (wl: Watchlist) => {
    const existingAoi = wl.spatialAoi ?? wl.filters.spatialAoi;
    const existingRegisters = wl.monitoredRegisters ?? wl.filters.monitoredRegisters ?? [];
    const existingCadence = wl.monitoringCadence ?? wl.filters.monitoringCadence ?? 'paused';

    setEditingWatchlist(wl);
    setAoiError(null);
    const savedBbox = wl.filters.bbox;
    setNewWatchlist({
      name: wl.name,
      minPrice: wl.filters.minPrice != null ? String(wl.filters.minPrice) : '',
      maxPrice: wl.filters.maxPrice != null ? String(wl.filters.maxPrice) : '',
      areaMin: wl.filters.areaMin != null ? String(wl.filters.areaMin) : '',
      areaMax: wl.filters.areaMax != null ? String(wl.filters.areaMax) : '',
      allotmentArea: wl.filters.allotmentArea || wl.filters.allotmentAreas?.[0] || '',
      zoning: wl.filters.zoning || wl.filters.zonings?.[0] || '',
      alertsEnabled: wl.alertsEnabled,
      eventTypes:
        wl.eventTypes && wl.eventTypes.length > 0
          ? [...wl.eventTypes]
          : [...DEFAULT_WATCHLIST_EVENT_TYPES],
      inApp: wl.delivery?.inApp ?? true,
      emailDigest: wl.delivery?.emailDigest ?? 'none',
      webhookEnabled: Boolean(wl.delivery?.webhookEnabled),
      webhookUrl: wl.delivery?.webhookUrl ?? '',
      aoiMode: existingAoi ? existingAoi.type : 'none',
      aoiCenterLng: existingAoi?.type === 'radius' ? String(existingAoi.center[0]) : '',
      aoiCenterLat: existingAoi?.type === 'radius' ? String(existingAoi.center[1]) : '',
      aoiRadiusMeters: existingAoi?.type === 'radius' ? String(existingAoi.radiusMeters) : '500',
      aoiPolygonCoords: existingAoi?.type === 'polygon' ? formatPolygonCoordsText(existingAoi.rings) : '',
      monitoredRegisters: [...existingRegisters],
      monitoringCadence: existingCadence,
      minLng: savedBbox ? String(savedBbox[0]) : '',
      minLat: savedBbox ? String(savedBbox[1]) : '',
      maxLng: savedBbox ? String(savedBbox[2]) : '',
      maxLat: savedBbox ? String(savedBbox[3]) : '',
      externalRegisters:
        wl.filters.externalRegisters && wl.filters.externalRegisters.length > 0
          ? [...wl.filters.externalRegisters]
          : ['building_plans', 'zoning'],
    });
    setBboxError(null);
    setIsCreating(true);
  };

  const handleToggleEventType = (eventType: WatchlistEventType) => {
    setNewWatchlist((prev) => {
      const exists = prev.eventTypes.includes(eventType);
      return {
        ...prev,
        eventTypes: exists
          ? prev.eventTypes.filter((t) => t !== eventType)
          : [...prev.eventTypes, eventType],
      };
    });
  };

  const handleToggleRegister = (register: WatchlistExternalRegister) => {
    setNewWatchlist((prev) => {
      const exists = prev.externalRegisters.includes(register);
      const next = exists
        ? prev.externalRegisters.filter((r) => r !== register)
        : [...prev.externalRegisters, register];
      return { ...prev, externalRegisters: next };
    });
  };

  const handleCheckNow = async (wl: Watchlist) => {
    setCheckingWatchlistId(wl.id);
    try {
      const summary = await monitorRunner(wl.id);
      toast({
        title: 'Watchlist check complete',
        description:
          summary.createdMatchLogs > 0
            ? `Found ${summary.createdMatchLogs} new ${summary.createdMatchLogs === 1 ? 'alert' : 'alerts'} for "${wl.name}".`
            : `No new register changes detected for "${wl.name}".`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to run watchlist check.';
      toast({ title: 'Watchlist check failed', description: msg, variant: 'destructive' });
    } finally {
      setCheckingWatchlistId(null);
    }
  };
  const handleViewOnMap = (wl: Watchlist) => {
    navigate(buildWatchlistMapUrl(wl.filters));
  };

  const toggleRegister = (register: MonitoredRegister) => {
    setNewWatchlist((prev) => {
      const exists = prev.monitoredRegisters.includes(register);
      const nextRegisters = exists
        ? prev.monitoredRegisters.filter((r) => r !== register)
        : [...prev.monitoredRegisters, register];
      return { ...prev, monitoredRegisters: nextRegisters };
    });
  };

  const { execute: handleSaveForm, isPending: isSavingWatchlist } = useAsyncAction(
    async () => {
      const trimmedName = newWatchlist.name.trim();
      if (!trimmedName) return;

      if (newWatchlist.webhookEnabled) {
        const trimmedUrl = newWatchlist.webhookUrl.trim();
        if (!trimmedUrl.startsWith('https://')) {
          throw new Error('Webhook URL must start with https://');
        }
      }

      const parsedAoiResult = parseSpatialAoiFromForm(newWatchlist);
      if (parsedAoiResult.error) {
        setAoiError(parsedAoiResult.error);
        return;
      }
      setAoiError(null);

      const { bbox, error: parsedBboxError } = parseFormBbox(newWatchlist);
      if (parsedBboxError) {
        setBboxError(parsedBboxError);
        return;
      }
      setBboxError(null);

      const selectedEventTypes =
        newWatchlist.eventTypes.length > 0
          ? newWatchlist.eventTypes
          : [...DEFAULT_WATCHLIST_EVENT_TYPES];

      const hasMonitoringConfig =
        Boolean(parsedAoiResult.aoi) ||
        newWatchlist.monitoredRegisters.length > 0 ||
        newWatchlist.monitoringCadence !== 'paused';

      if (editingWatchlist) {
        const updatedFilters = buildFiltersFromForm(
          newWatchlist,
          bbox,
          editingWatchlist.filters,
          parsedAoiResult.aoi
        );
        const delivery = buildDeliveryFromForm(newWatchlist, editingWatchlist.delivery);
        const updatePayload: Partial<Watchlist> = {
          name: trimmedName,
          filters: updatedFilters,
          alertsEnabled: newWatchlist.alertsEnabled,
          eventTypes: selectedEventTypes,
          delivery,
        };
        if (hasMonitoringConfig) {
          if (parsedAoiResult.aoi) {
            updatePayload.spatialAoi = parsedAoiResult.aoi;
          }
          if (newWatchlist.monitoredRegisters.length > 0) {
            updatePayload.monitoredRegisters = [...newWatchlist.monitoredRegisters];
          }
          updatePayload.monitoringCadence = newWatchlist.monitoringCadence;
        }
        await updateWatchlist(editingWatchlist.id, updatePayload);
        toast({ title: 'Watchlist updated', description: `"${trimmedName}" criteria have been saved.` });
      } else {
        const filters = buildFiltersFromForm(newWatchlist, bbox, undefined, parsedAoiResult.aoi);
        const delivery = buildDeliveryFromForm(newWatchlist);
        await createWatchlist(trimmedName, filters, newWatchlist.alertsEnabled, {
          eventTypes: selectedEventTypes,
          delivery,
          ...(hasMonitoringConfig
            ? {
                ...(parsedAoiResult.aoi ? { spatialAoi: parsedAoiResult.aoi } : {}),
                ...(newWatchlist.monitoredRegisters.length > 0
                  ? { monitoredRegisters: [...newWatchlist.monitoredRegisters] }
                  : {}),
                monitoringCadence: newWatchlist.monitoringCadence,
              }
            : {}),
        });
        toast({ title: 'Watchlist created', description: 'We will notify you when properties match your criteria.' });
      }
      resetForm();
    },
    {
      errorTitle: editingWatchlist ? 'Failed to update watchlist' : 'Failed to create watchlist',
    },
  );

  const handleToggleAlerts = async (wl: { id: string; name: string; alertsEnabled: boolean }) => {
    try {
      await updateWatchlist(wl.id, { alertsEnabled: !wl.alertsEnabled });
      toast({ title: `Alerts ${!wl.alertsEnabled ? 'enabled' : 'disabled'}`, description: `Watchlist "${wl.name}" will ${!wl.alertsEnabled ? 'now' : 'no longer'} notify you of matches.` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update alerts.';
      toast({ title: 'Failed to update alerts', description: msg, variant: 'destructive' });
    }
  };

  const handleReadAndGo = async (logId: string, erfNumber: string, allotmentArea?: string) => {
    await markMatchLogRead(logId);
    navigate('/app/map', { state: buildErfLookupHandoff({ erfNumber }) });
  };

  const visibleWatchlists = watchlists.filter((wl) => !isPendingDelete(`watchlist:${wl.id}`));
  const watchlistsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const visibleWatchlistIds = useMemo(() => visibleWatchlists.map((wl) => wl.id), [visibleWatchlists]);
  const { registerItemRef: registerWatchlistRef, focusAfterDelete: focusAfterWatchlistDelete } =
    useListDeletionFocus<HTMLButtonElement>({
      itemKeys: visibleWatchlistIds,
      fallbackRef: watchlistsHeadingRef,
    });

  const handleDeleteWatchlist = (wl: { id: string; name: string }) => {
    deferDelete({
      key: `watchlist:${wl.id}`,
      title: 'Watchlist deleted',
      description: `"${wl.name}" has been removed.`,
      undoAltText: 'Undo watchlist deletion',
      errorTitle: 'Failed to delete watchlist',
      errorDescriptionFallback: 'Failed to delete watchlist.',
      delayMs: deleteDelayMs,
      onFocusAfterHide: () => focusAfterWatchlistDelete(wl.id),
      onCommit: () => deleteWatchlist(wl.id),
    });
  };

  const loadingFallback = (
    <div className="flex items-center justify-center py-16" role="status" aria-label="Loading watchlists">
      <div className="flex items-center gap-2 text-fg-secondary">
        <Activity className="h-5 w-5 animate-pulse" /> Loading Watchlists...
      </div>
    </div>
  );

  return (
    <div className="flex-1 overflow-auto bg-elevated z-canvas p-8 h-full">
      <div className="max-w-4xl mx-auto space-y-8">
        
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary flex items-center gap-2">
               <Bell className="h-6 w-6 text-state-error" /> Watchlists & Alerts
            </h1>
            <p className="text-sm text-fg-secondary mt-1">Receive notifications when properties matching your criteria hit the market or update.</p>
          </div>
          <Button
            onClick={() => {
              setEditingWatchlist(null);
              setNewWatchlist(EMPTY_WATCHLIST_FORM);
              setIsCreating(true);
            }}
            className="gap-2"
          >
             <Plus className="h-4 w-4" /> New Watchlist
          </Button>
        </div>

        {isCreating && (
          <Card className="p-6 border-state-error-border shadow-sm motion-enter-fade">
            <h2 className="text-sm font-semibold text-fg-primary mb-4">
              {editingWatchlist ? 'Edit Watchlist' : 'Create New Watchlist'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="watchlist-name" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Watchlist Name</label>
                  <Input 
                    id="watchlist-name"
                    name="watchlistName"
                    placeholder="e.g. Camps Bay Luxury" 
                    value={newWatchlist.name}
                    aria-label="Watchlist Name"
                    onChange={(e) => setNewWatchlist({...newWatchlist, name: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-area" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Allotment Area</label>
                  <Input 
                    id="watchlist-area"
                    name="watchlistArea"
                    list="watchlist-area-suggestions"
                    placeholder="e.g. CAMPS BAY" 
                    value={newWatchlist.allotmentArea}
                    aria-label="Allotment Area"
                    onChange={(e) => setNewWatchlist({...newWatchlist, allotmentArea: e.target.value})}
                  />
                  <datalist id="watchlist-area-suggestions">
                    {suburbSuggestions.map((suburb) => (
                      <option key={suburb} value={suburb} />
                    ))}
                  </datalist>
               </div>
               <div>
                  <label htmlFor="watchlist-min-price" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Min Price (R)</label>
                  <Input 
                    id="watchlist-min-price"
                    name="watchlistMinPrice"
                    type="number" 
                    placeholder="2000000" 
                    value={newWatchlist.minPrice}
                    aria-label="Min Price (R)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, minPrice: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-max-price" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Max Price (R)</label>
                  <Input 
                    id="watchlist-max-price"
                    name="watchlistMaxPrice"
                    type="number" 
                    placeholder="5000000" 
                    value={newWatchlist.maxPrice}
                    aria-label="Max Price (R)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, maxPrice: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-area-min" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Min Site Area (m²)</label>
                  <Input
                    id="watchlist-area-min"
                    name="watchlistAreaMin"
                    type="number"
                    min="0"
                    placeholder="300"
                    value={newWatchlist.areaMin}
                    aria-label="Min Site Area (m²)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, areaMin: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-area-max" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Max Site Area (m²)</label>
                  <Input
                    id="watchlist-area-max"
                    name="watchlistAreaMax"
                    type="number"
                    min="0"
                    placeholder="2500"
                    value={newWatchlist.areaMax}
                    aria-label="Max Site Area (m²)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, areaMax: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-zoning" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">Zoning</label>
                  <select
                    id="watchlist-zoning"
                    name="watchlistZoning"
                    value={newWatchlist.zoning}
                    aria-label="Zoning"
                    onChange={(e) => setNewWatchlist({...newWatchlist, zoning: e.target.value})}
                    className="flex h-10 w-full rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="">Any zoning</option>
                    {customZoningValue && (
                      <option value={customZoningValue}>{customZoningValue} (Custom)</option>
                    )}
                    {COCT_DMS_ZONING_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.code} — {opt.name}
                      </option>
                    ))}
                  </select>
               </div>
               <div className="flex items-center pt-8">
                 <Switch checked={newWatchlist.alertsEnabled} onCheckedChange={checked => setNewWatchlist({...newWatchlist, alertsEnabled: checked})} />
                 <span className="ml-2 text-sm text-fg-secondary">Enable alerts for this watchlist</span>
               </div>
               <div className="md:col-span-2 pt-2 border-t border-border-subtle space-y-3">
                 <div>
                   <p className="text-xs font-semibold text-fg-primary uppercase tracking-wider">
                     Map Area Bounding Box (Optional, WGS84)
                   </p>
                   <p className="text-xs text-fg-secondary mt-0.5">
                     Enter longitude and latitude bounds to monitor City of Cape Town building plans and zoning changes inside this extent.
                   </p>
                 </div>
                 <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                   <div>
                     <label htmlFor="watchlist-min-lng" className="text-xs font-medium text-fg-secondary mb-1 block">West Lon</label>
                     <Input
                       id="watchlist-min-lng"
                       name="watchlistMinLng"
                       type="number"
                       step="any"
                       placeholder="18.36"
                       value={newWatchlist.minLng}
                       aria-label="West Longitude"
                       onChange={(e) => {
                         setBboxError(null);
                         setNewWatchlist({ ...newWatchlist, minLng: e.target.value });
                       }}
                     />
                   </div>
                   <div>
                     <label htmlFor="watchlist-min-lat" className="text-xs font-medium text-fg-secondary mb-1 block">South Lat</label>
                     <Input
                       id="watchlist-min-lat"
                       name="watchlistMinLat"
                       type="number"
                       step="any"
                       placeholder="-33.96"
                       value={newWatchlist.minLat}
                       aria-label="South Latitude"
                       onChange={(e) => {
                         setBboxError(null);
                         setNewWatchlist({ ...newWatchlist, minLat: e.target.value });
                       }}
                     />
                   </div>
                   <div>
                     <label htmlFor="watchlist-max-lng" className="text-xs font-medium text-fg-secondary mb-1 block">East Lon</label>
                     <Input
                       id="watchlist-max-lng"
                       name="watchlistMaxLng"
                       type="number"
                       step="any"
                       placeholder="18.42"
                       value={newWatchlist.maxLng}
                       aria-label="East Longitude"
                       onChange={(e) => {
                         setBboxError(null);
                         setNewWatchlist({ ...newWatchlist, maxLng: e.target.value });
                       }}
                     />
                   </div>
                   <div>
                     <label htmlFor="watchlist-max-lat" className="text-xs font-medium text-fg-secondary mb-1 block">North Lat</label>
                     <Input
                       id="watchlist-max-lat"
                       name="watchlistMaxLat"
                       type="number"
                       step="any"
                       placeholder="-33.91"
                       value={newWatchlist.maxLat}
                       aria-label="North Latitude"
                       onChange={(e) => {
                         setBboxError(null);
                         setNewWatchlist({ ...newWatchlist, maxLat: e.target.value });
                       }}
                     />
                   </div>
                 </div>
                 {bboxError && (
                   <p role="alert" className="text-xs text-state-error font-medium">
                     {bboxError}
                   </p>
                 )}
                 <div className="flex flex-wrap items-center gap-4 pt-1">
                   <span className="text-xs font-medium text-fg-secondary">Registers to monitor:</span>
                   {(['building_plans', 'zoning'] as const).map((reg) => {
                     const checkboxId = `watchlist-ext-register-${reg}`;
                     return (
                       <label
                         key={reg}
                         htmlFor={checkboxId}
                         className="inline-flex min-h-[44px] items-center gap-2 text-xs text-fg-primary cursor-pointer"
                       >
                         <input
                           id={checkboxId}
                           type="checkbox"
                           checked={newWatchlist.externalRegisters.includes(reg)}
                           onChange={() => handleToggleRegister(reg)}
                           className="h-5 w-5 shrink-0 rounded border border-border-control accent-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                         />
                         <span>{REGISTER_LABELS[reg]}</span>
                       </label>
                     );
                   })}
                 </div>
               </div>
            </div>

            <div className="mt-5 pt-5 border-t border-border-default space-y-4">
              <div>
                <p className="text-xs font-semibold text-fg-secondary uppercase tracking-wider mb-2">
                  Municipal Events to Monitor
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WATCHLIST_EVENT_OPTIONS.map((option) => {
                    const checked = newWatchlist.eventTypes.includes(option.type);
                    return (
                      <label
                        key={option.type}
                        className="flex items-center gap-2 rounded-md border border-border-default bg-elevated px-3 py-2 text-xs text-fg-primary cursor-pointer hover:bg-muted"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleEventType(option.type)}
                          className="h-4 w-4 accent-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                        <span>{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="watchlist-email-digest" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                    Email Digest Schedule
                  </label>
                  <select
                    id="watchlist-email-digest"
                    name="watchlistEmailDigest"
                    value={newWatchlist.emailDigest}
                    aria-label="Email Digest Schedule"
                    onChange={(e) =>
                      setNewWatchlist({
                        ...newWatchlist,
                        emailDigest: e.target.value as DigestFrequency,
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="none">In-app only (no email)</option>
                    <option value="daily">Daily email digest</option>
                    <option value="immediate">Immediate email alert</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="watchlist-webhook-url" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                      HTTPS Webhook Delivery
                    </label>
                    <Switch
                      checked={newWatchlist.webhookEnabled}
                      onCheckedChange={(checked) =>
                        setNewWatchlist({ ...newWatchlist, webhookEnabled: checked })
                      }
                      aria-label="Enable HTTPS webhook delivery"
                    />
                  </div>
                  <Input
                    id="watchlist-webhook-url"
                    name="watchlistWebhookUrl"
                    type="url"
                    placeholder="https://hooks.example.com/capewise"
                    value={newWatchlist.webhookUrl}
                    disabled={!newWatchlist.webhookEnabled}
                    aria-label="HTTPS Webhook URL"
                    onChange={(e) =>
                      setNewWatchlist({ ...newWatchlist, webhookUrl: e.target.value })
                    }
                  />
                </div>
              </div>
            </div>

            {/* Autonomous Spatial Monitoring Configuration */}
            <div className="mt-6 pt-5 border-t border-border-subtle space-y-4">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-primary">
                  Scheduled Spatial Monitoring
                </h3>
                <p className="text-xs text-fg-secondary mt-0.5">
                  Monitor municipal registers automatically for a geographic area of interest in WGS84 coordinates (longitude, latitude).
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="watchlist-aoi-mode" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                    Area of Interest Geometry
                  </label>
                  <select
                    id="watchlist-aoi-mode"
                    name="watchlistAoiMode"
                    aria-label="Area of Interest Geometry"
                    value={newWatchlist.aoiMode}
                    onChange={(e) => {
                      setAoiError(null);
                      setNewWatchlist({ ...newWatchlist, aoiMode: e.target.value as AoiMode });
                    }}
                    className="flex h-10 w-full rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="none">No spatial boundary (attribute filters only)</option>
                    <option value="radius">Center point &amp; radius (meters)</option>
                    <option value="polygon">Polygon boundary (WGS84 rings)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="watchlist-cadence" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                    Monitoring Schedule
                  </label>
                  <select
                    id="watchlist-cadence"
                    name="watchlistCadence"
                    aria-label="Monitoring Schedule"
                    value={newWatchlist.monitoringCadence}
                    onChange={(e) =>
                      setNewWatchlist({
                        ...newWatchlist,
                        monitoringCadence: e.target.value as MonitoringCadence,
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <option value="paused">Paused</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </div>
              </div>

              {newWatchlist.aoiMode === 'radius' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="watchlist-aoi-lng" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                      Center Longitude
                    </label>
                    <Input
                      id="watchlist-aoi-lng"
                      name="watchlistAoiLng"
                      type="number"
                      step="any"
                      placeholder="18.377"
                      aria-label="Center Longitude"
                      value={newWatchlist.aoiCenterLng}
                      onChange={(e) => {
                        setAoiError(null);
                        setNewWatchlist({ ...newWatchlist, aoiCenterLng: e.target.value });
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="watchlist-aoi-lat" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                      Center Latitude
                    </label>
                    <Input
                      id="watchlist-aoi-lat"
                      name="watchlistAoiLat"
                      type="number"
                      step="any"
                      placeholder="-33.951"
                      aria-label="Center Latitude"
                      value={newWatchlist.aoiCenterLat}
                      onChange={(e) => {
                        setAoiError(null);
                        setNewWatchlist({ ...newWatchlist, aoiCenterLat: e.target.value });
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="watchlist-aoi-radius" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                      Radius (m)
                    </label>
                    <Input
                      id="watchlist-aoi-radius"
                      name="watchlistAoiRadius"
                      type="number"
                      min="1"
                      max="50000"
                      placeholder="500"
                      aria-label="Radius (m)"
                      value={newWatchlist.aoiRadiusMeters}
                      onChange={(e) => {
                        setAoiError(null);
                        setNewWatchlist({ ...newWatchlist, aoiRadiusMeters: e.target.value });
                      }}
                    />
                  </div>
                </div>
              )}

              {newWatchlist.aoiMode === 'polygon' && (
                <div>
                  <label htmlFor="watchlist-aoi-polygon" className="text-xs font-semibold text-fg-secondary mb-1 block uppercase tracking-wider">
                    Polygon Coordinates (one longitude, latitude pair per line)
                  </label>
                  <textarea
                    id="watchlist-aoi-polygon"
                    name="watchlistAoiPolygon"
                    rows={4}
                    aria-label="Polygon Coordinates"
                    placeholder={'18.377, -33.951\n18.385, -33.951\n18.385, -33.957\n18.377, -33.957'}
                    value={newWatchlist.aoiPolygonCoords}
                    onChange={(e) => {
                      setAoiError(null);
                      setNewWatchlist({ ...newWatchlist, aoiPolygonCoords: e.target.value });
                    }}
                    className="w-full rounded-md border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              )}

              {aoiError && (
                <p role="alert" className="text-xs font-medium text-state-error">
                  {aoiError}
                </p>
              )}

              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                  Monitored Municipal Registers
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ALL_MONITORED_REGISTERS.map((register) => {
                    const checked = newWatchlist.monitoredRegisters.includes(register);
                    return (
                      <label
                        key={register}
                        htmlFor={`watchlist-register-${register}`}
                        className="flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-md border border-border-subtle bg-elevated hover:bg-muted cursor-pointer text-xs text-fg-primary"
                      >
                        <input
                          id={`watchlist-register-${register}`}
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRegister(register)}
                          className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                        <span>{MONITORED_REGISTER_LABELS[register]}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </div>
            <div className="mt-6 flex gap-3">
               <Button variant="primary" onClick={() => handleSaveForm()} disabled={!newWatchlist.name.trim() || isSavingWatchlist}>
                 {isSavingWatchlist
                   ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving...</>
                   : editingWatchlist ? 'Update Watchlist' : 'Save Watchlist'}
               </Button>
               <Button variant="outline" onClick={resetForm} disabled={isSavingWatchlist}>Cancel</Button>
            </div>
          </Card>
        )}

        <CollectionStateView
          isLoading={isLoading}
          error={error}
          onRetry={retry}
          errorTitle="Failed to load watchlists"
          loadingFallback={loadingFallback}
        >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-6">
             <h2
               ref={watchlistsHeadingRef}
               tabIndex={-1}
               className="text-lg font-semibold text-fg-primary border-b border-border-subtle pb-2 focus:outline-none"
             >
               Your Watchlists
             </h2>
             {visibleWatchlists.length === 0 ? (
               <div className="text-center py-6 px-4 bg-elevated border border-border-subtle rounded-lg space-y-4">
                  <div>
                    <Bell className="h-8 w-8 text-fg-secondary mx-auto mb-2" aria-hidden="true" />
                    <p className="text-sm text-fg-secondary">No watchlists configured yet.</p>
                  </div>
                  <div className="space-y-2 text-left">
                    <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary text-center">
                      Start from a template
                    </p>
                    {STARTER_WATCHLIST_TEMPLATES.map((template) => (
                      <button
                        key={template.label}
                        type="button"
                        onClick={() => {
                          setEditingWatchlist(null);
                          setAoiError(null);
                          setBboxError(null);
                          setNewWatchlist({ ...EMPTY_WATCHLIST_FORM, ...template.values });
                          setIsCreating(true);
                        }}
                        className="w-full min-h-[44px] flex flex-col items-start gap-0.5 rounded-lg border border-border-subtle bg-elevated hover:bg-muted px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                          <Plus className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-500" aria-hidden="true" />
                          {template.label}
                        </span>
                        <span className="text-xs text-fg-secondary">
                          {template.description}
                        </span>
                      </button>
                    ))}
                  </div>
               </div>
             ) : (
               <div className="space-y-4">
                 {visibleWatchlists.map(wl => (
                   <div key={wl.id} className="p-4 bg-elevated border border-border-subtle rounded-lg shadow-sm space-y-2">
                     <div className="flex justify-between items-start">
                       <div className="flex items-center gap-2">
                         <h3 className="font-semibold text-fg-primary">{wl.name}</h3>
                         {wl.alertsEnabled && (
                           <span className="text-xs bg-state-success-bg text-state-success px-2 py-0.5 rounded border border-state-success-border">ALERTS ON</span>
                         )}
                       </div>
                       <div className="flex items-center gap-1">
                         <IconButton
                           type="button"
                           size="compact"
                           icon={Pencil}
                           label={`Edit watchlist ${wl.name}`}
                           onClick={() => handleStartEdit(wl)}
                           className="text-fg-secondary hover:text-primary-600 rounded"
                         />
                         <IconButton
                           type="button"
                           size="compact"
                           icon={Bell}
                           label={wl.alertsEnabled ? `Disable alerts for ${wl.name}` : `Enable alerts for ${wl.name}`}
                           aria-pressed={Boolean(wl.alertsEnabled)}
                           onClick={() => handleToggleAlerts(wl)}
                           iconClassName={wl.alertsEnabled ? 'text-state-error' : undefined}
                           className="text-fg-secondary hover:text-state-error rounded"
                         />
                         <IconButton
                           ref={registerWatchlistRef(wl.id)}
                           type="button"
                           size="compact"
                           icon={Trash2}
                           label={`Delete watchlist ${wl.name}`}
                           onClick={() => handleDeleteWatchlist({ id: wl.id, name: wl.name })}
                           className="text-fg-secondary hover:text-state-error rounded"
                         />
                       </div>
                     </div>
                     <div className="space-y-1 text-xs text-fg-secondary">
                        {(wl.filters.allotmentAreas?.length ? wl.filters.allotmentAreas.join(', ') : wl.filters.allotmentArea) && (
                          <div><span className="font-medium">Area:</span> {wl.filters.allotmentAreas?.length ? wl.filters.allotmentAreas.join(', ') : wl.filters.allotmentArea}</div>
                        )}
                        {wl.filters.municipalities && wl.filters.municipalities.length > 0 && (
                          <div><span className="font-medium">Municipality:</span> {wl.filters.municipalities.join(', ')}</div>
                        )}
                        {(wl.filters.zonings?.length ? wl.filters.zonings.join(', ') : wl.filters.zoning) && (
                          <div><span className="font-medium">Zoning:</span> {wl.filters.zonings?.length ? wl.filters.zonings.join(', ') : wl.filters.zoning}</div>
                        )}
                        {wl.filters.propertyTypes && wl.filters.propertyTypes.length > 0 && (
                          <div><span className="font-medium">Parcel Type:</span> {wl.filters.propertyTypes.join(', ')}</div>
                        )}
                        {(wl.filters.areaMin != null || wl.filters.areaMax != null) && (
                          <div>
                            <span className="font-medium">Site Area:</span> {wl.filters.areaMin != null ? `${wl.filters.areaMin.toLocaleString()} m²` : 'Any'} - {wl.filters.areaMax != null ? `${wl.filters.areaMax.toLocaleString()} m²` : 'Any'}
                          </div>
                        )}
                        {(wl.filters.minPrice || wl.filters.maxPrice) && (
                          <div>
                            <span className="font-medium">Price:</span> R {wl.filters.minPrice?.toLocaleString() || '0'} - {wl.filters.maxPrice ? `R ${wl.filters.maxPrice.toLocaleString()}` : 'Any'}
                          </div>
                        )}
                        {wl.filters.bbox && wl.filters.bbox.length === 4 && (
                          <div className="font-mono">
                            <span className="font-sans font-medium">Area Bounds:</span>{' '}
                            {wl.filters.bbox.map((v) => v.toFixed(4)).join(', ')}
                          </div>
                        )}
                        {wl.filters.externalRegisters && wl.filters.externalRegisters.length > 0 && (
                          <div>
                            <span className="font-medium">Registers:</span>{' '}
                            {wl.filters.externalRegisters.map((r) => REGISTER_LABELS[r] || r).join(', ')}
                          </div>
                        )}
                        <div><span className="font-medium">Alerts:</span> {wl.alertsEnabled ? 'Enabled' : 'Disabled'}</div>
                        {wl.delivery && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {wl.delivery.emailDigest && wl.delivery.emailDigest !== 'none' && (
                              <span className="inline-flex items-center gap-1 rounded border border-border-default bg-muted px-1.5 py-0.5 text-xs text-fg-secondary">
                                <Mail className="h-3 w-3" aria-hidden="true" />
                                {wl.delivery.emailDigest === 'immediate' ? 'Immediate email' : 'Daily email'}
                              </span>
                            )}
                            {wl.delivery.webhookEnabled && wl.delivery.webhookUrl && (
                              <span className="inline-flex items-center gap-1 rounded border border-border-default bg-muted px-1.5 py-0.5 text-xs text-fg-secondary">
                                <Webhook className="h-3 w-3" aria-hidden="true" />
                                Webhook
                              </span>
                            )}
                          </div>
                        )}
                        {(() => {
                          const aoi = wl.spatialAoi ?? wl.filters.spatialAoi;
                          if (!aoi) return null;
                          return (
                            <div>
                              <span className="font-medium">Spatial AOI:</span>{' '}
                              {aoi.type === 'radius'
                                ? `${aoi.radiusMeters}m radius`
                                : `Polygon (${aoi.rings[0]?.length ?? 0} vertices)`}
                            </div>
                          );
                        })()}
                        {(wl.monitoredRegisters?.length || wl.filters.monitoredRegisters?.length) ? (
                          <div>
                            <span className="font-medium">Registers:</span>{' '}
                            {(wl.monitoredRegisters ?? wl.filters.monitoredRegisters ?? [])
                              .map((r) => getRegisterLabel(r))
                              .join(', ')}
                          </div>
                        ) : null}
                        {(wl.monitoringCadence ?? wl.filters.monitoringCadence) && (
                          <div>
                            <span className="font-medium">Schedule:</span>{' '}
                            {MONITORING_CADENCE_LABELS[(wl.monitoringCadence ?? wl.filters.monitoringCadence)!]}
                          </div>
                        )}
                     </div>
                     <div className="pt-2 border-t border-border-subtle/70 flex flex-col sm:flex-row gap-2">
                       <Button
                         type="button"
                         variant="outline"
                         size="sm"
                         onClick={() => void handleCheckNow(wl)}
                         disabled={checkingWatchlistId === wl.id}
                         aria-label={`Check ${wl.name} now`}
                         className="flex-1 gap-1.5 text-xs"
                       >
                         {checkingWatchlistId === wl.id ? (
                           <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Checking...</>
                         ) : (
                           <><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Check Now</>
                         )}
                       </Button>
                       <Button
                         type="button"
                         variant="outline"
                         size="sm"
                         onClick={() => handleViewOnMap(wl)}
                         aria-label={`View ${wl.name} on map`}
                         className="flex-1 gap-1.5 text-xs"
                       >
                         <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> View on Map
                       </Button>
                     </div>
                   </div>
                 ))}
               </div>
             )}
          </div>

          <div className="space-y-6 md:col-span-2">
             <h2 className="text-lg font-semibold text-fg-primary border-b border-border-subtle pb-2">Recent Match Alerts</h2>
             {matchLogs.length === 0 ? (
               <div className="text-center py-12 bg-elevated border border-border-subtle rounded-lg">
                 <Search className="h-8 w-8 text-fg-secondary mx-auto mb-2" />
                 <p className="text-sm text-fg-secondary">No alerts yet. We'll notify you when new properties match your watchlists.</p>
               </div>
             ) : (
               <div className="space-y-3">
                 {matchLogs.map(log => {
                   const matchedWatchlist = watchlists.find(w => w.id === log.watchlistId);
                   const itemIds = alertIds.forItem(log.id);
                   const viewMapAction = itemIds.action('view-map');
                   const eventOption = getEventOption(log.eventType);
                   return (
                     <div key={log.id} className={cn(
                       "p-4 border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors",
                       !log.read ? "bg-state-error-bg border-state-error-border" : "bg-elevated border-border-subtle"
                     )}>
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                             <StatusBadge
                               state={!log.read ? 'destructive' : 'neutral'}
                               size="sm"
                             >
                               {!log.read ? 'Unread' : 'Read'}
                             </StatusBadge>
                             {log.eventType && (
                               <StatusBadge
                                 state={eventOption.badgeState}
                                 size="sm"
                               >
                                 {eventOption.label}
                               </StatusBadge>
                             )}
                             <span className="text-xs font-semibold text-fg-secondary uppercase tracking-widest">{matchedWatchlist?.name || 'Unknown Watchlist'}</span>
                             {log.sourceRegister && (
                               <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-700 dark:text-primary-400 border border-primary-500/20">
                                 {getRegisterLabel(log.sourceRegister)}
                               </span>
                             )}
                          </div>
                          <h3 id={itemIds.headingId} className="text-base font-semibold text-fg-primary">ERF {log.erfNumber} in {log.allotmentArea}</h3>
                          {log.changeSummary && (
                            <p className="text-sm text-fg-primary">{log.changeSummary}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-secondary">
                            <span>
                              {log.retrievedAt
                                ? `Retrieved ${new Date(log.retrievedAt).toLocaleString()}`
                                : `Detected ${new Date(log.matchedAt).toLocaleDateString()}`}
                            </span>
                            {log.sourceProvenance && (
                              <span>
                                Source: {log.sourceProvenance.provider} — {log.sourceProvenance.dataset}
                              </span>
                            )}
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleReadAndGo(log.id, log.erfNumber, log.allotmentArea)}
                          className="gap-2 shrink-0"
                          aria-labelledby={viewMapAction.labelledBy}
                          itemContext={`ERF ${log.erfNumber} in ${log.allotmentArea}`}
                        >
                          <MapPin className="h-4 w-4" aria-hidden="true" /> <span id={viewMapAction.labelId}>View Map</span>
                        </Button>
                       </div>
                    );
                 })}
               </div>
             )}
          </div>
        </div>
        </CollectionStateView>
      </div>
    </div>
  );
};
