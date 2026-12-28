/**
 * ============================================================
 * FILE: src/data/coctUdzBoundaries.ts
 * PURPOSE:
 *   Indicative spatial approximations and regulatory metadata for the
 *   City of Cape Town Urban Development Zones (UDZs) promulgated under
 *   Section 13quat of the Income Tax Act No. 58 of 1962 and gazetted by
 *   National Treasury. The polygons below are hand-drawn approximations for
 *   advisory simulation only — NOT the statutory demarcations. Verify any
 *   eligibility claim against the official sources (SARS UDZ Requirements page
 *   and Government Gazettes No. 26866 and No. 36195 in metadata) before relying on it.
 *
 * RESPONSIBILITIES:
 *   - Provide indicative GeoJSON MultiPolygon/Polygon boundary approximations (EPSG:4326)
 *   - Define metadata for 3 primary Cape Town UDZ renewal nodes:
 *       1. Cape Town Inner City & Foreshore (CBD, East City, District Six edge)
 *       2. Woodstock & Salt River Creative Corridor
 *       3. Voortrekker Road Corridor (Maitland, Parow, Bellville CBD)
 *   - Maintain the single source of truth (`SARS_UDZ_METADATA`) for statutory
 *     references, Gazette notice numbers, deemed cost citations, land exclusion
 *     notices, disclaimers, and verified SARS URLs
 *
 * ARCHITECTURE ROLE:
 *   Static GIS dataset and statutory metadata registry consumed by UdzTaxService,
 *   MapLayerRegistry, UdzTaxSimulatorStudio, PropertyOverviewCard, DealsTab,
 *   PropertyPDFReport, proformaExportService, and agent-core tax tools/planners.
 *
 * KEY ELEMENTS:
 *   - SARS_UDZ_METADATA (Canonical Section 13quat statutory registry)
 *   - COCT_UDZ_BOUNDARIES (UdzZoneBoundary[])
 *   - COCT_UDZ_GEOJSON (FeatureCollection)
 *
 * DEPENDENCIES:
 *   - @/types/tax (UdzZoneBoundary)
 *
 * DATA FLOW:
 *   Input:
 *     None (static indicative spatial dataset and statutory metadata)
 *   Output:
 *     Canonical Section 13quat statutory metadata and indicative UDZ geometry approximations
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (Review Hardening): Added Section 13quat(1) land cost exclusion
 *     statutory requirement and Section 13quat(3B) developer deemed cost percentages (55% / 30%).
 *   - 2026-11-11 (S13quat Schedule Correction): Corrected newErection rate metadata to
 *     20% + 8% x 10 succeeding years (11 years) per s13quat(3)(a) (was 20% + 5% x 16 /
 *     17 years) and lowCostResidential to 25% + 13% x 5 + 10% (7 years) per
 *     s13quat(3A)(a) (was 25% + 5% x 15 / 16 years); refurbishment (20% x 5,
 *     s13quat(3)(b)) verified unchanged. Replaced unverified "SARS Interpretation Note
 *     No. 68" citation (no such note exists) with the SARS IT12 Guide to the Urban
 *     Development Zone Allowance plus SARS UDZ web guidance — field renamed
 *     sarsInterpretationNote -> sarsGuideReference; zero external consumers.
 *   - 2026-09-14 (UDZ Task 2): Relabeled dataset as indicative approximations
 *     (boundaryQuality + provenanceNote per zone); removed authoritative/verified
 *     claims — verify against official Government Gazette notices + SARS UDZ page.
 *   - 2026-12-28 (S13quat Statutory Centralization): Consolidated all SARS Section 13quat
 *     statutory strings, Government Gazette No. 26866 (Notice No. 1156, 14 October 2004)
 *     and Maitland extension Gazette No. 36195 (Notice No. 147, 27 February 2013),
 *     Section 13quat(3B)(a)/(b) developer deemed cost citations, Section 13quat(1) land
 *     exclusion copy, disclaimers, and verified HTTP 200 SARS URLs into SARS_UDZ_METADATA.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Polygons are hand-drawn approximations, NOT verified against the CoCT Open
 *     Data Portal or the gazetted demarcation — treat eligibility as indicative.
 *   - All UDZ statutory text, Gazette numbers, and SARS URLs must be imported from
 *     SARS_UDZ_METADATA rather than duplicated across modules.
 * ============================================================
 */

import { UdzZoneBoundary } from '@/types/tax';

