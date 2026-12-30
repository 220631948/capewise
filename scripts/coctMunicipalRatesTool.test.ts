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
 *     registration in createDefaultRegistry (24 tools total).
 *   - Verify output parity with computeCoctRates() (FY2026/27 post-SAPOA)
 *     and coctFY2025() (FY2025).
 *   - Verify ANNEXURE6_FIXED_UTILITIES_VERIFIED gating cannot be bypassed by
 *     tool input.
 *   - Verify agricultural and unsupported categories are rejected cleanly.
 *   - Verify MILLIONS_SHORTHAND and UNUSUALLY_LOW_ZAR sanity warnings via
 *     checkValuationSanityZar().
 *   - Verify Tier-0 EvidenceItem fields, disclaimers, and utilitiesStatus.
 *   - Verify deterministicPlanner routes rates queries to coct_municipal_rates,
 *     returns needs_market_value prompt when no valuation is supplied, and keeps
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
import {
  createCoctMunicipalRatesTool,
  isCoctMunicipalRatesPayload,
} from '@/agent-core/tools/coctMunicipalRates';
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
  resolveHost: async () => [{ address: '198.51.100.10', family: 4 }],
};

const baseCtx: AgentToolContext = {
  userId: 'user-rates-1',
  tenantId: 'tenant-rates-1',
  sessionId: 'sess-rates-1',
  traceId: 'trace-rates-1',
  budgetRemainingCent: 1000,
};

