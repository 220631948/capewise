/**
 * ============================================================
 * FILE: src/services/property/sectionalTitleParser.ts
 * PURPOSE:
 *   Pure client- and server-safe parser and validator for Sectional Title
 *   Participation Quota (PQ) schedules uploaded in CSV or JSON format.
 *
 * RESPONSIBILITIES:
 *   - Parse CSV and JSON sectional title schedules into SectionalTitleIngestPayload
 *   - Enforce POPIA compliance by scrubbing all PII fields via
 *     scrubSectionalTitleFeed() before previewing or returning payloads
 *   - Validate SCHEME_NUMBER_REGEX, required section columns, EUA statutoryOrigin,
 *     and PQ sum tolerance window [0.9990, 1.0010]
 *   - Produce actionable validation errors and preview metrics for the UI
 *
 * ARCHITECTURE ROLE:
 *   Shared pure parsing module consumed by SchemeIngestModal and unit tests.
 *   Contains zero Node-only or storage dependencies so it stays browser-safe.
 *
 * KEY ELEMENTS:
 *   - SCHEME_NUMBER_PATTERN
 *   - parseSectionalScheduleInput()
 *   - SectionalScheduleParseResult
 *
 * DEPENDENCIES:
 *   - src/types/sectionalTitle
 *   - src/services/property/sectionalTitleMath
 *
 * DATA FLOW:
 *   Input:  Raw CSV or JSON text + scheme header defaults (parentErfId, tenantId)
 *   Output: POPIA-scrubbed SectionalTitleIngestPayload preview, pqSum, status, errors
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for live Strata Due-Diligence Workbench.
 * ============================================================
 */

import {
  type EuaStatutoryOrigin,
  type EuaType,
  type PqIntegrityStatus,
  type SchemeStatus,
  type SectionalTitleIngestPayload,
  type SectionUseType,
  scrubSectionalTitleFeed,
} from '@/types/sectionalTitle';
import {
  computePqIntegrity,
  PQ_TOLERANCE_MAX,
  PQ_TOLERANCE_MIN,
} from '@/services/property/sectionalTitleMath';

export const SCHEME_NUMBER_PATTERN = /^SS\s+[0-9]{1,6}\/[0-9]{4}$/;

const VALID_USE_TYPES = new Set<SectionUseType>([
  'residential',
  'commercial',
  'retail',
  'industrial',
  'mixed',
]);

const VALID_EUA_TYPES = new Set<EuaType>([
  'parking',
  'storeroom',
  'garden',
  'balcony',
  'terrace',
  'yard',
]);

const VALID_SCHEME_STATUSES = new Set<SchemeStatus>([
  'DRAFT',
  'REGISTERED',
  'AMENDED',
  'CANCELLED',
]);

const FORBIDDEN_PII_KEYS = new Set([
  'ownerName', 'owner_name', 'buyerName', 'buyer_name',
  'sellerName', 'seller_name', 'idNumber', 'id_number',
  'idNumberHash', 'bondholder', 'bondAmount', 'conveyancer',
  'contactNumber', 'email', 'cellPhone', 'telephone',
  'id_document', 'passportNumber', 'identity_number',
]);

export interface SchemeHeaderOverrides {
  schemeNumber?: string;
  name?: string;
  parentErfId?: string;
  registrationDate?: string;
  status?: SchemeStatus;
  provenance?: 'DEMO_FIXTURE_CADASTRE' | 'DEEDS_OFFICE_OFFICIAL';
  tenantId?: string;
}

export interface SectionalScheduleParseResult {
  format: 'csv' | 'json';
  valid: boolean;
  errors: string[];
  warnings: string[];
  scrubbedPiiFieldCount: number;
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
  sectionsCount: number;
  totalFloorAreaSqm: number;
  euaCount: number;
  unrecordedEuaCount: number;
  payload: SectionalTitleIngestPayload | null;
}

function countForbiddenKeys(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + countForbiddenKeys(item), 0);
  }
  if (typeof value !== 'object' || value === null) return 0;
  let count = 0;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PII_KEYS.has(k)) {
      count += 1;
    } else if (typeof v === 'object' && v !== null) {
      count += countForbiddenKeys(v);
    }
  }
  return count;
}

function normalizeStatutoryOrigin(raw: unknown): EuaStatutoryOrigin {
  const normalized = String(raw ?? '').trim().toUpperCase();
  if (
    normalized === 'BODY_CORPORATE_RULE_UNRECORDED' ||
    normalized === 'UNRECORDED' ||
    normalized === 'CONDUCT_RULE' ||
    normalized === 'RULE'
  ) {
    return 'BODY_CORPORATE_RULE_UNRECORDED';
  }
  return 'NOTARIAL_DEED_OF_CESSION';
}

