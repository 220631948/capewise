/**
 * ============================================================
 * FILE: src/services/agriculturalComplianceService.ts
 * PURPOSE:
 *   Deterministic, fail-closed agricultural statutory compliance screening for
 *   Western Cape provincial farm portions. Covers Subdivision of Agricultural
 *   Land Act 70 of 1970 (SALA) restriction triggers and Department of Water
 *   and Sanitation (DWS) WARMS / National Water Act 36 of 1998 Section 21
 *   water-use verification checklists.
 *
 * RESPONSIBILITIES:
 *   - Screen SALA Act 70 of 1970 §3 triggers without fabricating exemptions
 *   - Build a structured DWS WARMS & NWA Section 21 verification checklist
 *   - Default every missing statutory record to an explicit unverified state
 *   - Provide Western Cape statutory disclaimers for UI and PDF dossiers
 *
 * ARCHITECTURE ROLE:
 *   Pure, I/O-free domain service consumed by dossierModel.ts,
 *   dossierPdfService.ts, and ParcelDetailPage.tsx.
 *
 * KEY ELEMENTS:
 *   - SalaTrigger, SalaComplianceAssessment, screenSalaCompliance
 *   - WarmsChecklistItem, DwsWarmsChecklist, buildDwsWarmsChecklist
 *   - AgriculturalComplianceAssessment, evaluateAgriculturalCompliance
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript domain module)
 *
 * DATA FLOW:
 *   Input:
 *     AgriculturalParcelInput (PRCL_KEY, FARM_NAME, PORTION_NO, RD_name,
 *     DISTRICT, MUNICIPALITY, AREA_M2, zoning, optional verified records)
 *   Output:
 *     Deterministic fail-closed AgriculturalComplianceAssessment
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for Western Cape rural farm due diligence.
 *
 * AI AGENT NOTES:
 *   - Never mark SALA as exempt or WARMS water-use as verified without explicit
 *     verified documentation supplied by the caller.
 *   - Keep copy free of internal engineering or governance jargon.
 * ============================================================
 */

export interface AgriculturalParcelInput {
  prclKey?: string | null;
  farmName?: string | null;
  portionNo?: string | null;
  rdName?: string | null;
  district?: string | null;
  municipality?: string | null;
  areaM2?: number | null;
  zoningCode?: string | null;
  /** Optional explicit ministerial exclusion notice reference, if verified. */
  verifiedSalaExclusionNotice?: string | null;
  /** Optional explicit DWS WARMS registration number, if verified. */
  verifiedWarmsRegistrationNo?: string | null;
  /** Optional explicit NWA §21 Water Use Licence reference, if verified. */
  verifiedWaterUseLicenceNo?: string | null;
}

export type SalaComplianceStatus =
  | 'ministerial_consent_likely_required'
  | 'consent_required_unverified'
  | 'excluded_verified_notice'
  | 'unverified_insufficient_data';

export interface SalaTrigger {
  code: string;
  label: string;
  statutoryReference: string;
  triggered: boolean;
  detail: string;
}

export interface SalaComplianceAssessment {
  status: SalaComplianceStatus;
  statusLabel: string;
  statute: string;
  authority: string;
  requiresMinisterialVerification: boolean;
  triggers: SalaTrigger[];
  advisoryNotice: string;
}

export type WarmsChecklistItemStatus = 'verified' | 'unverified';

export interface WarmsChecklistItem {
  id: string;
  section: string;
  title: string;
  requirement: string;
  status: WarmsChecklistItemStatus;
  evidenceReference: string | null;
}

export interface DwsWarmsChecklist {
  overallStatus: 'unverified_manual_confirmation_required' | 'partially_verified';
  statute: string;
  authority: string;
  verifiedCount: number;
  totalCount: number;
  items: WarmsChecklistItem[];
  advisoryNotice: string;
}

export interface AgriculturalComplianceAssessment {
  sala: SalaComplianceAssessment;
  warms: DwsWarmsChecklist;
  statutoryDisclaimer: string;
}

const NON_URBAN_METRO_REGEX = /city of cape town|cape town metro/i;
const AGRICULTURAL_ZONING_REGEX = /\b(ag|ag1|ag2|agricultural|rural|farm)\b/i;

/**
 * Deterministic, fail-closed screening for Subdivision of Agricultural Land
 * Act 70 of 1970 (SALA) triggers.
 */
