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
 *   - 2026-12-28: Fixed negative validateDagPlan tests to include top-level
 *     query and structured $step refs with explicit error assertions; added
 *     tests for nested $step resolution, missing/undefined field errors,
 *     inputSchema validation, 4-element bbox checks, and terminal step enforcement.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_TOOL_NAMES, validateDagPlan } from '@/agent-core/planner/dagValidator';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import { AgentEngine } from '@/agent-core/loop';
import type {
  AgentEngineDeps,
  AgentPlanStep,
  AgentStepResult,
  CapeWiseTool,
} from '@/agent-core/types';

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

  it('accepts cct_comparables in a plan', () => {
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
    assert.match(result.error ?? '', /unregistered tool/i);
  });

  it('still rejects Null-Island coordinates', () => {
    const result = validateDagPlan({
      query: 'buffer around nothing',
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

  it('accepts nested $step references inside objects and arrays when pointing to earlier steps', () => {
    const result = validateDagPlan({
      query: 'compile nested outputs from prior steps',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
          rationale: 'create buffer',
        },
        {
          stepId: 's2',
          toolName: 'cct_parcels',
          input: {
            polygonJson: {
              nested: {
                geometry: { $step: 's1', field: 'geometry' },
              },
            },
          },
          rationale: 'fetch parcels using nested geometry reference',
        },
        {
          stepId: 's3',
          toolName: 'evidence_compile',
          input: {
            items: [{ $step: 's1', field: 'evidenceItem' }, { wrapped: { $step: 's2' } }],
          },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('rejects a nested forward $step reference inside an array', () => {
    const result = validateDagPlan({
      query: 'nested forward reference',
      steps: [
        {
          stepId: 's1',
          toolName: 'evidence_compile',
          input: { items: [{ nested: { $step: 's2', field: 'data' } }] },
          rationale: 'bad nested forward reference',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'terminal',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /future or non-existent/i);
  });

  it('rejects an array as step.input', () => {
    const result = validateDagPlan({
      query: 'invalid array input',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: [[18.4241, -33.9249], 500] as unknown as Record<string, unknown>,
          rationale: 'array instead of object',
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

  it('rejects steps missing required inputSchema fields', () => {
    const result = validateDagPlan({
      query: 'missing radiusMeters',
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249] },
          rationale: 'missing required radiusMeters',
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
    assert.match(result.error ?? '', /missing required field 'radiusMeters'/i);
  });

  it('validates 4-element bbox arrays for Null-Island, inverted bounds, and WGS84 range', () => {
    const validBbox = validateDagPlan({
      query: 'sentinel imagery over Cape Town',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [18.35, -33.98, 18.48, -33.88] },
          rationale: 'valid Cape Town bbox',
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
      query: 'sentinel imagery over null island',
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
    assert.match(nullIslandBbox.error ?? '', /coordinate validation.*Null-Island/i);

    const invertedBbox = validateDagPlan({
      query: 'sentinel imagery with inverted bbox',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [18.48, -33.88, 18.35, -33.98] },
          rationale: 'inverted min/max bbox',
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
    assert.match(invertedBbox.error ?? '', /coordinate validation.*inverted/i);

    const outOfRangeBbox = validateDagPlan({
      query: 'sentinel imagery with out of range bbox',
      steps: [
        {
          stepId: 's1',
          toolName: 'stac_sentinel_ndvi',
          input: { bbox: [-190, -33.98, 18.48, -33.88] },
          rationale: 'out of range bbox',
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
    assert.match(outOfRangeBbox.error ?? '', /coordinate validation.*EPSG:4326/i);
  });

  it('rejects plans whose final step is not evidence_compile', () => {
    const result = validateDagPlan({
      query: 'zoning without terminal evidence compilation',
      steps: [
        {
          stepId: 's1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'lookup zoning only',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
    assert.match(result.error ?? '', /terminal 'evidence_compile' step/i);
  });
});

describe('AgentEngine shared step contract runtime enforcement', () => {
  const ctx = {
    userId: 'u1',
    tenantId: 't1',
    sessionId: 's1',
    traceId: 'trace-step-contract',
    budgetRemainingCent: 500,
  };

  it('resolves nested $step references inside objects and arrays recursively', () => {
    const engine = new AgentEngine([], stubDeps);
    const prior: AgentStepResult[] = [
      {
        stepId: 's1',
        toolName: 'spatial_buffer',
        ok: true,
        result: {
          content: [
            {
              type: 'json',
              data: {
                geometry: { type: 'Polygon', coordinates: [] },
                minLng: 18.35,
              },
            },
          ],
          evidence: [],
        },
      },
    ];
    const step: AgentPlanStep = {
      stepId: 's2',
      toolName: 'stac_sentinel_ndvi',
      rationale: 'nested resolution test',
      input: {
        bbox: [{ $step: 's1', field: 'minLng' }, -33.98, 18.48, -33.88],
        nested: {
          deep: [{ geom: { $step: 's1', field: 'geometry' } }],
        },
      },
    };

    const resolveInput = (
      engine as unknown as {
        resolveInput: (s: AgentPlanStep, p: AgentStepResult[]) => Record<string, unknown>;
      }
    ).resolveInput.bind(engine);

    const resolved = resolveInput(step, prior);
    assert.deepStrictEqual(resolved, {
      bbox: [18.35, -33.98, 18.48, -33.88],
      nested: {
        deep: [{ geom: { type: 'Polygon', coordinates: [] } }],
      },
    });
  });

  it('throws a structured error in resolveReference when a referenced field is missing or undefined', () => {
    const engine = new AgentEngine([], stubDeps);
    const undefinedValue: unknown = undefined;
    const prior: AgentStepResult[] = [
      {
        stepId: 's1',
        toolName: 'spatial_buffer',
        ok: true,
        result: {
          content: [
            {
              type: 'json',
              data: { existing: 'ok', emptyField: undefinedValue },
            },
          ],
          evidence: [],
        },
      },
    ];

    const resolveReference = (
      engine as unknown as {
        resolveReference: (
          ref: { $step: string; field?: string },
          p: AgentStepResult[]
        ) => unknown;
      }
    ).resolveReference.bind(engine);

    assert.throws(
      () => resolveReference({ $step: 's1', field: 'geometry' }, prior),
      /missing field 'geometry'/i
    );
    assert.throws(
      () => resolveReference({ $step: 's1', field: 'emptyField' }, prior),
      /missing field 'emptyField'/i
    );
  });

  it('fails fast before invoking tool handler when resolved input fails inputSchema or missing $step field', async () => {
    let parcelsHandlerCalled = false;
    let intersectionHandlerCalled = false;

    const tools: CapeWiseTool[] = [
      {
        name: 'spatial_buffer',
        description: 'stub buffer returning payload missing geometry',
        inputSchema: {
          type: 'object',
          properties: {
            center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            radiusMeters: { type: 'number', minimum: 1 },
          },
          required: ['center', 'radiusMeters'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => ({
          content: [{ type: 'json', data: { type: 'Feature' } }],
          evidence: [],
        }),
      },
      {
        name: 'cct_parcels',
        description: 'stub parcels',
        inputSchema: {
          type: 'object',
          properties: {
            polygonJson: { type: 'object' },
            maxFeatures: { type: 'number', minimum: 1, maximum: 200 },
          },
          required: ['polygonJson'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => {
          parcelsHandlerCalled = true;
          return { content: [{ type: 'json', data: { features: [] } }], evidence: [] };
        },
      },
      {
        name: 'spatial_intersection',
        description: 'stub intersection',
        inputSchema: {
          type: 'object',
          properties: {
            parcels: { type: 'object' },
            buffer: { type: 'object' },
          },
          required: ['parcels', 'buffer'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => {
          intersectionHandlerCalled = true;
          return { content: [{ type: 'json', data: {} }], evidence: [] };
        },
      },
      {
        name: 'evidence_compile',
        description: 'stub compile',
        inputSchema: {
          type: 'object',
          properties: { items: { type: 'array' }, notes: { type: 'string' } },
          required: ['items'],
        },
        tier: 'evidence',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => ({ content: [{ type: 'text', text: 'compiled' }], evidence: [] }),
      },
    ];

    const engine = new AgentEngine(tools, stubDeps);
    const run = await engine.run(
      {
        query: 'parcels within 500m of Cape Town CBD',
        center: [18.4241, -33.9249],
        radiusMeters: 500,
      },
      ctx
    );

    assert.strictEqual(parcelsHandlerCalled, false);
    assert.strictEqual(intersectionHandlerCalled, false);
    const parcelsStep = run.stepResults.find((s) => s.toolName === 'cct_parcels');
    assert.ok(parcelsStep);
    assert.strictEqual(parcelsStep.ok, false);
    assert.match(parcelsStep.error ?? '', /missing field 'geometry'/i);
  });

  it('rejects resolved input violating tool inputSchema before invoking tool handler', async () => {
    let parcelsHandlerCalled = false;

    const tools: CapeWiseTool[] = [
      {
        name: 'spatial_buffer',
        description: 'stub buffer returning wrong type for geometry',
        inputSchema: {
          type: 'object',
          properties: {
            center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
            radiusMeters: { type: 'number', minimum: 1 },
          },
          required: ['center', 'radiusMeters'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => ({
          content: [{ type: 'json', data: { geometry: 'not-a-geojson-object' } }],
          evidence: [],
        }),
      },
      {
        name: 'cct_parcels',
        description: 'stub parcels requiring object polygonJson',
        inputSchema: {
          type: 'object',
          properties: {
            polygonJson: { type: 'object' },
            maxFeatures: { type: 'number', minimum: 1, maximum: 200 },
          },
          required: ['polygonJson'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => {
          parcelsHandlerCalled = true;
          return { content: [{ type: 'json', data: { features: [] } }], evidence: [] };
        },
      },
      {
        name: 'spatial_intersection',
        description: 'stub intersection',
        inputSchema: {
          type: 'object',
          properties: { parcels: { type: 'object' }, buffer: { type: 'object' } },
          required: ['parcels', 'buffer'],
        },
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => ({ content: [{ type: 'json', data: {} }], evidence: [] }),
      },
      {
        name: 'evidence_compile',
        description: 'stub compile',
        inputSchema: {
          type: 'object',
          properties: { items: { type: 'array' }, notes: { type: 'string' } },
          required: ['items'],
        },
        tier: 'evidence',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: () => ({ content: [{ type: 'text', text: 'compiled' }], evidence: [] }),
      },
    ];

    const engine = new AgentEngine(tools, stubDeps);
    const run = await engine.run(
      {
        query: 'parcels within 500m of Cape Town CBD',
        center: [18.4241, -33.9249],
        radiusMeters: 500,
      },
      ctx
    );

    assert.strictEqual(parcelsHandlerCalled, false);
    const parcelsStep = run.stepResults.find((s) => s.toolName === 'cct_parcels');
    assert.ok(parcelsStep);
    assert.strictEqual(parcelsStep.ok, false);
    assert.match(parcelsStep.error ?? '', /input failed schema validation: polygonJson must be a plain object/i);
  });
});