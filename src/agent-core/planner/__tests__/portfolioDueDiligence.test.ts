/**
 * ============================================================
 * FILE: src/agent-core/planner/__tests__/portfolioDueDiligence.test.ts
 * PURPOSE:
 *   Unit tests for multi-parcel portfolio mode in deterministicPlanner.ts
 *   (`parcel_due_diligence`) and the registered `document_extract_verify`
 *   agent tool.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../deterministicPlanner';
import { createDefaultRegistry, findTool, REGISTERED_TOOL_NAMES } from '../../tools/registry';
import type { AgentEngineDeps } from '../../types';

const stubDeps: AgentEngineDeps = {
  fetch: (async () =>
    new Response(
      JSON.stringify({
        features: [
          {
            properties: {
              OBJECTID: 14289,
              SL_LAND_PRCL_KEY: '14289',
              PRTY_NMBR: '14289',
              OFC_SBRB_NAME: 'SEA POINT',
              ZONING: 'GR4',
              Shape__Area: 650,
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as unknown as typeof fetch,
  now: () => new Date('2026-12-28T12:00:00.000Z'),
  newId: () => 'test-id-1',
};

describe('parcel_due_diligence multi-parcel portfolio planner', () => {
  it('orchestrates document_extract_verify, cct_zoning, cct_valuations, heritage_lookup, and flood_risk across two linked parcels', () => {
    const planned = plan({
      query: 'Run full due diligence across linked project parcels',
      portfolioRef: 'proj-1',
      parcels: [
        { center: [18.3891, -33.9165], erfNo: '14289', suburb: 'Sea Point', parcelId: 'cct-14289' },
        { center: [18.3905, -33.9172], erfNo: '14290', suburb: 'Sea Point', parcelId: 'cct-14290' },
      ],
      documents: [
        {
          fileName: 'deed-14289.pdf',
          documentType: 'title_deed',
          erfNumber: '14289',
          suburb: 'Sea Point',
          registeredExtentSqm: 650,
          zoningCode: 'GR4',
        },
        {
          fileName: 'sg-14290.pdf',
          documentType: 'sg_diagram',
          erfNumber: '14290',
          suburb: 'Sea Point',
          registeredExtentSqm: 700,
        },
      ],
    });

    assert.equal(planned.intent, 'parcel_due_diligence');
    const toolNames = planned.steps.map((s) => s.toolName);
    assert.equal(toolNames.filter((t) => t === 'document_extract_verify').length, 2);
    assert.equal(toolNames.filter((t) => t === 'cct_zoning').length, 2);
    assert.equal(toolNames.filter((t) => t === 'cct_valuations').length, 2);
    assert.equal(toolNames.filter((t) => t === 'heritage_lookup').length, 2);
    assert.equal(toolNames.filter((t) => t === 'flood_risk').length, 2);
    assert.equal(toolNames[toolNames.length - 1], 'evidence_compile');
  });

  it('preserves existing single-parcel due diligence behavior when parcels array is omitted', () => {
    const planned = plan({
      query: 'Run due diligence on Erf 14289 in Sea Point',
      center: [18.3891, -33.9165],
      erfNo: '14289',
      suburb: 'Sea Point',
    });

    assert.equal(planned.intent, 'parcel_due_diligence');
    const toolNames = planned.steps.map((s) => s.toolName);
    assert.deepEqual(toolNames, [
      'cct_zoning',
      'cct_valuations',
      'heritage_lookup',
      'flood_risk',
      'development_precedent',
      'evidence_compile',
    ]);
  });

  it('executes registered document_extract_verify tool against CoCT cadastre truth', async () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('document_extract_verify'));
    const registry = createDefaultRegistry(stubDeps);
    const tool = findTool(registry, 'document_extract_verify');

    const result = await tool.handler(
      {
        fileName: 'title-deed-14289.pdf',
        documentType: 'title_deed',
        center: [18.3891, -33.9165],
        erfNumber: '14289',
        suburb: 'Sea Point',
        registeredExtentSqm: 650,
        zoningCode: 'GR4',
      },
      {
        userId: 'u-1',
        tenantId: 't-1',
        sessionId: 's-1',
        traceId: 'trace-1',
        budgetRemainingCent: 100,
      }
    );

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].toolName, 'document_extract_verify');
    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as {
      summary: { matchCount: number; mismatchCount: number; unverifiedCount: number };
      cadastreTruth: { source: string };
    };
    assert.equal(payload.cadastreTruth.source, 'coct-live');
    assert.equal(payload.summary.matchCount, 3);
    assert.equal(payload.summary.mismatchCount, 0);
  });
});
