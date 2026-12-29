/**
 * ============================================================
 * FILE: src/services/permitwise/ConsentPrerequisiteService.ts
 * PURPOSE:
 *   Domain service for automated evaluation of municipal Consent Use
 *   and Rezoning prerequisites under City of Cape Town Municipal
 *   Planning By-Law (MPBL 2015) and Development Management Scheme (DMS).
 *
 * RESPONSIBILITIES:
 *   - Resolve statutory entitlement pathways (Primary, Additional, Consent, Rezoning, Departure)
 *   - Enforce fail-closed coverage on unsupported zones and unresolvable intents
 *   - Evaluate scale conditions (guest rooms, floor area, children)
 *   - Provide branching breakdown when scale metrics are omitted
 *   - Calculate most onerous primaryVerdict via strict mathematical precedence
 *   - Attach dual statutory citations (Procedural MPBL section + Substantive Scheme item)
 *   - Attach curated submission checklists with verified provenance
 *   - Provide authenticated HTTP route handler with rate-limiting and feature-flag gating
 *
 * ARCHITECTURE ROLE:
 *   Domain core service for PBI-038 (FEAT-PERM-001).
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix
 *   - ./DmsScheduleRepository
 *   - ./consentPrerequisiteChecklist
 *   - ./permitwiseRouteAuth (resolvePermitwiseRouteAuth)
 *   - ./permitwiseRouteHelpers (validatePermitwiseSg26Param, findParcelInStore)
 * ============================================================
 */

import {
  type DmsZoneCategory,
  type RegulatoryStatus,
  type DmsZoneRules,
  type DmsScaleCondition,
  resolveStatutoryUseName,
  DMS_SCHEDULE_VERSION,
} from './dms2015RulesMatrix';
import {
  type DmsScheduleRepository,
  InMemoryDmsScheduleRepository,
} from './DmsScheduleRepository';
import {
  type StatutoryCitation,
  type ChecklistItem,
  type ChecklistProvenance,
  CHECKLIST_PROVENANCE,
  getChecklistForVerdict,
} from './consentPrerequisiteChecklist';
import { resolvePermitwiseRouteAuth } from './permitwiseRouteAuth';
import {
  validatePermitwiseSg26Param,
  findParcelInStore,
} from './permitwiseRouteHelpers';

export type PrerequisiteVerdict =
  | RegulatoryStatus
  | 'DEPARTURE_REQUIRED'
  | 'INSUFFICIENT_EVIDENCE';

export interface PrerequisitePathway {
  verdict: PrerequisiteVerdict;
  basis: 'USE_CLASSIFICATION' | 'USE_SCALE_CEILING';
  applicationType?: StatutoryCitation;
  schemeReference: StatutoryCitation;
  conditions?: string[];
  notes?: string;
}

export interface ConditionalBreakdownItem {
  condition: string;
  verdict: PrerequisiteVerdict;
  notes?: string;
}

export interface ConsentPrerequisiteResult {
  status: 'CLASSIFIED' | 'AMBIGUOUS' | 'INSUFFICIENT_EVIDENCE';
  correlationId: string;
  sg26: string;
  zoning: {
    code: string;
    name: string;
    category: DmsZoneCategory;
  };
  concept: {
    inputQuery?: string;
    resolvedStatutoryUse?: string;
    matchedVia: 'CANONICAL' | 'ALIAS' | 'NONE';
  };
  primaryVerdict: PrerequisiteVerdict | 'AMBIGUOUS';
  pathways: PrerequisitePathway[];
  conditionAssessment?: 'SATISFIED' | 'EXCEEDED' | 'NOT_ASSESSABLE';
  checklist?: ChecklistItem[];
  checklistProvenance?: ChecklistProvenance;
  ambiguity?: {
    reason:
      | 'UNKNOWN_INTENT'
      | 'UNASSESSED_USE'
      | 'UNSUPPORTED_ZONE'
      | 'MULTIPLE_USE_MATCHES'
      | 'CONDITION_ASSESSMENT_REQUIRED';
    details: string;
    candidates?: string[];
    conditionalBreakdown?: ConditionalBreakdownItem[];
  };
  coverage: {
    zoneCovered: boolean;
    matrixZones: number;
    matrixVersion: string;
  };
  statutoryNotice: string;
  evaluatedAt: string;
  code?: string;
}

export interface ChecklistTeaserItem {
  id: string;
  label: string;
  required: boolean;
}

export interface ChecklistPreviewSummary {
  totalCount: number;
  lockedCount: number;
  teaserItems: ChecklistTeaserItem[];
  upgradeMessage: string;
}

export interface RelatedScaleThresholdHint {
  useName: string;
  tier: 'ADDITIONAL_USE' | 'CONSENT_REQUIRED';
  summary: string;
  citation: string;
}

export interface TieredConsentPrerequisiteResponse extends ConsentPrerequisiteResult {
  accessTier: 'GUEST_PREVIEW' | 'AUTHENTICATED';
  isGuestPreview: boolean;
  checklistPreview?: ChecklistPreviewSummary;
  relatedScaleThresholds?: RelatedScaleThresholdHint[];
}

export interface EvaluatePrerequisiteOptions {
  sg26: string;
  zoningCode?: string;
  canonicalUse?: string;
  intentQuery?: string;
  scale?: Record<string, number>;
  correlationId?: string;
  scheduleRepo?: DmsScheduleRepository;
  parcelsStore?: any[];
}

