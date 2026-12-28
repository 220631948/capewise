/**
 * ============================================================
 * FILE: src/services/planning/CommunityMappingService.ts
 * PURPOSE:
 *   Mobile-first participatory planning and community mapping
 *   service for civic engagement in the City of Cape Town.
 *   Enables community members and local stakeholders to submit geo-tagged
 *   feedback (points, routes, or polygons) on infrastructure concerns,
 *   dangerous crossings, desired parks, missing sidewalks, and drainage
 *   defects, with automated POPIA anonymization and a moderation lifecycle.
 *
 * RESPONSIBILITIES:
 *   - Accept and store participatory submissions with geometry and categories
 *   - Enforce POPIA privacy by masking complainant identity as anonymised tags
 *   - Manage submission moderation states (pending_review, published, hidden, actioned)
 *   - Support community upvoting and spatial cluster queries for heatmaps
 *   - Provide tenant- and project-scoped feedback aggregation
 *
 * ARCHITECTURE ROLE:
 *   Civic engagement service powering the Participatory Mapping Studio
 *   in /app/planning and community-evidence layers on the interactive map.
 *
 * KEY ELEMENTS:
 *   - getSubmissions(tenantId, projectId)
 *   - createSubmission(submissionData)
 *   - moderateSubmission(submissionId, state)
 *   - upvoteSubmission(submissionId)
 *   - ParticipatorySubmission, CivicFeedbackCategory
 *
 * DEPENDENCIES:
 *   - @/types/planning (ParticipatorySubmission, CivicFeedbackCategory, ModerationState)
 *
 * DATA FLOW:
 *   Input:
 *     Community geo-contributions with category, text, coordinates, and optional photos
 *   Output:
 *     Moderated, anonymised ParticipatorySubmission records displayed on map canvas
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Strict POPIA anonymization: authors labeled 'Resident #XXX'.
 *   - 2026-09-04 BACKEND/SECURITY: input validation (category/geometry/
 *     length/coordinate/attachment caps), PII stripping, per-tenant rate
 *     throttle, new submissions default to pending_review.
 *   - 2026-09-04 contract-alignment: category allowlist reconciled to the
 *     CivicFeedbackCategory union (8 members); geometry accepts LineString
 *     (legacy Route alias retained).
 *   - 2026-12-27 SECURITY: replaced polynomial email regex in stripPii with a
 *     linear-time O(n) scanner to eliminate ReDoS (CodeQL js/polynomial-redos).
 *
 * AI AGENT NOTES:
 *   - AI summaries must NEVER alter, overwrite, or delete original raw citizen submissions.
 * ============================================================
 */

import { ParticipatorySubmission, ModerationState } from '@/types/planning';

const ALLOWED_CATEGORIES = new Set([
  'dangerous_pedestrian_crossing',
  'missing_sidewalk_cycleway',
  'desired_park_recreation',
  'public_lighting_concern',
  'flooding_drainage_issue',
  'illegal_dumping_spot',
  'community_facility_need',
  'informal_public_pathway',
]);
const ALLOWED_GEOMETRY = new Set(['Point', 'LineString', 'Route', 'Polygon']);
const MAX_TITLE_LEN = 140;
const MAX_DESC_LEN = 2000;
const MAX_COORDS = 500;
// Per-tenant+author submission throttle (in-memory; Firestore rules + server limiter back it).
const submitThrottle = new Map<string, number[]>();
const SUBMIT_WINDOW_MS = 60_000;
const SUBMIT_MAX_PER_WINDOW = 5;

function checkSubmitRate(key: string): void {
  const now = Date.now();
  const hits = (submitThrottle.get(key) || []).filter(t => now - t < SUBMIT_WINDOW_MS);
  if (hits.length >= SUBMIT_MAX_PER_WINDOW) {
    throw new Error('Rate limited: too many submissions, try again later.');
  }
  hits.push(now);
  submitThrottle.set(key, hits);
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isEmailLocalChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    isAsciiDigit(code) ||
    code === 46 || // '.'
    code === 95 || // '_'
    code === 37 || // '%'
    code === 43 || // '+'
    code === 45 // '-'
  );
}

function isEmailDomainChar(code: number): boolean {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 46 || code === 45;
}

/**
 * Linear-time O(n) email redaction replacing /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
 * without regex backtracking on untrusted input.
 */
