/**
 * ============================================================
 * FILE: src/agent-core/planner/hybridPlanner.test.ts
 * PURPOSE:
 *   Unit tests for composite-query detection (`isCompositeSpatialQuery`) and
 *   Dual-Mode Hybrid Planner routing (`planHybrid`). Confirms that simple
 *   single-intent queries preserve the sub-5ms deterministic fast path while
 *   compound multi-criteria prompts route to `planWithLlm` and pass
 *   `validateDagPlan`.
 *
 * RESPONSIBILITIES:
 *   - Verify single-intent queries (zoning, flood risk, comparable sales,
 *     building plan precedent, due diligence) bypass LLM planning.
 *   - Verify compound queries (multi-domain, numeric range filters, negation
 *     / exclusion clauses) trigger LLM planning.
 *   - Verify a `postgis_spatial_query` DAG plan returned by the LLM passes
 *     `validateDagPlan` and executes cleanly.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./hybridPlanner, ./dagValidator
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial composite-query routing tests for hybridPlanner.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isCompositeSpatialQuery, planHybrid } from './hybridPlanner';
import { validateDagPlan } from './dagValidator';
import type { AgentPlan } from '../types';

describe('isCompositeSpatialQuery', () => {
  it('returns false for single-intent fast-path prompts', () => {
    const singleIntentQueries = [
      'Check the zoning code at this point',
      'Assess flood risk here',
      'Find comparable parcels within 800m',
      'Check building plan precedent for erf 20488-RE in Hunters Creek',
      'Heritage HPOZ and Section 34 status built in 1945',
      'Full planning due diligence for erf 20488-RE in Hunters Creek built in 1950',
    ];

    for (const q of singleIntentQueries) {
      assert.equal(
        isCompositeSpatialQuery(q),
        false,
        `expected single-intent query to stay on fast path: "${q}"`
      );
    }
  });

  it('returns true for multi-domain, numeric range, and negation prompts', () => {
    const compositeQueries = [
      'Find residential or mixed-use parcels in Cape Town valued under R5,000,000, within 800m of a transit corridor, and outside 1:100 year flood zones',
      'Show commercial properties valued below R10m',
      'Find parcels outside flood zones near rail stations',
      'Residential properties over 1000 sqm excluding heritage conservation areas',
      'Zoned MU with market valuation and flood risk',
    ];

    for (const q of compositeQueries) {
      assert.equal(
        isCompositeSpatialQuery(q),
        true,
        `expected composite query to route to LLM planner: "${q}"`
      );
    }
  });
});

describe('planHybrid — fast-path preservation vs LLM DAG routing', () => {
  it('keeps single-intent zoning query on deterministic fast path without calling LLM', async () => {
    let llmCalled = false;
    const plan = await planHybrid(
      {
        query: 'Check the zoning code at this point',
        center: [18.4241, -33.9249],
      },
      'unused-key',
      undefined,
      {
        llmPlanner: async () => {
          llmCalled = true;
          return null;
        },
      }
    );

    assert.equal(llmCalled, false);
    assert.equal(plan.intent, 'zoning_at_point');
    assert.equal(plan.steps[0]?.toolName, 'cct_zoning');
  });

  it('routes multi-criteria zoning + valuation + flood exclusion prompt to LLM planner and passes validateDagPlan', async () => {
    let llmCalled = false;
    const candidatePlan: AgentPlan = {
      intent: 'unknown',
      query:
        'Find residential or mixed-use parcels in Cape Town valued under R5,000,000, within 800m of a transit corridor, and outside 1:100 year flood zones',
      steps: [
        {
          stepId: '1',
          toolName: 'postgis_spatial_query',
          rationale: 'Screen tenant parcels matching zoning, valuation, proximity, and flood exclusion criteria.',
          input: {
            target_layer: 'properties',
            filters: [
              { column: 'zoning', op: 'in', value: ['RES', 'MU'] },
              { column: 'current_valuation_zar', op: '<=', value: 5_000_000 },
            ],
            spatial_predicates: [
              {
                type: 'dwithin',
                center: [18.4241, -33.9249],
                distance_meters: 800,
                srid: 4326,
              },
              {
                type: 'exclude_layer',
                layer: 'planning_environmental_hazard_zones',
                srid: 32734,
                layer_filters: [
                  { column: 'hazard_type', op: '=', value: 'flood_1_100' },
                ],
              },
            ],
            sort: { column: 'current_valuation_zar', direction: 'asc' },
            limit: 50,
          },
        },
        {
          stepId: '2',
          toolName: 'evidence_compile',
          rationale: 'Compile Tier-1 PostGIS provenance.',
          input: { items: [], notes: 'Multi-criteria PostGIS parcel screening' },
        },
      ],
    };

    const validation = validateDagPlan(candidatePlan);
    assert.equal(validation.valid, true, `DAG validation failed: ${validation.error}`);

    const plan = await planHybrid(
      {
        query: candidatePlan.query,
        center: [18.4241, -33.9249],
      },
      'stub-key',
      undefined,
      {
        llmPlanner: async () => {
          llmCalled = true;
          return validation.plan ?? null;
        },
      }
    );

    assert.equal(llmCalled, true);
    assert.equal(plan.steps[0]?.toolName, 'postgis_spatial_query');
    assert.equal(plan.steps[1]?.toolName, 'evidence_compile');
  });

  it('falls back safely to deterministic planner when LLM returns null', async () => {
    let llmCalled = false;
    const plan = await planHybrid(
      {
        query: 'Find residential parcels under R5,000,000 outside flood zones',
        center: [18.4241, -33.9249],
      },
      undefined,
      undefined,
      {
        llmPlanner: async () => {
          llmCalled = true;
          return null;
        },
      }
    );

    assert.equal(llmCalled, true);
    assert.ok(plan.steps.length > 0);
  });
});