function normalizeUseType(raw: unknown): SectionUseType {
  const normalized = String(raw ?? 'residential').trim().toLowerCase() as SectionUseType;
  return VALID_USE_TYPES.has(normalized) ? normalized : 'residential';
}

function normalizeEuaType(raw: unknown): EuaType {
  const normalized = String(raw ?? 'parking').trim().toLowerCase() as EuaType;
  return VALID_EUA_TYPES.has(normalized) ? normalized : 'parking';
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseEuaCell(
  identifierCell: string,
  typeCell: string,
  areaCell: string,
  originCell: string,
): Array<{
  euaType: EuaType;
  euaIdentifier: string;
  floorAreaM2?: number;
  statutoryOrigin: EuaStatutoryOrigin;
}> {
  if (!identifierCell.trim()) return [];
  const identifiers = identifierCell.split(';').map((s) => s.trim()).filter(Boolean);
  const types = typeCell ? typeCell.split(';').map((s) => s.trim()) : [];
  const areas = areaCell ? areaCell.split(';').map((s) => s.trim()) : [];
  const origins = originCell ? originCell.split(';').map((s) => s.trim()) : [];

  return identifiers.map((id, idx) => {
    const parsedArea = areas[idx] !== undefined && areas[idx] !== '' ? Number(areas[idx]) : undefined;
    return {
      euaIdentifier: id,
      euaType: normalizeEuaType(types[idx] || types[0] || 'parking'),
      floorAreaM2: parsedArea !== undefined && Number.isFinite(parsedArea) && parsedArea >= 0 ? parsedArea : undefined,
      statutoryOrigin: normalizeStatutoryOrigin(origins[idx] || origins[0]),
    };
  });
}

function getColumnValue(row: Record<string, unknown>, aliases: string[]): string {
  for (const alias of aliases) {
    const val = row[alias];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function parseCsvSchedule(
  rawText: string,
  overrides: SchemeHeaderOverrides,
): SectionalScheduleParseResult {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      format: 'csv',
      valid: false,
      errors: ['CSV schedule must include a header row and at least one section row.'],
      warnings: [],
      scrubbedPiiFieldCount: 0,
      pqSum: 0,
      pqIntegrityStatus: 'PQ_SUM_INTEGRITY_VIOLATION',
      sectionsCount: 0,
      totalFloorAreaSqm: 0,
      euaCount: 0,
      unrecordedEuaCount: 0,
      payload: null,
    };
  }

  const headers = parseCsvLine(lines[0]);
  const rawRows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const row: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) row[h] = cols[idx] ?? '';
    });
    rawRows.push(row);
  }

  const scrubbedPiiFieldCount = countForbiddenKeys(rawRows);
  const cleanRows = scrubSectionalTitleFeed(rawRows);

  const headerLower = new Set(headers.map((h) => h.toLowerCase()));
  const hasSectionCol = headerLower.has('sectionnumber') || headerLower.has('section_number') || headerLower.has('section');
  const hasAreaCol = headerLower.has('flooraream2') || headerLower.has('floor_area_m2') || headerLower.has('area_m2');
  const hasPqCol = headerLower.has('participationquota') || headerLower.has('participation_quota') || headerLower.has('pq');

  const errors: string[] = [];
  if (!hasSectionCol) errors.push('Missing required CSV column: sectionNumber (or section_number).');
  if (!hasAreaCol) errors.push('Missing required CSV column: floorAreaM2 (or floor_area_m2).');
  if (!hasPqCol) errors.push('Missing required CSV column: participationQuota (or participation_quota / pq).');

  const sections: SectionalTitleIngestPayload['dataPayload']['sections'] = [];
  const seenSectionNumbers = new Set<number>();

  cleanRows.forEach((row, idx) => {
    const rowNum = idx + 2;
    const secStr = getColumnValue(row, ['sectionNumber', 'section_number', 'section']);
    const areaStr = getColumnValue(row, ['floorAreaM2', 'floor_area_m2', 'area_m2']);
    const pqStr = getColumnValue(row, ['participationQuota', 'participation_quota', 'pq']);
    const doorNumber = getColumnValue(row, ['doorNumber', 'door_number', 'unit', 'unitNumber']) || undefined;
    const floorLevel = getColumnValue(row, ['floorLevel', 'floor_level', 'floor']) || undefined;
    const useTypeRaw = getColumnValue(row, ['useType', 'use_type', 'use']);
    const valuationStr = getColumnValue(row, ['valuationZar', 'valuation_zar', 'municipalValuationZar']);

    const sectionNumber = Number(secStr);
    const floorAreaM2 = Number(areaStr);
    let participationQuota = Number(pqStr.replace('%', ''));
    if (pqStr.includes('%') && Number.isFinite(participationQuota)) {
      participationQuota = Number((participationQuota / 100).toFixed(6));
    }

    if (!Number.isInteger(sectionNumber) || sectionNumber <= 0) {
      errors.push(`Row ${rowNum}: sectionNumber must be a positive integer.`);
      return;
    }
    if (seenSectionNumbers.has(sectionNumber)) {
      errors.push(`Row ${rowNum}: duplicate sectionNumber ${sectionNumber}.`);
      return;
    }
    seenSectionNumbers.add(sectionNumber);

    if (!Number.isFinite(floorAreaM2) || floorAreaM2 <= 0) {
      errors.push(`Row ${rowNum} (Section ${sectionNumber}): floorAreaM2 must be greater than 0.`);
      return;
    }
    if (!Number.isFinite(participationQuota) || participationQuota <= 0 || participationQuota > 1) {
      errors.push(`Row ${rowNum} (Section ${sectionNumber}): participationQuota must be between 0 and 1.`);
      return;
    }

    const valuationNum = valuationStr ? Number(valuationStr) : undefined;
    const euaIdCell = getColumnValue(row, ['euaIdentifier', 'eua_identifier', 'eua']);
    const euaTypeCell = getColumnValue(row, ['euaType', 'eua_type']);
    const euaAreaCell = getColumnValue(row, ['euaFloorAreaM2', 'eua_floor_area_m2']);
    const euaOriginCell = getColumnValue(row, ['euaStatutoryOrigin', 'eua_statutory_origin', 'statutoryOrigin', 'statutory_origin']);

    const exclusiveUseAreas = parseEuaCell(euaIdCell, euaTypeCell, euaAreaCell, euaOriginCell);

    sections.push({
      sectionNumber,
      doorNumber,
      floorAreaM2,
      participationQuota,
      floorLevel,
      useType: normalizeUseType(useTypeRaw),
      valuationZar: valuationNum !== undefined && Number.isFinite(valuationNum) && valuationNum >= 0 ? valuationNum : undefined,
      exclusiveUseAreas: exclusiveUseAreas.length > 0 ? exclusiveUseAreas : undefined,
    });
  });

  return finalizeParsedSchedule('csv', sections, overrides, errors, scrubbedPiiFieldCount);
}

