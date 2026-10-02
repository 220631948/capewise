/**
 * ============================================================
 * FILE: src/agent-core/tools/registry.parity.test.ts
 * PURPOSE:
 *   Guards the F1 invariant that every tool name advertised by the planner
 *   (dagValidator ALLOWED_TOOL_NAMES) is actually resolvable in the runtime
 *   registry — a mismatch makes findTool throw at execution time.
 *
 * RESPONSIBILITIES:
 *   - Assert ALLOWED_TOOL_NAMES ⊆ createDefaultRegistry names
 *   - Assert registry has no duplicate names and well-formed metadata
 *
 * ARCHITECTURE ROLE:
 *   Run via: npx tsx --test src/agent-core/tools/registry.parity.test.ts
 *   Consumes ./registry and ../planner/dagValidator; constructs the registry
 *   with inert deps (network disabled) — no tool handler is executed.
 *
 * KEY ELEMENTS:
 *   - registry covers every planner-advertised tool name (incl. F1's
 *     planning_prescreen, parcel_potential, accessibility_isochrones,
 *     climate_resilience)
 *   - duplicate-name and metadata (tier/cost) checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./registry (createDefaultRegistry), ../planner/dagValidator (ALLOWED)
 *
 * DATA FLOW:
 *   Input:  inert AgentEngineDeps stub (fetch throws, fixed now/newId)
 *   Output: node:test assertions on registry name table
 *
 * CHANGE NOTES:
 *   - Adding a tool to dagValidator without registry registration (or vice
 *     versa) must fail this suite — that is its entire purpose.
 *
 * AI AGENT NOTES:
 *   - Keep inert deps inert: never let a test construct real egress here.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultRegistry } from './registry';
import { ALLOWED_TOOL_NAMES } from '../planner/dagValidator';
import type { AgentEngineDeps } from '../types';

const inertDeps: AgentEngineDeps = {
  fetch: (async () => {
    throw new Error('network disabled in registry parity tests');
  }) as unknown as typeof fetch,
  now: () => new Date('2026-10-01T00:00:00.000Z'),
  newId: () => 'test-id',
};

test('registry covers every planner-advertised tool name (ALLOWED ⊆ registry)', () => {
  const registered = new Set(createDefaultRegistry(inertDeps).map((t) => t.name));
  const missing = [...ALLOWED_TOOL_NAMES].filter((n) => !registered.has(n));
  assert.deepEqual(
    missing,
    [],
    `findTool would throw for: ${missing.join(', ')} — register them in createDefaultRegistry`
  );
});

test('registry has no unadvertised or duplicate tool names', () => {
  const names = createDefaultRegistry(inertDeps).map((t) => t.name);
  assert.equal(new Set(names).size, names.length, 'duplicate tool names in registry');
  const unadvertised = names.filter((n) => !ALLOWED_TOOL_NAMES.has(n));
  assert.deepEqual(unadvertised, [], `registry tools missing from ALLOWED_TOOL_NAMES: ${unadvertised.join(', ')}`);
});

test('every registered tool declares valid tier and non-negative cost', () => {
  const validTiers = new Set(['spatial', 'planning', 'evidence', 'analytics']);
  for (const tool of createDefaultRegistry(inertDeps)) {
    assert.ok(validTiers.has(tool.tier), `${tool.name} has invalid tier '${tool.tier}'`);
    assert.ok(Number.isFinite(tool.costEstimateCent) && tool.costEstimateCent >= 0, `${tool.name} bad cost`);
  }
});
