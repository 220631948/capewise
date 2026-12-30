/**
 * ============================================================
 * FILE: src/agent-core/planner/deterministicPlanner.ts
 * PURPOSE:
 *   Deterministic, rule-based intent planner for the CapeWise agent. It maps
 *   a natural-language query (English only) plus structured hints (center,
 *   radiusMeters, erfNo) to an AgentPlan of tool steps. V0 is intentionally
 *   small: four intents (parcels_in_buffer, zoning_at_point,
 *   valuation_lookup, tax_udz_inquiry) and an explicit fallback (unknown).
 *
 * RESPONSIBILITIES:
 *   - Normalize the query and classify intent by keyword rules.
 *   - Extract radius (meters/metres) and center from hints when present;
 *     the demo supplies center + radius so geocoding is deferred.
 *   - Emit ordered, dependency-consistent plans:
 *       parcels_in_buffer -> [spatial_buffer, cct_parcels(buffer), spatial_intersection, evidence_compile]
 *       zoning_at_point   -> [cct_zoning, evidence_compile]
 *       valuation_lookup  -> [cct_valuations, evidence_compile]
 *       tax_udz_inquiry   -> [tax_udz_simulator, evidence_compile]
 *     (tax step input comes from extractTaxInputs with validated defaults).
 *   - Return a drop-through plan for 'unknown' with a single text evidence_carry
 *     step so the loop can still answer with a general-knowledge badge (D14).
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the AgentEngine loop; strengths are determinism, auditability,
 *   and zero inference cost. A later planner can re-use the same types when an
 *   LLM-based planner lands in Phase 2.
 *
 * KEY ELEMENTS:
 *   - plan(query, hints): (RunRequest) => AgentPlan
 *   - classifyIntent(query): AgentIntent
 *   - extractRadiusMeters(query): number | undefined
 *   - extractTaxInputs(query): { capexZar, projectType }
 *
 * DEPENDENCIES:
 *   - ../types (AgentPlan, AgentIntent, AgentPlanStep, RunRequest, LngLat)
 *   - ../../types/tax (UdzProjectType, type-only)
 *
 * DATA FLOW:
 *   Input:
 *     RunRequest { query, center?, radiusMeters?, erfNo? }
 *   Output:
 *     AgentPlan { intent, query, steps[] }
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 rules cover the POC 6 demo query only; keyword lists are
 *     conservative so the fallback path remains reachable.
 *   - 2026-09-14: Added tax_udz_inquiry intent mapping to tax_udz_simulator tool.
 *   - 2026-09-14 (UDZ Task 3): extractTaxInputs parses capex/projectType from
 *     the NL query (validated defaults R10m/refurbishment); plan() tax branch
 *     consumes it instead of hardcoded inputs.
 *   - 2026-12-06 (Beyond Limits Cycle 2): Added development_precedent,
 *     heritage_status, flood_risk_check, comparable_sales, and multi-step
 *     parcel_due_diligence intents with extractErfAndSuburb() & extractYearBuilt().
 *   - 2026-12-25: Bounded TAX_AMOUNT_PATTERN quantifiers and added leading
 *     boundary lookbehind to eliminate polynomial ReDoS on repeated digits.
 *   - 2026-12-29: Bounded AREA_SQM_PATTERN and HEIGHT_METERS_PATTERN with
 *     leading non-digit lookbehind to eliminate polynomial ReDoS alerts.
 *
 * AI AGENT NOTES:
 *   - Do not invent intents or tools here that the registry does not expose;
 *     keep step toolName values inside CREW_TOOLS_TABLE below.
 *   - Always include the terminal evidence_compile step so evidence and
 *     answer stay linked (D14/D15).
 * ============================================================
 */
import type {
  AgentIntent,
  AgentPlan,
  AgentPlanStep,
  RunRequest,
} from '../types';
import type { UdzProjectType } from '../../types/tax';
import type {
  CoctRatesCategory,
  CoctWaterMeterSizeMm,
} from '../../services/municipalRatesService';