import type { Auth } from 'firebase-admin/auth';

export interface PrerequisiteRouteDeps {
  verifyToken?: (token: string) => Promise<any>;
  adminAuth?: Auth | null;
  parcelsStore?: any[];
  scheduleRepo?: DmsScheduleRepository;
}

const VERDICT_SEVERITY_WEIGHT: Record<PrerequisiteVerdict, number> = {
  REZONING_REQUIRED: 500,
  CONSENT_REQUIRED: 400,
  DEPARTURE_REQUIRED: 300,
  ADDITIONAL_USE: 200,
  PRIMARY_RIGHT: 100,
  INSUFFICIENT_EVIDENCE: 0,
};

export function selectPrimaryVerdict(
  pathways: PrerequisitePathway[]
): PrerequisiteVerdict {
  if (!pathways || pathways.length === 0) {
    return 'INSUFFICIENT_EVIDENCE';
  }
  return pathways.reduce(
    (prev, curr) =>
      VERDICT_SEVERITY_WEIGHT[curr.verdict] > VERDICT_SEVERITY_WEIGHT[prev]
        ? curr.verdict
        : prev,
    pathways[0].verdict
  );
}

function sanitizeCopy(text: string): string {
  // Replace internal governance character § with s or Section to prevent leakages
  return text.replace(/§/g, 's');
}

function formatSchemeReference(
  sectionReference?: string,
  zoneCode?: string,
  tierClause?: string,
  version: string = DMS_SCHEDULE_VERSION,
  retrievedAt: string = new Date().toISOString()
): StatutoryCitation {
  let ref = sectionReference || `Item ${zoneCode || '21'}${tierClause || '(a)'}`;
  if (ref.startsWith('CoCT MPBL ')) {
    ref = `CoCT MPBL Schedule 3 (DMS) ${ref.replace(/^CoCT MPBL /, '')}`;
  } else if (!ref.startsWith('CoCT MPBL Schedule 3')) {
    ref = `CoCT MPBL Schedule 3 (DMS) ${ref}`;
  }
  const sanitized = sanitizeCopy(ref);
  return {
    citation: sanitized,
    sourceRef: sanitized,
    statutoryVersion: version,
    retrievedAt,
  };
}

const MAX_SCALE_QUERY_LENGTH = 500;

/**
 * Extracts numeric scale metrics from natural language intent search queries.
 */
export function extractScaleFromQuery(query?: string): Record<string, number> | undefined {
  if (!query || typeof query !== 'string') return undefined;
  const q = query.trim().slice(0, MAX_SCALE_QUERY_LENGTH).toLowerCase();
  const scale: Record<string, number> = {};

  // 1. Guest rooms / rooms / bedrooms
  const roomMatch = q.match(
    /\b(\d{1,6})\s{0,4}(?:guest\s{0,4}rooms?|rooms?|guest\s{0,4}bedrooms?|bedrooms?)\b/i
  );
  if (roomMatch) {
    const val = parseInt(roomMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) {
      scale.guest_rooms = val;
    }
  }

  // 2. Floor area (sqm, m2, m², square meters)
  const areaMatch = q.match(
    /\b(\d{1,7}(?:\.\d{1,4})?)\s{0,4}(?:m²|sqm\b|sq\s{0,4}m\b|m2\b|square\s{0,4}meters?\b|square\s{0,4}metres?\b)/i
  );
  if (areaMatch) {
    const val = parseFloat(areaMatch[1]);
    if (Number.isFinite(val) && val >= 0) {
      scale.floor_area_sqm = val;
    }
  }

  // 3. Children / kids
  const childMatch = q.match(/\b(\d{1,6})\s{0,4}(?:children|child|kids?)\b/i);
  if (childMatch) {
    const val = parseInt(childMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) {
      scale.children = val;
    }
  }

  // 4. Occupants / paying guests
  const occMatch = q.match(
    /\b(\d{1,6})\s{0,4}(?:occupants?|paying\s{0,4}guests?|guests?|persons?|people)\b/i
  );
  if (occMatch && !roomMatch) {
    const val = parseInt(occMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) {
      scale.occupants = val;
    }
  }

  return Object.keys(scale).length > 0 ? scale : undefined;
}

export class ConsentPrerequisiteService {
  private readonly defaultRepo: DmsScheduleRepository;

  constructor(repo?: DmsScheduleRepository) {
    this.defaultRepo = repo ?? new InMemoryDmsScheduleRepository();
  }