function redactEmails(input: string): string {
  if (!input.includes('@')) return input;

  let out = '';
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < input.length) {
    const at = input.indexOf('@', searchFrom);
    if (at === -1) break;

    let localStart = at;
    while (localStart > cursor && isEmailLocalChar(input.charCodeAt(localStart - 1))) {
      localStart--;
    }

    let domainEnd = at + 1;
    while (domainEnd < input.length && isEmailDomainChar(input.charCodeAt(domainEnd))) {
      domainEnd++;
    }

    let matchEnd = -1;
    if (localStart < at && domainEnd - (at + 1) >= 4) {
      let i = domainEnd - 1;
      while (i > at + 1) {
        if (isAsciiLetter(input.charCodeAt(i))) {
          const lettersEnd = i + 1;
          while (i > at + 1 && isAsciiLetter(input.charCodeAt(i - 1))) {
            i--;
          }
          const lettersStart = i;
          if (
            lettersEnd - lettersStart >= 2 &&
            lettersStart - 1 > at + 1 &&
            input.charCodeAt(lettersStart - 1) === 46
          ) {
            matchEnd = lettersEnd;
            break;
          }
        }
        i--;
      }
    }

    if (matchEnd !== -1) {
      out += input.slice(cursor, localStart) + '[redacted-email]';
      cursor = matchEnd;
      searchFrom = matchEnd;
    } else {
      searchFrom = at + 1;
    }
  }

  return cursor === 0 ? input : out + input.slice(cursor);
}

export function stripPii(s: string): string {
  const withoutControls = String(s || '')
    // eslint-disable-next-line no-control-regex -- strips C0 control chars from untrusted submission text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return redactEmails(withoutControls)
    .replace(/\b(\+?27|0)\s?[1-9]\d{1}[\s-]?\d{3}[\s-]?\d{4}\b/g, '[redacted-phone]');
}

export function validateSubmissionData(data: any): void {
  if (!data || typeof data !== 'object') throw new Error('Invalid submission payload.');
  if (!data.tenantId || typeof data.tenantId !== 'string') throw new Error('tenantId required.');
  if (data.category && !ALLOWED_CATEGORIES.has(String(data.category))) throw new Error('Invalid category.');
  if (data.geometryType && !ALLOWED_GEOMETRY.has(String(data.geometryType))) throw new Error('Invalid geometryType.');
  if (data.title && String(data.title).length > MAX_TITLE_LEN) throw new Error(`title too long (max ${MAX_TITLE_LEN}).`);
  if (data.description && String(data.description).length > MAX_DESC_LEN) throw new Error(`description too long (max ${MAX_DESC_LEN}).`);
  const coords = data.coordinates as any;
  if (coords !== undefined) {
    const flat: number[] = Array.isArray(coords[0]) ? coords.flat(2) : coords;
    if (!Array.isArray(flat) || flat.length > MAX_COORDS * 2 || flat.some(n => typeof n !== 'number' || !Number.isFinite(n))) {
      throw new Error('Invalid coordinates payload.');
    }
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const [lng, lat] = [flat[i], flat[i + 1]];
      if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) throw new Error('Null Island coordinates rejected.');
      if (lng < -180 || lng > 180 || lat < -90 || lat > 90) throw new Error('Coordinates out of EPSG:4326 range.');
    }
  }
  if (data.attachmentUrl !== undefined && data.attachmentUrl !== null) {
    const u = String(data.attachmentUrl);
    if (u.length > 512 || !/^https:\/\//.test(u)) throw new Error('attachmentUrl must be https (max 512 chars).');
  }
}

export class CommunityMappingService {
  // In-memory store used only as offline/test fallback; production persistence
  // routes through authenticated tenant-scoped Firestore endpoints.
  private static submissionsStore: ParticipatorySubmission[] = [];

  /**
   * Retrieves submissions scoped by tenant and optional project from local store.
   */
  public static async getSubmissions(
    tenantId: string,
    projectId?: string
  ): Promise<ParticipatorySubmission[]> {
    if (!tenantId) return [];
    let list = this.submissionsStore.filter(s => s.tenantId === tenantId);
    if (projectId) {
      list = list.filter(s => s.projectId === projectId);
    }
    return list;
  }

