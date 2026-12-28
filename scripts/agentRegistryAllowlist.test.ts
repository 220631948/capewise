/**
 * ============================================================
 * FILE: scripts/agentRegistryAllowlist.test.ts
 * PURPOSE:
 *   Pins the contract between the tool registry and the DAG planner's allowlist.
 *
 * RESPONSIBILITIES:
 *   - REGISTERED_TOOL_NAMES lists every tool createDefaultRegistry builds
 *   - REGISTERED_TOOL_NAMES contains no name no tool provides
 *   - ALLOWED_TOOL_NAMES (the planner's gate) is that same set
 *   - validateDagPlan accepts a plan using a previously-unreachable tool
 *   - validateDagPlan still rejects an unregistered tool name
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../planner/dagValidator (validateDagPlan, ALLOWED_TOOL_NAMES)
 *   - ../../tools/registry (REGISTERED_TOOL_NAMES, createDefaultRegistry)
 *   - ../../types (AgentEngineDeps)
 *
 * CHANGE NOTES:
 *   - 2026-11-27: Created. The planner carried its own hardcoded 10-name allowlist
 *     that had drifted from the registry: 8 registered tools (parcel_lookup,
 *     cct_comparables, flood_risk, neighborhood_profile, tax_udz_simulator,
 *     gemini_area_summary, env_airquality, env_solar) were rejected as
 *     un-plannable, so natural-language questions needing them failed validation.
 *     The allowlist is now derived from the registry, and createDefaultRegistry
 *     asserts both directions of drift at construction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_TOOL_NAMES, validateDagPlan } from '@/agent-core/planner/dagValidator';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import { TOOL_INPUT_SCHEMAS, spatialBufferInputSchema } from '@/agent-core/tools/inputSchemas';
import { AgentEngine } from '@/agent-core/loop';
import type { AgentEngineDeps, AgentStepResult, AgentToolContext, CapeWiseTool } from '@/agent-core/types';

const stubDeps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date(),
  newId: () => 'stub-id',
};

describe('registry ↔ planner allowlist', () => {
  it('ALLOWED_TOOL_NAMES is the registry set, not a private copy', () => {
    assert.strictEqual(ALLOWED_TOOL_NAMES, REGISTERED_TOOL_NAMES);
  });

  it('lists every tool createDefaultRegistry actually builds', () => {
    const registry = createDefaultRegistry(stubDeps);
    for (const tool of registry) {
      assert.ok(
        REGISTERED_TOOL_NAMES.has(tool.name),
        `registry builds "${tool.name}" but REGISTERED_TOOL_NAMES omits it`
      );
    }
  });

  it('lists no phantom name the registry cannot build', () => {
    const registry = createDefaultRegistry(stubDeps);
    const built = new Set(registry.map((t) => t.name));
    for (const name of REGISTERED_TOOL_NAMES) {
      assert.ok(built.has(name), `REGISTERED_TOOL_NAMES lists "${name}" but no tool has that name`);
    }
  });

  it('covers the eight tools that had drifted out of planner reach', () => {
    for (const name of [
      'parcel_lookup',
      'cct_comparables',
      'flood_risk',
      'neighborhood_profile',
      'tax_udz_simulator',
      'gemini_area_summary',
      'env_airquality',
      'env_solar',
    ]) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be plannable`);
    }
  });

  it('createDefaultRegistry throws when a built tool is absent from the set', () => {
    // Mutating the exported set is how the drift guard is exercised; restore it
    // so no other test in this process observes the change.
    const mutable = REGISTERED_TOOL_NAMES as Set<string>;
    const victim = 'parcel_lookup';
    const had = mutable.has(victim);
    mutable.delete(victim);
    try {
      assert.throws(() => createDefaultRegistry(stubDeps), /registry drift.*parcel_lookup/);
    } finally {
      if (had) mutable.add(victim);
    }
  });
  it('all 19 registered tools expose Zod input schemas and derived JSON Schemas', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.strictEqual(registry.length, 19);
    for (const tool of registry) {
      assert.ok(tool.zodInputSchema, `tool "${tool.name}" must define zodInputSchema`);
      assert.strictEqual(
        tool.zodInputSchema,
        TOOL_INPUT_SCHEMAS[tool.name],
        `tool "${tool.name}" zodInputSchema must match TOOL_INPUT_SCHEMAS`
      );
      assert.strictEqual(
        tool.inputSchema.type,
        'object',
        `tool "${tool.name}" inputSchema must be derived as a JSON Schema object`
      );
    }
  });
});

describe('validateDagPlan', () => {
  it('accepts a plan whose step uses a previously-unreachable tool', () => {
    const result = validateDagPlan({
      query: 'what is on the parcel at this point?',
      steps: [
        {
          stepId: 's1',
          toolName: 'parcel_lookup',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'resolve the parcel at the queried point',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'assemble the evidence table',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('accepts cct_comparables in a plan ending with evidence_compile', () => {
    const result = validateDagPlan({
      query: 'what have similar plots sold for nearby?',
      steps: [
        {
          stepId: 's1',
          toolName: 'cct_comparables',
          input: { center: [18.4241, -33.9249] },
          rationale: 'find comparable sales nearby',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'assemble the evidence table',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('still rejects a tool name that is registered nowhere', () => {
    const result = validateDagPlan({
      query: 'delete all data',
      steps: [
        {
          stepId: 's1',
          toolName: 'delete_all_the_data',
          input: {},
          rationale: 'not a tool',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /unregistered tool.*delete_all_the_data/i);
  });

  it('still rejects Null-Island coordinates', () => {
    const result = validateDagPlan({
      query: 'buffer around origin',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [0, 0], radiusMeters: 500 },
          rationale: 'buffer around nothing',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /Null-Island/i);
  });

  it('still rejects a forward $step reference', () => {
    const result = validateDagPlan({
      query: 'intersect parcels with buffer',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_intersection',
          input: { buffer: { $step: 's2' }, parcels: {} },
          rationale: 'forward reference',
        },
        {
          stepId: 's2',
          toolName: 'cct_parcels',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'parcels',
        },
        {
          stepId: 's3',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /future or non-existent/i);
  });

  it('rejects nested $step references inside sub-objects and arrays', () => {
    const nestedObjectResult = validateDagPlan({
      query: 'nested step ref in object',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
          rationale: 'buffer',
        },
        {
          stepId: 's2',
          toolName: 'cct_parcels',
          input: { polygonJson: { geometry: { $step: 's1' } } },
          rationale: 'nested ref in sub-object',
        },
        {
          stepId: 's3',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(nestedObjectResult.valid, false);
    assert.match(nestedObjectResult.error ?? '', /nested \$step.*top-level/i);

    const nestedArrayResult = validateDagPlan({
      query: 'nested step ref in array',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
          rationale: 'buffer',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [{ $step: 's1' }] },
          rationale: 'nested ref in array',
        },
      ],
    });
    assert.strictEqual(nestedArrayResult.valid, false);
    assert.match(nestedArrayResult.error ?? '', /nested \$step.*top-level/i);
  });

  it('rejects non-plain step.input values such as arrays', () => {
    const result = validateDagPlan({
      query: 'array input should fail',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: [[18.4241, -33.9249], 500],
          rationale: 'array instead of plain object',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /plain object/i);
  });

  it('validates 4-element bbox arrays for Null-Island, inverted bounds, and WGS84 range', () => {
    const validBbox = validateDagPlan({
      query: 'sentinel scene over Cape Town CBD',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [18.41, -33.93, 18.43, -33.91], daysLookback: 30 },
          rationale: 'fetch scene metadata',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(validBbox.valid, true, `rejected: ${validBbox.error}`);

    const nullIslandBbox = validateDagPlan({
      query: 'sentinel scene over null island',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [0, 0, 0, 0] },
          rationale: 'null island bbox',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(nullIslandBbox.valid, false);
    assert.match(nullIslandBbox.error ?? '', /Null-Island/i);

    const centeredNullIslandBbox = validateDagPlan({
      query: 'sentinel scene centered on null island',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [-1, -1, 1, 1] },
          rationale: 'bbox centered on null island',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(centeredNullIslandBbox.valid, false);
    assert.match(centeredNullIslandBbox.error ?? '', /Null-Island/i);

    const invertedBbox = validateDagPlan({
      query: 'inverted bbox',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [18.45, -33.91, 18.41, -33.93] },
          rationale: 'min > max',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(invertedBbox.valid, false);
    assert.match(invertedBbox.error ?? '', /invalid min-to-max bounds/i);

    const outOfRangeBbox = validateDagPlan({
      query: 'out of range bbox',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [-181, -33.93, 18.43, -33.91] },
          rationale: 'exceeds EPSG:4326',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(outOfRangeBbox.valid, false);
    assert.match(outOfRangeBbox.error ?? '', /EPSG:4326/i);
  });

  it('rejects plans that do not end with terminal evidence_compile step', () => {
    const result = validateDagPlan({
      query: 'missing terminal step',
      steps: [
        {
          stepId: 's1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'fetch zoning without compiling evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /terminal 'evidence_compile' step/i);
  });

  it('validates tool literal inputs via Zod while allowing valid top-level $step placeholders', () => {
    const invalidPayload = validateDagPlan({
      query: 'bad radiusMeters type',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 'five hundred' },
          rationale: 'invalid type',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(invalidPayload.valid, false);
    assert.match(invalidPayload.error ?? '', /input schema validation/i);

    const validWithTopLevelStepRef = validateDagPlan({
      query: 'buffer then intersect parcels',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
          rationale: 'buffer',
        },
        {
          stepId: 's2',
          toolName: 'cct_parcels',
          input: { polygonJson: { $step: 's1', field: 'geometry' }, maxFeatures: 50 },
          rationale: 'parcels',
        },
        {
          stepId: 's3',
          toolName: 'spatial_intersection',
          input: { parcels: { $step: 's2' }, buffer: { $step: 's1' } },
          rationale: 'intersect',
        },
        {
          stepId: 's4',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(validWithTopLevelStepRef.valid, true, `rejected: ${validWithTopLevelStepRef.error}`);
  });
});

describe('AgentEngine runtime reference & Zod input validation', () => {
  it('resolveReference fails fast when a referenced field is missing or resolves to undefined', () => {
    const engine = new AgentEngine([], stubDeps);
    const resolveReference = (
      engine as unknown as {
        resolveReference: (ref: { $step: string; field?: string }, prior: AgentStepResult[]) => unknown;
      }
    ).resolveReference.bind(engine);

    const prior: AgentStepResult[] = [
      {
        stepId: 's1',
        toolName: 'spatial_buffer',
        ok: true,
        result: {
          content: [{ type: 'json', data: { present: 123, undefField: undefined } }],
          evidence: [],
        },
      },
    ];

    assert.strictEqual(resolveReference({ $step: 's1', field: 'present' }, prior), 123);
    assert.throws(
      () => resolveReference({ $step: 's1', field: 'missingField' }, prior),
      /missing referenced field 'missingField'/i
    );
    assert.throws(
      () => resolveReference({ $step: 's1', field: 'undefField' }, prior),
      /field 'undefField' resolved to undefined/i
    );
  });

  it('AgentEngine.run validates resolved input via Zod before invoking tool.handler', async () => {
    let handlerCalled = false;
    const guardedBufferTool: CapeWiseTool = {
      name: 'spatial_buffer',
      description: 'guarded buffer',
      inputSchema: {},
      zodInputSchema: spatialBufferInputSchema,
      tier: 'spatial',
      costEstimateCent: 10,
      requiresAuth: false,
      egress: [],
      handler: () => {
        handlerCalled = true;
        return { content: [{ type: 'json', data: {} }], evidence: [] };
      },
    };

    const engine = new AgentEngine([guardedBufferTool], stubDeps);
    const ctx: AgentToolContext = {
      userId: 'u1',
      tenantId: 't1',
      sessionId: 'sess-1',
      traceId: 'trace-1',
      budgetRemainingCent: 100,
    };

    // Pass Null-Island center so deterministic planner emits spatial_buffer with [0, 0]
    const result = await engine.run(
      { query: 'parcels within 500m', center: [0, 0], radiusMeters: 500 },
      ctx
    );

    assert.strictEqual(handlerCalled, false, 'tool.handler must not run when Zod validation fails');
    assert.strictEqual(result.stepResults[0].ok, false);
    assert.match(result.stepResults[0].error ?? '', /Invalid input for tool 'spatial_buffer'.*Null-Island/i);
    assert.strictEqual(result.totalCostCent, 0, 'budget must not be spent when Zod validation rejects input');
  });
});