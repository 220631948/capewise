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
 *   - 2026-12-29: Added municipal_rates_estimate intent with extractRatesInputs()
 *     and routed rates queries to coct_municipal_rates while keeping parcel
 *     metadata lookups on valuation_lookup (cct_valuations).
 *   - 2026-12-30: Extended extractRatesCategory() to detect agricultural/farm/
 *     smallholding and community/PBO keywords so non-spatial queries trigger
 *     fail-closed CoCT rates gating.
 *   - 2026-12-30: Added deterministic underwriting intents (valuation_estimate,
 *     site_assembly, parcel_comparison), precedence checks, query extractors
 *     (target zoning, ZAR values, parcel area, MCDA weights), and multi-step
 *     $step chaining plans into underwriting tools.
 *   - 2026-12-30: Added Tier-0 planning intents (development_charges_estimate,
 *     permitwise_prescreen, parcel_potential_score) with query extractors and
 *     deterministic routing to coct_development_charges, permitwise_prescreen,
 *     and parcel_potential_score.
 *   - 2026-12-31: Added corridor_screening intent, keyword rules, half-width
 *     extractor, and deterministic plan builder for spatial_corridor_buffer.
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
  CoctRatesInputCategory,
  CoctWaterMeterSizeMm,
} from '../../services/municipalRatesService';
import type { DcLandUseCategory } from '../../types/planning';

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
    'rates calculator',
    'calculate rates',
    'coct rates',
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
  development_pipeline: [
    'pipeline',
    'submitted cases',
    'submitted building plan',
    'submitted land use',
    'active land use',
    'in circulation',
    'bdm case',
    'bdm cases',
    'lum case',
    'lum cases',
    'pending applications',
    'active applications',
  ],
  grid_capacity: [
    'grid capacity',
    'electrical grid',
    'substation',
    'mva',
    '132kv',
    '66kv',
    'spare breaker',
    'transmission capacity',
    'distribution capacity',
    'electricity capacity',
    'power capacity',
  ],
  spectral_vegetation: [
    'ndvi',
    'ndwi',
    'nbr',
    'burn scar',
    'sentinel-2',
    'sentinel 2',
    'vegetation health',
    'canopy health',
    'spectral',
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
  development_charges_estimate: [
    'development charge',
    'development charges',
    'bulk engineering',
    'item 139',
    'mpbl 139',
    'dc estimate',
    'dc charges',
    'engineering contributions',
  ],
  permitwise_prescreen: [
    'permitwise',
    'hard blocker',
    'hard blockers',
    'statutory blocker',
    'statutory blockers',
    'pre-screen',
    'prescreen',
    'proposal screening',
    'dms screening',
  ],
  parcel_potential_score: [
    'parcel potential',
    'development potential',
    'potential score',
    'score development potential',
    'urban potential',
  ],
  valuation_estimate: [
    'estimate market value',
    'estimate property value',
    'estimate valuation',
    'estimate value',
    'estimated market value',
    'estimated value',
    'indicative valuation',
    'indicative value',
    'indicative market value',
    'valuation estimate',
    'valuation model',
    'market value estimate',
    'market valuation estimate',
    'value this parcel',
    'value the parcel',
    'appraise',
    'appraisal',
    'underwrite valuation',
  ],
  site_assembly: [
    'site assembly',
    'assemble parcel',
    'assemble parcels',
    'assemble nearby',
    'parcel assembly',
    'consolidate parcel',
    'consolidate parcels',
    'land consolidation',
    'merge parcel',
    'merge parcels',
    'rezoning lift',
    'rezoning bulk',
    'bulk lift',
    'rezone to',
    'rezoning to',
    'upzone',
    'upzoning',
    'gdv lift',
    'gla lift',
    'bulk envelope',
  ],
  parcel_comparison: [
    'mcda',
    'compare parcel',
    'compare parcels',
    'compare candidate',
    'compare nearby',
    'compare plots',
    'compare properties',
    'compare and rank',
    'rank parcel',
    'rank parcels',
    'rank candidate',
    'rank nearby',
    'ranking parcel',
    'comparison dossier',
    'score parcel',
    'score parcels',
    'multi-parcel comparison',
    'multi parcel comparison',
  ],
  corridor_screening: [
    'corridor',
    'wayleave',
    'trench',
    'trenching',
    'fiber alignment',
    'fibre alignment',
    'cable alignment',
    'utility alignment',
    'pipeline alignment',
    'linear corridor',
    'corridor buffer',
    'corridor screening',
    'centerline',
    'centreline',
  ],
  inclusionary_housing: [
    'inclusionary',
    'shrz',
    'restructuring zone',
    'social housing',
    'inclusionary housing',
    'density bonus',
    'affordable set-aside',
    'set-aside',
  ],
  parcel_signage_control: [
    'signage',
    'outdoor advertising',
    'billboard',
    'area of control',
    'signage control',
    'advertising by-law',
    'signage by-law',
    'sanral signage',
  ],
  adaptive_reuse: [
    'adaptive reuse',
    'office-to-residential',
    'office to residential',
    'office conversion',
    'commercial conversion',
    'convert office',
    'building conversion',
    'floor-plate',
    'floor plate',
  ],
  industrial_siting: [
    'industrial siting',
    'industrial scorecard',
    'data centre',
    'data center',
    'cold-chain',
    'cold chain',
    'warehouse siting',
    'freight corridor',
    'nema eia',
    'ammonia refrigeration',
    'major hazard installation',
  ],
  micro_developer_yield: [
    'micro-developer',
    'micro developer',
    'ssru',
    'small-scale rental',
    'small scale rental',
    'backyard rental',
    'rental yield',
    'micro-dev',
  ],
  social_facility_siting: [
    'social facility',
    'ecd',
    'early childhood',
    'creche',
    'crèche',
    'daycare',
    'primary clinic',
    'clinic siting',
    'health clinic',
    'underserved ward',
    'ward gap',
    'nearest fire station',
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
    development_pipeline: 0,
    grid_capacity: 0,
    spectral_vegetation: 0,
    parcel_due_diligence: 0,
    bylaw_rag_inquiry: 0,
    development_charges_estimate: 0,
    permitwise_prescreen: 0,
    parcel_potential_score: 0,
    valuation_estimate: 0,
    site_assembly: 0,
    parcel_comparison: 0,
    corridor_screening: 0,
    inclusionary_housing: 0,
    parcel_signage_control: 0,
    adaptive_reuse: 0,
    industrial_siting: 0,
    micro_developer_yield: 0,
    social_facility_siting: 0,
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
  // Vertical planning workflows outrank generic due-diligence, zoning, and buffer intents.
  if (scores.inclusionary_housing > 0) {
    return 'inclusionary_housing';
  }
  if (scores.parcel_signage_control > 0) {
    return 'parcel_signage_control';
  }
  if (scores.adaptive_reuse > 0) {
    return 'adaptive_reuse';
  }
  if (scores.industrial_siting > 0) {
    return 'industrial_siting';
  }
  if (scores.micro_developer_yield > 0) {
    return 'micro_developer_yield';
  }
  if (scores.social_facility_siting > 0) {
    return 'social_facility_siting';
  }
  // Linear corridor / wayleave screening outranks generic circular buffer matching.
  if (scores.corridor_screening > 0) {
    return 'corridor_screening';
  }
  // Composite due diligence wins when explicitly requested alongside domain words.
  if (scores.parcel_due_diligence > 0) {
    return 'parcel_due_diligence';
  }
  if (scores.development_charges_estimate > 0) {
    return 'development_charges_estimate';
  }
  if (scores.permitwise_prescreen > 0) {
    return 'permitwise_prescreen';
  }
  if (scores.parcel_potential_score > 0) {
    return 'parcel_potential_score';
  }
  if (scores.development_pipeline > 0) {
    return 'development_pipeline';
  }
  if (scores.grid_capacity > 0) {
    return 'grid_capacity';
  }
  if (scores.spectral_vegetation > 0) {
    return 'spectral_vegetation';
  }
  // Explicit underwriting workflows outrank generic zoning_at_point, valuation_lookup,
  // comparable_sales ("nearby parcels"), and parcels_in_buffer ("within ").
  if (scores.site_assembly > 0) {
    return 'site_assembly';
  }
  if (scores.parcel_comparison > 0) {
    return 'parcel_comparison';
  }
  // Explicit municipal rates queries outrank valuation_lookup even when "market value" is mentioned.
  if (scores.municipal_rates_estimate > 0) {
    return 'municipal_rates_estimate';
  }
  if (scores.valuation_estimate > 0) {
    return 'valuation_estimate';
  }
  // Explicit comparable-property queries outrank generic "within <radius>" buffer matching.
  if (scores.comparable_sales > 0) {
    return 'comparable_sales';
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

export function extractCorridorHalfWidthMeters(query: string): number | undefined {
  const match = query.match(
    /(?:half[- ]?width(?:\s+of)?|buffer(?:\s+by|\s+of)?|width(?:\s+of)?|corridor(?:\s+of)?)\s+(\d+(?:\.\d+)?)\s*(?:m|meters|metres)\b|\b(\d+(?:\.\d+)?)\s*(?:m|meters|metres)\s+(?:corridor|buffer|wayleave|trench|half[- ]?width)\b/i
  );
  if (!match) return undefined;
  const value = Number(match[1] ?? match[2]);
  return Number.isFinite(value) && value > 0 && value <= 5_000 ? value : undefined;
}

export function extractBylawHints(query: string): {
  zoningCodes?: string[];
  sectionRef?: string;
} {
  const zoningMatches = new Set<string>();
  for (const m of query.matchAll(
    /\b(SR1|SR2|GR1|GR2|GR3|GR4|GR5|GR6|LB1|LB2|GB1|GB2|GB3|GB4|GB5|GB6|GB7|MU1|MU2|MU3|CO1|CO2|GI1|GI2|TR1|TR2|OS1|OS2|AG)\b/gi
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

const VALID_RATES_METER_SIZES = new Set<number>([15, 20, 25, 32, 40, 50, 80, 100, 150]);

const RATES_AMOUNT_PATTERN =
  /(?<![\dA-Za-z])(R\s?)?(-?\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/gi;

const RATES_AGRICULTURAL_PATTERN =
  /\b(?:agricultur(?:al|e)|farm(?:s|ing|land|house)?|small\s?holdings?|rural)\b/i;
const RATES_COMMUNITY_PATTERN =
  /\b(?:community|places?\s+of\s+worship|church(?:es)?|mosques?|synagogues?|temples?|public\s+benefit|pbo)\b/i;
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
  // Strip fiscal year markers, erf numbers, annexure references, meter sizes,
  // and coordinates so they are never mistaken for ZAR valuations.
  const sanitized = query
    .replace(/\b(?:fy\s{0,2})?20\d{2}(?:\/(?:20)?\d{2})?\b/gi, ' ')
    .replace(/\berf\s{1,3}\d{1,8}(?:-re)?\b/gi, ' ')
    .replace(/\bannexure\s{1,3}\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,3}\s{0,2}mm\b/gi, ' ')
    .replace(/-?\d{1,3}\.\d{3,8}\s{0,2},\s{0,2}-?\d{1,3}\.\d{3,8}/g, ' ');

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
    const value = suffix === '' ? amount : Math.round(amount * multiplier);
    if (Number.isFinite(value) && value > 0 && value <= MAX_TAX_CAPEX_ZAR) {
      return value;
    }
  }
  return undefined;
}

function extractRatesCategory(query: string): CoctRatesInputCategory | undefined {
  if (RATES_AGRICULTURAL_PATTERN.test(query)) {
    return 'agricultural';
  }
  if (RATES_COMMUNITY_PATTERN.test(query)) {
    return 'community';
  }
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
  const match = query.match(/\b(\d{2,3})\s{0,2}mm\b/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return VALID_RATES_METER_SIZES.has(parsed)
    ? (parsed as CoctWaterMeterSizeMm)
    : undefined;
}

export function extractRatesInputs(query: string): {
  marketValueZar?: number;
  category?: CoctRatesInputCategory;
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

export function extractDevelopmentChargesInputs(query: string): {
  landUseCategory?: DcLandUseCategory;
  zoningCode?: string;
  baselineUnits?: number;
  proposedUnits?: number;
  proposedCommercialFloorAreaM2?: number;
  ssruOrAffordableExemption?: boolean;
} {
  const norm = query.toLowerCase();
  const { zoningCodes } = extractBylawHints(query);
  const zoningCode = zoningCodes?.[0];

  let landUseCategory: DcLandUseCategory | undefined;
  if (norm.includes('mixed use') || norm.includes('mixed-use')) {
    landUseCategory = 'mixed_use';
  } else if (norm.includes('industrial') || norm.includes('warehouse')) {
    landUseCategory = 'industrial';
  } else if (norm.includes('retail') || norm.includes('shopping')) {
    landUseCategory = 'commercial_retail';
  } else if (norm.includes('office') || norm.includes('commercial')) {
    landUseCategory = 'commercial_office';
  } else if (norm.includes('single residential')) {
    landUseCategory = 'single_residential';
  } else if (norm.includes('general residential') || norm.includes('apartment') || norm.includes('flats')) {
    landUseCategory = 'general_residential';
  }

  const unitsMatch = query.match(/\b(\d{1,5})\s{0,2}(?:new\s+|additional\s+|proposed\s+)?(?:units?|dwellings?|apartments?|flats?)\b/i);
  const baselineUnitsMatch = query.match(/\b(?:from|existing|baseline)\s{1,3}(\d{1,5})\s{0,2}(?:units?|dwellings?)\b/i);
  const glaMatch = query.match(/\b(\d{1,6})\s{0,2}(?:m2|m²|sqm|sq\s*m)\s{0,3}(?:gla|commercial|retail|office|industrial|floor\s*area)?\b/i);

  const proposedUnits = unitsMatch ? Number(unitsMatch[1]) : undefined;
  const baselineUnits = baselineUnitsMatch ? Number(baselineUnitsMatch[1]) : undefined;
  const proposedCommercialFloorAreaM2 = glaMatch ? Number(glaMatch[1]) : undefined;
  const ssruOrAffordableExemption =
    norm.includes('ssru') || norm.includes('affordable') || norm.includes('exemption');

  return {
    ...(landUseCategory ? { landUseCategory } : {}),
    ...(zoningCode ? { zoningCode } : {}),
    ...(baselineUnits !== undefined && Number.isFinite(baselineUnits) ? { baselineUnits } : {}),
    ...(proposedUnits !== undefined && Number.isFinite(proposedUnits) ? { proposedUnits } : {}),
    ...(proposedCommercialFloorAreaM2 !== undefined && Number.isFinite(proposedCommercialFloorAreaM2)
      ? { proposedCommercialFloorAreaM2 }
      : {}),
    ...(ssruOrAffordableExemption ? { ssruOrAffordableExemption: true } : {}),
  };
}

export function extractPermitwisePrescreenInputs(
  query: string,
  request?: Pick<RunRequest, 'erfNo' | 'suburb'>
): {
  sg26?: string;
  erfNumber?: string;
  suburb?: string;
  zoningCode?: string;
  areaSqm?: number;
  proposedUnits?: number;
  estimatedFloorAreaM2?: number;
  proposedHeightM?: number;
  proposedParkingBays?: number;
  yearBuilt?: number;
  isDemolitionOrAlteration?: boolean;
} {
  const norm = query.toLowerCase();
  const { erfNo, suburb } = extractErfAndSuburb(query, request);
  const { zoningCodes } = extractBylawHints(query);
  const yearBuilt = extractYearBuilt(query);
  const sg26Match = query.match(/\b(C\d{19,25})\b/i);
  const areaMatch = query.match(/\b(?:erf\s+area|extent|area|plot|site)\s{0,3}(?:of\s+)?(\d{2,6})\s{0,2}(?:m2|m²|sqm)\b/i);
  const gfaMatch = query.match(/\b(\d{2,6})\s{0,2}(?:m2|m²|sqm)\s{0,3}(?:gfa|floor\s*area|building|development)\b/i);
  const unitsMatch = query.match(/\b(\d{1,4})\s{0,2}(?:units?|dwellings?|apartments?)\b/i);
  const heightMatch = query.match(/\b(\d{1,3}(?:\.\d{1,2})?)\s{0,2}m(?:etres?|eters?)?\s{0,2}(?:tall|high|height)\b/i);
  const parkingMatch = query.match(/\b(\d{1,4})\s{0,2}(?:parking\s+bays?|bays?)\b/i);

  return {
    ...(sg26Match ? { sg26: sg26Match[1].toUpperCase() } : {}),
    ...(erfNo ? { erfNumber: erfNo } : {}),
    ...(suburb ? { suburb } : {}),
    ...(zoningCodes?.[0] ? { zoningCode: zoningCodes[0] } : {}),
    ...(areaMatch ? { areaSqm: Number(areaMatch[1]) } : {}),
    ...(unitsMatch ? { proposedUnits: Number(unitsMatch[1]) } : {}),
    ...(gfaMatch ? { estimatedFloorAreaM2: Number(gfaMatch[1]) } : {}),
    ...(heightMatch ? { proposedHeightM: Number(heightMatch[1]) } : {}),
    ...(parkingMatch ? { proposedParkingBays: Number(parkingMatch[1]) } : {}),
    ...(yearBuilt !== undefined ? { yearBuilt } : {}),
    ...(norm.includes('demoli') || norm.includes('alterat') ? { isDemolitionOrAlteration: true } : {}),
  };
}

export function extractParcelPotentialInputs(
  query: string,
  request?: Pick<RunRequest, 'erfNo' | 'suburb'>
): {
  erfNumber?: string;
  suburb?: string;
  zoningCode?: string;
  areaSqm?: number;
} {
  const { erfNo, suburb } = extractErfAndSuburb(query, request);
  const { zoningCodes } = extractBylawHints(query);
  const areaMatch = query.match(/\b(\d{2,6})\s{0,2}(?:m2|m²|sqm)\b/i);

  return {
    ...(erfNo ? { erfNumber: erfNo } : {}),
    ...(suburb ? { suburb } : {}),
    ...(zoningCodes?.[0] ? { zoningCode: zoningCodes[0] } : {}),
    ...(areaMatch ? { areaSqm: Number(areaMatch[1]) } : {}),
  };
}

const MAX_PARCEL_AREA_SQM = 10_000_000;

const PARCEL_AREA_PATTERN =
  /(?<![\dA-Za-z])(\d[\d,]{0,12}(?:\.\d{1,4})?)\s{0,3}(?:m2|m²|sqm|sq\.?\s{0,2}m|square\s{1,2}met(?:er|re)s?)(?![A-Za-z0-9])/i;

const TARGET_ZONING_PATTERN =
  /\b(?:rezone|rezoning|upzone|upzoning|to|proposed(?:\s{1,2}zoning)?(?:\s{1,2}code)?|target(?:\s{1,2}zoning)?)\s{1,3}(?:to\s{1,3})?(SR1|SR2|GR1|GR2|GR3|GR4|GR5|GR6|GB1|GB2|GB3|GB4|GB5|GB6|GB7|MU1|MU2|MU3|CO1|CO2|GI1|GI2|TR1|TR2|OS1|OS2|AG)\b/i;

const AS_IS_ZONING_PATTERN =
  /\bfrom\s{1,3}(SR1|SR2|GR1|GR2|GR3|GR4|GR5|GR6|GB1|GB2|GB3|GB4|GB5|GB6|GB7|MU1|MU2|MU3|CO1|CO2|GI1|GI2|TR1|TR2|OS1|OS2|AG)\b/i;

function parseBoundedZarToken(
  rawNumber: string,
  rawSuffix: string | undefined,
  hasCurrencyPrefix: boolean
): number | undefined {
  const cleaned = rawNumber.replace(/,/g, '');
  if (cleaned === '' || cleaned === '.' || cleaned === '-' || cleaned === '-.') {
    return undefined;
  }
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const suffix = (rawSuffix ?? '').toLowerCase();
  const multiplier = suffix === '' ? 1 : TAX_AMOUNT_MULTIPLIERS[suffix];
  if (multiplier === undefined || !Number.isFinite(multiplier)) return undefined;
  if (!hasCurrencyPrefix && suffix === '' && amount < 50_000) return undefined;
  const value = suffix === '' ? amount : Math.round(amount * multiplier);
  return Number.isFinite(value) && value > 0 && value <= MAX_TAX_CAPEX_ZAR
    ? value
    : undefined;
}

function extractLabeledZarAmount(query: string, labelPattern: RegExp): number | undefined {
  const match = query.match(labelPattern);
  if (!match) return undefined;
  return parseBoundedZarToken(match[2], match[3], Boolean(match[1]));
}

export function extractTargetZoningCode(query: string): string | undefined {
  const explicit = query.match(TARGET_ZONING_PATTERN);
  if (explicit) {
    return explicit[1].toUpperCase();
  }
  const { zoningCodes } = extractBylawHints(query);
  if (zoningCodes && zoningCodes.length > 0) {
    return zoningCodes[zoningCodes.length - 1];
  }
  return undefined;
}

export function extractAsIsZoningCode(query: string): string | undefined {
  const explicit = query.match(AS_IS_ZONING_PATTERN);
  return explicit ? explicit[1].toUpperCase() : undefined;
}

export function extractParcelAreaSqm(query: string): number | undefined {
  const match = query.match(PARCEL_AREA_PATTERN);
  if (!match) return undefined;
  const cleaned = match[1].replace(/,/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_PARCEL_AREA_SQM
    ? parsed
    : undefined;
}

export function extractUnderwritingValuationInputs(query: string): {
  parcelAreaSqm?: number;
  zoning?: string;
  municipalValuationZar?: number;
  landValueZar?: number;
  improvementValueZar?: number;
} {
  const parcelAreaSqm = extractParcelAreaSqm(query);
  const zoning = extractBylawHints(query).zoningCodes?.[0];

  const sanitized = query
    .replace(
      /(?<![\dA-Za-z])\d[\d,]{0,12}(?:\.\d{1,4})?\s{0,3}(?:m2|m²|sqm|sq\.?\s{0,2}m|square\s{1,2}met(?:er|re)s?)(?![A-Za-z0-9])/gi,
      ' '
    )
    .replace(/\bwithin\s{1,3}\d{1,5}\s{0,2}(?:m|meters|metres)?\b/gi, ' ')
    .replace(/\b(?:fy\s{0,2})?20\d{2}(?:\/(?:20)?\d{2})?\b/gi, ' ')
    .replace(/\berf\s{1,3}\d{1,8}(?:-re)?\b/gi, ' ')
    .replace(/-?\d{1,3}\.\d{3,8}\s{0,2},\s{0,2}-?\d{1,3}\.\d{3,8}/g, ' ');

  const landValueZar = extractLabeledZarAmount(
    sanitized,
    /\bland\s{1,2}(?:value|valuation)\s{0,2}(?:of\s{1,2}|is\s{1,2}|at\s{1,2}|[:=]\s{0,2})?(R\s?)?(\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/i
  );
  const improvementValueZar = extractLabeledZarAmount(
    sanitized,
    /\bimprovements?\s{1,2}(?:value|valuation)\s{0,2}(?:of\s{1,2}|is\s{1,2}|at\s{1,2}|[:=]\s{0,2})?(R\s?)?(\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/i
  );
  let municipalValuationZar = extractLabeledZarAmount(
    sanitized,
    /\b(?:municipal|roll|gv20\d{2})\s{1,2}(?:value|valuation)\s{0,2}(?:of\s{1,2}|is\s{1,2}|at\s{1,2}|[:=]\s{0,2})?(R\s?)?(\d[\d,]{0,20}(?:\.\d{1,6})?)(?:\s{0,4}(billion|million|thousand|[kmb]))?\b/i
  );

  if (
    municipalValuationZar === undefined &&
    landValueZar === undefined &&
    improvementValueZar === undefined
  ) {
    municipalValuationZar = extractRatesMarketValueZar(sanitized);
  }

  return {
    ...(parcelAreaSqm !== undefined ? { parcelAreaSqm } : {}),
    ...(zoning ? { zoning } : {}),
    ...(municipalValuationZar !== undefined ? { municipalValuationZar } : {}),
    ...(landValueZar !== undefined ? { landValueZar } : {}),
    ...(improvementValueZar !== undefined ? { improvementValueZar } : {}),
  };
}

function extractSingleMcdaWeight(query: string, criterion: string): number | undefined {
  const after = new RegExp(
    `\\b${criterion}\\s{0,2}(?:weight\\s{0,2})?(?:[:=]|of|at)?\\s{0,2}(\\d{1,3}(?:\\.\\d{1,2})?)\\s{0,1}%?\\b`,
    'i'
  );
  const afterMatch = query.match(after);
  if (afterMatch) {
    const val = Number(afterMatch[1]);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  const before = new RegExp(
    `\\b(\\d{1,3}(?:\\.\\d{1,2})?)\\s{0,1}%?\\s{1,2}${criterion}\\b`,
    'i'
  );
  const beforeMatch = query.match(before);
  if (beforeMatch) {
    const val = Number(beforeMatch[1]);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  return undefined;
}

export function extractMcdaWeights(query: string): {
  extent: number;
  affordability: number;
  evidence: number;
} | undefined {
  const extentNum = extractSingleMcdaWeight(query, 'extent');
  const affordNum = extractSingleMcdaWeight(query, 'affordability');
  const evidenceNum = extractSingleMcdaWeight(query, 'evidence');

  if (extentNum !== undefined || affordNum !== undefined || evidenceNum !== undefined) {
    const weights = {
      extent: extentNum ?? 4,
      affordability: affordNum ?? 3,
      evidence: evidenceNum ?? 3,
    };
    if (weights.extent + weights.affordability + weights.evidence > 0) {
      return weights;
    }
  }

  const norm = query.toLowerCase();
  const mentionsExtent = /\b(?:extent|size|area)\b/.test(norm);
  const mentionsAffordability = /\b(?:affordability|affordable|price|cost|budget)\b/.test(norm);
  const mentionsEvidence = /\b(?:evidence|data quality|completeness)\b/.test(norm);
  const mentionCount =
    (mentionsExtent ? 1 : 0) +
    (mentionsAffordability ? 1 : 0) +
    (mentionsEvidence ? 1 : 0);

  if (mentionCount === 1) {
    if (mentionsExtent) return { extent: 6, affordability: 2, evidence: 2 };
    if (mentionsAffordability) return { extent: 2, affordability: 6, evidence: 2 };
    if (mentionsEvidence) return { extent: 2, affordability: 2, evidence: 6 };
  }

  return undefined;
}

export function extractVerticalPlanningHints(query: string): {
  zoningCode?: string;
  areaSqm?: number;
  parkingZone?: 'STANDARD' | 'PT1' | 'PT2';
  proposedUnits?: number;
  officeGlaM2?: number;
  floorPlateDepthMeters?: number;
  proposedGeneratorMw?: number;
  proposedFuelStorageM3?: number;
  proposedAmmoniaTonnes?: number;
  facilityFocus: 'all' | 'ecd' | 'clinic';
} {
  const bylaw = extractBylawHints(query);
  const riMatch = query.match(/\b(RI)\b/);
  const zoningCode = bylaw.zoningCodes?.[0] ?? (riMatch ? 'RI' : undefined);

  const areaMatch = query.match(
    /\b(\d[\d,]{0,9}(?:\.\d{1,2})?)\s*(?:m2|m²|sqm|sq\.?\s*m|square\s*met(?:er|re)s?)\b/i
  );
  let areaSqm: number | undefined;
  if (areaMatch) {
    const parsed = Number(areaMatch[1].replace(/,/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) {
      areaSqm = parsed;
    }
  }

  let parkingZone: 'STANDARD' | 'PT1' | 'PT2' | undefined;
  if (/\bPT2\b/i.test(query)) {
    parkingZone = 'PT2';
  } else if (/\bPT1\b/i.test(query)) {
    parkingZone = 'PT1';
  } else if (/\bstandard\s+parking\b/i.test(query)) {
    parkingZone = 'STANDARD';
  }

  const unitsMatch = query.match(/\b(\d{1,4})\s*(?:units?|flats?|apartments?|dwellings?|ssrus?)\b/i);
  const proposedUnits = unitsMatch ? Number(unitsMatch[1]) : undefined;

  const officeGlaMatch = query.match(
    /\b(\d[\d,]{0,8})\s*(?:m2|m²|sqm)\s+(?:office|commercial|gla)\b/i
  );
  const officeGlaM2 = officeGlaMatch ? Number(officeGlaMatch[1].replace(/,/g, '')) : undefined;

  const depthMatch = query.match(
    /\b(\d{1,2}(?:\.\d)?)\s*(?:m|meters|metres)\s+(?:floor[- ]?plate|depth)\b|\b(?:floor[- ]?plate|depth)\s+(?:of\s+)?(\d{1,2}(?:\.\d)?)\s*(?:m|meters|metres)\b/i
  );
  const floorPlateDepthMeters = depthMatch ? Number(depthMatch[1] ?? depthMatch[2]) : undefined;

  const genMatch = query.match(/\b(\d{1,3}(?:\.\d{1,2})?)\s*(?:mw|mwe)\b/i);
  const proposedGeneratorMw = genMatch ? Number(genMatch[1]) : undefined;

  const fuelMatch = query.match(/\b(\d{1,5}(?:\.\d{1,2})?)\s*(?:m3|m³|cubic\s*met(?:er|re)s?)\b/i);
  const proposedFuelStorageM3 = fuelMatch ? Number(fuelMatch[1]) : undefined;

  const ammoniaMatch = query.match(/\b(\d{1,4}(?:\.\d{1,2})?)\s*(?:t|tonnes?|tons?)\s+(?:of\s+)?(?:ammonia|nh3)\b/i);
  const proposedAmmoniaTonnes = ammoniaMatch ? Number(ammoniaMatch[1]) : undefined;

  const norm = query.toLowerCase();
  const hasEcd = /\b(ecd|early childhood|creche|crèche|daycare)\b/.test(norm);
  const hasClinic = /\b(clinic|health|healthcare)\b/.test(norm);
  const facilityFocus: 'all' | 'ecd' | 'clinic' =
    hasEcd && !hasClinic ? 'ecd' : hasClinic && !hasEcd ? 'clinic' : 'all';

  return {
    ...(zoningCode ? { zoningCode } : {}),
    ...(areaSqm !== undefined ? { areaSqm } : {}),
    ...(parkingZone ? { parkingZone } : {}),
    ...(proposedUnits !== undefined && Number.isFinite(proposedUnits) ? { proposedUnits } : {}),
    ...(officeGlaM2 !== undefined && Number.isFinite(officeGlaM2) ? { officeGlaM2 } : {}),
    ...(floorPlateDepthMeters !== undefined && Number.isFinite(floorPlateDepthMeters)
      ? { floorPlateDepthMeters }
      : {}),
    ...(proposedGeneratorMw !== undefined && Number.isFinite(proposedGeneratorMw)
      ? { proposedGeneratorMw }
      : {}),
    ...(proposedFuelStorageM3 !== undefined && Number.isFinite(proposedFuelStorageM3)
      ? { proposedFuelStorageM3 }
      : {}),
    ...(proposedAmmoniaTonnes !== undefined && Number.isFinite(proposedAmmoniaTonnes)
      ? { proposedAmmoniaTonnes }
      : {}),
    facilityFocus,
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
  } else if (intent === 'development_pipeline') {
    if (!center) {
      return fallback(query, 'development_pipeline', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'development_pipeline',
      input: { center, radiusMeters },
      rationale: 'Query active CoCT Submitted BDM and LUM pipeline cases (DATA-031).',
    });
  } else if (intent === 'grid_capacity') {
    if (!center) {
      return fallback(query, 'grid_capacity', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'grid_capacity',
      input: { center },
      rationale: 'Query live CoCT Transmission and Distribution substation MVA capacity (DATA-032).',
    });
  } else if (intent === 'spectral_vegetation') {
    if (!center) {
      return fallback(query, 'spectral_vegetation', 'center coordinates are required');
    }
    steps.push({
      stepId: '1',
      toolName: 'stac_sentinel_ndvi',
      input: { center, bufferMeters: Math.min(250, radiusMeters), daysLookback: 90, maxCloudCover: 30 },
      rationale: 'Sample real Sentinel-2 L2A COG pixels (NDVI/NDWI/NBR with SCL cloud masking).',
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
    const nextStepBase = steps.length + 1;
    steps.push({
      stepId: String(nextStepBase),
      toolName: 'development_pipeline',
      input: { center, radiusMeters: Math.min(500, radiusMeters) },
      rationale: 'Include nearby submitted BDM/LUM pipeline cases (DATA-031).',
    });
    steps.push({
      stepId: String(nextStepBase + 1),
      toolName: 'grid_capacity',
      input: { center },
      rationale: 'Include CoCT electrical substation MVA capacity zone (DATA-032).',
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
  } else if (intent === 'development_charges_estimate') {
    const dcInputs = extractDevelopmentChargesInputs(query);
    const hasDemand =
      dcInputs.proposedUnits !== undefined ||
      dcInputs.proposedCommercialFloorAreaM2 !== undefined;
    steps.push({
      stepId: '1',
      toolName: 'coct_development_charges',
      input: {
        ...dcInputs,
        ...(hasDemand ? {} : { proposedUnits: 1 }),
      },
      rationale:
        'Estimate six-service City of Cape Town Development Charges under MPBL Item 139.',
    });
  } else if (intent === 'permitwise_prescreen') {
    const prescreenInputs = extractPermitwisePrescreenInputs(query, request);
    steps.push({
      stepId: '1',
      toolName: 'permitwise_prescreen',
      input: {
        ...prescreenInputs,
        ...(center ? { center } : {}),
      },
      rationale:
        'Run deterministic PermitWise statutory hard-blocker screening and CoCT DMS 2015 proposal evaluation.',
    });
  } else if (intent === 'parcel_potential_score') {
    const potentialInputs = extractParcelPotentialInputs(query, request);
    steps.push({
      stepId: '1',
      toolName: 'parcel_potential_score',
      input: {
        ...potentialInputs,
        ...(center ? { center } : {}),
      },
      rationale:
        'Evaluate composite 0-100 urban development potential score for the target parcel.',
    });
  } else if (intent === 'site_assembly') {
    if (!center) {
      return fallback(query, 'site_assembly', 'center coordinates are required');
    }
    const proposedZoningCode = extractTargetZoningCode(query) ?? 'GR4';
    const explicitAsIs = extractAsIsZoningCode(query);
    const assemblyRadius =
      request.radiusMeters ?? extractRadiusMeters(query) ?? 150;
    steps.push({
      stepId: '1',
      toolName: 'spatial_buffer',
      input: { center, radiusMeters: assemblyRadius },
      rationale: 'Build radial search buffer around the target site for parcel assembly.',
    });
    steps.push({
      stepId: '2',
      toolName: 'cct_parcels',
      input: { polygonJson: { $step: '1', field: 'geometry' }, maxFeatures: 10 },
      rationale: 'Fetch candidate cadastral parcel polygons and geodesic areas from CoCT Property layer.',
    });
    steps.push({
      stepId: '3',
      toolName: 'cct_zoning',
      input: { lngLat: center },
      rationale: 'Resolve baseline DMS zoning designation at the assembly site.',
    });
    steps.push({
      stepId: '4',
      toolName: 'site_assembly_evaluate',
      input: {
        parcels: { $step: '2', field: 'parcels' },
        proposedZoningCode,
        asIsZoningCode: explicitAsIs ?? { $step: '3', field: 'zoneCode', optional: true },
      },
      rationale: `Merge assembled parcel geometries and evaluate rezoning bulk lift to ${proposedZoningCode}.`,
    });
  } else if (intent === 'parcel_comparison') {
    if (!center) {
      return fallback(query, 'parcel_comparison', 'center coordinates are required');
    }
    const weights = extractMcdaWeights(query);
    steps.push({
      stepId: '1',
      toolName: 'spatial_buffer',
      input: { center, radiusMeters },
      rationale: 'Build radial search buffer to identify candidate parcels for comparison.',
    });
    steps.push({
      stepId: '2',
      toolName: 'cct_parcels',
      input: { polygonJson: { $step: '1', field: 'geometry' }, maxFeatures: 10 },
      rationale: 'Fetch candidate parcels and normalized extent/zoning metadata from CoCT Property layer.',
    });
    steps.push({
      stepId: '3',
      toolName: 'parcel_mcda_compare',
      input: {
        items: { $step: '2', field: 'parcels' },
        ...(weights ? { weights } : {}),
      },
      rationale: 'Assemble comparison dossier and rank candidate parcels by MCDA criteria.',
    });
  } else if (intent === 'valuation_estimate') {
    const valInputs = extractUnderwritingValuationInputs(query);
    const hasDirectValueOrArea =
      valInputs.parcelAreaSqm !== undefined ||
      valInputs.municipalValuationZar !== undefined ||
      valInputs.landValueZar !== undefined;

    if (center) {
      steps.push({
        stepId: '1',
        toolName: 'cct_parcels',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve subject parcel polygon and geodesic area from CoCT Property layer.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve official CoCT DMS zoning code at the subject parcel.',
      });
      steps.push({
        stepId: '3',
        toolName: 'valuation_estimate',
        input: {
          parcelAreaSqm:
            valInputs.parcelAreaSqm ?? { $step: '1', field: 'primaryAreaSqm', optional: true },
          parcelSource: { $step: '1', optional: true },
          zoning: valInputs.zoning ?? { $step: '2', field: 'zoneCode', optional: true },
          coordinates: center,
          ...(valInputs.municipalValuationZar !== undefined
            ? { municipalValuationZar: valInputs.municipalValuationZar }
            : {}),
          ...(valInputs.landValueZar !== undefined
            ? { landValueZar: valInputs.landValueZar }
            : {}),
          ...(valInputs.improvementValueZar !== undefined
            ? { improvementValueZar: valInputs.improvementValueZar }
            : {}),
        },
        rationale:
          'Estimate indicative property market value from resolved parcel area, zoning, and any supplied ZAR valuation inputs.',
      });
    } else if (hasDirectValueOrArea) {
      steps.push({
        stepId: '1',
        toolName: 'valuation_estimate',
        input: {
          ...(valInputs.parcelAreaSqm !== undefined
            ? { parcelAreaSqm: valInputs.parcelAreaSqm }
            : {}),
          ...(valInputs.zoning ? { zoning: valInputs.zoning } : {}),
          ...(valInputs.municipalValuationZar !== undefined
            ? { municipalValuationZar: valInputs.municipalValuationZar }
            : {}),
          ...(valInputs.landValueZar !== undefined
            ? { landValueZar: valInputs.landValueZar }
            : {}),
          ...(valInputs.improvementValueZar !== undefined
            ? { improvementValueZar: valInputs.improvementValueZar }
            : {}),
        },
        rationale:
          'Estimate indicative property market value from user-supplied parcel extent and ZAR valuation inputs.',
      });
    } else {
      return fallback(
        query,
        'valuation_estimate',
        'center coordinates or parcel area / municipal value are required'
      );
    }
  } else if (intent === 'corridor_screening') {
    const corridorCoords =
      request.corridorCoordinates ?? request.corridorLineString?.coordinates;
    if (!Array.isArray(corridorCoords) || corridorCoords.length < 2) {
      return fallback(
        query,
        'corridor_screening',
        'corridor LineString coordinates (>= 2 vertices) are required'
      );
    }
    const halfWidthMeters =
      request.corridorHalfWidthMeters ?? extractCorridorHalfWidthMeters(query) ?? 15;
    steps.push({
      stepId: '1',
      toolName: 'spatial_corridor_buffer',
      input: {
        coordinates: corridorCoords,
        halfWidthMeters,
      },
      rationale: `Compute geodesic trench length and ${halfWidthMeters}m corridor buffer polygon around the drawn alignment.`,
    });
    if (/\b(parcel|parcels|erf|erven|intersect|screen|conflict|wayleave)\b/i.test(query)) {
      steps.push({
        stepId: '2',
        toolName: 'cct_parcels',
        input: {
          polygonJson: { $step: '1', field: 'geometry' },
          maxFeatures: 50,
        },
        rationale: 'Screen intersecting Cape Town cadastral parcels along the buffered corridor.',
      });
    }
  } else if (intent === 'inclusionary_housing') {
    if (!center) {
      return fallback(query, 'inclusionary_housing', 'center coordinates are required');
    }
    const hints = extractVerticalPlanningHints(query);
    const { erfNo, suburb } = extractErfAndSuburb(query, request);
    const parkingZone =
      hints.parkingZone === 'PT1' || hints.parkingZone === 'PT2'
        ? hints.parkingZone
        : hints.parkingZone === 'STANDARD'
          ? 'Standard'
          : undefined;

    if (hints.zoningCode && hints.areaSqm !== undefined) {
      steps.push({
        stepId: '1',
        toolName: 'inclusionary_incentive',
        input: {
          center,
          zoningCode: hints.zoningCode,
          erfAreaSqm: hints.areaSqm,
          ...(erfNo ? { parcelLabel: `Erf ${erfNo}` } : {}),
          ...(suburb ? { suburb } : {}),
          ...(parkingZone ? { parkingZone } : {}),
        },
        rationale:
          'Evaluate SHRZ eligibility, inclusionary housing density bonuses, PT1/PT2 parking relief, DC rebates, and UDZ incentives.',
      });
    } else {
      steps.push({
        stepId: '1',
        toolName: 'cct_parcels',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve subject parcel geometry and geodesic area from CoCT Property layer.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve official CoCT DMS 2015 zoning designation for inclusionary bonus modeling.',
      });
      steps.push({
        stepId: '3',
        toolName: 'inclusionary_incentive',
        input: {
          center,
          zoningCode: hints.zoningCode ?? { $step: '2', field: 'zoneCode', optional: true },
          erfAreaSqm: hints.areaSqm ?? { $step: '1', field: 'primaryAreaSqm', optional: true },
          ...(erfNo ? { parcelLabel: `Erf ${erfNo}` } : {}),
          ...(suburb ? { suburb } : {}),
          ...(parkingZone ? { parkingZone } : {}),
        },
        rationale:
          'Evaluate SHRZ eligibility and stacked inclusionary housing incentives using resolved parcel zoning and area.',
      });
    }
  } else if (intent === 'parcel_signage_control') {
    if (!center) {
      return fallback(query, 'parcel_signage_control', 'center coordinates are required');
    }
    const hints = extractVerticalPlanningHints(query);
    const { erfNo } = extractErfAndSuburb(query, request);
    if (hints.zoningCode) {
      steps.push({
        stepId: '1',
        toolName: 'parcel_signage_screen',
        input: {
          center,
          zoningCode: hints.zoningCode,
          ...(erfNo ? { erfNumber: erfNo } : {}),
        },
        rationale:
          'Screen parcel outdoor advertising Area of Control, statutory overlay prohibitions, and SANRAL road frontage.',
      });
    } else {
      steps.push({
        stepId: '1',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve official CoCT DMS 2015 zoning code for signage Area of Control classification.',
      });
      steps.push({
        stepId: '2',
        toolName: 'parcel_signage_screen',
        input: {
          center,
          zoningCode: { $step: '1', field: 'zoneCode', optional: true },
          ...(erfNo ? { erfNumber: erfNo } : {}),
        },
        rationale:
          'Screen parcel outdoor advertising Area of Control, statutory overlays, and road frontage using resolved zoning.',
      });
    }
  } else if (intent === 'adaptive_reuse') {
    const hints = extractVerticalPlanningHints(query);
    const commonReuseInput: Record<string, unknown> = {
      ...(hints.officeGlaM2 !== undefined ? { baselineOfficeGlaM2: hints.officeGlaM2 } : {}),
      ...(hints.proposedUnits !== undefined ? { proposedResidentialUnits: hints.proposedUnits } : {}),
      ...(hints.floorPlateDepthMeters !== undefined
        ? { floorPlateDepthMeters: hints.floorPlateDepthMeters }
        : {}),
      ...(hints.parkingZone ? { parkingZone: hints.parkingZone } : {}),
    };

    if (center && !hints.zoningCode) {
      steps.push({
        stepId: '1',
        toolName: 'cct_parcels',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve subject parcel extent from CoCT Property layer.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve CoCT DMS 2015 zoning code to verify office-to-residential conversion rights.',
      });
      steps.push({
        stepId: '3',
        toolName: 'adaptive_reuse_feasibility',
        input: {
          ...commonReuseInput,
          center,
          zoningCode: { $step: '2', field: 'zoneCode', optional: true },
          siteAreaSqm: hints.areaSqm ?? { $step: '1', field: 'primaryAreaSqm', optional: true },
        },
        rationale:
          'Evaluate office-to-residential adaptive reuse feasibility using resolved parcel zoning and extent.',
      });
    } else {
      steps.push({
        stepId: '1',
        toolName: 'adaptive_reuse_feasibility',
        input: {
          ...commonReuseInput,
          ...(center ? { center } : {}),
          ...(hints.zoningCode ? { zoningCode: hints.zoningCode } : {}),
          ...(hints.areaSqm !== undefined ? { siteAreaSqm: hints.areaSqm } : {}),
        },
        rationale:
          'Evaluate office-to-residential adaptive reuse feasibility across DMS 2015, parking, DC credit, and UDZ.',
      });
    }
  } else if (intent === 'industrial_siting') {
    if (!center) {
      return fallback(query, 'industrial_siting', 'center coordinates are required');
    }
    const hints = extractVerticalPlanningHints(query);
    const industrialExtras: Record<string, unknown> = {
      ...(hints.proposedGeneratorMw !== undefined
        ? { proposedGeneratorMw: hints.proposedGeneratorMw }
        : {}),
      ...(hints.proposedFuelStorageM3 !== undefined
        ? { proposedFuelStorageM3: hints.proposedFuelStorageM3 }
        : {}),
      ...(hints.proposedAmmoniaTonnes !== undefined
        ? { proposedAmmoniaTonnes: hints.proposedAmmoniaTonnes }
        : {}),
    };

    if (hints.zoningCode && hints.areaSqm !== undefined) {
      steps.push({
        stepId: '1',
        toolName: 'industrial_siting_scorecard',
        input: {
          center,
          zoningCode: hints.zoningCode,
          erfAreaSqm: hints.areaSqm,
          ...industrialExtras,
        },
        rationale:
          'Assemble Cape Town industrial and data-centre siting scorecard with substation, freight, PM10, and EIA checks.',
      });
    } else {
      steps.push({
        stepId: '1',
        toolName: 'cct_parcels',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve subject parcel area from CoCT Property layer for industrial yard screening.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve official CoCT DMS 2015 industrial zoning code (GI1/GI2/RI).',
      });
      steps.push({
        stepId: '3',
        toolName: 'industrial_siting_scorecard',
        input: {
          center,
          zoningCode: hints.zoningCode ?? { $step: '2', field: 'zoneCode', optional: true },
          erfAreaSqm: hints.areaSqm ?? { $step: '1', field: 'primaryAreaSqm', optional: true },
          ...industrialExtras,
        },
        rationale:
          'Assemble industrial and data-centre siting scorecard using resolved parcel zoning and area.',
      });
    }
  } else if (intent === 'micro_developer_yield') {
    const hints = extractVerticalPlanningHints(query);
    if (center && (!hints.zoningCode || hints.areaSqm === undefined)) {
      steps.push({
        stepId: '1',
        toolName: 'cct_parcels',
        input: { lngLat: center, maxFeatures: 5 },
        rationale: 'Resolve subject parcel erf area from CoCT Property layer for SSRU capacity modeling.',
      });
      steps.push({
        stepId: '2',
        toolName: 'cct_zoning',
        input: { lngLat: center },
        rationale: 'Resolve official CoCT residential DMS 2015 zoning code (SR1/SR2/GR1-GR6).',
      });
      steps.push({
        stepId: '3',
        toolName: 'micro_developer_yield',
        input: {
          center,
          zoningCode: hints.zoningCode ?? { $step: '2', field: 'zoneCode', optional: true },
          erfAreaSqm: hints.areaSqm ?? { $step: '1', field: 'primaryAreaSqm', optional: true },
          ...(hints.parkingZone ? { parkingZone: hints.parkingZone } : {}),
        },
        rationale:
          'Screen SSRU micro-developer unit capacity, PT1/PT2 parking relief, DC rebate, and rental yield payback.',
      });
    } else {
      steps.push({
        stepId: '1',
        toolName: 'micro_developer_yield',
        input: {
          ...(center ? { center } : {}),
          ...(hints.zoningCode ? { zoningCode: hints.zoningCode } : {}),
          ...(hints.areaSqm !== undefined ? { erfAreaSqm: hints.areaSqm } : {}),
          ...(hints.parkingZone ? { parkingZone: hints.parkingZone } : {}),
        },
        rationale:
          'Screen SSRU micro-developer unit capacity, PT1/PT2 parking relief, DC rebate, and rental yield payback.',
      });
    }
  } else if (intent === 'social_facility_siting') {
    const hints = extractVerticalPlanningHints(query);
    const { suburb } = extractErfAndSuburb(query, request);
    steps.push({
      stepId: '1',
      toolName: 'social_facility_siting',
      input: {
        ...(center ? { center } : {}),
        ...(suburb ? { search: suburb } : {}),
        facilityFocus: hints.facilityFocus,
        limit: 15,
      },
      rationale:
        'Evaluate ECD centre / primary clinic siting using nearest CoCT Fire Station proximity and underserved-ward catchment density.',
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
          notes: detail ?? 'No supported intent matched.',
        },
        rationale: detail ?? 'Query not actionable with available tools (unknown intent).',
      },
    ],
  };
}