export function screenSalaCompliance(
  input: AgriculturalParcelInput
): SalaComplianceAssessment {
  const municipality = (input.municipality ?? '').trim();
  const district = (input.district ?? '').trim();
  const portionNo = (input.portionNo ?? '').trim();
  const zoning = (input.zoningCode ?? '').trim();
  const areaM2 = typeof input.areaM2 === 'number' && Number.isFinite(input.areaM2) && input.areaM2 > 0
    ? input.areaM2
    : null;
  const hasPrclKey = Boolean(input.prclKey && input.prclKey.trim().length > 0);
  const hasFarmIdentity = Boolean(
    hasPrclKey ||
    (input.farmName && input.farmName.trim().length > 0) ||
    (input.rdName && input.rdName.trim().length > 0)
  );

  const isOutsideCapeTownMetro =
    (municipality.length > 0 && !NON_URBAN_METRO_REGEX.test(municipality)) ||
    (district.length > 0 && !NON_URBAN_METRO_REGEX.test(district));
  const isAgriculturalZoning = AGRICULTURAL_ZONING_REGEX.test(zoning);
  const isRemainderOrPortion = /^(re\/|rem\b|ptn\b|\d+\/\d+)/i.test(portionNo);
  const isLargeHolding = areaM2 !== null && areaM2 >= 10_000; // >= 1 hectare

  const triggers: SalaTrigger[] = [
    {
      code: 'SALA_SECTION_3_SUBDIVISION',
      label: 'Subdivision or Undivided Share Restriction',
      statutoryReference: 'Subdivision of Agricultural Land Act 70 of 1970 Section 3(a)-(b)',
      triggered: isOutsideCapeTownMetro || isAgriculturalZoning || hasFarmIdentity,
      detail: isOutsideCapeTownMetro
        ? `Parcel sits in ${municipality || district} outside the metropolitan urban edge; written consent from the Minister of Agriculture is required prior to subdivision, undivided share registration, or sale of a portion.`
        : 'Confirm whether this agricultural holding has been formally excluded from Act 70 of 1970 by proclamation before subdividing or transferring undivided shares.',
    },
    {
      code: 'SALA_SECTION_3_LONG_LEASE',
      label: 'Long-Term Lease & Servitude Restriction',
      statutoryReference: 'Subdivision of Agricultural Land Act 70 of 1970 Section 3(d)',
      triggered: isOutsideCapeTownMetro || isAgriculturalZoning || isLargeHolding,
      detail: 'Leases exceeding 10 years (or renewable beyond 10 years) and rights-of-way/servitudes over agricultural land require prior Ministerial consent unless statutorily excluded.',
    },
    {
      code: 'SALA_SECTION_3_REZONING',
      label: 'Jurisdiction & Rezoning Gate',
      statutoryReference: 'Subdivision of Agricultural Land Act 70 of 1970 Section 3(e)-(f)',
      triggered: isOutsideCapeTownMetro || isAgriculturalZoning,
      detail: 'No town planning scheme or rezoning may be approved over agricultural land without written Ministerial consent and Western Cape Department of Agriculture comment.',
    },
    {
      code: 'SALA_REMAINDER_PARENT_HISTORY',
      label: 'Parent Farm & Portion Lineage Check',
      statutoryReference: 'Chief Surveyor-General & Deeds Registry Verification',
      triggered: isRemainderOrPortion,
      detail: isRemainderOrPortion
        ? `Portion identifier "${portionNo}" indicates a subdivided portion or remainder; inspect the SG diagram and parent title deed for prior Act 70 of 1970 conditions.`
        : 'Portion lineage unverified; obtain the Surveyor-General diagram and title deed endorsements.',
    },
  ];

  const verifiedNotice = input.verifiedSalaExclusionNotice?.trim() || null;

  let status: SalaComplianceStatus;
  let statusLabel: string;

  if (verifiedNotice) {
    status = 'excluded_verified_notice';
    statusLabel = 'Exclusion Notice Supplied (Manual Confirmation Required)';
  } else if (!hasFarmIdentity && !isOutsideCapeTownMetro && !isAgriculturalZoning) {
    status = 'unverified_insufficient_data';
    statusLabel = 'Unverified — Insufficient Parcel Data';
  } else if (isOutsideCapeTownMetro || isAgriculturalZoning || isLargeHolding) {
    status = 'ministerial_consent_likely_required';
    statusLabel = 'Ministerial Consent Likely Required (Unverified)';
  } else {
    status = 'consent_required_unverified';
    statusLabel = 'SALA Status Unverified — Confirm Exclusion Proclamation';
  }

  return {
    status,
    statusLabel,
    statute: 'Subdivision of Agricultural Land Act 70 of 1970',
    authority: 'Department of Agriculture, Land Reform and Rural Development (DALRRD) & Western Cape Department of Agriculture',
    requiresMinisterialVerification: !verifiedNotice,
    triggers,
    advisoryNotice: verifiedNotice
      ? `Caller supplied exclusion reference (${verifiedNotice}). Independently confirm validity against the Government Gazette and title deed endorsements.`
      : 'No verified Act 70 of 1970 exclusion proclamation is on file. Treat this land as subject to Ministerial consent requirements until confirmed by a conveyancer and the Western Cape Department of Agriculture.',
  };
}

