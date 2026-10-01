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
 *   - 2026-09-29: Added word boundary (\b) to phone redaction regex to prevent false-positive masking on numeric IDs and timestamps.
 *   - 2026-09-04 contract-alignment: category allowlist reconciled to the
 *     CivicFeedbackCategory union (8 members); geometry accepts LineString
 *     (legacy Route alias retained).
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

function stripPii(s: string): string {
  return String(s || '')
    // eslint-disable-next-line no-control-regex -- strips C0 control chars from untrusted submission text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b(\+?27|0)\s?[1-9]\d{1}[\s-]?\d{3}[\s-]?\d{4}\b/g, '[redacted-phone]');
}

function validateSubmissionData(data: any): void {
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
  private static submissionsStore: ParticipatorySubmission[] = [
    {
      id: 'sub-retreat-crossing-01',
      tenantId: 'capewise-default',
      category: 'dangerous_pedestrian_crossing',
      title: 'Dangerous Pedestrian Crossing near Retreat Station',
      description: 'Lack of signalized pedestrian crossing on Retreat Road causes severe hazards during morning school hours.',
      geometryType: 'Point',
      coordinates: [18.4730, -34.0560],
      moderationState: 'published',
      upvotes: 38,
      anonymisedAuthorTag: 'Resident #104',
      createdAt: '2024-08-12T08:30:00Z'
    },
    {
      id: 'sub-cafda-park-02',
      tenantId: 'capewise-default',
      category: 'desired_park_recreation',
      title: 'Upgrade Cafda Village Play Park with Lighting',
      description: 'Request for high-mast solar lighting and green playground equipment to make park usable after sunset.',
      geometryType: 'Point',
      coordinates: [18.4715, -34.0600],
      moderationState: 'published',
      upvotes: 52,
      anonymisedAuthorTag: 'Resident #219',
      createdAt: '2024-08-15T14:10:00Z'
    },
    {
      id: 'sub-retreat-drain-03',
      tenantId: 'capewise-default',
      category: 'flooding_drainage_issue',
      title: 'Stormwater Culvert Choke on 5th Avenue',
      description: 'Storm drain gets blocked by sand and garden refuse after moderate rain, causing road flooding.',
      geometryType: 'Point',
      coordinates: [18.4742, -34.0578],
      moderationState: 'actioned_by_council',
      upvotes: 27,
      anonymisedAuthorTag: 'Resident #088',
      createdAt: '2024-08-01T11:45:00Z',
      moderatedAt: '2024-08-05T09:00:00Z'
    }
  ];

  /**
   * Retrieves submissions scoped by tenant and optional project.
   */
  public static async getSubmissions(
    tenantId = 'capewise-default',
    projectId?: string
  ): Promise<ParticipatorySubmission[]> {
    let list = this.submissionsStore.filter(s => s.tenantId === tenantId);
    if (projectId) {
      list = list.filter(s => s.projectId === projectId);
    }
    return list;
  }

  /**
   * Records a new community submission with consent and anonymization.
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
   * Upvotes an existing community suggestion.
   */
  public static upvoteSubmission(id: string): boolean {
    const item = this.submissionsStore.find(s => s.id === id);
    if (!item) return false;
    item.upvotes += 1;
    return true;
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
