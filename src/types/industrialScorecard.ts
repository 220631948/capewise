/**
 * ============================================================
 * FILE: src/types/industrialScorecard.ts
 * PURPOSE:
 *   Shared TypeScript contracts for the Industrial & Data-Centre Parcel
 *   Siting Scorecard joining CoCT DMS 2015 zoning/yard rules, live
 *   electrical grid capacity, truck freight routing, rail/arterial
 *   proximity, PM10 air-quality context, and NEMA EIA screening flags.
 *
 * RESPONSIBILITIES:
 *   - Define request/response types shared across IndustrialSitingScorecardService,
 *     Express route handlers, client fetch adapters, and React UI cards.
 *   - Enforce explicit unavailable/timeout/unmapped states with zero synthetic fallbacks.
 *
 * ARCHITECTURE ROLE:
 *   Domain contract shared by backend and frontend industrial siting workflows.
 *
 * KEY ELEMENTS:
 *   - IndustrialSitingScorecard
 *   - IndustrialEiaFlag
 *   - FreightDestinationDriveTime
 *   - IndustrialStatutoryNotices
 *
 * DEPENDENCIES:
 *   - ./gridCapacity (GridCapacityResult, GridCapacityEvidenceTier)
 *   - ../services/planning/DevelopmentRightsService (IndustrialYardRights)
 *   - ../utils/zoningLookup (ZoningRestrictionDetails)
 *
 * DATA FLOW:
 *   Input: Parcel identity, EPSG:4326 [lng, lat], zoning, erf area, optional EIA specs.
 *   Output: Structured IndustrialSitingScorecard JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 * ============================================================
 */

import type { GridCapacityEvidenceTier, GridCapacityResult } from './gridCapacity';
import type { IndustrialYardRights } from '../services/planning/DevelopmentRightsService';
import type { ZoningRestrictionDetails } from '../utils/zoningLookup';

export type FreightRoutingStatus = 'available' | 'unavailable' | 'timeout';
export type SpatialContextStatus = 'available' | 'no_nearby_feature' | 'unavailable';
export type IndustrialEiaSeverity = 'required' | 'threshold_advisory' | 'clear';
export type IndustrialEiaCategory =
  | 'backup_generator'
  | 'bulk_fuel_storage'
  | 'ammonia_refrigeration'
  | 'air_quality_pm10';

export interface FreightDestinationDriveTime {
  id: 'port_of_cape_town' | 'cape_town_international_airport' | 'nearest_railway' | 'nearest_arterial_road';
  label: string;
  coordinates: [number, number] | null;
  straightLineKm: number | null;
  truckDriveMinutes: number | null;
  truckDistanceKm: number | null;
  featureName?: string | null;
}

export interface NearbyInfrastructureFeature {
  status: SpatialContextStatus;
  featureName: string | null;
  classification: string | null;
  distanceKm: number | null;
  nearestCoordinate: [number, number] | null;
  sourceLayer: string;
  unavailableReason?: string;
}

export interface AirQualityPm10Context {
  status: SpatialContextStatus;
  stationName: string | null;
  annualMeanUgM3: number | null;
  exceedanceDays: number | null;
  monitoringPeriod: string | null;
  sourceLayer: string;
  unavailableReason?: string;
}

export interface IndustrialEiaFlag {
  id: string;
  category: IndustrialEiaCategory;
  title: string;
  severity: IndustrialEiaSeverity;
  thresholdSummary: string;
  statutoryReference: string;
  actionRequired: string;
}

export interface IndustrialGridSummary {
  evidenceTier: GridCapacityEvidenceTier;
  primarySubstationName: string | null;
  voltageLabel: string | null;
  installedMva: number | null;
  firmMva: number | null;
  spareBreakers: number | null;
  spareCapacityFlag: number | null;
  isEskomDirectSupplyPossible: boolean;
  supplyAreaNote: string;
  statutoryNotice: string;
  raw: GridCapacityResult;
}

export interface IndustrialZoningSummary {
  rawZoningCode: string;
  resolvedCode: string;
  zoneName: string;
  category: ZoningRestrictionDetails['category'];
  isIndustrialZone: boolean;
  maxHeight: string;
  maxCoverage: string;
  far: string;
  setbacks: {
    streetSetbackM: number;
    commonSetbackM: number;
    rearSetbackM: number;
  };
  erfAreaSqm: number;
  maxGfaSqm: number;
  maxCoverageSqm: number;
  coveragePct: number;
  industrialYard: IndustrialYardRights | null;
  dmsScheduleVersion: string | null;
}

export interface IndustrialFreightSummary {
  status: FreightRoutingStatus;
  costing: 'truck' | 'auto';
  networkVersion: string | null;
  availableContourBandsMinutes: readonly (15 | 30 | 45)[];
  destinations: FreightDestinationDriveTime[];
  nearestRailway: NearbyInfrastructureFeature;
  nearestRoadCenterline: NearbyInfrastructureFeature;
  unavailableReason?: string;
}

export interface IndustrialStatutoryNotices {
  dmsZoningNotice: string;
  gridCapacityNotice: string;
  eskomDirectSupplyNotice: string;
  nemaEiaSignOffNotice: string;
}

export interface IndustrialSitingScorecard {
  parcelId: string;
  parcelSg26: string | null;
  coordinates: [number, number];
  evaluatedAt: string;
  zoning: IndustrialZoningSummary;
  grid: IndustrialGridSummary;
  freight: IndustrialFreightSummary;
  airQualityPm10: AirQualityPm10Context;
  eiaFlags: IndustrialEiaFlag[];
  statutoryNotices: IndustrialStatutoryNotices;
}

export type IndustrialSuitabilityBand = 'HIGH' | 'MODERATE' | 'CONSTRAINED' | 'UNMAPPED';
export type IndustrialGridBand =
  | 'HEADROOM_MAPPED'
  | 'CONSTRAINED'
  | 'ESKOM_OR_UNMAPPED'
  | 'UNAVAILABLE';

/**
 * Redacted guest teaser payload returned to unauthenticated callers on
 * GET /api/planning/parcel/:id/industrial-scorecard. Withholds substation MVA
 * figures, spare breaker counts, raw grid zones, and parcel-level freight matrix
 * until authentication.
 */
export interface IndustrialScorecardTeaser {
  parcelId: string;
  parcelSg26: string | null;
  coordinates: [number, number];
  evaluatedAt: string;
  telemetryLocked: true;
  coctCommercialClearanceApproved: boolean;
  suitabilityBand: IndustrialSuitabilityBand;
  zoning: {
    resolvedCode: string;
    zoneName: string;
    category: ZoningRestrictionDetails['category'];
    isIndustrialZone: boolean;
    maxCoverage: string;
    far: string;
    maxHeight: string;
    turningStatus: 'adequate' | 'tight' | 'constrained' | 'insufficient' | null;
  };
  grid: {
    evidenceTier: GridCapacityEvidenceTier;
    gridBand: IndustrialGridBand;
    primarySubstationName: string | null;
    voltageLabel: string | null;
    installedMva: null;
    firmMva: null;
    spareBreakers: null;
    spareCapacityFlag: null;
    isEskomDirectSupplyPossible: boolean;
    supplyAreaNote: string;
    statutoryNotice: string;
  };
  freight: {
    status: FreightRoutingStatus;
    costing: 'truck' | 'auto';
    availableContourBandCount: number;
    destinationCount: number;
  };
  eiaSummary: {
    totalFlags: number;
    requiredCount: number;
    advisoryCount: number;
    clearCount: number;
  };
  statutoryNotices: IndustrialStatutoryNotices;
}