const INTENT_KEYWORDS: Record<Exclude<AgentIntent, 'unknown'>, string[]> = {
  parcels_in_buffer: [
    'parcels within',
    'within ',
    'near rail',
    'rail stations',
    '500m',
    'buffer',
  ],
  zoning_at_point: ['zoning', 'zoned', 'land use', 'zone at'],
  valuation_lookup: ['valuation', 'value of', 'market value'],
  municipal_rates_estimate: [
    'municipal rates',
    'property rates',
    'monthly rates',
    'annual rates',
    'rates estimate',
    'rates comparison',
    'post-sapoa',
    'sapoa',
    'fy2025',
    'fy2026',
    'rates',
  ],
  tax_udz_inquiry: [
    'tax',
    'udz',
    'section 13quad',
    '13quad',
    'depreciation',
    'amortization',
    'tax incentive',
    'write-off',
    'urban development zone',
  ],
  development_precedent: [
    'precedent',
    'building plan',
    'building plans',
    'approval history',
    'approved plans',
    'plan approvals',
  ],
  heritage_status: [
    'heritage',
    'hpoz',
    'section 34',
    'nhra',
    'conservation area',
    'historic',
  ],
  flood_risk_check: [
    'flood',
    'coastal setback',
    'stormwater',
    'sea level',
    'floodplain',
  ],
  comparable_sales: [
    'comparable',
    'comparable parcels',
    'comparables',
    'comps',
    'nearby parcels',
    'similar plots',
    'similar properties',
  ],
  parcel_due_diligence: [
    'due diligence',
    'feasibility',
    'full assessment',
    'full check',
    'planning check',
    'developer check',
  ],
  valuation_estimate: [
    'valuation estimate',
    'estimate market value',
    'estimate value',
    'avm',
    'appraise',
    'appraisal',
  ],
  site_assembly_evaluate: [
    'site assembly',
    'merge parcels',
    'assemble parcels',
    'rezoning lift',
    'bulk lift',
  ],
  consolidation_yield: [
    'consolidation yield',
    'consolidate parcels',
    'unutilized bulk',
    'rezoning ladder',
    'consolidation uplift',
  ],
  parcel_mcda_compare: [
    'mcda',
    'compare parcels',
    'rank parcels',
    'rank candidate sites',
    'comparison dossier',
    'rank sites',
  ],
  planning_prescreen: [
    'prescreen',
    'pre-screen',
    'development prescreen',
    'statutory prescreen',
    'proposal screening',
  ],
  bylaw_rag_inquiry: [
    'mpbl',
    'dms 2015',
    'dms ',
    'bylaw',
    'by-law',
    'section 99',
    'section 42',
    'spluma',
    'departure',
    'height rule',
    'height rules',
    'setback rule',
    'setback rules',
    'coverage rule',
    'floor factor',
    'parcel notes',
    'property notes',
    'field notes',
    'saved notes',
    'prior notes',
    'team notes',
    'field observations',
    'inspection notes',
  ],
};

export function classifyIntent(query: string): AgentIntent {
  const norm = query.toLowerCase();
  const scores: Record<Exclude<AgentIntent, 'unknown'>, number> = {
    parcels_in_buffer: 0,
    zoning_at_point: 0,
    valuation_lookup: 0,
    municipal_rates_estimate: 0,
    tax_udz_inquiry: 0,
    development_precedent: 0,
    heritage_status: 0,
    flood_risk_check: 0,
    comparable_sales: 0,
    parcel_due_diligence: 0,
    valuation_estimate: 0,
    site_assembly_evaluate: 0,
    consolidation_yield: 0,
    parcel_mcda_compare: 0,
    planning_prescreen: 0,
    bylaw_rag_inquiry: 0,
  };
  for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS) as [
    Exclude<AgentIntent, 'unknown'>,
    string[],
  ][]) {
    for (const keyword of keywords) {
      if (norm.includes(keyword)) {
        scores[intent] += 1;
      }
    }
  }
  // Composite due diligence wins when explicitly requested alongside domain words.
  if (scores.parcel_due_diligence > 0) {
    return 'parcel_due_diligence';
  }
  // Explicit comparable-property queries outrank generic "within <radius>" buffer matching.
  if (scores.comparable_sales > 0) {
    return 'comparable_sales';
  }
  // Explicit municipal rates queries outrank valuation_lookup even when "market value" is mentioned.
  if (scores.municipal_rates_estimate > 0) {
    return 'municipal_rates_estimate';
  }
  // Explicit AVM/valuation-estimate queries outrank generic municipal valuation_lookup.
  if (scores.valuation_estimate > 0) {
    return 'valuation_estimate';
  }
  const best = (Object.entries(scores) as [AgentIntent, number][]).sort(
    (a, b) => b[1] - a[1]
  )[0];
  return best[1] > 0 ? best[0] : 'unknown';
}

