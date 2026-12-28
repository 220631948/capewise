/**
 * ============================================================
 * FILE: src/data/coctUdzBoundaries.ts
 * PURPOSE:
 *   Indicative spatial approximations and regulatory metadata for the
 *   City of Cape Town Urban Development Zones (UDZs) promulgated under
 *   Section 13quad of the Income Tax Act No. 58 of 1962 and gazetted by
 *   National Treasury. The polygons below are hand-drawn approximations for
 *   advisory simulation only — NOT the statutory demarcations. Verify any
 *   eligibility claim against the official sources (SARS UDZ page and the
 *   Government Gazette notice in metadata) before relying on it.
 *
 * RESPONSIBILITIES:
 *   - Provide indicative GeoJSON MultiPolygon/Polygon boundary approximations (EPSG:4326)
 *   - Define metadata for 3 primary Cape Town UDZ renewal nodes:
 *       1. Cape Town Inner City & Foreshore (CBD, East City, District Six edge)
 *       2. Woodstock & Salt River Creative Corridor
 *       3. Voortrekker Road Corridor (Maitland, Parow, Bellville CBD)
 *   - Maintain statutory references, Gazette notice numbers, and qualifying criteria
 *
 * ARCHITECTURE ROLE:
 *   Static GIS dataset consumed by UdzTaxService, MapLayerRegistry, and
 *   UdzTaxSimulatorStudio.
 *
 * KEY ELEMENTS:
 *   - COCT_UDZ_BOUNDARIES (UdzZoneBoundary[])
 *   - COCT_UDZ_GEOJSON (FeatureCollection)
 *   - SARS_UDZ_METADATA (Statutory rules and compliance guidelines)
 *
 * DEPENDENCIES:
 *   - @/types/tax (UdzZoneBoundary)
 *
 * DATA FLOW:
 *   Input:
 *     None (static indicative spatial dataset)
 *   Output:
 *     Indicative UDZ geometry approximations and metadata
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (Review Hardening): Added Section 13quad(1) land cost exclusion
 *     statutory requirement and Section 13quad(3) developer deemed cost percentages (55% / 30%).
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
 *     claims — verify against Gazette No. 26860 + SARS UDZ page.
 *   - 2026-12-28 (S13quat Compliance Hardening): Added 2030-03-31 sunsetDate,
 *     s13quat(3A)(b) lowCostResidentialRefurbishment (25% x 4 yrs), s13quat(1)
 *     low-cost unit cost & rental caps, 1,000 m² floor area threshold, 20%
 *     developer refurbishment spend threshold, and UDZ 1–4 5-year retention rules.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
 *   - Polygons are hand-drawn approximations, NOT verified against the CoCT Open
 *     Data Portal or the gazetted demarcation — treat eligibility as indicative.
 * ============================================================
 */

import { UdzZoneBoundary } from '@/types/tax';

export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
  {
    id: 'udz-cct-inner-city',
    name: 'Cape Town Inner City & Foreshore UDZ',
    subcouncils: ['Subcouncil 16 (Central)'],
    description: 'Encompasses the Cape Town CBD, Foreshore, East City, and lower Gardens/District Six urban regeneration zone.',
    boundaryQuality: 'indicative-approximate',
    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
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
    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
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
    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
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
      statutoryAct: 'Income Tax Act Section 13quad',
      incentiveType: 'Accelerated Building Depreciation'
    },
    geometry: zone.geometry
  }))
};

export const SARS_UDZ_METADATA = {
  actName: 'Income Tax Act No. 58 of 1962, Section 13quad',
  gazettedNotice: 'Government Gazette No. 26860 (City of Cape Town Urban Development Zone)',
  sarsGuideReference: 'SARS IT12 Guide to the Urban Development Zone Allowance (Issue 10) and SARS "How to work out what to claim" UDZ web guidance (updated 17/06/2026)',
  sunsetDate: '2030-03-31',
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
    },
    lowCostResidentialRefurbishment: {
      annualRate: 0.25,
      periodYears: 4,
      totalPercent: 1.00,
      description: '25% straight-line annual deduction over 4 years on qualifying low-cost residential refurbishment or conversion expenses — s13quat(3A)(b).'
    }
  },
  lowCostResidentialCaps: {
    apartmentMaxCostZar: 350000,
    buildingMaxCostZar: 300000,
    maxMonthlyRentalPercent: 0.01,
    description: 'Under s13quat(1), a low-cost residential unit may not exceed R350,000 for an apartment or R300,000 for a freestanding building, and monthly rental may not exceed 1% of cost (plus proportionate share of land cost).'
  },
  deemedCosts: {
    developerNewErectionPercent: 0.55,
    developerRefurbishmentPercent: 0.30,
    description: 'Under s13quad(3), when purchasing from a developer, 55% of the purchase price for a new erection or 30% for a refurbishment is deemed qualifying capex.'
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
      title: 'Exclusion of Land Cost (§13quad(1))',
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
    },
    {
      id: 'req-udz-floor-area',
      title: 'Minimum 1,000 m² Floor Area Threshold (§13quat(2))',
      code: 'FLOOR-1000M2',
      description: 'The building erected, extended, added to, or improved must have a total floor area of at least 1,000 m² (or be a part purchased from a developer whose qualifying project meets the 1,000 m² threshold).',
      mandatoryForClaim: true
    },
    {
      id: 'req-udz-dev-refurb-threshold',
      title: 'Developer Refurbishment 20% Spend Threshold (§13quat(3B))',
      code: 'DEV-REFURB-20',
      description: 'When purchasing a refurbished building or part from a developer (30% deemed capex), the developer must have incurred refurbishment expenditure of at least 20% of the purchase price.',
      mandatoryForClaim: false
    },
    {
      id: 'req-udz-sunset-date',
      title: 'Statutory Sunset Date (31 March 2030)',
      code: 'SUNSET-2030',
      description: 'The qualifying building or part thereof must be brought into use for the purposes of trade on or before 31 March 2030 (2030-03-31) to qualify for the Section 13quat allowance.',
      mandatoryForClaim: true
    },
    {
      id: 'req-udz-sars-forms',
      title: 'Mandatory SARS UDZ Forms (UDZ 1 to UDZ 4 — 5-Year Retention)',
      code: 'UDZ-1-4',
      description: 'Retain mandatory SARS UDZ 1 (deduction claim), UDZ 2 (purchase from developer), UDZ 3 (developer certificate), and UDZ 4 (developer information) forms for at least 5 years for SARS audit verification.',
      mandatoryForClaim: true
    }
  ]
};
