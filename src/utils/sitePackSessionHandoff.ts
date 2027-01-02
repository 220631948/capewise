/**
 * ============================================================
 * FILE: src/utils/sitePackSessionHandoff.ts
 * PURPOSE:
 *   Browser sessionStorage handoff helpers for one-off Site Pack and
 *   Feasibility Pack checkout redirects. Bridges checkout context from
 *   /cad-preview or /app/map to /commercial/success, and hands verified
 *   24-hour entitlement tokens back to /cad-preview and CadDxfExportCard
 *   without placing sensitive tokens or buyer emails in URL query params.
 *
 * RESPONSIBILITIES:
 *   - Persist and read short-lived pending checkout context (originPath,
 *     erfNumber, suburb, sg26, zoningCode, coordinateMode, buyerEmail).
 *   - Persist, query, and prune verified 24-hour Site Pack entitlements
 *     keyed by parcel sg26 (with erfNumber + suburb fallback).
 *   - Fail silently when sessionStorage is unavailable (SSR, private mode,
 *     or quota errors).
 *
 * ARCHITECTURE ROLE:
 *   Pure client utility shared by CommercialSnapshotCheckoutModal,
 *   CommercialSuccessPage, CadPreviewPage, and CadDxfExportCard.
 *
 * KEY ELEMENTS:
 *   - saveSitePackCheckoutContext / readSitePackCheckoutContext / clearSitePackCheckoutContext
 *   - saveSitePackEntitlement / findSitePackEntitlementForParcel / removeSitePackEntitlement
 *   - SITE_PACK_CHECKOUT_CONTEXT_KEY / SITE_PACK_ENTITLEMENTS_KEY
 *
 * DEPENDENCIES:
 *   - ./cadPreviewUrl (CadPreviewCoordinateMode, parseCadPreviewCoordinateMode)
 *
 * DATA FLOW:
 *   CommercialSnapshotCheckoutModal -> sessionStorage -> CommercialSuccessPage
 *   CommercialSuccessPage -> sessionStorage -> CadPreviewPage / CadDxfExportCard
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to enable session-backed 3D Massing DXF handoff
 *     across full-page checkout redirects.
 * ============================================================
 */

import {
  parseCadPreviewCoordinateMode,
  type CadPreviewCoordinateMode,
} from './cadPreviewUrl';

export const SITE_PACK_CHECKOUT_CONTEXT_KEY = 'capewise:sitepack:checkout-context:v1';
export const SITE_PACK_ENTITLEMENTS_KEY = 'capewise:sitepack:entitlements:v1';

const CHECKOUT_CONTEXT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const ENTITLEMENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_STORED_ENTITLEMENTS = 10;

export interface SitePackCheckoutContext {
  originPath: string;
  erfNumber: string;
  suburb: string;
  sg26: string | null;
  zoningCode: string | null;
  coordinateMode: CadPreviewCoordinateMode;
  buyerEmail: string;
  savedAt: number;
}

export interface StoredSitePackEntitlement {
  entitlementToken: string;
  sealId: string;
  shortCode: string | null;
  sg26: string | null;
  erfNumber: string | null;
  suburb: string | null;
  buyerEmail: string | null;
  savedAt: number;
  expiresAt: number;
}