export const SARS_UDZ_METADATA = {
  actName: 'Income Tax Act No. 58 of 1962, Section 13quat',
  shortStatute: 'Income Tax Act Section 13quat',
  sectionLabel: 'Section 13quat',
  sarsSectionLabel: 'SARS Section 13quat',
  authority: 'City of Cape Town & South African Revenue Service (SARS)',
  authorityShort: 'SARS / CoCT',
  attribution: 'City of Cape Town & National Treasury (SARS Section 13quat)',
  gazettes: {
    original: {
      number: '26866',
      noticeNumber: '1156',
      publishedDate: '14 October 2004',
      label: 'Government Gazette No. 26866 (Notice No. 1156, 14 October 2004)',
    },
    maitlandExtension: {
      number: '36195',
      noticeNumber: '147',
      publishedDate: '27 February 2013',
      label: 'Government Gazette No. 36195 (Notice No. 147, 27 February 2013 — Maitland extension)',
    },
  },
  gazettedNotice:
    'Government Gazette No. 26866 (Notice No. 1156, 14 October 2004) and Government Gazette No. 36195 (Notice No. 147, 27 February 2013 — Maitland extension)',
  gazetteShortCitation:
    'Government Gazette No. 26866 (14 October 2004) and Government Gazette No. 36195 (27 February 2013)',
  urls: {
    udzRequirements:
      'https://www.sars.gov.za/businesses-and-employers/my-business-and-tax/tax-and-urban-development-zones/udz-requirements/',
    udzGuidePdf:
      'https://www.sars.gov.za/wp-content/uploads/Ops/Guides/Legal-Pub-Guide-IT12-Guide-to-the-Urban-Development-Zone-Allowance.pdf',
  },
  provenanceNote:
    'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26866 (Notice No. 1156, 14 October 2004), Government Gazette No. 36195 (Notice No. 147, 27 February 2013 — Maitland extension), and the SARS Urban Development Zones Requirements page before relying.',
  reportIndicativeWarning:
    'UDZ boundaries in this report are INDICATIVE approximations — verify against Government Gazette No. 26866 (14 October 2004) and Government Gazette No. 36195 (27 February 2013) before any filing.',
  qualifyingPeriodEligible:
    'Section 13quat tax incentive applicable to qualifying building erections and refurbishments.',
  qualifyingPeriodOutside:
    'Property is outside the promulgated CoCT Urban Development Zone boundary.',
  disclaimer:
    'Advisory tax simulation under SARS Section 13quat. Final claims require formal documentation — including a certificate issued by the municipality confirming that the building is located within an urban development zone, and the exclusion of land cost from qualifying expenditure — and verification by a registered tax practitioner.',
  sarsGuideReference:
    'SARS IT12 Guide to the Urban Development Zone Allowance (Issue 10) and SARS "How to work out what to claim" UDZ web guidance (updated 17/06/2026)',
  corporateTaxRate: 0.27,
  defaultDiscountRate: 0.10,
  maxIndividualTaxRate: 0.45,
  rates: {
    refurbishment: {
      annualRate: 0.20,
      periodYears: 5,
      totalPercent: 1.00,
      description: '20% straight-line annual deduction over 5 years on qualifying refurbishment or conversion expenses.'
    },
    newErection: {
      initialRate: 0.20,
      subsequentRate: 0.08,
      subsequentYears: 10,
      periodYears: 11,
      totalPercent: 1.00,
      description: '20% deduction in Year 1, followed by 8% per annum for the next 10 years (100% total over 11 years) — s13quat(3)(a).'
    },
    lowCostResidential: {
      initialRate: 0.25,
      subsequentRate: 0.13,
      subsequentYears: 5,
      finalRate: 0.10,
      finalYear: 7,
      periodYears: 7,
      totalPercent: 1.00,
      description: '25% deduction in Year 1, 13% per annum for the next 5 years, then 10% in the following year (100% total over 7 years) — s13quat(3A)(a).'
    }
  },
  deemedCosts: {
    developerNewErectionPercent: 0.55,
    developerRefurbishmentPercent: 0.30,
    citation: 'Section 13quat(3B)',
    newErectionCitation: 'Section 13quat(3B)(a)',
    refurbishmentCitation: 'Section 13quat(3B)(b)',
    description:
      'Under Section 13quat(3B), when purchasing from a developer, 55% of the purchase price for a new erection (Section 13quat(3B)(a)) or 30% for a refurbishment (Section 13quat(3B)(b)) is deemed qualifying capex.'
  },
  landExclusion: {
    citation: 'Section 13quat(1)',
    title: 'Exclusion of Land Cost (§13quat(1))',
    warning:
      'Statutory Land Cost Exclusion (Section 13quat(1)): Section 13quat accelerated allowances apply solely to the cost of erecting, extending, or refurbishing a building. The cost of acquiring the underlying land is strictly non-qualifying and cannot be amortized for tax write-offs.'
  },
  complianceChecklist: [
    {
      id: 'req-udz-municipal-certificate',
      title: 'Municipal UDZ Location Certificate',
      code: 'UDZ-LOC-CERT',
      description: 'A certificate issued by the municipality confirming that the building is located within an urban development zone, as the Act requires for the s13quat allowance.',
      mandatoryForClaim: true
    },
    {
      id: 'req-udz-tax-practitioner',
      title: 'Registered Tax Practitioner Verification',
      code: 'TAX-PRAC',
      description: 'The allowance must be substantiated and verified by a registered tax practitioner before any claim; SARS form requirements must be confirmed with SARS directly.',
      mandatoryForClaim: true
    },
    {
      id: 'req-udz-building-only',
      title: 'Exclusion of Land Cost (§13quat(1))',
      code: 'LAND-EXCL',
      description: 'Statutory capital allowances apply strictly to qualifying building construction, extension, or refurbishment. Land acquisition costs are strictly excluded from qualifying expenditure.',
      mandatoryForClaim: true
    },
    {
      id: 'req-udz-first-purchaser',
      title: 'First-Purchaser Agreement',
      code: 'FIRST-BUY',
      description: 'If claiming as a buyer from a developer, contract must prove unit was purchased directly from developer without prior occupancy.',
      mandatoryForClaim: false
    },
    {
      id: 'req-udz-commercial-use',
      title: 'Solely for Trade / Income Production',
      code: 'INCOME-PROD',
      description: 'The building or part thereof must be brought into use solely for the purposes of the taxpayer’s trade (e.g. rental income or commercial operations).',
      mandatoryForClaim: true
    }
  ]
} as const;

