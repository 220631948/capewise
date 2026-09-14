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
  valuation_lookup: ['valuation', 'value of', 'market value', 'rates'],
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
};

export function classifyIntent(query: string): AgentIntent {
  const norm = query.toLowerCase();
  const scores: Record<string, number> = {
    parcels_in_buffer: 0,
    zoning_at_point: 0,
    valuation_lookup: 0,
    tax_udz_inquiry: 0,
  };
  for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS)) {
    for (const keyword of keywords) {
      if (norm.includes(keyword)) {
        scores[intent] += 1;
      }
    }
  }
  const best = (Object.entries(scores) as [AgentIntent, number][]).sort(
    (a, b) => b[1] - a[1]
  )[0];
  return best[1] > 0 ? best[0] : 'unknown';
}

export function extractRadiusMeters(query: string): number | undefined {
  const match = query.match(/within\s+(\d+)\s*(?:m|meters|metres)?/i);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export const DEFAULT_TAX_CAPEX_ZAR = 10_000_000;
export const MAX_TAX_CAPEX_ZAR = 10_000_000_000;

// Simple bounded amount pattern (no nested quantifiers): optional `R`
// prefix, digits with optional commas/decimals and optional sign (so
// `R-5m` is seen and rejected, not silently re-read as `5m`), optional
// k/m/b or thousand/million/billion multiplier, word boundary so
// `13quad` never parses as an amount.
const TAX_AMOUNT_PATTERN =
  /(?:R\s?)?(-?\d[\d,]*\.?\d*)\s*(billion|million|thousand|[kmb])?\b/gi;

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