  evaluatePrerequisites(
    options: EvaluatePrerequisiteOptions
  ): ConsentPrerequisiteResult {
    const repo = options.scheduleRepo ?? this.defaultRepo;
    const evaluatedAt = new Date().toISOString();
    const correlationId =
      options.correlationId ||
      `prereq_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

    // 1. Resolve Zoning Code
    let rawZone = options.zoningCode;
    if (!rawZone) {
      const match = findParcelInStore(options.parcelsStore, options.sg26, 'caseInsensitiveCore');
      if (match) {
        rawZone = match.zoning || match.zoningCode;
      }
    }

    const zoneRules: DmsZoneRules | null = rawZone ? repo.getZone(rawZone) : null;

    // Fail closed if zone is unsupported or outside the 12 covered zones
    if (!zoneRules) {
      return {
        status: 'INSUFFICIENT_EVIDENCE',
        correlationId,
        sg26: options.sg26,
        zoning: {
          code: rawZone || 'UNKNOWN',
          name: rawZone ? `Zoning Zone (${rawZone})` : 'Unspecified Zone',
          category: 'OTHER',
        },
        concept: {
          inputQuery: options.intentQuery,
          resolvedStatutoryUse: options.canonicalUse,
          matchedVia: 'NONE',
        },
        primaryVerdict: 'INSUFFICIENT_EVIDENCE',
        pathways: [],
        coverage: {
          zoneCovered: false,
          matrixZones: repo.zoneCodes.length,
          matrixVersion: repo.version,
        },
        ambiguity: {
          reason: 'UNSUPPORTED_ZONE',
          details: `Base zone "${rawZone || 'UNKNOWN'}" is not supported within the 12 verified DMS 2015 schedule zones.`,
        },
        code: 'UNSUPPORTED_ZONE',
        statutoryNotice:
          'Indicative statutory intelligence based on CoCT DMS 2015 as amended. Does not constitute a formal municipal zoning certificate, planning authorization, or legal advice.',
        evaluatedAt,
      };
    }

    // 2. Resolve Concept / Statutory Use Name
    let resolvedStatutoryUse: string | null = null;
    let matchedVia: 'CANONICAL' | 'ALIAS' | 'NONE' = 'NONE';

    if (options.canonicalUse && typeof options.canonicalUse === 'string' && options.canonicalUse.trim()) {
      const cleanCanonical = options.canonicalUse.trim();
      resolvedStatutoryUse = resolveStatutoryUseName(cleanCanonical) || cleanCanonical;
      matchedVia = 'CANONICAL';
    } else if (options.intentQuery && typeof options.intentQuery === 'string' && options.intentQuery.trim()) {
      resolvedStatutoryUse = resolveStatutoryUseName(options.intentQuery);
      if (resolvedStatutoryUse) {
        matchedVia = 'ALIAS';
      }
    }

    if (!resolvedStatutoryUse) {
      return {
        status: 'INSUFFICIENT_EVIDENCE',
        correlationId,
        sg26: options.sg26,
        zoning: {
          code: zoneRules.code,
          name: zoneRules.name,
          category: zoneRules.category,
        },
        concept: {
          inputQuery: options.intentQuery,
          matchedVia: 'NONE',
        },
        primaryVerdict: 'INSUFFICIENT_EVIDENCE',
        pathways: [],
        coverage: {
          zoneCovered: true,
          matrixZones: repo.zoneCodes.length,
          matrixVersion: repo.version,
        },
        ambiguity: {
          reason: 'UNKNOWN_INTENT',
          details: `Proposed land use "${options.intentQuery || ''}" cannot be resolved to any statutory DMS 2015 land use classification.`,
        },
        code: 'UNASSESSED_USE',
        statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
        evaluatedAt,
      };
    }

    // Merge explicit scale with natural language scale parsed from intentQuery
    const extractedScale = extractScaleFromQuery(options.intentQuery);
    const effectiveScale: Record<string, number> | undefined =
      options.scale || extractedScale
        ? { ...(extractedScale || {}), ...(options.scale || {}) }
        : undefined;

    // 3. Match Entitlement Tier
    const targetUseLower = resolvedStatutoryUse.toLowerCase();
    const primaryEntry = zoneRules.primaryUses.find(
      (u) => u.useName.toLowerCase() === targetUseLower
    );
    const additionalEntry = zoneRules.additionalUses.find(
      (u) => u.useName.toLowerCase() === targetUseLower
    );
    const consentEntry = zoneRules.consentUses.find(
      (u) => u.useName.toLowerCase() === targetUseLower
    );

    // Primary Permitted Right (As-of-Right)
    if (primaryEntry) {
      const pathway: PrerequisitePathway = {
        verdict: 'PRIMARY_RIGHT',
        basis: 'USE_CLASSIFICATION',
        schemeReference: formatSchemeReference(
          primaryEntry.sectionReference,
          zoneRules.code,
          '(a)',
          repo.version,
          evaluatedAt
        ),
        notes: primaryEntry.description ? sanitizeCopy(primaryEntry.description) : undefined,
      };

      return {
        status: 'CLASSIFIED',
        correlationId,
        sg26: options.sg26,
        zoning: {
          code: zoneRules.code,
          name: zoneRules.name,
          category: zoneRules.category,
        },
        concept: {
          inputQuery: options.intentQuery,
          resolvedStatutoryUse: primaryEntry.useName,
          matchedVia,
        },
        primaryVerdict: 'PRIMARY_RIGHT',
        pathways: [pathway],
        coverage: {
          zoneCovered: true,
          matrixZones: repo.zoneCodes.length,
          matrixVersion: repo.version,
        },
        statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
        evaluatedAt,
      };
    }

    // Additional Statutory Use Right
    if (additionalEntry) {
      const additionalPathway: PrerequisitePathway = {
        verdict: 'ADDITIONAL_USE',
        basis: 'USE_CLASSIFICATION',
        schemeReference: formatSchemeReference(
          additionalEntry.sectionReference,
          zoneRules.code,
          '(b)',
          repo.version,
          evaluatedAt
        ),
        conditions: additionalEntry.conditions?.map(sanitizeCopy) || [],
        notes: additionalEntry.description ? sanitizeCopy(additionalEntry.description) : undefined,
      };

      // Scale conditions evaluation on additional uses (e.g. second dwelling, B&B, home child care)
      if (additionalEntry.scaleConditions && additionalEntry.scaleConditions.length > 0) {
        let hasExceededCondition = false;
        let hasSatisfiedCondition = false;
        const exceededNotes: string[] = [];

        for (const cond of additionalEntry.scaleConditions) {
          const val = effectiveScale?.[cond.metric];
          if (val !== undefined && cond.max !== undefined) {
            if (val > cond.max) {
              hasExceededCondition = true;
              exceededNotes.push(
                `${cond.metric.replace(/_/g, ' ')} (${val}) exceeds statutory maximum of ${cond.max}`
              );
            } else {
              hasSatisfiedCondition = true;
            }
          }
        }

        if (hasExceededCondition) {
          const departurePathway: PrerequisitePathway = {
            verdict: 'DEPARTURE_REQUIRED',
            basis: 'USE_SCALE_CEILING',
            applicationType: {
              citation: 'Section 42(b) Permanent Departure Application',
              sourceRef: 'City of Cape Town MPBL s42(b)',
              statutoryVersion: repo.version,
              retrievedAt: evaluatedAt,
            },
            schemeReference: formatSchemeReference(
              additionalEntry.sectionReference,
              zoneRules.code,
              '(b)',
              repo.version,
              evaluatedAt
            ),
            notes: `Scale parameter exceeds statutory ceiling for this use category (${exceededNotes.join('; ')}). Requires regulation departure under MPBL s42(b). Numeric variance calculations deferred to PBI-027.`,
          };

          const combinedPathways = [additionalPathway, departurePathway];
          const primaryVerdict = selectPrimaryVerdict(combinedPathways);

          return {
            status: 'CLASSIFIED',
            correlationId,
            sg26: options.sg26,
            zoning: {
              code: zoneRules.code,
              name: zoneRules.name,
              category: zoneRules.category,
            },
            concept: {
              inputQuery: options.intentQuery,
              resolvedStatutoryUse: additionalEntry.useName,
              matchedVia,
            },
            primaryVerdict,
            conditionAssessment: 'EXCEEDED',
            pathways: combinedPathways,
            checklist: getChecklistForVerdict(primaryVerdict),
            checklistProvenance: CHECKLIST_PROVENANCE,
            coverage: {
              zoneCovered: true,
              matrixZones: repo.zoneCodes.length,
              matrixVersion: repo.version,
            },
            statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
            evaluatedAt,
          };
        }

        if (hasSatisfiedCondition) {
          return {
            status: 'CLASSIFIED',
            correlationId,
            sg26: options.sg26,
            zoning: {
              code: zoneRules.code,
              name: zoneRules.name,
              category: zoneRules.category,
            },
            concept: {
              inputQuery: options.intentQuery,
              resolvedStatutoryUse: additionalEntry.useName,
              matchedVia,
            },
            primaryVerdict: 'ADDITIONAL_USE',
            conditionAssessment: 'SATISFIED',
            pathways: [additionalPathway],
            coverage: {
              zoneCovered: true,
              matrixZones: repo.zoneCodes.length,
              matrixVersion: repo.version,
            },
            statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
            evaluatedAt,
          };
        }
      }

      return {
        status: 'CLASSIFIED',
        correlationId,
        sg26: options.sg26,
        zoning: {
          code: zoneRules.code,
          name: zoneRules.name,
          category: zoneRules.category,
        },
        concept: {
          inputQuery: options.intentQuery,
          resolvedStatutoryUse: additionalEntry.useName,
          matchedVia,
        },
        primaryVerdict: 'ADDITIONAL_USE',
        pathways: [additionalPathway],
        coverage: {
          zoneCovered: true,
          matrixZones: repo.zoneCodes.length,
          matrixVersion: repo.version,
        },
        statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
        evaluatedAt,
      };
    }

    // Consent Use Right
    if (consentEntry) {
      const consentPathway: PrerequisitePathway = {
        verdict: 'CONSENT_REQUIRED',
        basis: 'USE_CLASSIFICATION',
        applicationType: {
          citation: 'Section 42(i) Consent Use Application',
          sourceRef: 'City of Cape Town MPBL s42(i)',
          statutoryVersion: repo.version,
          retrievedAt: evaluatedAt,
        },
        schemeReference: formatSchemeReference(
          consentEntry.sectionReference,
          zoneRules.code,
          '(c)',
          repo.version,
          evaluatedAt
        ),
        conditions: consentEntry.conditions?.map(sanitizeCopy) || [],
        notes: consentEntry.description ? sanitizeCopy(consentEntry.description) : undefined,
      };

      // Check for scale conditions
      if (consentEntry.scaleConditions && consentEntry.scaleConditions.length > 0) {
        let hasExceededCondition = false;
        let hasSatisfiedCondition = false;
        let hasMissingCondition = false;
        const exceededNotes: string[] = [];
        const missingConditions: DmsScaleCondition[] = [];

        for (const cond of consentEntry.scaleConditions) {
          const suppliedScale = effectiveScale?.[cond.metric];
          if (suppliedScale === undefined || suppliedScale === null) {
            hasMissingCondition = true;
            missingConditions.push(cond);
          } else if (cond.max !== undefined && suppliedScale > cond.max) {
            hasExceededCondition = true;
            exceededNotes.push(
              `${cond.metric.replace(/_/g, ' ')} (${suppliedScale}) exceeds ceiling of ${cond.max}`
            );
          } else {
            hasSatisfiedCondition = true;
          }
        }

        // Case C: Any condition exceeded -> Exceeded, adds Departure pathway
        if (hasExceededCondition) {
          const departurePathway: PrerequisitePathway = {
            verdict: 'DEPARTURE_REQUIRED',
            basis: 'USE_SCALE_CEILING',
            applicationType: {
              citation: 'Section 42(b) Permanent Departure Application',
              sourceRef: 'City of Cape Town MPBL s42(b)',
              statutoryVersion: repo.version,
              retrievedAt: evaluatedAt,
            },
            schemeReference: formatSchemeReference(
              consentEntry.sectionReference,
              zoneRules.code,
              '(c)',
              repo.version,
              evaluatedAt
            ),
            notes: `Scale parameter exceeds statutory ceiling for this use category (${exceededNotes.join('; ')}). Requires regulation departure under MPBL s42(b). Numeric variance calculations deferred to PBI-027.`,
          };

          const combinedPathways = [consentPathway, departurePathway];
          const primaryVerdict = selectPrimaryVerdict(combinedPathways);

          return {
            status: 'CLASSIFIED',
            correlationId,
            sg26: options.sg26,
            zoning: {
              code: zoneRules.code,
              name: zoneRules.name,
              category: zoneRules.category,
            },
            concept: {
              inputQuery: options.intentQuery,
              resolvedStatutoryUse: consentEntry.useName,
              matchedVia,
            },
            primaryVerdict,
            conditionAssessment: 'EXCEEDED',
            pathways: combinedPathways,
            checklist: getChecklistForVerdict(primaryVerdict),
            checklistProvenance: CHECKLIST_PROVENANCE,
            coverage: {
              zoneCovered: true,
              matrixZones: repo.zoneCodes.length,
              matrixVersion: repo.version,
            },
            statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
            evaluatedAt,
          };
        }

        // Case A: Scale omitted -> Branching Verdict with Ambiguity
        if (hasMissingCondition && !hasSatisfiedCondition) {
          const cond = missingConditions[0];
          const maxVal = cond.max ?? 6;
          const metricLabel = cond.metric.replace(/_/g, ' ');

          return {
            status: 'AMBIGUOUS',
            correlationId,
            sg26: options.sg26,
            zoning: {
              code: zoneRules.code,
              name: zoneRules.name,
              category: zoneRules.category,
            },
            concept: {
              inputQuery: options.intentQuery,
              resolvedStatutoryUse: consentEntry.useName,
              matchedVia,
            },
            primaryVerdict: 'AMBIGUOUS',
            pathways: [consentPathway],
            conditionAssessment: 'NOT_ASSESSABLE',
            ambiguity: {
              reason: 'CONDITION_ASSESSMENT_REQUIRED',
              details: `When ${metricLabel} is omitted for ${consentEntry.useName}, base scale evaluation is Consent Use (1-${maxVal} ${metricLabel}), but >${maxVal} requires Rezoning or Departure.`,
              conditionalBreakdown: [
                {
                  condition: `1-${maxVal} ${metricLabel}`,
                  verdict: 'CONSENT_REQUIRED',
                  notes: `Consent Use under ${consentEntry.sectionReference || 'Item 21(c)'}`,
                },
                {
                  condition: `>${maxVal} ${metricLabel}`,
                  verdict: 'REZONING_REQUIRED',
                  notes: 'Rezoning under MPBL s42(a) or Departure under s42(b)',
                },
              ],
            },
            coverage: {
              zoneCovered: true,
              matrixZones: repo.zoneCodes.length,
              matrixVersion: repo.version,
            },
            statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
            evaluatedAt,
          };
        }

        // Case B: Scale within limit -> Satisfied
        if (hasSatisfiedCondition) {
          return {
            status: 'CLASSIFIED',
            correlationId,
            sg26: options.sg26,
            zoning: {
              code: zoneRules.code,
              name: zoneRules.name,
              category: zoneRules.category,
            },
            concept: {
              inputQuery: options.intentQuery,
              resolvedStatutoryUse: consentEntry.useName,
              matchedVia,
            },
            primaryVerdict: 'CONSENT_REQUIRED',
            conditionAssessment: 'SATISFIED',
            pathways: [consentPathway],
            checklist: getChecklistForVerdict('CONSENT_REQUIRED'),
            checklistProvenance: CHECKLIST_PROVENANCE,
            coverage: {
              zoneCovered: true,
              matrixZones: repo.zoneCodes.length,
              matrixVersion: repo.version,
            },
            statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
            evaluatedAt,
          };
        }
      }

      // No scale conditions defined on consent entry
      return {
        status: 'CLASSIFIED',
        correlationId,
        sg26: options.sg26,
        zoning: {
          code: zoneRules.code,
          name: zoneRules.name,
          category: zoneRules.category,
        },
        concept: {
          inputQuery: options.intentQuery,
          resolvedStatutoryUse: consentEntry.useName,
          matchedVia,
        },
        primaryVerdict: 'CONSENT_REQUIRED',
        pathways: [consentPathway],
        checklist: getChecklistForVerdict('CONSENT_REQUIRED'),
        checklistProvenance: CHECKLIST_PROVENANCE,
        coverage: {
          zoneCovered: true,
          matrixZones: repo.zoneCodes.length,
          matrixVersion: repo.version,
        },
        statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
        evaluatedAt,
      };
    }

    // 4. Prohibited / Rezoning Required
    const rezoningPathway: PrerequisitePathway = {
      verdict: 'REZONING_REQUIRED',
      basis: 'USE_CLASSIFICATION',
      applicationType: {
        citation: 'Section 42(a) Rezoning Application',
        sourceRef: 'City of Cape Town MPBL s42(a)',
        statutoryVersion: repo.version,
        retrievedAt: evaluatedAt,
      },
      schemeReference: {
        citation: `CoCT MPBL Schedule 3 (DMS) General Prohibition under ${zoneRules.code}`,
        sourceRef: `CoCT MPBL Schedule 3 (DMS) Item ${zoneRules.code}`,
        statutoryVersion: repo.version,
        retrievedAt: evaluatedAt,
      },
      notes: `Prohibited as of right or consent under ${zoneRules.code} (${zoneRules.name}). Requires formal rezoning application under CoCT MPBL s42(a).`,
    };

    return {
      status: 'CLASSIFIED',
      correlationId,
      sg26: options.sg26,
      zoning: {
        code: zoneRules.code,
        name: zoneRules.name,
        category: zoneRules.category,
      },
      concept: {
        inputQuery: options.intentQuery,
        resolvedStatutoryUse,
        matchedVia,
      },
      primaryVerdict: 'REZONING_REQUIRED',
      pathways: [rezoningPathway],
      checklist: getChecklistForVerdict('REZONING_REQUIRED'),
      checklistProvenance: CHECKLIST_PROVENANCE,
      coverage: {
        zoneCovered: true,
        matrixZones: repo.zoneCodes.length,
        matrixVersion: repo.version,
      },
      statutoryNotice: sanitizeCopy(zoneRules.statutoryNotice),
      evaluatedAt,
    };
  }
}

/**
 * HTTP request handler for POST /api/permitwise/parcels/:sg26/prerequisite-eval
 */
export async function handleConsentPrerequisiteRequest(
  req: any,
  res: any,
  deps?: PrerequisiteRouteDeps
): Promise<void> {
  // 1. Feature flag guard
  const flagEnabled = process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED === 'true';
  if (!flagEnabled) {
    res.status(503).json({
      error: 'PermitWise prerequisite engine is disabled',
      code: 'FEATURE_DISABLED',
    });
    return;
  }

  // 2. Authentication check (requireAuth parity)
  const auth = await resolvePermitwiseRouteAuth(req, res, deps, {
    mode: 'required',
    includeSuccessField: false,
    responses: {
      missingToken: { error: 'Authentication required. Missing Bearer token.' },
      unconfiguredProvider: {
        status: 401,
        code: 'UNAUTHENTICATED',
        error: 'Authentication provider unconfigured',
      },
    },
  });
  if (!auth.ok) return;

  // 3. Cadastral SG26 validation
  const sg26Result = validatePermitwiseSg26Param(req, res, {
    includeSuccessField: false,
    error: 'SG26 code must be 26 alphanumeric characters',
  });
  if (!sg26Result.ok) return;

  // 4. Input concept validation
  const body = req.body || {};
  const { canonicalUse, intentQuery, scale, zoning } = body;

  const hasCanonical = typeof canonicalUse === 'string' && canonicalUse.trim().length > 0;
  const hasIntent = typeof intentQuery === 'string' && intentQuery.trim().length > 0;

  if (!hasCanonical && !hasIntent) {
    res.status(400).json({
      error: 'Either canonicalUse or intentQuery must be specified',
      code: 'MISSING_CONCEPT',
    });
    return;
  }

  // 5. Scale validation
  if (scale !== undefined && scale !== null) {
    if (typeof scale !== 'object' || Array.isArray(scale)) {
      res.status(400).json({
        error: 'Scale values must be finite positive numbers',
        code: 'INVALID_SCALE',
      });
      return;
    }
    for (const val of Object.values(scale)) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        res.status(400).json({
          error: 'Scale values must be finite positive numbers',
          code: 'INVALID_SCALE',
        });
        return;
      }
    }
  }

  // 6. Trace ID propagation
  const correlationId =
    req.headers?.['x-trace-id'] ||
    `prereq_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

  const service = new ConsentPrerequisiteService(deps?.scheduleRepo);
  const result = service.evaluatePrerequisites({
    sg26: sg26Result.sg26,
    zoningCode: zoning || req.query?.zoning,
    canonicalUse: hasCanonical ? canonicalUse.trim() : undefined,
    intentQuery: hasIntent ? intentQuery.trim() : undefined,
    scale,
    correlationId: typeof correlationId === 'string' ? correlationId : String(correlationId),
    parcelsStore: deps?.parcelsStore,
    scheduleRepo: deps?.scheduleRepo,
  });

  res.status(200).json(result);
}

const GUEST_PREVIEW_TEASER_LIMIT = 2;

function sanitizeGuestPathwayNotes(notes?: string): string | undefined {
  if (!notes) return undefined;
  return sanitizeCopy(
    notes
      .replace(/\s*Numeric variance calculations deferred to PBI-027\.?/gi, '')
      .trim()
  );
}

function buildRelatedScaleThresholds(
  result: ConsentPrerequisiteResult,
  repo: DmsScheduleRepository
): RelatedScaleThresholdHint[] | undefined {
  if (!result.coverage.zoneCovered) return undefined;
  const zoneRules = repo.getZone(result.zoning.code);
  if (!zoneRules) return undefined;

  const resolvedLower = (result.concept.resolvedStatutoryUse || '').toLowerCase();
  const hints: RelatedScaleThresholdHint[] = [];

  if (resolvedLower === 'place of instruction' || resolvedLower === 'home child care') {
    const homeChildCare = zoneRules.additionalUses.find(
      (u) => u.useName.toLowerCase() === 'home child care'
    );
    const placeOfInstruction = zoneRules.consentUses.find(
      (u) => u.useName.toLowerCase() === 'place of instruction'
    );
    if (homeChildCare) {
      const maxKids = homeChildCare.scaleConditions?.find((c) => c.metric === 'children')?.max;
      hints.push({
        useName: homeChildCare.useName,
        tier: 'ADDITIONAL_USE',
        summary:
          maxKids !== undefined
            ? `Additional Use right on ${zoneRules.code} capped at ${maxKids} children without a Consent Use application.`
            : `Additional Use right on ${zoneRules.code} subject to scale conditions.`,
        citation: sanitizeCopy(homeChildCare.sectionReference || `CoCT MPBL Item ${zoneRules.code}`),
      });
    }
    if (placeOfInstruction) {
      hints.push({
        useName: placeOfInstruction.useName,
        tier: 'CONSENT_REQUIRED',
        summary: `Exceeding the Home child care ceiling (or operating a standalone crèche/preschool) requires a Section 42(i) Consent Use application on ${zoneRules.code}.`,
        citation: sanitizeCopy(placeOfInstruction.sectionReference || `CoCT MPBL Item ${zoneRules.code}`),
      });
    }
  } else if (resolvedLower === 'bed and breakfast establishment' || resolvedLower === 'guest house') {
    const bnb = zoneRules.additionalUses.find(
      (u) => u.useName.toLowerCase() === 'bed and breakfast establishment'
    );
    const guestHouse = zoneRules.consentUses.find(
      (u) => u.useName.toLowerCase() === 'guest house'
    );
    if (bnb) {
      hints.push({
        useName: bnb.useName,
        tier: 'ADDITIONAL_USE',
        summary: `Additional Use right on ${zoneRules.code} capped at 3 guest bedrooms (max 6 paying guests).`,
        citation: sanitizeCopy(bnb.sectionReference || `CoCT MPBL Item ${zoneRules.code}`),
      });
    }
    if (guestHouse) {
      hints.push({
        useName: guestHouse.useName,
        tier: 'CONSENT_REQUIRED',
        summary: `4 to 6 guest rooms require a Section 42(i) Consent Use application on ${zoneRules.code}; over 6 rooms triggers a departure or rezoning.`,
        citation: sanitizeCopy(guestHouse.sectionReference || `CoCT MPBL Item ${zoneRules.code}`),
      });
    }
  }

  return hints.length > 0 ? hints : undefined;
}

/**
 * Redacts full MPBL submission checklist descriptions, procedural guidance notes,
 * and remaining items for unauthenticated guest preview responses while preserving
 * the deterministic verdict, scale assessment, headline pathway citations, and
 * 2 teaser checklist titles.
 */
export function filterPrerequisiteResultForGuestView(
  result: ConsentPrerequisiteResult,
  scheduleRepo?: DmsScheduleRepository
): TieredConsentPrerequisiteResponse {
  const repo = scheduleRepo ?? new InMemoryDmsScheduleRepository();
  const fullChecklist = Array.isArray(result.checklist) ? result.checklist : [];
  const teaserItems: ChecklistTeaserItem[] = fullChecklist
    .slice(0, GUEST_PREVIEW_TEASER_LIMIT)
    .map((item) => ({
      id: item.id,
      label: item.label,
      required: item.required,
    }));

  const checklistPreview: ChecklistPreviewSummary | undefined =
    fullChecklist.length > 0
      ? {
          totalCount: fullChecklist.length,
          lockedCount: Math.max(0, fullChecklist.length - teaserItems.length),
          teaserItems,
          upgradeMessage:
            'Unlock the complete MPBL 2015 submission checklist, statutory motivations, and feasibility dossier with a R450 Feasibility Dossier or by signing in.',
        }
      : undefined;

  const redactedPathways: PrerequisitePathway[] = result.pathways.map((pathway) => ({
    verdict: pathway.verdict,
    basis: pathway.basis,
    ...(pathway.applicationType ? { applicationType: pathway.applicationType } : {}),
    schemeReference: pathway.schemeReference,
    ...(pathway.conditions ? { conditions: pathway.conditions } : {}),
    ...(pathway.notes ? { notes: sanitizeGuestPathwayNotes(pathway.notes) } : {}),
  }));

  const relatedScaleThresholds = buildRelatedScaleThresholds(result, repo);

  const response: TieredConsentPrerequisiteResponse = {
    status: result.status,
    correlationId: result.correlationId,
    sg26: result.sg26,
    zoning: result.zoning,
    concept: result.concept,
    primaryVerdict: result.primaryVerdict,
    pathways: redactedPathways,
    coverage: result.coverage,
    statutoryNotice: result.statutoryNotice,
    evaluatedAt: result.evaluatedAt,
    accessTier: 'GUEST_PREVIEW',
    isGuestPreview: true,
    ...(result.conditionAssessment ? { conditionAssessment: result.conditionAssessment } : {}),
    ...(result.ambiguity ? { ambiguity: result.ambiguity } : {}),
    ...(result.code ? { code: result.code } : {}),
    ...(checklistPreview ? { checklistPreview } : {}),
    ...(relatedScaleThresholds ? { relatedScaleThresholds } : {}),
  };

  return response;
}

/**
 * Tiered public/authenticated HTTP request handler for
 * POST /api/permitwise/parcels/:sg26/prerequisite-preview.
 *
 * - Decoupled from the disabled PERMITWISE_PREREQUISITE_ENGINE_ENABLED default
 *   (enabled unless PERMITWISE_PREREQUISITE_PREVIEW_ENABLED === 'false').
 * - Uses mode: 'optional' auth following PermitFeasibilityService.ts:
 *   * Authenticated callers receive the full ConsentPrerequisiteResult including
 *     complete curated MPBL 2015 checklist items and provenance.
 *   * Unauthenticated callers receive the tiered guest preview with deterministic
 *     verdict, scale assessment, headline citations, and 2 teaser checklist titles.
 * - Fails closed on invalid SG26 codes, missing concepts, invalid scale values,
 *   missing/unsupported zoning codes, and unknown land-use intents.
 */
export async function handleConsentPrerequisitePreviewRequest(
  req: any,
  res: any,
  deps?: PrerequisiteRouteDeps
): Promise<void> {
  if (process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED === 'false') {
    res.status(503).json({
      error: 'PermitWise public prerequisite preview is disabled',
      code: 'FEATURE_DISABLED',
    });
    return;
  }

  // 1. Optional authentication (guest fallback when unauthenticated)
  const auth = await resolvePermitwiseRouteAuth(req, res, deps, {
    mode: 'optional',
    includeSuccessField: false,
    unconfiguredGuestWarning:
      '[PERMITWISE] Auth provider unconfigured for POST prerequisite-preview; falling back to unauthenticated guest preview.',
  });
  if (!auth.ok) return;

  // 2. Cadastral SG26 validation (fail closed)
  const sg26Result = validatePermitwiseSg26Param(req, res, {
    includeSuccessField: false,
    error: 'SG26 code must be 26 alphanumeric characters',
  });
  if (!sg26Result.ok) return;

  // 3. Input concept validation (fail closed)
  const body = req.body || {};
  const { canonicalUse, intentQuery, scale, zoning } = body;

  const hasCanonical = typeof canonicalUse === 'string' && canonicalUse.trim().length > 0;
  const hasIntent = typeof intentQuery === 'string' && intentQuery.trim().length > 0;

  if (!hasCanonical && !hasIntent) {
    res.status(400).json({
      error: 'Either canonicalUse or intentQuery must be specified',
      code: 'MISSING_CONCEPT',
    });
    return;
  }

  // 4. Scale validation (fail closed)
  if (scale !== undefined && scale !== null) {
    if (typeof scale !== 'object' || Array.isArray(scale)) {
      res.status(400).json({
        error: 'Scale values must be finite positive numbers',
        code: 'INVALID_SCALE',
      });
      return;
    }
    for (const val of Object.values(scale)) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        res.status(400).json({
          error: 'Scale values must be finite positive numbers',
          code: 'INVALID_SCALE',
        });
        return;
      }
    }
  }

  // 5. Trace ID propagation
  const correlationId =
    req.headers?.['x-trace-id'] ||
    `prereq_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

  const service = new ConsentPrerequisiteService(deps?.scheduleRepo);
  const fullResult = service.evaluatePrerequisites({
    sg26: sg26Result.sg26,
    zoningCode: typeof zoning === 'string' ? zoning.trim() : req.query?.zoning,
    canonicalUse: hasCanonical ? canonicalUse.trim() : undefined,
    intentQuery: hasIntent ? intentQuery.trim() : undefined,
    scale,
    correlationId: typeof correlationId === 'string' ? correlationId : String(correlationId),
    parcelsStore: deps?.parcelsStore,
    scheduleRepo: deps?.scheduleRepo,
  });

  if (auth.authenticated) {
    const repo = deps?.scheduleRepo ?? new InMemoryDmsScheduleRepository();
    const relatedScaleThresholds = buildRelatedScaleThresholds(fullResult, repo);
    const fullResponse: TieredConsentPrerequisiteResponse = {
      ...fullResult,
      accessTier: 'AUTHENTICATED',
      isGuestPreview: false,
      ...(relatedScaleThresholds ? { relatedScaleThresholds } : {}),
    };
    res.status(200).json(fullResponse);
    return;
  }

  res.status(200).json(filterPrerequisiteResultForGuestView(fullResult, deps?.scheduleRepo));
}