describe('coct_municipal_rates tool', () => {
  it('registers in createDefaultRegistry as one of 24 tools with Tier-0 zero-egress metadata', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.strictEqual(registry.length, 24);
    assert.strictEqual(REGISTERED_TOOL_NAMES.size, 24);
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
      { marketValueZar: 4_500_000, category: 'residential', includeFixedUtilities: false },
      baseCtx
    );
    const expectedRes = computeCoctRates({
      marketValueZar: 4_500_000,
      category: 'residential',
      includeFixedUtilities: false,
    });

    const jsonBlock = residentialRes.content.find((c) => c.type === 'json');
    const textBlock = residentialRes.content.find((c) => c.type === 'text');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.ok(textBlock && textBlock.type === 'text');
    assert.ok(isCoctMunicipalRatesPayload(jsonBlock.data));

    const data = jsonBlock.data;
    assert.strictEqual(data.status, 'calculated');
    assert.strictEqual(data.fy2026PostSapoa?.taxYear, expectedRes.taxYear);
    assert.strictEqual(data.fy2026PostSapoa?.exemptValueZar, expectedRes.exemptValueZar);
    assert.strictEqual(data.fy2026PostSapoa?.rateableValueZar, expectedRes.rateableValueZar);
    assert.strictEqual(data.fy2026PostSapoa?.rateFactor, expectedRes.rateFactor);
    assert.strictEqual(data.fy2026PostSapoa?.monthlyRatesZar, expectedRes.monthlyRatesZar);
    assert.strictEqual(data.fy2026PostSapoa?.annualRatesZar, expectedRes.annualRatesZar);
    assert.strictEqual(data.utilitiesStatus, expectedRes.utilitiesStatus);
    assert.deepStrictEqual(data.disclaimers, expectedRes.disclaimers);
    assert.deepStrictEqual(data.sanityCheck, checkValuationSanityZar(4_500_000));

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
      const expected = computeCoctRates({
        marketValueZar: 6_000_000,
        category,
        includeFixedUtilities: true,
      });
      const block = res.content.find((c) => c.type === 'json');
      assert.ok(block && block.type === 'json' && isCoctMunicipalRatesPayload(block.data));
      assert.strictEqual(block.data.fy2026PostSapoa?.monthlyRatesZar, expected.monthlyRatesZar);
      assert.strictEqual(block.data.fy2026PostSapoa?.annualRatesZar, expected.annualRatesZar);
      assert.strictEqual(block.data.fy2026PostSapoa?.exemptValueZar, 0);
    }
  });

  it('matches coctFY2025 baseline when compareFy2025 is enabled', async () => {
    const tool = createCoctMunicipalRatesTool(stubDeps);
    const res = await tool.handler(
      { marketValueZar: 1_450_000, category: 'residential', compareFy2025: true },
      baseCtx
    );
    const expected = coctFY2025(1_450_000, 'Single Residential 1');
    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));
    const fy2025 = jsonBlock.data.fy2025;
    assert.ok(fy2025);
    assert.strictEqual(fy2025.taxYear, '2025');
    assert.strictEqual(fy2025.monthlyRatesZar, expected.monthlyPropertyRatesZar);
    assert.strictEqual(fy2025.exemptValueZar, expected.exemptValueZar);
    assert.strictEqual(fy2025.taxableValueZar, expected.taxableValueZar);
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
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));
    assert.strictEqual(jsonBlock.data.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(jsonBlock.data.fy2026PostSapoa?.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(jsonBlock.data.fy2026PostSapoa?.totalFixedUtilitiesInclVatZar, null);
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
    assert.ok(shorthandJson && shorthandJson.type === 'json' && isCoctMunicipalRatesPayload(shorthandJson.data));
    assert.ok(shorthandText && shorthandText.type === 'text');
    assert.deepStrictEqual(shorthandJson.data.sanityCheck, {
      suspicious: true,
      suggestedZar: 3_500_000,
      reason: 'MILLIONS_SHORTHAND',
    });
    assert.ok(shorthandText.text.includes('MILLIONS_SHORTHAND'));
    assert.ok(shorthandText.text.includes('3,500,000'));

    const lowRes = await tool.handler(
      { marketValueZar: 2500, category: 'residential' },
      baseCtx
    );
    const lowJson = lowRes.content.find((c) => c.type === 'json');
    const lowText = lowRes.content.find((c) => c.type === 'text');
    assert.ok(lowJson && lowJson.type === 'json' && isCoctMunicipalRatesPayload(lowJson.data));
    assert.ok(lowText && lowText.type === 'text');
    assert.deepStrictEqual(lowJson.data.sanityCheck, {
      suspicious: true,
      suggestedZar: null,
      reason: 'UNUSUALLY_LOW_ZAR',
    });
    assert.ok(lowText.text.includes('UNUSUALLY_LOW_ZAR'));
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
    assert.strictEqual(extracted.compareFy2025, true);

    const planned = plan({ query });
    assert.strictEqual(planned.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      planned.steps.map((s) => s.toolName),
      ['coct_municipal_rates', 'evidence_compile']
    );
    assert.strictEqual(planned.steps[0].input.marketValueZar, 4_500_000);
    assert.strictEqual(planned.steps[0].input.category, 'residential');

    const dagValidation = validateDagPlan(planned);
    assert.strictEqual(dagValidation.valid, true, dagValidation.error);
  });

  it('extracts commercial categories and R-prefixed shorthand values accurately', () => {
    const fy25 = extractRatesInputs('Estimate FY2025 commercial property rates for R5m');
    assert.strictEqual(fy25.marketValueZar, 5_000_000);
    assert.strictEqual(fy25.category, 'commercial');

    const shorthand = extractRatesInputs('Calculate rates on a R3.5 residential property');
    assert.strictEqual(shorthand.marketValueZar, 3.5);
    assert.strictEqual(shorthand.category, 'residential');
  });

  it('routes missing-valuation queries to coct_municipal_rates which prompts cleanly without inventing a default', async () => {
    const query = 'What are the municipal rates in Cape Town?';
    assert.strictEqual(classifyIntent(query), 'municipal_rates_estimate');
    const planned = plan({ query });
    assert.strictEqual(planned.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      planned.steps.map((s) => s.toolName),
      ['coct_municipal_rates', 'evidence_compile']
    );
    assert.strictEqual(planned.steps[0].input.marketValueZar, undefined);

    const registry = createDefaultRegistry(stubDeps);
    const engine = new AgentEngine(registry, stubDeps);
    const run = await engine.run({ query }, baseCtx);
    assert.strictEqual(run.converged, true);
    const ratesStep = run.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
    assert.ok(ratesStep?.ok);
    const jsonBlock = ratesStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));
    assert.strictEqual(jsonBlock.data.status, 'needs_market_value');
    assert.match(jsonBlock.data.promptForMarketValue ?? '', /ZAR market value/i);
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
