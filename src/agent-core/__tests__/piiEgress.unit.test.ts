/**
 * ============================================================
 * FILE: src/agent-core/__tests__/piiEgress.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying mandatory POPIA PII scrubbing at agent-core
 *   egress boundaries (llmPlanner.ts and parcelLookup.ts) and enforcing
 *   the zero-framework invariant across src/agent-core/.
 *
 * RESPONSIBILITIES:
 *   - Confirm planWithLlm redacts emails, SA phone numbers, 13-digit SA IDs,
 *     and control characters in RunRequest.query, erfNo, and suburb before
 *     calling generateContent
 *   - Confirm createParcelLookupTool strips all denylisted PII keys from
 *     nested GeoJSON properties in ToolResult without mutating input
 *   - Confirm src/agent-core/ does not import Express, Firebase, or geminiService
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial POPIA egress unit test suite for agent-core.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planWithLlm } from '../planner/llmPlanner.ts';
import { createParcelLookupTool } from '../tools/parcelLookup.ts';
import type { AgentEngineDeps, AgentToolContext } from '../types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

describe('agent-core/planner/llmPlanner — POPIA free-text PII egress scrubbing', () => {
  it('redacts emails, SA phone numbers, and 13-digit SA IDs in RunRequest fields before generateContent', async () => {
    let capturedPrompt = '';

    const validPlanJson = JSON.stringify({
      intent: 'zoning_at_point',
      query: 'Check zoning for Erf 1029',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          rationale: 'Look up zoning at provided coordinates',
          input: { lngLat: [18.472, -34.058] },
        },
        {
          stepId: '2',
          toolName: 'evidence_compile',
          rationale: 'Compile evidence',
          input: { items: [], notes: 'Done' },
        },
      ],
    });

    const plan = await planWithLlm(
      {
        query:
          'Check zoning SR1 for Erf 1029\u0000 owned by 8001015009087, contact owner@example.test or +27 82 123 4567',
        center: [18.472, -34.058],
        erfNo: '1029 (0821234567)',
        suburb: 'Sea Point - mail@example.co.za - 9105055009088',
      },
      'unit-test-placeholder',
      undefined,
      {
        generateContent: async (params) => {
          capturedPrompt = params.contents;
          return { text: validPlanJson };
        },
      }
    );

    assert.ok(plan, 'expected validated AgentPlan');
    assert.ok(capturedPrompt.length > 0, 'expected generateContent to be called');

    // Sensitive PII must NOT appear in the outbound Gemini prompt
    assert.equal(capturedPrompt.includes('8001015009087'), false);
    assert.equal(capturedPrompt.includes('9105055009088'), false);
    assert.equal(capturedPrompt.includes('owner@example.test'), false);
    assert.equal(capturedPrompt.includes('mail@example.co.za'), false);
    assert.equal(capturedPrompt.includes('+27 82 123 4567'), false);
    assert.equal(capturedPrompt.includes('0821234567'), false);
    assert.equal(capturedPrompt.includes('\u0000'), false);

    // Redaction tokens and valid spatial details must be preserved
    assert.ok(capturedPrompt.includes('[REDACTED_ID]'));
    assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
    assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
    assert.ok(capturedPrompt.includes('Erf 1029'));
    assert.ok(capturedPrompt.includes('SR1'));
    assert.ok(capturedPrompt.includes('[18.472, -34.058]'));
    assert.ok(capturedPrompt.includes('Sea Point'));
  });
});

describe('agent-core/tools/parcelLookup — POPIA GeoJSON property scrubbing', () => {
  it('strips all denylisted PII keys from nested GeoJSON properties without mutating input', async () => {
    const rawFeature = {
      type: 'Feature' as const,
      id: 'erf-1029',
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [18.471, -34.057],
            [18.473, -34.057],
            [18.473, -34.059],
            [18.471, -34.059],
            [18.471, -34.057],
          ],
        ],
      },
      properties: {
        erfNumber: '1029',
        suburb: 'Cafda Village',
        zoningCode: 'SR1',
        owner: 'Jan van der Merwe',
        ownerName: 'Jan van der Merwe',
        ownerType: 'Individual',
        ownershipCategory: 'Freehold',
        idNumber: '8001015009087',
        owner_id: 'uid-owner-7',
        owner_email: 'owner@example.test',
        titleDeedNumber: 'T44556/2020',
        bondAmount: 850000,
        marketValue: 1450000,
        purchasePrice: 1250000,
        deedsMetadata: {
          owner: 'Nested Holder',
          titleDeedNumber: 'T99999/2019',
          registrationYear: 2020,
        },
      },
    };

    const originalSnapshot = JSON.stringify(rawFeature);

    const deps: AgentEngineDeps = {
      fetch: globalThis.fetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      newId: () => 'id-1',
      parcelLookup: async () => rawFeature,
    };

    const ctx: AgentToolContext = {
      userId: 'analyst-1',
      tenantId: 'tenant-1',
      sessionId: 'sess-1',
      traceId: 'trace-1',
      budgetRemainingCent: 100,
    };

    const tool = createParcelLookupTool(deps);
    const result = await tool.handler({ erfNo: '1029' }, ctx);

    // Input feature must not be mutated
    assert.equal(JSON.stringify(rawFeature), originalSnapshot);

    assert.equal(result.content.length, 1);
    assert.equal(result.content[0].type, 'json');
    const jsonData = (result.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    const props = jsonData.properties as Record<string, unknown>;

    const deniedKeys = [
      'owner',
      'ownerName',
      'ownerType',
      'ownershipCategory',
      'idNumber',
      'owner_id',
      'owner_email',
      'titleDeedNumber',
      'bondAmount',
      'marketValue',
      'purchasePrice',
    ];
    for (const key of deniedKeys) {
      assert.equal(key in props, false, `expected ${key} to be stripped from parcel_lookup properties`);
    }

    const nested = props.deedsMetadata as Record<string, unknown>;
    assert.equal('owner' in nested, false);
    assert.equal('titleDeedNumber' in nested, false);
    assert.equal(nested.registrationYear, 2020);

    // Non-PII spatial metadata survives
    assert.equal(props.erfNumber, '1029');
    assert.equal(props.suburb, 'Cafda Village');
    assert.equal(props.zoningCode, 'SR1');
  });
});

describe('agent-core — zero-framework invariant', () => {
  it('llmPlanner.ts and parcelLookup.ts never import express, firebase, or geminiService', () => {
    for (const relPath of [
      'src/agent-core/planner/llmPlanner.ts',
      'src/agent-core/tools/parcelLookup.ts',
    ]) {
      const src = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      assert.equal(/from\s+['"]express['"]/.test(src), false, `${relPath} must not import express`);
      assert.equal(/from\s+['"]firebase/.test(src), false, `${relPath} must not import firebase`);
      assert.equal(/geminiService/.test(src), false, `${relPath} must not import geminiService`);
    }
  });
});
