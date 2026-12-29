/**
 * ============================================================
 * FILE: scripts/coctMunicipalRatesTool.test.ts
 * PURPOSE:
 *   Unit tests for the Tier-0 coct_municipal_rates agent-core tool,
 *   municipal_rates_estimate planner intent, extractRatesInputs parser,
 *   valuation_lookup non-regression, and AgentEngine end-to-end execution.
 *
 * RESPONSIBILITIES:
 *   - Verify coct_municipal_rates metadata (tier, cost, auth, egress) and
 *     registration in createDefaultRegistry (20 tools total).
 *   - Verify output parity with computeCoctRates() (FY2026/27 post-SAPOA)
 *     and coctFY2025() (FY2025).
 *   - Verify ANNEXURE6_FIXED_UTILITIES_VERIFIED gating cannot be bypassed by
 *     tool input.
 *   - Verify agricultural and unsupported categories are rejected cleanly.
 *   - Verify MILLIONS_SHORTHAND and UNUSUALLY_LOW_ZAR sanity warnings via
 *     checkValuationSanityZar().
 *   - Verify Tier-0 EvidenceItem fields, disclaimers, and utilitiesStatus.
 *   - Verify deterministicPlanner routes rates queries to coct_municipal_rates,
 *     returns a ZAR-required fallback when no valuation is supplied, and keeps
 *     valuation metadata queries routed to valuation_lookup (cct_valuations).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/tools/coctMunicipalRates
 *   - @/agent-core/tools/registry
 *   - @/agent-core/planner/deterministicPlanner
 *   - @/agent-core/planner/dagValidator
 *   - @/agent-core/loop
 *   - @/services/municipalRatesService
 *   - @/config/complianceFlags
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCoctMunicipalRatesTool } from '@/agent-core/tools/coctMunicipalRates';
import {
  REGISTERED_TOOL_NAMES,
  createDefaultRegistry,
} from '@/agent-core/tools/registry';
import {
  classifyIntent,
  extractRatesInputs,
  plan,
} from '@/agent-core/planner/deterministicPlanner';
import { validateDagPlan } from '@/agent-core/planner/dagValidator';
import { AgentEngine } from '@/agent-core/loop';
import type { AgentEngineDeps, AgentToolContext } from '@/agent-core/types';
import {
  checkValuationSanityZar,
  coctFY2025,
  computeCoctRates,
} from '@/services/municipalRatesService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';

const stubDeps: AgentEngineDeps = {
  fetch: (async () => {
    throw new Error('Zero-egress tool must never invoke fetch');
  }) as unknown as typeof fetch,
  now: () => new Date('2026-12-29T10:00:00.000Z'),
  newId: () => 'rates-test-id',
};

const baseCtx: AgentToolContext = {
  userId: 'user-rates-1',
  tenantId: 'tenant-rates-1',
  sessionId: 'sess-rates-1',
  traceId: 'trace-rates-1',
  budgetRemainingCent: 1000,
};

describe('coct_municipal_rates tool', () => {
  it('registers in createDefaultRegistry as one of 20 tools with Tier-0 zero-egress metadata', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.strictEqual(registry.length, 20);
    assert.strictEqual(REGISTERED_TOOL_NAMES.size, 20);
    assert.ok(REGISTERED_TOOL_NAMES.has('coct_municipal_rates'));

    const tool = registry.find((t) => t.name === 'coct_municipal_rates');
    assert.ok(tool, 'coct_municipal_rates must be present in default registry');
    assert.strictEqual(tool.tier, 'planning');
    assert.strictEqual(tool.costEstimateCent, 0);
    assert.strictEqual(tool.requiresAuth, false);
    assert.deepStrictEqual(tool.egress, []);
  });

  it('matches computeCoctRates for FY2026/27 post-SAPOA residential, commercial, and industrial categories', async () => {
    const tool = createCoctMunicipalRatesTool(stubDeps);

    const residentialRes = await tool.handler(
      { marketValueZar: 4_500_000, category: 'residential' },
      baseCtx
    );
    const expectedRes = computeCoctRates({
      marketValueZar: 4_500_000,
      category: 'residential',
    });

    const jsonBlock = residentialRes.content.find((c) => c.type === 'json');
    const textBlock = residentialRes.content.find((c) => c.type === 'text');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.ok(textBlock && textBlock.type === 'text');

    const data = jsonBlock.data as Record<string, unknown>;
    assert.strictEqual(data.taxYear, expectedRes.taxYear);
    assert.strictEqual(data.exemptValueZar, expectedRes.exemptValueZar);
    assert.strictEqual(data.rateableValueZar, expectedRes.rateableValueZar);
    assert.strictEqual(data.rateFactor, expectedRes.rateFactor);
    assert.strictEqual(data.monthlyRatesZar, expectedRes.monthlyRatesZar);
    assert.strictEqual(data.annualRatesZar, expectedRes.annualRatesZar);
    assert.strictEqual(data.utilitiesStatus, expectedRes.utilitiesStatus);
    assert.deepStrictEqual(data.disclaimers, expectedRes.disclaimers);
    assert.deepStrictEqual(data.sanity, checkValuationSanityZar(4_500_000));
    assert.strictEqual(data.sanityWarning, null);

    // Tier-0 EvidenceItem contract
    assert.strictEqual(residentialRes.evidence.length, 1);
    const ev = residentialRes.evidence[0];
    assert.strictEqual(ev.tier, 0);
    assert.strictEqual(ev.source, 'computed-coct-municipal-rates');
    assert.strictEqual(ev.toolName, 'coct_municipal_rates');
    assert.strictEqual(ev.geometryType, 'none');
    assert.strictEqual(ev.confidence, 'high');
    assert.ok(ev.assertions.some((a) => a.includes(expectedRes.utilitiesStatus)));
    for (const disclaimer of expectedRes.disclaimers) {
      assert.ok(
        ev.assertions.includes(disclaimer),
        `EvidenceItem assertions must include disclaimer: ${disclaimer}`
      );
    }

    // Commercial & industrial parity
    for (const category of ['commercial', 'industrial'] as const) {
      const res = await tool.handler({ marketValueZar: 6_000_000, category }, baseCtx);
      const expected = computeCoctRates({ marketValueZar: 6_000_000, category });
      const block = res.content.find((c) => c.type === 'json');
      assert.ok(block && block.type === 'json');
      const payload = block.data as Record<string, unknown>;
      assert.strictEqual(payload.monthlyRatesZar, expected.monthlyRatesZar);
      assert.strictEqual(payload.annualRatesZar, expected.annualRatesZar);
      assert.strictEqual(payload.exemptValueZar, 0);
    }
  });

  it('matches coctFY2025 when taxYear is "2025"', async () => {
    const tool = createCoctMunicipalRatesTool(stubDeps);
    const res = await tool.handler(
      { marketValueZar: 1_450_000, category: 'residential', taxYear: '2025' },
      baseCtx
    );
    const expected = coctFY2025(1_450_000, 'Single Residential 1');
    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as Record<string, unknown>;
    assert.strictEqual(data.taxYear, '2025');
    assert.strictEqual(data.monthlyRatesZar, expected.monthlyPropertyRatesZar);
    assert.strictEqual(data.exemptValueZar, expected.exemptValueZar);
    assert.strictEqual(data.rateableValueZar, expected.taxableValueZar);
    assert.strictEqual(res.evidence[0].tier, 0);
    assert.strictEqual(res.evidence[0].source, 'computed-coct-municipal-rates');
  });

  it('enforces ANNEXURE6_FIXED_UTILITIES_VERIFIED and ignores caller annexure6FixedVerified: true', async () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    const tool = createCoctMunicipalRatesTool(stubDeps);
    const res = await tool.handler(
      {
        marketValueZar: 3_000_000,
        category: 'residential',
        includeFixedUtilities: true,
        meterSizeMm: 15,
        // Attempted bypass must be ignored
        annexure6FixedVerified: true,
      },
      baseCtx
    );
    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as Record<string, unknown>;
    assert.strictEqual(data.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(data.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(data.totalFixedUtilitiesInclVatZar, null);
  });

  it('rejects agricultural and unsupported categories with clear errors', async () => {
    const tool = createCoctMunicipalRatesTool(stubDeps);
    await assert.rejects(
      async () => {
        await tool.handler(
          { marketValueZar: 4_500_000, category: 'agricultural' },
          baseCtx
        );
      },
      /Agricultural rating category is gated/i
    );
    await assert.rejects(
      async () => {
        await tool.handler(
          { marketValueZar: 4_500_000, category: 'mining' },
          baseCtx
        );
      },
      /Unsupported CoCT rates category/i
    );
    await assert.rejects(
      async () => {
        await tool.handler({ marketValueZar: -500 }, baseCtx);
      },
      RangeError
    );
  });

  it('surfaces MILLIONS_SHORTHAND and UNUSUALLY_LOW_ZAR warnings via checkValuationSanityZar', async () => {
    const tool = createCoctMunicipalRatesTool(stubDeps);

    const shorthandRes = await tool.handler(
      { marketValueZar: 3.5, category: 'residential' },
      baseCtx
    );
    const shorthandJson = shorthandRes.content.find((c) => c.type === 'json');
    const shorthandText = shorthandRes.content.find((c) => c.type === 'text');
    assert.ok(shorthandJson && shorthandJson.type === 'json');
    assert.ok(shorthandText && shorthandText.type === 'text');
    const shorthandData = shorthandJson.data as {
      sanity: ReturnType<typeof checkValuationSanityZar>;
      sanityWarning: string | null;
    };
    assert.deepStrictEqual(shorthandData.sanity, {
      suspicious: true,
      suggestedZar: 3_500_000,
      reason: 'MILLIONS_SHORTHAND',
    });
    assert.ok(shorthandData.sanityWarning?.includes('MILLIONS_SHORTHAND'));
    assert.ok(shorthandData.sanityWarning?.includes('3,500,000'));
    assert.ok(shorthandText.text.includes('MILLIONS_SHORTHAND'));

    const lowRes = await tool.handler(
      { marketValueZar: 2500, category: 'residential' },
      baseCtx
    );
    const lowJson = lowRes.content.find((c) => c.type === 'json');
    assert.ok(lowJson && lowJson.type === 'json');
    const lowData = lowJson.data as {
      sanity: ReturnType<typeof checkValuationSanityZar>;
      sanityWarning: string | null;
    };
    assert.deepStrictEqual(lowData.sanity, {
      suspicious: true,
      suggestedZar: null,
      reason: 'UNUSUALLY_LOW_ZAR',
    });
    assert.ok(lowData.sanityWarning?.includes('UNUSUALLY_LOW_ZAR'));
  });
});

describe('deterministicPlanner municipal_rates_estimate routing', () => {
  it('routes primary FY2026/27 post-SAPOA rates query to coct_municipal_rates', () => {
    const query =
      'What are the monthly FY2026/27 post-SAPOA municipal rates on a R4.5m residential property in Cape Town?';
    assert.strictEqual(classifyIntent(query), 'municipal_rates_estimate');

    const extracted = extractRatesInputs(query);
    assert.strictEqual(extracted.marketValueZar, 4_500_000);
    assert.strictEqual(extracted.category, 'residential');
    assert.strictEqual(extracted.taxYear, '2026_27_POST_SAPOA');

    const planned = plan({ query });
    assert.strictEqual(planned.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      planned.steps.map((s) => s.toolName),
      ['coct_municipal_rates', 'evidence_compile']
    );
    assert.strictEqual(planned.steps[0].input.marketValueZar, 4_500_000);
    assert.strictEqual(planned.steps[0].input.category, 'residential');
    assert.strictEqual(planned.steps[0].input.taxYear, '2026_27_POST_SAPOA');

    const dagValidation = validateDagPlan(planned);
    assert.strictEqual(dagValidation.valid, true, dagValidation.error);
  });

  it('extracts FY2025, commercial/industrial categories, and shorthand values accurately', () => {
    const fy25 = extractRatesInputs('Estimate FY2025 commercial property rates for R5m');
    assert.strictEqual(fy25.marketValueZar, 5_000_000);
    assert.strictEqual(fy25.category, 'commercial');
    assert.strictEqual(fy25.taxYear, '2025');

    const shorthand = extractRatesInputs('Calculate rates on a 3.5 residential property');
    assert.strictEqual(shorthand.marketValueZar, 3.5);
    assert.strictEqual(shorthand.category, 'residential');
  });

  it('returns a clear fallback when no valuation amount is present instead of inventing a default', () => {
    const queries = [
      'What are the municipal rates in Cape Town?',
      'Calculate FY2026/27 post-SAPOA municipal rates for a residential property',
    ];
    for (const query of queries) {
      assert.strictEqual(classifyIntent(query), 'municipal_rates_estimate');
      const planned = plan({ query });
      assert.strictEqual(planned.intent, 'municipal_rates_estimate');
      assert.strictEqual(planned.steps.length, 1);
      assert.strictEqual(planned.steps[0].toolName, 'evidence_compile');
      assert.match(planned.steps[0].rationale, /market value in ZAR/i);
    }
  });

  it('preserves valuation_lookup routing to cct_valuations when no rates keywords are present', () => {
    const query = 'Look up the municipal valuation roll record for this parcel';
    assert.strictEqual(classifyIntent(query), 'valuation_lookup');
    const planned = plan({ query, center: [18.4241, -33.9249] });
    assert.strictEqual(planned.intent, 'valuation_lookup');
    assert.deepStrictEqual(
      planned.steps.map((s) => s.toolName),
      ['cct_valuations', 'evidence_compile']
    );
  });

  it('executes end-to-end through AgentEngine with Tier-0 evidence and zero cost', async () => {
    const registry = createDefaultRegistry(stubDeps);
    const engine = new AgentEngine(registry, stubDeps);
    const run = await engine.run(
      {
        query:
          'What are the monthly FY2026/27 post-SAPOA municipal rates on a R4.5m residential property in Cape Town?',
      },
      baseCtx
    );

    assert.strictEqual(run.plan.intent, 'municipal_rates_estimate');
    assert.strictEqual(run.converged, true);
    assert.strictEqual(run.totalCostCent, 0);
    assert.ok(
      run.stepResults.some((s) => s.toolName === 'coct_municipal_rates' && s.ok)
    );
    assert.ok(
      run.evidence.some(
        (e) =>
          e.tier === 0 &&
          e.source === 'computed-coct-municipal-rates' &&
          e.toolName === 'coct_municipal_rates'
      )
    );
    assert.match(run.answer, /R 2,267/);
    assert.match(run.answer, /R 620,000/);
  });
});
