/**
 * ============================================================
 * FILE: src/services/infrastructure/wheelingEligibilityService.ts
 * PURPOSE:
 *   Pure-TypeScript deterministic screening helpers for City of Cape Town
 *   electricity supply-authority normalization, municipal wheeling eligibility
 *   prerequisites (CoCT supply jurisdiction, Large User HV/MV TOU commercial
 *   classification, and AMI bidirectional interval meter readiness), and
 *   nearest mapped substation distance calculation from ODP_SPLIT_1/FeatureServer/0.
 *
 * RESPONSIBILITIES:
 *   - Normalize raw SUPPLY_AUTHORITY attributes from ODP_SPLIT_1/FeatureServer/3
 *     into 'CCT' | 'ESKOM' | 'UNKNOWN'.
 *   - Aggregate suburb-level supply authority polygons into 'CCT' | 'ESKOM' | 'MIXED' | 'UNKNOWN'.
 *   - Evaluate deterministic CoCT wheeling eligibility prerequisites without
 *     mutating tariffPlanStore.ts or claiming tariff savings.
 *   - Compute nearest substation distance in meters via shared haversineMeters
 *     while enforcing EPSG:4326 [lng, lat] validation.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free pure-TS domain module shared by gridCapacityService,
 *   GridCapacityCard, and suburbSupplyAuthorityService.
 *
 * KEY ELEMENTS:
 *   - normalizeSupplyAuthority()
 *   - summarizeSuburbSupplyAuthorities()
 *   - classifyZoningForWheeling()
 *   - evaluateWheelingEligibility()
 *   - findNearestSubstation()
 *   - formatSubstationDistance()
 *
 * DEPENDENCIES:
 *   - ../../types/gridCapacity
 *   - ../../utils/coordinateGuards
 *   - ../../utils/haversine
 *
 * DATA FLOW:
 *   Input: supply authority, parcel zoning / customer class, AMI flag, substation features
 *   Output: normalized SupplyAuthority, WheelingEligibilityAssessment, NearestSubstationInfo
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for supply-authority boundary and wheeling eligibility gate.
 *
 * AI AGENT NOTES:
 *   - Keep free of React, Express, Firebase, and network I/O.
 *   - Never claim tariff savings, net-billing accuracy, or guaranteed grid connection.
 * ============================================================
 */

import type {
  DistributionCapacityZone,
  NearestSubstationInfo,
  SuburbSupplyAuthority,
  SupplyAuthority,
  TransmissionCapacityZone,
  WheelingEligibilityAssessment,
  WheelingEligibilityCriterion,
  WheelingEligibilityStatus,
} from '../../types/gridCapacity';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { haversineMeters } from '../../utils/haversine';

export type WheelingCustomerClass =
  | 'HV_TOU'
  | 'MV_TOU'
  | 'LV_COMMERCIAL'
  | 'RESIDENTIAL'
  | 'UNKNOWN';

export interface WheelingEligibilityInput {
  supplyAuthority: SupplyAuthority;
  zoning?: string | null;
  customerClass?: WheelingCustomerClass;
  hasAmiMeter?: boolean | null;
  transmissionZones?: readonly TransmissionCapacityZone[];
  distributionZones?: readonly DistributionCapacityZone[];
  zoneCount?: number;
  spareCapacityFlag?: number | null;
  spareBreakers?: number | null;
}

export interface RawSubstationFeature {
  attributes?: Record<string, unknown>;
  properties?: Record<string, unknown>;
  geometry?: {
    x?: number;
    y?: number;
    coordinates?: unknown;
  } | null;
}

export const WHEELING_AMI_PREREQUISITE_NOTE =
  'Municipal wheeling requires a City-approved Automated Metering Infrastructure (AMI) interval meter capable of half-hourly bidirectional energy recording.';

/**
 * Normalizes a raw SUPPLY_AUTHORITY attribute from ODP_SPLIT_1/FeatureServer/3
 * into a canonical SupplyAuthority value. Fails closed to 'UNKNOWN'.
 */
export function normalizeSupplyAuthority(raw: unknown): SupplyAuthority {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const normalized = raw.trim().toUpperCase();
  if (!normalized) return 'UNKNOWN';

  if (
    normalized === 'CCT' ||
    normalized === 'COCT' ||
    normalized.includes('CITY OF CAPE TOWN') ||
    normalized.includes('CAPE TOWN')
  ) {
    return 'CCT';
  }

  if (normalized.includes('ESKOM')) {
    return 'ESKOM';
  }

  return 'UNKNOWN';
}

