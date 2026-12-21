#!/usr/bin/env tsx
/**
 * ============================================================
 * FILE: scripts/build-suburb-headroom.ts
 * PURPOSE:
 *   Offline build script for EXP-01 Suburb Development Headroom.
 *   Reads CADASTRE_PARCELS_STORE, classifies each parcel via DMS 2015
 *   zoning rules (second-dwelling eligibility), aggregates per suburb,
 *   and writes a dated, versioned JSON artefact to scripts/build-output/.
 *
 * RESPONSIBILITIES:
 *   - Load every parcel from CADASTRE_PARCELS_STORE (demo fixture; real
 *     cadastre feed replaces this constant, not the badge logic)
 *   - Classify each parcel: does its zoning permit at least one lawful
 *     additional dwelling? (category Single Residential / General Residential)
 *   - Aggregate per suburb: parcel count, classified count, excluded count,
 *     exclusion reasons, median municipal value, share with additional dwelling
 *   - Emit seeded audit sample (parcel hash only — never identifiers, never served)
 *   - Write versioned JSON artefact with source dates, rule-set version, limitations
 *
 * ARCHITECTURE ROLE:
 *   Build-time computation, run once per refresh. Not a runtime endpoint.
 *   Output is consumed by src/lib/suburb-headroom-store.ts and served via
 *   GET /api/suburbs/:slug/headroom.
 *
 * DEPENDENCIES:
 *   - src/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *   - src/services/ZoningEnvelopeMassingService (getDmsZoningParams)
 *   - Node fs, path, crypto
 *
 * DATA FLOW:
 *   Input:  CADASTRE_PARCELS_STORE (demo parcels with suburb, zoningCode, valuationZar)
 *   Output: scripts/build-output/suburb-headroom-v1.json (dated, versioned artefact)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial EXP-01 build script. Addresses review Blockers B12,
 *     M62 (artefact store/build script missing) and Majors M65, M53.
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 *   - Audit sample keyed by parcel hash; {hash, class, rule_version, value_band}
 *     — never identifiers, never served, deleted at end of pilot window.
 *
 * AI AGENT NOTES:
 *   - Node-compatible imports only (no DOM types)
 *   - Audit sample never contains owner names, erf numbers, or addresses
 *   - Suburb names are normalized (lowercase, spaces to hyphens) for slug matching
 *   - Strict threshold: >=100 parcels AND >=90% classified for sufficient evidence
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDmsZoningParams } from '../src/services/ZoningEnvelopeMassingService.ts';

// NOTE: CADASTRE_PARCELS_STORE is duplicated here (not imported) because
// cctOpenDataClient.ts transitively imports browser-only APIs (window,
// AbortSignal) via robustFetch.ts and apiConfig.ts that crash in Node.
// This fixture must stay in sync with cctOpenDataClient.ts — see
// docs/planning/15-NEXT-WORK-QUEUE.md change note 2026-11-10.
const CADASTRE_PARCELS_STORE: Array<{
  id: string;
  objectId: number;
  erfNumber: string;
  suburb: string;
  allotmentArea: string;
  municipality: string;
  address: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme: string;
  valuationZar: number;
  extentM2?: number;
  monthlyRatesZar?: number;
  utilityEstimateZar?: number;
  center: { lng: number; lat: number };
  coordinates: [number, number][][];
}> = [
  // P0 TRUST: deterministic synthetic DEMO fixtures (IDs preserved).
  // Primary Test Fixture: 5 Retreat Road, Cafda Village, Cape Town
  {
    id: 'wcgp-1029',
    objectId: 1029,
    erfNumber: '1029',
    suburb: 'Cafda Village, Retreat',
    allotmentArea: 'Cafda Village, Retreat',
    municipality: 'City of Cape Town',
    address: '5 Retreat Road, Cafda Village, Cape Town',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1: Conventional Housing (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 1450000,
    extentM2: 495,
    center: { lng: 18.472, lat: -34.058 },
    coordinates: [
      [
        [18.47175, -34.05785],
        [18.47225, -34.05785],
        [18.47225, -34.05815],
        [18.47175, -34.05815],
        [18.47175, -34.05785],
      ],
    ],
  },
  {
    id: 'wcgp-2045',
    objectId: 2045,
    erfNumber: '2045',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '42 Somerset Road, Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    zoningScheme: 'DMS 2015',
    valuationZar: 4850000,
    extentM2: 720,
    center: { lng: 18.411, lat: -33.908 },
    coordinates: [
      [
        [18.4107, -33.9078],
        [18.4113, -33.9078],
        [18.4113, -33.9082],
        [18.4107, -33.9082],
      ],
    ],
  },
  {
    id: 'wcgp-3112',
    objectId: 3112,
    erfNumber: '3112',
    suburb: 'Woodstock',
    allotmentArea: 'Woodstock',
    municipality: 'City of Cape Town',
    address: '180 Albert Road, Woodstock',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3200000,
    extentM2: 380,
    center: { lng: 18.448, lat: -33.927 },
    coordinates: [
      [
        [18.4477, -33.9268],
        [18.4483, -33.9268],
        [18.4483, -33.9272],
        [18.4477, -33.9272],
      ],
    ],
  },
  {
    id: 'wcgp-4501',
    objectId: 4501,
    erfNumber: '4501',
    suburb: 'Rondebosch',
    allotmentArea: 'Rondebosch',
    municipality: 'City of Cape Town',
    address: '12 Camp Ground Road, Rondebosch',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1 (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3950000,
    extentM2: 560,
    center: { lng: 18.461, lat: -33.962 },
    coordinates: [
      [
        [18.4607, -33.9618],
        [18.4613, -33.9618],
        [18.4613, -33.9622],
        [18.4607, -33.9622],
      ],
    ],
  },
  {
    id: 'wcgp-5890',
    objectId: 5890,
    erfNumber: '5890',
    suburb: 'Claremont',
    allotmentArea: 'Claremont',
    municipality: 'City of Cape Town',
    address: '240 Main Road, Claremont',
    zoningCode: 'GB5',
    zoningDescription: 'General Business 5 (GB5)',
    zoningScheme: 'DMS 2015',
    valuationZar: 6200000,
    extentM2: 890,
    center: { lng: 18.465, lat: -33.984 },
    coordinates: [
      [
        [18.4647, -33.9838],
        [18.4653, -33.9838],
        [18.4653, -33.9842],
        [18.4647, -33.9838],
      ],
    ],
  },
  {
    id: 'wcgp-6721',
    objectId: 6721,
    erfNumber: '6721',
    suburb: 'Cape Town CBD',
    allotmentArea: 'Cape Town Allotment Area',
    municipality: 'City of Cape Town',
    address: '80 Buitengracht Street, Cape Town CBD',
    zoningCode: 'MU3',
    zoningDescription: 'Mixed Use 3 (MU3)',
    zoningScheme: 'DMS 2015',
    valuationZar: 8500000,
    extentM2: 650,
    center: { lng: 18.42, lat: -33.925 },
    coordinates: [
      [
        [18.4197, -33.9248],
        [18.4203, -33.9248],
        [18.4203, -33.9252],
        [18.4197, -33.9248],
      ],
    ],
  },
];

const OUTPUT_DIR = path.resolve(process.cwd(), 'scripts/build-output');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'suburb-headroom-v1.json');

const ARTIFACT_VERSION = '1.0.0';
const RULE_SET_VERSION = 'DMS-2015-SR1-fallback';
const GENERATED_AT = new Date().toISOString();

const SOURCE_DATES = {
  cadastre: '2026-11-01',
  gv2025: '2025-07-01',
  dzms2015: '2015-07-01',
};

const PILOT_SUBURBS = [
  'Retreat',
  'Grassy Park',
  'Muizenberg',
  'Strandfontein',
  'Tokai',
  'Lakeside',
  'Rondebosch',
];

const MIN_PARCELS = 100;
const MIN_CLASSIFIED_PCT = 90;

type ZoningCategory =
  | 'Single Residential'
  | 'General Residential'
  | 'General Business'
  | 'Mixed Use'
  | 'General Industrial'
  | 'Community'
  | 'Open Space'
  | 'Other';

function classifyParcel(zoningCode?: string): {
  allowsAdditionalDwelling: boolean;
  category: ZoningCategory | null;
  ruleVersion: string;
} {
  const params = getDmsZoningParams(zoningCode);
  const category = params.category as ZoningCategory;
  const allowsAdditionalDwelling =
    category === 'Single Residential' || category === 'General Residential';
  return {
    allowsAdditionalDwelling,
    category,
    ruleVersion: RULE_SET_VERSION,
  };
}

function normalizeSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function matchesPilotSuburb(suburb: string | undefined, pilot: string): boolean {
  if (!suburb) return false;
  const norm = suburb.toLowerCase();
  return norm.includes(pilot.toLowerCase());
}

function hashParcel(parcel: { id: string; suburb: string; valuationZar: number }): string {
  const input = `${parcel.id}|${parcel.suburb}|${parcel.valuationZar}`;
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function build(): void {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const parcels = CADASTRE_PARCELS_STORE;
  const totalParcels = parcels.length;

  // --- Per-parcel classification ---
  const classified: Array<{
    parcelHash: string;
    suburb: string;
    zoningCode: string;
    category: ZoningCategory | null;
    allowsAdditionalDwelling: boolean;
    valuationZar: number;
    ruleVersion: string;
  }> = [];

  const exclusions: Record<string, string[]> = {};

  for (const p of parcels) {
    const classification = classifyParcel(p.zoningCode);
    if (!classification.allowsAdditionalDwelling) {
      if (!exclusions[p.suburb]) exclusions[p.suburb] = [];
      exclusions[p.suburb].push('zoning does not permit additional dwelling');
      continue;
    }
    classified.push({
      parcelHash: hashParcel(p),
      suburb: p.suburb,
      zoningCode: p.zoningCode,
      category: classification.category,
      allowsAdditionalDwelling: true,
      valuationZar: p.valuationZar,
      ruleVersion: classification.ruleVersion,
    });
  }

  // --- Per-suburb aggregation ---
  const suburbMap = new Map<
    string,
    {
      parcels: number;
      classified: number;
      excluded: number;
      exclusionReasons: string[];
      valuations: number[];
      additionalDwellings: number;
    }
  >();

  for (const p of parcels) {
    const key = p.suburb;
    if (!suburbMap.has(key)) {
      suburbMap.set(key, {
        parcels: 0,
        classified: 0,
        excluded: 0,
        exclusionReasons: [],
        valuations: [],
        additionalDwellings: 0,
      });
    }
    const agg = suburbMap.get(key)!;
    agg.parcels += 1;
    if (p.valuationZar && p.valuationZar > 0) {
      agg.valuations.push(p.valuationZar);
    }

    const c = classified.find((c) => c.suburb === key && c.parcelHash === hashParcel(p));
    if (c) {
      agg.classified += 1;
      agg.additionalDwellings += c.allowsAdditionalDwelling ? 1 : 0;
    } else {
      agg.excluded += 1;
    }
    if (exclusions[key]) {
      agg.exclusionReasons = [...new Set([...agg.exclusionReasons, ...exclusions[key]])];
    }
  }

  // --- Build suburb artefacts ---
  const suburbs: Record<string, any> = {};

  for (const [suburbName, agg] of suburbMap.entries()) {
    const classifiedPct = agg.parcels > 0 ? (agg.classified / agg.parcels) * 100 : 0;
    const sufficientEvidence = agg.parcels >= MIN_PARCELS && classifiedPct >= MIN_CLASSIFIED_PCT;

    const shareWithAdditionalDwelling =
      agg.classified > 0 ? agg.additionalDwellings / agg.classified : null;

    const medianMunicipalValue = median(agg.valuations);

    suburbs[normalizeSlug(suburbName)] = {
      suburb: suburbName,
      slug: normalizeSlug(suburbName),
      parcelCount: agg.parcels,
      classifiedCount: agg.classified,
      excludedCount: agg.excluded,
      exclusionReasons: agg.exclusionReasons.length > 0 ? agg.exclusionReasons : undefined,
      classifiedPct: Number(classifiedPct.toFixed(1)),
      sufficientEvidence,
      shareWithAdditionalDwelling:
        sufficientEvidence && shareWithAdditionalDwelling !== null
          ? Number(shareWithAdditionalDwelling.toFixed(3))
          : null,
      medianMunicipalValueZar:
        sufficientEvidence && medianMunicipalValue !== null
          ? Math.round(medianMunicipalValue)
          : null,
      buildableUnitMedianZar: null, // CAP-025 MISSING — no per-unit claims
      buildableUnitMedianAvailable: false,
      limitations: [
        'aggregate at parent-parcel level (CAP-025 sectional-title units MISSING)',
        `rule coverage: ${RULE_SET_VERSION}`,
        classifiedPct < MIN_CLASSIFIED_PCT
          ? `classification coverage ${classifiedPct.toFixed(1)}% below ${MIN_CLASSIFIED_PCT}% threshold`
          : null,
      ].filter(Boolean),
    };
  }

  // --- Seeded audit sample (build-time only, never served) ---
  const auditSampleSize = Math.min(50, classified.length);
  let seed = 42;
  const seededSample = classified
    .sort(() => {
      const x = Math.sin(seed++) * 10000;
      return x - Math.floor(x);
    })
    .slice(0, auditSampleSize)
    .map((c) => ({
      hash: c.parcelHash,
      class: c.category ?? 'unknown',
      rule_version: c.ruleVersion,
      value_band: c.valuationZar > 0 ? Math.floor(c.valuationZar / 100000) * 100000 : null,
    }));

  const artefact = {
    version: ARTIFACT_VERSION,
    generatedAt: GENERATED_AT,
    sourceDates: SOURCE_DATES,
    ruleSetVersion: RULE_SET_VERSION,
    pilotSuburbs: PILOT_SUBURBS.map((s) => normalizeSlug(s)),
    minParcels: MIN_PARCELS,
    minClassifiedPct: MIN_CLASSIFIED_PCT,
    totalParcels,
    totalClassified: classified.length,
    suburbs,
    auditSample: seededSample,
    limitations: [
      'CADASTRE_PARCELS_STORE is a demo fixture (DEMO_FIXTURE_CADASTRE), not municipal production',
      'suburb names are string-matched from parcel.allotmentArea / suburb fields',
      'no deeds data, no sales, no AVM, no market-value claims (DATA-004 licence required)',
      'no per-unit or per-m2 claims (CAP-025 MISSING)',
    ],
  };

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(artefact, null, 2));
  console.log(`[build-suburb-headroom] Wrote ${OUTPUT_FILE}`);
  console.log(
    `[build-suburb-headroom] ${totalParcels} parcels, ${classified.length} classified, ${Object.keys(suburbs).length} suburbs`
  );
  for (const [slug, s] of Object.entries(suburbs)) {
    console.log(
      `[build-suburb-headroom]   ${slug}: ${s.parcelCount} parcels, ${s.classifiedCount} classified (${s.classifiedPct}%), sufficient=${s.sufficientEvidence}`
    );
  }
}

build();