function parseJsonSchedule(
  rawText: string,
  overrides: SchemeHeaderOverrides,
): SectionalScheduleParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      format: 'json',
      valid: false,
      errors: ['Invalid JSON syntax. Please verify the uploaded JSON schedule.'],
      warnings: [],
      scrubbedPiiFieldCount: 0,
      pqSum: 0,
      pqIntegrityStatus: 'PQ_SUM_INTEGRITY_VIOLATION',
      sectionsCount: 0,
      totalFloorAreaSqm: 0,
      euaCount: 0,
      unrecordedEuaCount: 0,
      payload: null,
    };
  }

  const scrubbedPiiFieldCount = countForbiddenKeys(parsed);
  const clean = scrubSectionalTitleFeed(parsed) as Record<string, unknown>;

  const dataPayload = (clean?.dataPayload as Record<string, unknown> | undefined) ?? clean;
  const schemeObj = (dataPayload?.scheme as Record<string, unknown> | undefined) ?? {};
  const rawSections = Array.isArray(dataPayload?.sections)
    ? (dataPayload.sections as Array<Record<string, unknown>>)
    : Array.isArray(clean)
      ? (clean as Array<Record<string, unknown>>)
      : null;

  if (!rawSections || rawSections.length === 0) {
    return {
      format: 'json',
      valid: false,
      errors: ['JSON schedule must contain a non-empty sections array.'],
      warnings: [],
      scrubbedPiiFieldCount,
      pqSum: 0,
      pqIntegrityStatus: 'PQ_SUM_INTEGRITY_VIOLATION',
      sectionsCount: 0,
      totalFloorAreaSqm: 0,
      euaCount: 0,
      unrecordedEuaCount: 0,
      payload: null,
    };
  }

  const mergedOverrides: SchemeHeaderOverrides = {
    schemeNumber: overrides.schemeNumber || String(clean?.schemeNumber ?? schemeObj?.schemeNumber ?? '').trim(),
    name: overrides.name || String(schemeObj?.name ?? clean?.name ?? '').trim(),
    parentErfId: overrides.parentErfId || String(clean?.parentErfId ?? schemeObj?.parentErfId ?? '').trim(),
    registrationDate: overrides.registrationDate || String(schemeObj?.registrationDate ?? '').trim(),
    status: overrides.status || (VALID_SCHEME_STATUSES.has(String(schemeObj?.status ?? '') as SchemeStatus) ? (schemeObj.status as SchemeStatus) : undefined),
    provenance: overrides.provenance || (clean?.provenance === 'DEEDS_OFFICE_OFFICIAL' ? 'DEEDS_OFFICE_OFFICIAL' : undefined),
    tenantId: overrides.tenantId || (typeof clean?.tenantId === 'string' ? clean.tenantId : undefined),
  };

  const errors: string[] = [];
  const sections: SectionalTitleIngestPayload['dataPayload']['sections'] = [];
  const seenSectionNumbers = new Set<number>();

  rawSections.forEach((row, idx) => {
    const sectionNumber = Number(row.sectionNumber ?? row.section_number);
    const floorAreaM2 = Number(row.floorAreaM2 ?? row.floor_area_m2);
    const participationQuota = Number(row.participationQuota ?? row.participation_quota);

    if (!Number.isInteger(sectionNumber) || sectionNumber <= 0) {
      errors.push(`Section entry #${idx + 1}: sectionNumber must be a positive integer.`);
      return;
    }
    if (seenSectionNumbers.has(sectionNumber)) {
      errors.push(`Section entry #${idx + 1}: duplicate sectionNumber ${sectionNumber}.`);
      return;
    }
    seenSectionNumbers.add(sectionNumber);

    if (!Number.isFinite(floorAreaM2) || floorAreaM2 <= 0) {
      errors.push(`Section ${sectionNumber}: floorAreaM2 must be greater than 0.`);
      return;
    }
    if (!Number.isFinite(participationQuota) || participationQuota <= 0 || participationQuota > 1) {
      errors.push(`Section ${sectionNumber}: participationQuota must be between 0 and 1.`);
      return;
    }

    const rawEuas = Array.isArray(row.exclusiveUseAreas)
      ? (row.exclusiveUseAreas as Array<Record<string, unknown>>)
      : [];
    const exclusiveUseAreas = rawEuas
      .filter((e) => e && typeof e.euaIdentifier === 'string' && e.euaIdentifier.trim() !== '')
      .map((e) => {
        const area = e.floorAreaM2 != null ? Number(e.floorAreaM2) : undefined;
        return {
          euaType: normalizeEuaType(e.euaType),
          euaIdentifier: String(e.euaIdentifier).trim(),
          floorAreaM2: area !== undefined && Number.isFinite(area) && area >= 0 ? area : undefined,
          statutoryOrigin: normalizeStatutoryOrigin(e.statutoryOrigin ?? e.statutory_origin),
          metadata: typeof e.metadata === 'object' && e.metadata !== null ? (e.metadata as Record<string, unknown>) : undefined,
        };
      });

    const rawVal = row.valuationZar ?? row.municipalValuationZar;
    const valuationZar = rawVal != null && Number.isFinite(Number(rawVal)) && Number(rawVal) >= 0 ? Number(rawVal) : undefined;

    sections.push({
      sectionNumber,
      doorNumber: typeof row.doorNumber === 'string' && row.doorNumber.trim() ? row.doorNumber.trim() : undefined,
      floorAreaM2,
      participationQuota,
      floorLevel: typeof row.floorLevel === 'string' && row.floorLevel.trim() ? row.floorLevel.trim() : undefined,
      useType: normalizeUseType(row.useType ?? row.use_type),
      valuationZar,
      exclusiveUseAreas: exclusiveUseAreas.length > 0 ? exclusiveUseAreas : undefined,
      metadata: typeof row.metadata === 'object' && row.metadata !== null ? (row.metadata as Record<string, unknown>) : undefined,
    });
  });

  return finalizeParsedSchedule('json', sections, mergedOverrides, errors, scrubbedPiiFieldCount);
}

