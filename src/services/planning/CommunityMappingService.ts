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
 *
 * AI AGENT NOTES:
 *   - AI summaries must NEVER alter, overwrite, or delete original raw citizen submissions.
 * ============================================================
 */

import { ParticipatorySubmission, ModerationState } from '@/types/planning';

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
    const newSubmission: ParticipatorySubmission = {
      ...data,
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