  /**
   * Fetches tenant-scoped submissions from the authenticated Express/Firestore API,
   * falling back to the local tenant-scoped store when offline or unauthenticated.
   */
  public static async fetchSubmissions(
    tenantId: string | null | undefined,
    options?: { projectId: string | null; idToken?: string | null }
  ): Promise<ParticipatorySubmission[]> {
    if (options?.idToken && typeof fetch === 'function') {
      try {
        const params = new URLSearchParams();
        if (options.projectId) params.set('projectId', options.projectId);
        const queryStr = params.toString();
        const response = await fetch(
          `/api/planning/participatory/submissions${queryStr ? `?${queryStr}` : ''}`,
          {
            headers: {
              Authorization: `Bearer ${options.idToken}`,
            },
          }
        );
        if (response.ok) {
          const payload = await response.json();
          if (Array.isArray(payload?.submissions)) {
            return payload.submissions as ParticipatorySubmission[];
          }
        }
      } catch {
        // Fall back to local store when offline or backend unavailable
      }
    }
    if (!tenantId) return [];
    return this.getSubmissions(tenantId, options?.projectId);
  }

  /**
   * Records a new community submission with consent and anonymization (local store).
   */
  public static async createSubmission(
    data: Omit<ParticipatorySubmission, 'id' | 'createdAt' | 'upvotes' | 'anonymisedAuthorTag'>
  ): Promise<ParticipatorySubmission> {
    validateSubmissionData(data);
    checkSubmitRate(`${data.tenantId}:${(data as any).projectId || 'default'}`);
    // POPIA: never persist raw author identity; store anonymised tag only.
    const { authorName, authorEmail, authorPhone, ...safe } = data as any;
    void authorName; void authorEmail; void authorPhone;
    const newSubmission: ParticipatorySubmission = {
      ...safe,
      title: stripPii(String(safe.title || '').slice(0, MAX_TITLE_LEN)),
      description: stripPii(String(safe.description || '').slice(0, MAX_DESC_LEN)),
      moderationState: 'pending_review' as ModerationState,
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      upvotes: 1,
      anonymisedAuthorTag: `Resident #${Math.floor(100 + Math.random() * 900)}`
    };

    this.submissionsStore.unshift(newSubmission);
    return newSubmission;
  }

  /**
   * Persists a new POPIA-anonymised Civic Voice submission via the authenticated API,
   * falling back to createSubmission when offline or unauthenticated.
   */
  public static async submitPersisted(
    data: Omit<ParticipatorySubmission, 'id' | 'createdAt' | 'upvotes' | 'anonymisedAuthorTag'>,
    options?: { idToken?: string | null }
  ): Promise<{ submission: ParticipatorySubmission; persisted: boolean }> {
    validateSubmissionData(data);
    if (options?.idToken && typeof fetch === 'function') {
      try {
        const response = await fetch('/api/planning/participatory/submissions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.idToken}`,
          },
          body: JSON.stringify(data),
        });
        if (response.ok) {
          const payload = await response.json();
          if (payload?.submission) {
            return { submission: payload.submission as ParticipatorySubmission, persisted: true };
          }
        }
      } catch {
        // Fall through to local fallback
      }
    }
    const local = await this.createSubmission(data);
    return { submission: local, persisted: false };
  }

  /**
   * Upvotes an existing community suggestion (local store).
   */
  public static upvoteSubmission(id: string): boolean {
    const item = this.submissionsStore.find(s => s.id === id);
    if (!item) return false;
    item.upvotes += 1;
    return true;
  }

  /**
   * Persists an upvote for a tenant-scoped Civic Voice submission via the authenticated API.
   */
  public static async upvotePersisted(
    id: string,
    options?: { idToken?: string | null }
  ): Promise<{ submission: ParticipatorySubmission | null; persisted: boolean }> {
    if (options?.idToken && typeof fetch === 'function') {
      try {
        const response = await fetch(
          `/api/planning/participatory/submissions/${encodeURIComponent(id)}/upvote`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${options.idToken}`,
            },
          }
        );
        if (response.ok) {
          const payload = await response.json();
          return {
            submission: (payload?.submission as ParticipatorySubmission | undefined) ?? null,
            persisted: true,
          };
        }
      } catch {
        // Fall back to local store
      }
    }
    const ok = this.upvoteSubmission(id);
    const local = ok ? this.submissionsStore.find(s => s.id === id) ?? null : null;
    return { submission: local, persisted: false };
  }

  /**
   * Moderation action: update moderation status.
   */
  public static moderateSubmission(id: string, state: ModerationState): boolean {
    const item = this.submissionsStore.find(s => s.id === id);
    if (!item) return false;
    item.moderationState = state;
    item.moderatedAt = new Date().toISOString();
    return true;
  }
}