function finalizeParsedSchedule(
  format: 'csv' | 'json',
  sections: SectionalTitleIngestPayload['dataPayload']['sections'],
  overrides: SchemeHeaderOverrides,
  errors: string[],
  scrubbedPiiFieldCount: number,
): SectionalScheduleParseResult {
  const warnings: string[] = [];
  const schemeNumber = (overrides.schemeNumber ?? '').trim();
  const name = (overrides.name ?? '').trim();
  const parentErfId = (overrides.parentErfId ?? '').trim();
  const registrationDate = (overrides.registrationDate ?? '').trim() || new Date().toISOString().slice(0, 10);
  const status: SchemeStatus = overrides.status && VALID_SCHEME_STATUSES.has(overrides.status)
    ? overrides.status
    : 'REGISTERED';
  const provenance = overrides.provenance ?? 'DEEDS_OFFICE_OFFICIAL';

  if (!schemeNumber) {
    errors.push('Scheme number is required (format: SS <number>/<year>, e.g. SS 124/2018).');
  } else if (!SCHEME_NUMBER_PATTERN.test(schemeNumber)) {
    errors.push(`Scheme number "${schemeNumber}" must match statutory format "SS <number>/<year>" (e.g. "SS 124/2018").`);
  }

  if (!name) {
    errors.push('Scheme name is required.');
  }
  if (!parentErfId) {
    errors.push('Parent erf identifier is required.');
  }
  if (sections.length === 0) {
    errors.push('At least one valid section is required.');
  }

  const { pqSum, pqIntegrityStatus } = computePqIntegrity(sections);
  const isDraft = status === 'DRAFT';

  if (sections.length > 0 && !isDraft && (pqSum < PQ_TOLERANCE_MIN || pqSum > PQ_TOLERANCE_MAX)) {
    errors.push(
      `Participation Quota sum (${(pqSum * 100).toFixed(4)}%) is outside the statutory tolerance band [${(PQ_TOLERANCE_MIN * 100).toFixed(2)}%, ${(PQ_TOLERANCE_MAX * 100).toFixed(2)}%] under Section 32 of the Sectional Titles Act 95 of 1986.`,
    );
  } else if (pqIntegrityStatus === 'PQ_ROUNDING_DISCREPANCY') {
    warnings.push(
      `PQ sum (${(pqSum * 100).toFixed(4)}%) deviates slightly from 100.00% within the Deeds Office rounding band.`,
    );
  }

  if (scrubbedPiiFieldCount > 0) {
    warnings.push(
      `POPIA privacy filter automatically removed ${scrubbedPiiFieldCount} personal identifying field(s) before preview.`,
    );
  }

  const totalFloorAreaSqm = Number(
    sections.reduce((acc, s) => acc + s.floorAreaM2, 0).toFixed(2),
  );
  const allEuas = sections.flatMap((s) => s.exclusiveUseAreas ?? []);
  const euaCount = allEuas.length;
  const unrecordedEuaCount = allEuas.filter(
    (e) => e.statutoryOrigin === 'BODY_CORPORATE_RULE_UNRECORDED',
  ).length;

  const valid = errors.length === 0;
  const payload: SectionalTitleIngestPayload | null = valid
    ? scrubSectionalTitleFeed({
        schemeNumber,
        parentErfId,
        tenantId: overrides.tenantId || '',
        idempotencyKey: `ingest-${parentErfId}-${schemeNumber}-${sections.length}-${pqSum.toFixed(4)}`,
        provenance,
        dataPayload: {
          scheme: {
            schemeNumber,
            name,
            parentErfId,
            totalSections: sections.length,
            totalFloorAreaSqm,
            registrationDate,
            status,
          },
          sections,
        },
      })
    : null;

  return {
    format,
    valid,
    errors,
    warnings,
    scrubbedPiiFieldCount,
    pqSum,
    pqIntegrityStatus,
    sectionsCount: sections.length,
    totalFloorAreaSqm,
    euaCount,
    unrecordedEuaCount,
    payload,
  };
}

/**
 * Parses and validates a CSV or JSON sectional title schedule with automatic
 * POPIA PII scrubbing.
 */
export function parseSectionalScheduleInput(
  rawText: string,
  overrides: SchemeHeaderOverrides = {},
  explicitFormat?: 'csv' | 'json',
): SectionalScheduleParseResult {
  const trimmed = rawText.trim();
  const format: 'csv' | 'json' =
    explicitFormat ?? (trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'csv');

  if (!trimmed) {
    return {
      format,
      valid: false,
      errors: ['Please upload or paste a CSV or JSON sectional title schedule.'],
      warnings: [],
      scrubbedPiiFieldCount: 0,
      pqSum: 0,
      pqIntegrityStatus: 'PQ_SUM_INTEGRITY_VIOLATION',
      sectionsCount: 0,
      totalFloorAreaSqm: 0,
      euaCount: 0,
      unrecordedEuaCount: 0,
      payload: null,
    };
  }

  return format === 'json'
    ? parseJsonSchedule(trimmed, overrides)
    : parseCsvSchedule(trimmed, overrides);
}