export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
  {
    id: 'udz-cct-inner-city',
    name: 'Cape Town Inner City & Foreshore UDZ',
    subcouncils: ['Subcouncil 16 (Central)'],
    description: 'Encompasses the Cape Town CBD, Foreshore, East City, and lower Gardens/District Six urban regeneration zone.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SARS_UDZ_METADATA.provenanceNote,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4120, -33.9140],
        [18.4360, -33.9140],
        [18.4410, -33.9240],
        [18.4380, -33.9350],
        [18.4230, -33.9360],
        [18.4140, -33.9310],
        [18.4100, -33.9220],
        [18.4120, -33.9140]
      ]]
    }
  },
  {
    id: 'udz-cct-woodstock-saltriver',
    name: 'Woodstock & Salt River Corridor UDZ',
    subcouncils: ['Subcouncil 16 (Central)'],
    description: 'Historic industrial-to-mixed-use regeneration corridor along Victoria Rd and Albert Rd through Woodstock and Salt River.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SARS_UDZ_METADATA.provenanceNote,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4380, -33.9240],
        [18.4690, -33.9260],
        [18.4730, -33.9370],
        [18.4550, -33.9400],
        [18.4400, -33.9350],
        [18.4380, -33.9240]
      ]]
    }
  },
  {
    id: 'udz-cct-voortrekker-bellville',
    name: 'Voortrekker Road Corridor & Bellville CBD UDZ',
    subcouncils: ['Subcouncil 6 (Bellville)', 'Subcouncil 4 (Parow)'],
    description: 'Primary transit-oriented urban regeneration corridor stretching from Maitland through Parow to Bellville Central Business District.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: SARS_UDZ_METADATA.provenanceNote,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.4780, -33.9220],
        [18.5200, -33.9100],
        [18.5700, -33.9020],
        [18.6380, -33.8940],
        [18.6420, -33.9060],
        [18.5750, -33.9120],
        [18.5150, -33.9240],
        [18.4750, -33.9320],
        [18.4780, -33.9220]
      ]]
    }
  }
];

export const COCT_UDZ_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: COCT_UDZ_BOUNDARIES.map(zone => ({
    type: 'Feature',
    id: zone.id,
    properties: {
      id: zone.id,
      name: zone.name,
      subcouncils: zone.subcouncils.join(', '),
      description: zone.description,
      statutoryAct: SARS_UDZ_METADATA.shortStatute,
      incentiveType: 'Accelerated Building Depreciation'
    },
    geometry: zone.geometry
  }))
};