/**
 * Aggregates one or more raw SUPPLY_AUTHORITY values intersecting a suburb
 * boundary into 'CCT', 'ESKOM', 'MIXED', or 'UNKNOWN'.
 */
export function summarizeSuburbSupplyAuthorities(
  rawValues: readonly unknown[],
): SuburbSupplyAuthority {
  let hasCct = false;
  let hasEskom = false;

  for (const val of rawValues) {
    const auth = normalizeSupplyAuthority(val);
    if (auth === 'CCT') hasCct = true;
    else if (auth === 'ESKOM') hasEskom = true;
  }

  if (hasCct && hasEskom) return 'MIXED';
  if (hasCct) return 'CCT';
  if (hasEskom) return 'ESKOM';
  return 'UNKNOWN';
}

/**
 * Classifies a Cape Town zoning code or label into commercial/industrial,
 * residential, or unknown for deterministic wheeling prerequisite screening.
 */
export function classifyZoningForWheeling(
  zoning: string | null | undefined,
): 'commercial' | 'residential' | 'unknown' {
  if (typeof zoning !== 'string') return 'unknown';
  const z = zoning.trim().toUpperCase();
  if (!z) return 'unknown';

  // Commercial, General Business, Industrial, Mixed Use, and Community/Utility
  if (
    /^GB\d*/.test(z) ||
    /^GI\d*/.test(z) ||
    /^MU\d*/.test(z) ||
    /^LI\d*/.test(z) ||
    /^CO\d*/.test(z) ||
    z === 'COM' ||
    z === 'IND' ||
    z === 'MU' ||
    z.includes('COMMERCIAL') ||
    z.includes('INDUSTRIAL') ||
    z.includes('BUSINESS') ||
    z.includes('MIXED USE') ||
    z.includes('MIXED-USE')
  ) {
    return 'commercial';
  }

  // Single / General Residential
  if (
    /^SR\d*/.test(z) ||
    /^GR\d*/.test(z) ||
    z === 'RES' ||
    z.includes('RESIDENTIAL')
  ) {
    return 'residential';
  }

  return 'unknown';
}

/**
 * Deterministically evaluates core City of Cape Town municipal wheeling
 * prerequisites:
 *   1. CoCT supply authority jurisdiction (CCT vs Eskom direct supply)
 *   2. Large User HV or MV Time-of-Use (TOU) commercial tariff class
 *   3. AMI bidirectional interval meter readiness
 */
