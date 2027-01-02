/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Public entry point re-exporting the canonical City of Cape Town
 *   Development Management Scheme (DMS 2015) zoning registry, area-tiered
 *   SR1 envelope resolver, and land-use intent matching engine backed by
 *   the schema-validated JSON schedule (`data/statutory/coct-dms-2015.json`)
 *   via `DmsScheduleRepository`.
 *
 * ARCHITECTURE ROLE:
 *   Stable barrel facade for PermitWise and Planning services; delegates
 *   all statutory definitions to `./dms2015Registry` (backed by
 *   `./DmsScheduleRepository`).
 * ============================================================
 */

export {
  STATUTORY_DISCLAIMER,
  DMS_SCHEDULE_VERSION,
  DMS_2015_RULES_MATRIX,
  SR1_ENVELOPE_BANDS,
  STR_HOSPITALITY_KEYWORDS,
  HOSPITALITY_STATUTORY_USES,
  SOCIAL_FACILITY_KEYWORDS,
  SOCIAL_FACILITY_STATUTORY_USES,
  LIQUOR_LAND_USE_KEYWORDS,
  LIQUOR_STATUTORY_USES,
  normalizeDmsZoningCode,
  resolveSr1Envelope,
  resolveZoneEnvelope,
  getDmsZoningRules,
  resolveStatutoryUseName,
  matchLandUseIntent,
  isStrHospitalityQuery,
  matchHospitalityIntents,
  isSocialFacilityQuery,
  matchSocialFacilityIntents,
  classifyEcdChildCountTier,
  isLiquorLandUseQuery,
  matchLiquorIntents,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleConditionEnforcement,
  type DmsScaleCondition,
  type DmsUseEntry,
  type DmsZoneRules,
  type RegulatoryStatus,
  type EcdScaleTier,
  type SocialUseIntentCategory,
  type SocialUseScaleParameters,
  type LandUseIntentMatch,
  type DmsSr1EnvelopeBand,
  type DmsEnvelopeResolutionStatus,
  type DmsResolvedEnvelope,
} from './dms2015Registry';