export interface ParcelMatchQuery {
  sg26?: string | null;
  erfNumber?: string | null;
  suburb?: string | null;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis) {
      return (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeSg26(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export function saveSitePackCheckoutContext(
  input: Omit<SitePackCheckoutContext, 'savedAt'> & { savedAt?: number }
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const record: SitePackCheckoutContext = {
      originPath: (input.originPath || '/').trim() || '/',
      erfNumber: (input.erfNumber || '').trim(),
      suburb: (input.suburb || '').trim(),
      sg26: input.sg26 ? input.sg26.trim().toUpperCase() : null,
      zoningCode: input.zoningCode ? input.zoningCode.trim().toUpperCase() : null,
      coordinateMode: parseCadPreviewCoordinateMode(input.coordinateMode) ?? 'local_metric',
      buyerEmail: (input.buyerEmail || '').trim(),
      savedAt: typeof input.savedAt === 'number' ? input.savedAt : Date.now(),
    };
    storage.setItem(SITE_PACK_CHECKOUT_CONTEXT_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or security errors in restricted browsing modes.
  }
}

export function readSitePackCheckoutContext(nowMs: number = Date.now()): SitePackCheckoutContext | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SITE_PACK_CHECKOUT_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SitePackCheckoutContext> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;
    if (!savedAt || nowMs - savedAt > CHECKOUT_CONTEXT_TTL_MS) {
      storage.removeItem(SITE_PACK_CHECKOUT_CONTEXT_KEY);
      return null;
    }
    return {
      originPath: typeof parsed.originPath === 'string' && parsed.originPath.trim()
        ? parsed.originPath.trim()
        : '/',
      erfNumber: typeof parsed.erfNumber === 'string' ? parsed.erfNumber.trim() : '',
      suburb: typeof parsed.suburb === 'string' ? parsed.suburb.trim() : '',
      sg26: typeof parsed.sg26 === 'string' && parsed.sg26.trim()
        ? parsed.sg26.trim().toUpperCase()
        : null,
      zoningCode: typeof parsed.zoningCode === 'string' && parsed.zoningCode.trim()
        ? parsed.zoningCode.trim().toUpperCase()
        : null,
      coordinateMode: parseCadPreviewCoordinateMode(parsed.coordinateMode) ?? 'local_metric',
      buyerEmail: typeof parsed.buyerEmail === 'string' ? parsed.buyerEmail.trim() : '',
      savedAt,
    };
  } catch {
    return null;
  }
}

export function clearSitePackCheckoutContext(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(SITE_PACK_CHECKOUT_CONTEXT_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function readAllStoredEntitlements(nowMs: number = Date.now()): StoredSitePackEntitlement[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(SITE_PACK_ENTITLEMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter((entry): entry is StoredSitePackEntitlement => {
      if (!entry || typeof entry !== 'object') return false;
      const e = entry as Partial<StoredSitePackEntitlement>;
      return (
        typeof e.entitlementToken === 'string' &&
        e.entitlementToken.trim().length > 0 &&
        typeof e.expiresAt === 'number' &&
        e.expiresAt > nowMs
      );
    });
    if (valid.length !== parsed.length) {
      storage.setItem(SITE_PACK_ENTITLEMENTS_KEY, JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

function doesEntryMatchParcel(
  entry: StoredSitePackEntitlement,
  query: ParcelMatchQuery
): boolean {
  const querySg26 = normalizeSg26(query.sg26);
  const entrySg26 = normalizeSg26(entry.sg26);
  if (querySg26 && entrySg26) {
    return querySg26 === entrySg26;
  }

  const queryErf = normalizeText(query.erfNumber);
  const entryErf = normalizeText(entry.erfNumber);
  if (!queryErf || !entryErf || queryErf !== entryErf) {
    return false;
  }

  const querySuburb = normalizeText(query.suburb);
  const entrySuburb = normalizeText(entry.suburb);
  if (querySuburb && entrySuburb) {
    return querySuburb === entrySuburb;
  }
  return true;
}

export function saveSitePackEntitlement(
  input: {
    entitlementToken: string;
    sealId?: string | null;
    shortCode?: string | null;
    sg26?: string | null;
    erfNumber?: string | null;
    suburb?: string | null;
    buyerEmail?: string | null;
    savedAt?: number;
    expiresAt?: number;
  }
): void {
  const storage = getStorage();
  if (!storage) return;
  const token = input.entitlementToken.trim();
  if (!token) return;

  try {
    const now = typeof input.savedAt === 'number' ? input.savedAt : Date.now();
    const record: StoredSitePackEntitlement = {
      entitlementToken: token,
      sealId: input.sealId ? input.sealId.trim() : '',
      shortCode: input.shortCode ? input.shortCode.trim() : null,
      sg26: input.sg26 ? input.sg26.trim().toUpperCase() : null,
      erfNumber: input.erfNumber ? input.erfNumber.trim() : null,
      suburb: input.suburb ? input.suburb.trim() : null,
      buyerEmail: input.buyerEmail ? input.buyerEmail.trim() : null,
      savedAt: now,
      expiresAt:
        typeof input.expiresAt === 'number' ? input.expiresAt : now + ENTITLEMENT_TTL_MS,
    };

    const existing = readAllStoredEntitlements(now).filter((entry) => {
      if (entry.entitlementToken === record.entitlementToken) return false;
      if (record.sg26 && entry.sg26 && normalizeSg26(entry.sg26) === normalizeSg26(record.sg26)) {
        return false;
      }
      return true;
    });

    const next = [record, ...existing].slice(0, MAX_STORED_ENTITLEMENTS);
    storage.setItem(SITE_PACK_ENTITLEMENTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}

export function findSitePackEntitlementForParcel(
  query: ParcelMatchQuery,
  nowMs: number = Date.now()
): StoredSitePackEntitlement | null {
  const entries = readAllStoredEntitlements(nowMs);
  if (entries.length === 0) return null;

  const querySg26 = normalizeSg26(query.sg26);
  if (querySg26) {
    const exactSg26Match = entries.find(
      (entry) => normalizeSg26(entry.sg26) === querySg26
    );
    if (exactSg26Match) return exactSg26Match;
  }

  return entries.find((entry) => doesEntryMatchParcel(entry, query)) ?? null;
}

export function removeSitePackEntitlement(
  query: ParcelMatchQuery & { entitlementToken?: string | null }
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const entries = readAllStoredEntitlements();
    const targetToken = query.entitlementToken?.trim();
    const remaining = entries.filter((entry) => {
      if (targetToken && entry.entitlementToken === targetToken) return false;
      if (doesEntryMatchParcel(entry, query)) return false;
      return true;
    });
    storage.setItem(SITE_PACK_ENTITLEMENTS_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore storage errors.
  }
}