export function evaluateWheelingEligibility(
  input: WheelingEligibilityInput,
): WheelingEligibilityAssessment {
  const criteria: WheelingEligibilityCriterion[] = [];

  // 1. Supply authority jurisdiction
  if (input.supplyAuthority === 'CCT') {
    criteria.push({
      id: 'supply_authority',
      label: 'CoCT supply jurisdiction',
      status: 'met',
      detail: 'Parcel lies inside City of Cape Town municipal electricity supply boundaries.',
    });
  } else if (input.supplyAuthority === 'ESKOM') {
    criteria.push({
      id: 'supply_authority',
      label: 'CoCT supply jurisdiction',
      status: 'unmet',
      detail: 'Parcel lies in an Eskom direct-supply area; CoCT municipal wheeling does not apply.',
    });
  } else {
    criteria.push({
      id: 'supply_authority',
      label: 'CoCT supply jurisdiction',
      status: 'pending',
      detail: 'Supply authority boundary unverified; confirm CoCT jurisdiction before applying.',
    });
  }

  // 2. HV or MV TOU commercial tariff classification
  const customerClass = input.customerClass ?? 'UNKNOWN';
  const zoningClass = classifyZoningForWheeling(input.zoning);
  const maxVoltageKv = Math.max(
    0,
    ...(input.transmissionZones ?? []).map((z) => z.voltageKv ?? 0),
    ...(input.distributionZones ?? []).map((z) => z.voltageKv ?? 0),
  );
  const voltageContext = maxVoltageKv >= 11 ? ` (${maxVoltageKv} kV network footprint mapped)` : '';

  if (customerClass === 'HV_TOU' || customerClass === 'MV_TOU') {
    criteria.push({
      id: 'tariff_class',
      label: 'HV / MV TOU commercial class',
      status: 'met',
      detail: `${customerClass === 'HV_TOU' ? 'High-Voltage (HV)' : 'Medium-Voltage (MV)'} Large User Time-of-Use commercial tariff confirmed${voltageContext}.`,
    });
  } else if (customerClass === 'RESIDENTIAL' || customerClass === 'LV_COMMERCIAL') {
    criteria.push({
      id: 'tariff_class',
      label: 'HV / MV TOU commercial class',
      status: 'unmet',
      detail:
        customerClass === 'RESIDENTIAL'
          ? 'Residential tariffs do not qualify for CoCT HV/MV Time-of-Use commercial wheeling.'
          : 'Low-Voltage (LV) commercial accounts must upgrade to an MV or HV Large User TOU tariff.',
    });
  } else if (zoningClass === 'residential') {
    criteria.push({
      id: 'tariff_class',
      label: 'HV / MV TOU commercial class',
      status: 'unmet',
      detail: `Residential zoning (${input.zoning?.trim()}) does not qualify for Large User HV/MV TOU commercial wheeling.`,
    });
  } else if (zoningClass === 'commercial') {
    criteria.push({
      id: 'tariff_class',
      label: 'HV / MV TOU commercial class',
      status: 'pending',
      detail: `Commercial/industrial zoning (${input.zoning?.trim()}) — verify Large User HV or MV TOU tariff account${voltageContext}.`,
    });
  } else {
    criteria.push({
      id: 'tariff_class',
      label: 'HV / MV TOU commercial class',
      status: 'pending',
      detail: `Confirm Large User HV or MV Time-of-Use commercial account status${voltageContext}.`,
    });
  }

  // 3. AMI interval meter readiness
  if (input.hasAmiMeter === true) {
    criteria.push({
      id: 'ami_meter',
      label: 'AMI interval meter',
      status: 'met',
      detail: 'Approved Automated Metering Infrastructure (AMI) bidirectional interval meter confirmed.',
    });
  } else if (input.hasAmiMeter === false) {
    criteria.push({
      id: 'ami_meter',
      label: 'AMI interval meter',
      status: 'pending',
      detail: 'AMI bidirectional interval meter is not yet installed and must be commissioned before wheeling activation.',
    });
  } else {
    criteria.push({
      id: 'ami_meter',
      label: 'AMI interval meter',
      status: 'pending',
      detail: WHEELING_AMI_PREREQUISITE_NOTE,
    });
  }

  // 4. Optional substation capacity constraints (evaluated when zone/capacity metadata is provided)
  const hasCapacityContext =
    input.zoneCount !== undefined ||
    input.spareCapacityFlag !== undefined ||
    input.spareBreakers !== undefined ||
    input.transmissionZones !== undefined ||
    input.distributionZones !== undefined;

  if (hasCapacityContext) {
    const primaryDx = input.distributionZones?.[0] ?? null;
    const primaryTx = input.transmissionZones?.[0] ?? null;
    const effectiveZoneCount =
      input.zoneCount ??
      (input.distributionZones?.length ?? 0) + (input.transmissionZones?.length ?? 0);
    const effectiveSpareCapacityFlag =
      input.spareCapacityFlag !== undefined
        ? input.spareCapacityFlag
        : (primaryDx?.spareCapacityFlag ?? null);
    const effectiveSpareBreakers =
      input.spareBreakers !== undefined
        ? input.spareBreakers
        : (primaryDx?.spareBreakers ?? primaryTx?.spareBreakers ?? null);

    if (effectiveZoneCount <= 0) {
      criteria.push({
        id: 'substation_capacity',
        label: 'Substation capacity',
        status: 'pending',
        detail:
          'No mapped City of Cape Town switching-station or main substation capacity zone intersected; formal engineering enquiry required.',
      });
    } else if (
      effectiveSpareCapacityFlag === 0 ||
      (effectiveSpareBreakers !== null && effectiveSpareBreakers <= 0)
    ) {
      criteria.push({
        id: 'substation_capacity',
        label: 'Substation capacity',
        status: 'pending',
        detail:
          effectiveSpareBreakers !== null && effectiveSpareBreakers <= 0
            ? 'Mapped substation records 0 spare breakers; confirm feeder allocation or network upgrades with City of Cape Town.'
            : 'Mapped substation indicates constrained spare capacity; confirm feeder allocation or network upgrades with City of Cape Town.',
      });
    } else {
      criteria.push({
        id: 'substation_capacity',
        label: 'Substation capacity',
        status: 'met',
        detail:
          'Mapped City of Cape Town substation capacity zone intersected with no recorded spare-capacity constraint (confirm feeder allocation via engineering enquiry).',
      });
    }
  }

  const hasUnmet = criteria.some((c) => c.status === 'unmet');
  const allMet = criteria.every((c) => c.status === 'met');

  let status: WheelingEligibilityStatus;
  let summary: string;

  if (hasUnmet) {
    status = 'INELIGIBLE';
    summary =
      input.supplyAuthority === 'ESKOM'
        ? 'Ineligible for CoCT municipal wheeling — parcel is inside an Eskom direct-supply area.'
        : 'Ineligible under current CoCT HV/MV TOU commercial wheeling prerequisites.';
  } else if (allMet) {
    status = 'ELIGIBLE';
    summary =
      'Meets core CoCT municipal wheeling screening prerequisites (subject to formal City engineering application).';
  } else {
    status = 'CONDITIONAL';
    const capacityPending = criteria.some(
      (c) => c.id === 'substation_capacity' && c.status === 'pending',
    );
    summary =
      input.supplyAuthority === 'CCT'
        ? capacityPending
          ? 'Inside CoCT supply area — confirm substation capacity, Large User HV/MV TOU tariff class, and AMI meter installation.'
          : 'Inside CoCT supply area — confirm Large User HV/MV TOU tariff class and AMI meter installation.'
        : 'Conditional — verify CoCT supply authority, HV/MV TOU tariff class, and AMI meter readiness.';
  }

  return {
    status,
    summary,
    criteria,
    amiMeterNote: WHEELING_AMI_PREREQUISITE_NOTE,
  };
}

