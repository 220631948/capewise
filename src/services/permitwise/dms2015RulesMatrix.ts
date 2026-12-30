/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Public entry point re-exporting the canonical City of Cape Town
 *   Development Management Scheme (DMS 2015) zoning registry, area-tiered
 *   SR1 envelope resolver, and land-use intent matching engine.
 *
 * ARCHITECTURE ROLE:
 *   Stable barrel facade for PermitWise and Planning services; delegates
 *   all statutory definitions to `./dms2015Registry`.
 * ============================================================
 */

export {
  STATUTORY_DISCLAIMER,
  DMS_SCHEDULE_VERSION,
  DMS_2015_RULES_MATRIX,
  SR1_ENVELOPE_BANDS,
  STR_HOSPITALITY_KEYWORDS,
  HOSPITALITY_STATUTORY_USES,
  normalizeDmsZoningCode,
  resolveSr1Envelope,
  resolveZoneEnvelope,
  getDmsZoningRules,
  resolveStatutoryUseName,
  matchLandUseIntent,
  isStrHospitalityQuery,
  matchHospitalityIntents,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleCondition,
  type DmsUseEntry,
  type DmsZoneRules,
  type RegulatoryStatus,
  type LandUseIntentMatch,
  type DmsSr1EnvelopeBand,
  type DmsResolvedEnvelope,
} from './dms2015Registry';