export function extractYearBuilt(query: string): number | undefined {
  const match = query.match(/\b(?:built|constructed|year\s*built|from)\s+(?:in\s+)?(18\d{2}|19\d{2}|20[0-2]\d)\b/i);
  if (!match) return undefined;
  const yr = Number(match[1]);
  const currentYear = new Date().getFullYear();
  return Number.isFinite(yr) && yr >= 1800 && yr <= currentYear ? yr : undefined;
}

export function extractErfAndSuburb(
  query: string,
  request?: Pick<RunRequest, 'erfNo' | 'suburb'>
): { erfNo?: string; suburb?: string } {
  const erfMatch = query.match(/\berf\s+(\d+(?:-re)?)\b/i);
  const erfNo = request?.erfNo?.trim() || (erfMatch ? erfMatch[1].toUpperCase() : undefined);

  let suburb = request?.suburb?.trim() || undefined;
  if (!suburb) {
    const subMatch = query.match(
      /\b(?:in|at)\s+([A-Za-z][A-Za-z\s'-]{1,40}?)(?:\s*$|[.,;?!]|\s+(?:built|year|for|with|and|on)\b)/i
    );
    if (subMatch) {
      const candidate = subMatch[1].trim();
      if (candidate.length >= 2 && !/^cape town cbd$/i.test(candidate)) {
        suburb = candidate.toUpperCase();
      }
    }
  }

  return { erfNo, suburb };
}

export function extractRadiusMeters(query: string): number | undefined {
  const match = query.match(/within\s+(\d+)\s*(?:m|meters|metres)?/i);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function extractBylawHints(query: string): {
  zoningCodes?: string[];
  sectionRef?: string;
} {
  const zoningMatches = new Set<string>();
  for (const m of query.matchAll(
    /\b(SR1|SR2|GR1|GR2|GR3|GR4|GR5|GR6|GB1|GB2|GB3|GB4|GB5|GB6|GB7|MU1|MU2|MU3|CO1|CO2|GI1|GI2|TR1|TR2|OS1|OS2|AG)\b/gi
  )) {
    zoningMatches.add(m[1].toUpperCase());
  }
  const secMatch = query.match(/\b((?:section|item)\s+\d+(?:\([a-z0-9]+\))?(?:-\d+)?)\b/i);
  return {
    ...(zoningMatches.size > 0 ? { zoningCodes: Array.from(zoningMatches) } : {}),
    ...(secMatch ? { sectionRef: secMatch[1] } : {}),
  };
}

export const DEFAULT_TAX_CAPEX_ZAR = 10_000_000;
export const MAX_TAX_CAPEX_ZAR = 10_000_000_000;

// Strictly bounded amount pattern (linear time, no unbounded quantifiers or
// overlapping digit groups): leading non-alphanumeric boundary, optional `R`
// prefix, digits with optional commas/decimals and optional sign (so
// `R-5m` is seen and rejected, not silently re-read as `5m`), optional
// k/m/b or thousand/million/billion multiplier, word boundary so
// `13quad` never parses as an amount.
const TAX_AMOUNT_PATTERN =
  /(?<![\dA-Za-z])(?:R\s?)?(-?\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/gi;

// Strictly bounded area and height patterns (linear time, no unbounded
// quantifiers): leading non-digit boundary prevents quadratic backtracking
// on long digit runs.
const AREA_SQM_PATTERN =
  /(?<!\d)(\d{1,9}(?:\.\d{1,4})?)\s{0,4}(?:m2|m²|sqm)(?![A-Za-z0-9])/i;
const HEIGHT_METERS_PATTERN = /(?<!\d)(\d{1,4}(?:\.\d{1,3})?)\s{0,4}m\b/i;

const TAX_AMOUNT_MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  million: 1_000_000,
  b: 1_000_000_000,
  billion: 1_000_000_000,
};

const TAX_REFURB_KEYWORDS = [
  'refurbish',
  'renovat',
  'convert',
  'upgrade',
  'fit-out',
  'fit out',
];

const TAX_NEW_BUILD_KEYWORDS = [
  'new build',
  'new erection',
  'erect',
  'construct',
  'develop',
];

const TAX_LOW_COST_KEYWORDS = [
  'low-cost',
  'low cost',
  'affordable',
  'rdp',
  'low-income',
  'low income',
];

function extractTaxCapexZar(query: string): number {
  for (const match of query.matchAll(TAX_AMOUNT_PATTERN)) {
    const raw = match[1].replace(/,/g, '');
    if (raw === '' || raw === '.' || raw === '-' || raw === '-.') continue;
    const amount = Number(raw);
    if (!Number.isFinite(amount)) continue;
    const suffix = (match[2] ?? '').toLowerCase();
    const multiplier = suffix === '' ? 1 : TAX_AMOUNT_MULTIPLIERS[suffix];
    if (multiplier === undefined || !Number.isFinite(multiplier)) continue;
    const value = Math.round(amount * multiplier);
    if (Number.isFinite(value) && value > 0 && value <= MAX_TAX_CAPEX_ZAR) {
      return value;
    }
  }
  return DEFAULT_TAX_CAPEX_ZAR;
}

function extractTaxProjectType(query: string): UdzProjectType {
  const norm = query.toLowerCase();
  if (TAX_LOW_COST_KEYWORDS.some((k) => norm.includes(k))) {
    return 'low_cost_residential';
  }
  if (TAX_REFURB_KEYWORDS.some((k) => norm.includes(k))) {
    return 'refurbishment';
  }
  if (TAX_NEW_BUILD_KEYWORDS.some((k) => norm.includes(k))) {
    return 'new_erection';
  }
  return 'refurbishment';
}

export function extractTaxInputs(query: string): {
  capexZar: number;
  projectType: UdzProjectType;
} {
  return {
    capexZar: extractTaxCapexZar(query),
    projectType: extractTaxProjectType(query),
  };
}

const VALID_RATES_METER_SIZES = new Set<number>([15, 20, 25, 40, 50, 80, 100, 150]);

const RATES_AMOUNT_PATTERN =
  /(?<![\dA-Za-z])(R\s?)?(-?\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/gi;

const RATES_INDUSTRIAL_KEYWORDS = ['industrial', 'warehouse', 'factory', 'manufacturing'];
const RATES_COMMERCIAL_KEYWORDS = [
  'commercial',
  'business',
  'office',
  'retail',
  'mixed use',
  'mixed-use',
];
const RATES_RESIDENTIAL_KEYWORDS = [
  'residential',
  'home',
  'house',
  'apartment',
  'flat',
  'townhouse',
  'dwelling',
];

function extractRatesMarketValueZar(query: string): number | undefined {
  // Strip fiscal year markers, erf numbers, meter sizes, and coordinates so
  // they are never mistaken for ZAR valuations.
  const sanitized = query
    .replace(/\bFY\s*20\d{2}(?:\/\d{2})?\b/gi, ' ')
    .replace(/\b20\d{2}\/\d{2}\b/g, ' ')
    .replace(/\berf\s+\d+(?:-re)?\b/gi, ' ')
    .replace(/\b\d{1,3}\s*mm\b/gi, ' ')
    .replace(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g, ' ');

  for (const match of sanitized.matchAll(RATES_AMOUNT_PATTERN)) {
    const hasCurrencyPrefix = Boolean(match[1]);
    const raw = match[2].replace(/,/g, '');
    if (raw === '' || raw === '.' || raw === '-' || raw === '-.') continue;
    const amount = Number(raw);
    if (!Number.isFinite(amount)) continue;
    const suffix = (match[3] ?? '').toLowerCase();
    const multiplier = suffix === '' ? 1 : TAX_AMOUNT_MULTIPLIERS[suffix];
    if (multiplier === undefined || !Number.isFinite(multiplier)) continue;
    if (!hasCurrencyPrefix && suffix === '' && amount < 50_000) continue;
    const value = Math.round(amount * multiplier);
    if (Number.isFinite(value) && value > 0 && value <= MAX_TAX_CAPEX_ZAR) {
      return value;
    }
  }
  return undefined;
}

function extractRatesCategory(query: string): CoctRatesCategory | undefined {
  const norm = query.toLowerCase();
  if (RATES_INDUSTRIAL_KEYWORDS.some((k) => norm.includes(k))) {
    return 'industrial';
  }
  if (RATES_COMMERCIAL_KEYWORDS.some((k) => norm.includes(k))) {
    return 'commercial';
  }
  if (RATES_RESIDENTIAL_KEYWORDS.some((k) => norm.includes(k))) {
    return 'residential';
  }
  return undefined;
}

function extractRatesMeterSizeMm(query: string): CoctWaterMeterSizeMm | undefined {
  const match = query.match(/\b(\d{2,3})\s*mm\b/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return VALID_RATES_METER_SIZES.has(parsed)
    ? (parsed as CoctWaterMeterSizeMm)
    : undefined;
}

export function extractRatesInputs(query: string): {
  marketValueZar?: number;
  category?: CoctRatesCategory;
  compareFy2025: boolean;
  includeFixedUtilities: boolean;
  meterSizeMm?: CoctWaterMeterSizeMm;
} {
  return {
    marketValueZar: extractRatesMarketValueZar(query),
    category: extractRatesCategory(query),
    compareFy2025: true,
    includeFixedUtilities: true,
    meterSizeMm: extractRatesMeterSizeMm(query),
  };
}

export function plan(request: RunRequest): AgentPlan {
  const query = request.query.trim();
  const intent = classifyIntent(query);
  const radiusMeters =
    request.radiusMeters ?? extractRadiusMeters(query) ?? 500;
  const center = request.center;

  const steps: AgentPlanStep[] = [];

  if (intent === 'parcels_in_buffer') {
    if (!center) {
      return fallback(query, 'parcels_in_buffer', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'spatial_buffer',
      input: { center, radiusMeters },
      rationale: 'Radial buffer around the requested center.',
    });
    steps.push({
      stepId: '2',
      toolName: 'cct_parcels',
      input: { polygonJson: { $step: '1', field: 'geometry' }, maxFeatures: 200 },
      rationale: 'Fetch parcels intersecting the buffer from the CoCT Property layer.',
    });
    steps.push({
      stepId: '3',
      toolName: 'spatial_intersection',
      input: {
        parcels: { $step: '2' },
        buffer: { $step: '1' },
      },
      rationale: 'Filter fetched parcels down to the buffer.',
    });
  } else if (intent === 'zoning_at_point') {
    if (!center) {
      return fallback(query, 'zoning_at_point', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'cct_zoning',
      input: { lngLat: center },
      rationale: 'Resolve the zoning code at the queried point.',
    });
  } else if (intent === 'valuation_lookup') {
    steps.push({
      stepId: '1',
      toolName: 'cct_valuations',
      input: { lngLat: center, maxFeatures: 10 },
      rationale: 'Fetch parcel valuation attributes near the queried point.',
    });
  } else if (intent === 'municipal_rates_estimate') {
    const ratesInputs = extractRatesInputs(query);
    const baseRatesInput: Record<string, unknown> = {
      compareFy2025: ratesInputs.compareFy2025,
      includeFixedUtilities: ratesInputs.includeFixedUtilities,
    };
    if (ratesInputs.marketValueZar !== undefined) {
      baseRatesInput.marketValueZar = ratesInputs.marketValueZar;
    }
    if (ratesInputs.category !== undefined) {
      baseRatesInput.category = ratesInputs.category;
    }
    if (ratesInputs.meterSizeMm !== undefined) {
      baseRatesInput.meterSizeMm = ratesInputs.meterSizeMm;
    }

    if (center && ratesInputs.marketValueZar === undefined) {
      // Parcel-anchored query missing a market value: resolve zoning & registry
      // metadata first, then report inferred category and prompt for ZAR value.
      steps.push({
        stepId: '1',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve parcel DMS zoning code to infer CoCT municipal rating category.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_valuations',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve CoCT parcel registry metadata near the selected parcel.',
      });
      steps.push({
        stepId: '3',
        toolName: 'coct_municipal_rates',
        input: {
          ...baseRatesInput,
          zoningCode: { $step: '1', field: 'zoneCode', optional: true },
        },
        rationale:
          'Report inferred rating category and prompt for a ZAR market value.',
      });
    } else if (center && ratesInputs.category === undefined) {
      // Map-anchored rates query with omitted category: chain cct_zoning -> coct_municipal_rates.
      steps.push({
        stepId: '1',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve parcel DMS zoning code to infer CoCT municipal rating category.',
      });
      steps.push({
        stepId: '2',
        toolName: 'coct_municipal_rates',
        input: {
          ...baseRatesInput,
          zoningCode: { $step: '1', field: 'zoneCode', optional: true },
        },
        rationale:
          'Estimate FY2025 vs FY2026/27 post-SAPOA municipal rates using the inferred zoning category.',
      });
    } else {
      // Non-spatial or explicit-category rates query: invoke coct_municipal_rates directly.
      steps.push({
        stepId: '1',
        toolName: 'coct_municipal_rates',
        input: baseRatesInput,
        rationale:
          'Estimate FY2025 vs FY2026/27 post-SAPOA City of Cape Town municipal rates.',
      });
    }
  } else if (intent === 'tax_udz_inquiry') {
    const { capexZar, projectType } = extractTaxInputs(query);
    steps.push({
      stepId: '1',
      toolName: 'tax_udz_simulator',
      input: {
        capexZar,
        projectType,
        coord: center,
      },
      rationale: 'Simulate SARS Section 13quad tax depreciation and assess CoCT UDZ spatial eligibility.',
    });
  } else if (intent === 'development_precedent') {
    const { erfNo, suburb } = extractErfAndSuburb(query, request);
    if (erfNo && suburb) {
      steps.push({
        stepId: '1',
        toolName: 'development_precedent',
        input: { erfNo, suburb },
        rationale: 'Query official CoCT Building Plan Approvals 2014–2026 register for erf + suburb.',
      });
    } else if (center) {
      steps.push({
        stepId: '1',
        toolName: 'cct_valuations',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve erf number and suburb at queried point before precedent lookup.',
      });
    } else {
      return fallback(query, 'development_precedent', 'erfNo and suburb (or center coordinates) are required');
    }
  } else if (intent === 'heritage_status') {
    if (!center) {
      return fallback(query, 'heritage_status', 'center coordinates are required');
    }
    const yearBuilt = extractYearBuilt(query);
    steps.push({
      stepId: '1',
      toolName: 'heritage_lookup',
      input: yearBuilt !== undefined ? { center, yearBuilt } : { center },
      rationale: 'Evaluate live CoCT HPOZ overlay (ODP_SPLIT_3) and NHRA Section 34 structure age protection.',
    });
  } else if (intent === 'flood_risk_check') {
    if (!center) {
      return fallback(query, 'flood_risk_check', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'flood_risk',
      input: { center, includeCoastalSetback: true },
      rationale: 'Run Tier-0 flood and coastal setback pre-screen.',
    });
  } else if (intent === 'comparable_sales') {
    if (!center) {
      return fallback(query, 'comparable_sales', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'cct_comparables',
      input: { center, radiusMeters, maxFeatures: 10 },
      rationale: 'Query nearby comparable parcels from the CoCT Property FeatureServer.',
    });
  } else if (intent === 'parcel_due_diligence') {
    if (!center) {
      return fallback(query, 'parcel_due_diligence', 'center coordinates are required');
    }
    const yearBuilt = extractYearBuilt(query);
    const { erfNo, suburb } = extractErfAndSuburb(query, request);
    steps.push({
      stepId: '1',
      toolName: 'cct_zoning',
      input: { lngLat: center },
      rationale: 'Resolve official DMS zoning designation.',
    });
    steps.push({
      stepId: '2',
      toolName: 'cct_valuations',
      input: { lngLat: center, maxFeatures: 5 },
      rationale: 'Resolve official parcel erf, suburb, and ward metadata.',
    });
    steps.push({
      stepId: '3',
      toolName: 'heritage_lookup',
      input: yearBuilt !== undefined ? { center, yearBuilt } : { center },
      rationale: 'Evaluate HPOZ heritage overlay (DATA-022) and NHRA Section 34 status.',
    });
    steps.push({
      stepId: '4',
      toolName: 'flood_risk',
      input: { center, includeCoastalSetback: true },
      rationale: 'Run flood and coastal setback pre-screen.',
    });
    if (erfNo && suburb) {
      steps.push({
        stepId: '5',
        toolName: 'development_precedent',
        input: { erfNo, suburb },
        rationale: 'Join official CoCT Building Plan Approvals history for erf and suburb.',
      });
    }
  } else if (intent === 'valuation_estimate') {
    const areaMatch = query.match(AREA_SQM_PATTERN);
    const parcelAreaSqm = areaMatch ? Math.max(1, Math.round(Number(areaMatch[1]))) : 500;
    const zoneMatch = query.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3])\b/i);
    steps.push({
      stepId: '1',
      toolName: 'valuation_estimate',
      input: {
        parcelAreaSqm,
        ...(zoneMatch ? { zoning: zoneMatch[1].toUpperCase() } : {}),
        ...(center ? { coordinates: center } : {}),
      },
      rationale: 'Estimate property market value and rank comparable sales deterministically.',
    });
  } else if (intent === 'site_assembly_evaluate') {
    const zoneMatch = query.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3])\b/i);
    steps.push({
      stepId: '1',
      toolName: 'site_assembly_evaluate',
      input: {
        parcels: [],
        proposedZoningCode: zoneMatch ? zoneMatch[1].toUpperCase() : 'GR4',
      },
      rationale: 'Evaluate multi-parcel site assembly geometry and rezoning bulk lift.',
    });
  } else if (intent === 'consolidation_yield') {
    const zoneMatch = query.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3])\b/i);
    steps.push({
      stepId: '1',
      toolName: 'consolidation_yield',
      input: {
        parcels: [],
        ...(zoneMatch ? { options: { targetRezoningCode: zoneMatch[1].toUpperCase() } } : {}),
      },
      rationale: 'Evaluate statutory DMS 2015 consolidation yield and rezoning opportunity ladder.',
    });
  } else if (intent === 'parcel_mcda_compare') {
    steps.push({
      stepId: '1',
      toolName: 'parcel_mcda_compare',
      input: {
        items: [],
      },
      rationale: 'Assemble comparison dossier and rank candidate parcels using weighted MCDA.',
    });
  } else if (intent === 'planning_prescreen') {
    const { erfNo, suburb } = extractErfAndSuburb(query, request);
    const areaMatch = query.match(AREA_SQM_PATTERN);
    const heightMatch = query.match(HEIGHT_METERS_PATTERN);
    const zoneMatch = query.match(/\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3])\b/i);
    steps.push({
      stepId: '1',
      toolName: 'planning_prescreen',
      input: {
        parcel: {
          id: erfNo ? `erf-${erfNo}` : 'parcel-query',
          erfNumber: erfNo ?? 'unknown',
          suburb: suburb ?? 'Cape Town',
          zoning: zoneMatch ? zoneMatch[1].toUpperCase() : 'SR1',
          areaSqm: areaMatch ? Math.max(1, Math.round(Number(areaMatch[1]))) : 500,
          ...(center ? { center: { lng: center[0], lat: center[1] } } : {}),
        },
        proposal: {
          proposedLandUse: 'Residential Multi-Unit',
          estimatedFloorAreaM2: areaMatch ? Math.max(1, Math.round(Number(areaMatch[1]))) : 450,
          proposedHeightM: heightMatch ? Math.max(1, Number(heightMatch[1])) : 9,
        },
      },
      rationale: 'Run CoCT MPBL statutory pre-screening for the proposed development.',
    });
  } else if (intent === 'bylaw_rag_inquiry') {
    const { erfNo, suburb } = extractErfAndSuburb(query, request);
    const { zoningCodes, sectionRef } = extractBylawHints(query);
    const hasExplicitRadius =
      request.radiusMeters !== undefined || extractRadiusMeters(query) !== undefined;
    steps.push({
      stepId: '1',
      toolName: 'bylaw_rag_search',
      input: {
        query,
        ...(zoningCodes ? { zoningCodes } : {}),
        ...(sectionRef ? { sectionRef } : {}),
        ...(erfNo ? { erfNumber: erfNo } : {}),
        ...(suburb ? { suburb } : {}),
        ...(center ? { center } : {}),
        ...(center && hasExplicitRadius ? { radiusMeters } : {}),
        includeBylaws: true,
        includeWorkspaceNotes: true,
      },
      rationale:
        'Retrieve verified DMS 2015 / MPBL / SPLUMA statutory clauses and tenant-scoped parcel notes via lexical and spatial RAG.',
    });
  } else {
    return fallback(query, intent, undefined);
  }

  steps.push({
    stepId: String(steps.length + 1),
    toolName: 'evidence_compile',
    input: { items: [], notes: `Intents plan for '${query}'` },
    rationale: 'Bound the run evidence block.',
  });

  return { intent, query, steps };
}

function fallback(
  query: string,
  intent: AgentIntent,
  detail?: string
): AgentPlan {
  return {
    intent,
    query,
    steps: [
      {
        stepId: '1',
        toolName: 'evidence_compile',
        input: {
          items: [],
          notes: 'No supported intent matched.',
        },
        rationale: detail ?? 'Query not actionable with available tools (unknown intent).',
      },
    ],
  };
}