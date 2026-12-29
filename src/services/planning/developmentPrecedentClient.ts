/**
 * ============================================================
 * FILE: src/services/planning/developmentPrecedentClient.ts
 * PURPOSE: Client-side caller for the statutory development-precedent
 *          endpoint. Maps HTTP outcomes onto the evidence-tier contract so
 *          an upstream municipal outage can never render as an empty but
 *          authoritative-looking approval history.
 * RESPONSIBILITIES:
 *   - Build the /api/planning/parcels/:sg26/development-precedent URL from
 *     the parcel identity the cadastral layer already holds.
 *   - Attach the Firebase ID token (guests degrade to Unauthorized).
 *   - Map 200 / 502 / 504 / 401 / 403 / network failure onto distinct
 *     outcomes the drawer section can render without ambiguity.
 *   - Extract the parcel identity (sg26, erf, suburb) from an ErfRecord
 *     using the same fallbacks as the property overview.
 * ARCHITECTURE ROLE:
 *   Thin browser adapter over the Express route; contains no domain logic —
 *   the domain service owns binding, provenance and the no-clearance rule.
 * KEY ELEMENTS:
 *   - extractParcelIdentity()
 *   - buildDevelopmentPrecedentUrl()
 *   - fetchDevelopmentPrecedent()
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/types/developmentPrecedent
 *   - @/lib/firebase (auth, lazy)
 * DATA FLOW:
 *   Input:  parcel identity from the selected cadastral feature.
 *   Output: DevelopmentPrecedentFetchOutcome — never a bare result, so the
 *           UI cannot mistake an error for "no history".
 * CHANGE NOTES:
 *   - 2026-12-01: Initial release, wiring the drawer card to the route.
 * AI AGENT NOTES:
 *   - A 502/504 body still carries the service's UPSTREAM_UNAVAILABLE result;
 *     surface it as 'unavailable', never as NO_RECORD_ON_REGISTER.
 *   - Never retry the municipal-outage statuses automatically; the retry
 *     button is a user decision.
 * ============================================================
 */
import type { ErfRecord } from '@/types/spatial';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';

export interface ParcelPrecedentIdentity {
  sg26: string | null;
  erfNumber: string | null;
  suburb: string | null;
}

export type DevelopmentPrecedentFetchOutcome =
  | { kind: 'ok'; result: DevelopmentPrecedentResult }
  | { kind: 'unavailable'; result: DevelopmentPrecedentResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface DevelopmentPrecedentClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15000;

/** Extract sg26 / erf / suburb from a selected cadastral feature. */
export function extractParcelIdentity(feature: ErfRecord): ParcelPrecedentIdentity {
  const featAny = feature as unknown as Record<string, any>;
  const props = (feature.properties ?? {}) as Record<string, any>;
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

  const sg26 =
    str(featAny.sg26Code) ??
    str(featAny.SG26_CODE) ??
    str(props.sg26Code) ??
    str(props.SG26_CODE) ??
    str(feature.id);
  const erfNumber = str(feature.erfNumber) ?? str(props.erfNumber);
  const suburb = str(feature.suburb) ?? str(props.suburb);
  return { sg26, erfNumber, suburb };
}

/**
 * Build the endpoint URL. Returns null when the cadastral layer did not
 * supply the erf/suburb pair the register join requires — the caller must
 * render an identity-missing state rather than firing a doomed request.
 */
export function buildDevelopmentPrecedentUrl(identity: ParcelPrecedentIdentity): string | null {
  if (!identity.erfNumber || !identity.suburb) return null;
  const sg = identity.sg26 ?? 'unknown';
  const params = new URLSearchParams({
    erfNumber: identity.erfNumber,
    suburb: identity.suburb,
  });
  return `/api/planning/parcels/${encodeURIComponent(sg)}/development-precedent?${params.toString()}`;
}

/**
 * Build the public read-only screener endpoint URL for guests and /building-plans.
 * Returns null when erfNumber or suburb is missing.
 */
export function buildPublicBuildingPlanScreenUrl(
  identity: Pick<ParcelPrecedentIdentity, 'erfNumber' | 'suburb'>,
): string | null {
  const erf = identity.erfNumber?.trim();
  const suburb = identity.suburb?.trim();
  if (!erf || !suburb) return null;
  const params = new URLSearchParams({
    erfNumber: erf,
    suburb,
  });
  return `/api/public/building-plans/screen?${params.toString()}`;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

async function executePrecedentRequest(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<DevelopmentPrecedentFetchOutcome> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { kind: 'offline' };
  }

  let body: any;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', result: body.data as DevelopmentPrecedentResult };
  }
  if ((response.status === 502 || response.status === 504) && body?.data?.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return { kind: 'unavailable', result: body.data as DevelopmentPrecedentResult };
  }
  if (response.status === 401) return { kind: 'unauthorized' };
  if (response.status === 403) return { kind: 'forbidden' };
  if (response.status === 429) {
    return {
      kind: 'error',
      status: 429,
      message: body?.message ?? 'Too many building plan screening requests. Please wait a few minutes and try again.',
    };
  }
  return {
    kind: 'error',
    status: response.status,
    message: body?.message ?? `Development precedent request failed (HTTP ${response.status}).`,
  };
}

/**
 * Query the free, rate-limited public building-plan screener endpoint without
 * requiring authentication.
 */
export async function fetchPublicBuildingPlanScreen(
  identity: Pick<ParcelPrecedentIdentity, 'erfNumber' | 'suburb'>,
  deps: Omit<DevelopmentPrecedentClientDeps, 'getToken'> = {},
): Promise<DevelopmentPrecedentFetchOutcome> {
  const url = buildPublicBuildingPlanScreenUrl(identity);
  if (!url) {
    return { kind: 'error', status: null, message: 'Parcel identity incomplete: erf number and suburb are required.' };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return executePrecedentRequest(url, { Accept: 'application/json' }, fetchImpl, timeoutMs);
}

export async function fetchDevelopmentPrecedent(
  identity: ParcelPrecedentIdentity,
  deps: DevelopmentPrecedentClientDeps = {},
): Promise<DevelopmentPrecedentFetchOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const token = await getToken();
  const url = token
    ? buildDevelopmentPrecedentUrl(identity)
    : buildPublicBuildingPlanScreenUrl(identity);

  if (!url) {
    return { kind: 'error', status: null, message: 'Parcel identity incomplete: erf number and suburb are required.' };
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  return executePrecedentRequest(url, headers, fetchImpl, timeoutMs);
}
