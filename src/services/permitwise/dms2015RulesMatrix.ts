/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Canonical re-export façade for the City of Cape Town Development
 *   Management Scheme (DMS 2015) zoning rules matrix, SR1 erf-extent bands,
 *   zoning code normalizer, DMS Chapter 15 Item 137 parking calculator,
 *   and land-use intent matcher. All statutory parameters are loaded from
 *   the validated JSON schedule via `DmsScheduleRepository` and exposed
 *   through `dms2015Registry.ts`.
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
  DMS_ITEM_137_CITATION,
  SUPPORTED_LAND_USE_CLASSES,
  GLA_BASED_LAND_USE_CLASSES,
  SR1_ENVELOPE_BANDS,
  STR_HOSPITALITY_KEYWORDS,
  HOSPITALITY_STATUTORY_USES,
  normalizeDmsZoningCode,
  getDmsZoningRules,
  resolveStatutoryUseName,
  resolveSr1Envelope,
  resolveZoneEnvelope,
  matchLandUseIntent,
  isStrHospitalityQuery,
  matchHospitalityIntents,
  calculateDmsItem137Parking,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleCondition,
  type DmsUseEntry,
  type ParkingZone,
  type ProposedLandUseClass,
  type DmsParkingBasis,
  type DmsParkingRules,
  type DmsItem137ParkingInput,
  type DmsItem137ParkingResult,
  type DmsZoneRules,
  type RegulatoryStatus,
  type LandUseIntentMatch,
  type DmsSr1EnvelopeBand,
  type DmsResolvedEnvelope,
} from './dms2015Registry';