/**
 * Builds a deterministic, fail-closed DWS WARMS and National Water Act 36 of 1998
 * Section 21 verification checklist for rural farm due diligence.
 */
export function buildDwsWarmsChecklist(
  input: AgriculturalParcelInput
): DwsWarmsChecklist {
  const warmsNo = input.verifiedWarmsRegistrationNo?.trim() || null;
  const wulNo = input.verifiedWaterUseLicenceNo?.trim() || null;

  const items: WarmsChecklistItem[] = [
    {
      id: 'warms-registration-certificate',
      section: 'DWS WARMS Registry',
      title: 'WARMS Water-Use Registration Certificate',
      requirement: 'Obtain the latest Department of Water and Sanitation (DWS) WARMS registration certificate confirming registered annual volume (m³/year), source, and billing account standing.',
      status: warmsNo ? 'verified' : 'unverified',
      evidenceReference: warmsNo,
    },
    {
      id: 'nwa-section-32-elu',
      section: 'NWA Section 32-35',
      title: 'Existing Lawful Water Use (ELU) Validation & Verification',
      requirement: 'Verify whether historical irrigation or abstraction qualifies as an Existing Lawful Water Use (1996–1998 qualifying period) and request the Breede-Olifants / Berg-Olifants CMA validation letter.',
      status: 'unverified',
      evidenceReference: null,
    },
    {
      id: 'nwa-section-21a-abstraction',
      section: 'NWA Section 21(a)',
      title: 'Taking Water from a Water Resource (Borehole / River)',
      requirement: 'Confirm whether groundwater borehole abstraction or river pumping is authorised under Schedule 1, General Authorisation (GA), ELU, or an active Water Use Licence (WUL).',
      status: wulNo ? 'verified' : 'unverified',
      evidenceReference: wulNo,
    },
    {
      id: 'nwa-section-21b-storage',
      section: 'NWA Section 21(b)',
      title: 'Storing Water (Farm Dams & Reservoirs)',
      requirement: 'Verify dam registration, storage capacity thresholds (General Authorisation vs WUL), and Dam Safety Office compliance under Chapter 12 of the National Water Act.',
      status: 'unverified',
      evidenceReference: null,
    },
    {
      id: 'nwa-section-21ci-watercourse',
      section: 'NWA Section 21(c) & 21(i)',
      title: 'Impeding or Altering Bed, Banks, or Course of a Watercourse',
      requirement: 'Confirm authorisations for any farm bridges, culverts, weirs, pipelines, or cultivation within regulated wetland or riparian buffer zones.',
      status: 'unverified',
      evidenceReference: null,
    },
    {
      id: 'wua-irrigation-board',
      section: 'NWA Chapter 8',
      title: 'Water User Association (WUA) / Irrigation Board Schedule',
      requirement: 'Request a clearance certificate and scheduled hectare allocation letter from the local Irrigation Board or Water User Association confirming zero arrears.',
      status: 'unverified',
      evidenceReference: null,
    },
  ];

  const verifiedCount = items.filter((item) => item.status === 'verified').length;

  return {
    overallStatus:
      verifiedCount > 0 ? 'partially_verified' : 'unverified_manual_confirmation_required',
    statute: 'National Water Act 36 of 1998 (Section 21 & WARMS)',
    authority: 'Department of Water and Sanitation (DWS) & Western Cape Catchment Management Agencies',
    verifiedCount,
    totalCount: items.length,
    items,
    advisoryNotice:
      'Automated DWS WARMS lookups are not connected. Every water-use entitlement must be independently verified with DWS, the relevant Catchment Management Agency, and the seller before making an unconditional offer.',
  };
}

/**
 * Combined deterministic agricultural compliance screening for Western Cape farms.
 */
export function evaluateAgriculturalCompliance(
  input: AgriculturalParcelInput
): AgriculturalComplianceAssessment {
  return {
    sala: screenSalaCompliance(input),
    warms: buildDwsWarmsChecklist(input),
    statutoryDisclaimer:
      'PRELIMINARY AGRICULTURAL SCREENING: This compliance summary is non-authoritative and fails closed where official records are absent. Confirm SALA Act 70 of 1970 status with DALRRD / Western Cape Department of Agriculture and water-use entitlements with DWS WARMS before transacting.',
  };
}