function parseSubstationName(attrs: Record<string, unknown>): string | null {
  const candidates = [
    attrs.SUBSTATION_NAME,
    attrs.SUB_NAME,
    attrs.NAME,
    attrs.Substation,
    attrs.MAINSUBSTATION,
    attrs.FACILITY_NAME,
    attrs.LABEL,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return null;
}

function parseSubstationVoltage(attrs: Record<string, unknown>): {
  voltageKv: number | null;
  voltageLabel: string | null;
} {
  const raw = attrs.VOLTAGE ?? attrs.Voltage_kV ?? attrs.VOLTAGE_KV ?? attrs.KV;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { voltageKv: raw, voltageLabel: `${raw} kV` };
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const trimmed = raw.trim();
    const match = trimmed.match(/^(\d+(?:\.\d+)?)/);
    return {
      voltageKv: match ? Number(match[1]) : null,
      voltageLabel: trimmed,
    };
  }
  return { voltageKv: null, voltageLabel: null };
}

function extractFeaturePointLngLat(
  geometry: RawSubstationFeature['geometry'],
): [number, number] | null {
  if (!geometry) return null;
  if (typeof geometry.x === 'number' && typeof geometry.y === 'number') {
    return extractValidLngLat([geometry.x, geometry.y], NULL_ISLAND_EPSILON_1E4);
  }
  if (Array.isArray(geometry.coordinates)) {
    return extractValidLngLat(geometry.coordinates, NULL_ISLAND_EPSILON_1E4);
  }
  return null;
}

/**
 * Finds the nearest valid substation point feature to an EPSG:4326 [lng, lat]
 * origin using haversineMeters. Returns null if origin is invalid or no valid
 * substation point features are present.
 */
export function findNearestSubstation(
  origin: [number, number],
  features: readonly RawSubstationFeature[],
): NearestSubstationInfo | null {
  const validOrigin = extractValidLngLat(origin, NULL_ISLAND_EPSILON_1E4);
  if (!validOrigin || !Array.isArray(features) || features.length === 0) {
    return null;
  }

  let best: NearestSubstationInfo | null = null;

  for (let idx = 0; idx < features.length; idx++) {
    const feature = features[idx];
    const pointCoords = extractFeaturePointLngLat(feature.geometry);
    if (!pointCoords) continue;

    const distanceMeters = Math.round(
      haversineMeters(validOrigin[1], validOrigin[0], pointCoords[1], pointCoords[0]),
    );
    if (!Number.isFinite(distanceMeters)) continue;

    if (!best || distanceMeters < best.distanceMeters) {
      const attrs = feature.attributes ?? feature.properties ?? {};
      const { voltageKv, voltageLabel } = parseSubstationVoltage(attrs);
      const rawObjectId = attrs.OBJECTID ?? attrs.objectid;
      const objectId =
        typeof rawObjectId === 'number' && Number.isFinite(rawObjectId)
          ? rawObjectId
          : idx + 1;

      best = {
        objectId,
        name: parseSubstationName(attrs),
        voltageKv,
        voltageLabel,
        distanceMeters,
        coordinates: pointCoords,
      };
    }
  }

  return best;
}

/**
 * Formats a substation distance in meters into a compact human-readable label.
 */
export function formatSubstationDistance(distanceMeters: number): string {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return 'Distance unavailable';
  if (distanceMeters < 1000) {
    return `${Math.round(distanceMeters)} m`;
  }
  return `${(distanceMeters / 1000).toFixed(1)} km`;
}
