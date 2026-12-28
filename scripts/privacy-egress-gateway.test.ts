/**
 * ============================================================
 * FILE: scripts/privacy-egress-gateway.test.ts
 * PURPOSE:
 *   End-to-end unit and contract verification suite for the shared
 *   @capewise/privacy-egress package and all allowlist egress boundaries:
 *   llmPlanner.ts, parcelLookup.ts, AgentEngine loop.ts, capewiseMcpServer.ts,
 *   and functions/src/gisAgent.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify packages/privacy-egress has zero framework/runtime dependencies
 *   - Verify free-text POPIA PII redaction (emails, phones, 13-digit SA IDs)
 *   - Verify redacted audit log emission (field names only, never values)
 *   - Verify arbitrary unknown parcel fields are dropped in parcelLookup.ts
 *     and AgentEngine loop.ts (ToolResult and SSE events)
 *   - Verify all 6 MCP tools omit actor, userId, tenantId, role, and sessionId
 *   - Verify arbitrary unknown dossier fields are dropped in get_property_dossier
 *   - Verify llmPlanner.ts and functions/src/gisAgent.ts route exclusively
 *     through LlmEgressGateway, strip decoded.uid, and redact PII
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite executed via `npm run test:discover` and
 *   `npx tsx --test scripts/privacy-egress-gateway.test.ts`.
 *
 * KEY ELEMENTS:
 *   - node:test cases covering every acceptance criterion in the privacy egress spec
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @capewise/privacy-egress
 *   - @modelcontextprotocol/sdk (Client, InMemoryTransport)
 *   - ../src/agent-core/planner/llmPlanner.ts
 *   - ../src/agent-core/tools/parcelLookup.ts
 *   - ../src/agent-core/loop.ts
 *   - ../src/mcp/capewiseMcpServer.ts
 *   - ../src/services/PropertySpatialContextService.ts
 *   - ../functions/src/gisAgent.ts
 *
 * DATA FLOW:
 *   Input:  Synthetic payloads with injected unknown PII fields and identity tokens
 *   Output: Pass/fail assertions confirming fail-closed allowlist egress
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial comprehensive privacy egress gateway test suite.
 *
 * AI AGENT NOTES:
 *   - Uses synthetic non-secret test fixtures only (no real PII or JWT tokens).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  redactFreeTextPii,
  setDefaultPrivacyAuditLogger,
  type AuditRedactionEvent,
} from '@capewise/privacy-egress';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { planWithLlm } from '../src/agent-core/planner/llmPlanner.ts';
import { createParcelLookupTool } from '../src/agent-core/tools/parcelLookup.ts';
import { AgentEngine } from '../src/agent-core/loop.ts';
import type {
  AgentEngineDeps,
  AgentStreamEvent,
  AgentToolContext,
  CapeWiseTool,
} from '../src/agent-core/types.ts';
import {
  createCapewiseMcpServer,
  type McpActorContext,
} from '../src/mcp/capewiseMcpServer.ts';
import {
  PropertySpatialContextService,
  type PropertySpatialDossier,
} from '../src/services/PropertySpatialContextService.ts';
import {
  handleGisAgentRequest,
  type GisAgentDeps,
  type GisAgentResponse,
} from '../functions/src/gisAgent.ts';

test('packages/privacy-egress has zero runtime/framework dependencies and zero framework imports', () => {
  const pkgPath = path.resolve('packages/privacy-egress/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };

  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, 'dependencies must be empty');
  assert.equal(Object.keys(pkg.peerDependencies ?? {}).length, 0, 'peerDependencies must be empty');

  const srcDir = path.resolve('packages/privacy-egress/src');
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 5, 'expected modular pure-TS source files');

  const forbiddenImport = /\bfrom\s+['"](?:express|firebase|react|@google\/genai|@modelcontextprotocol)/;
  for (const file of files) {
    const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
    assert.equal(
      forbiddenImport.test(content),
      false,
      `packages/privacy-egress/src/${file} must not import framework packages`
    );
  }
});

test('redactFreeTextPii redacts emails, SA/intl phone numbers, and 13-digit SA IDs while preserving spatial coordinates', () => {
  const raw =
    'Check Erf 1029 at [18.4720, -34.0580] valued at R1450000. Owner Jane Doe email jane.doe@example.co.za phone +27 82 555 0198 or 021-555-0144 ID 9001015009087.';
  const result = redactFreeTextPii(raw);

  assert.equal(result.text.includes('jane.doe@example.co.za'), false);
  assert.equal(result.text.includes('+27 82 555 0198'), false);
  assert.equal(result.text.includes('021-555-0144'), false);
  assert.equal(result.text.includes('9001015009087'), false);

  assert.ok(result.text.includes('[REDACTED_EMAIL]'));
  assert.ok(result.text.includes('[REDACTED_PHONE]'));
  assert.ok(result.text.includes('[REDACTED_SA_ID]'));

  // Spatial coordinates, erf number, and valuation remain intact
  assert.ok(result.text.includes('Erf 1029'));
  assert.ok(result.text.includes('[18.4720, -34.0580]'));
  assert.ok(result.text.includes('R1450000'));
});

test('parcelLookup.ts drops arbitrary unknown upstream fields and emits redacted audit logs without values', async () => {
  const auditEvents: AuditRedactionEvent[] = [];
  setDefaultPrivacyAuditLogger((evt) => auditEvents.push(evt));

  try {
    const injectedSecretValue = 'SECRET_OWNER_PHONE_0829991111';
    const deps: AgentEngineDeps = {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'trace-test-1',
      parcelLookup: async () => ({
        type: 'Feature',
        id: 'erf-1029',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.471, -34.059],
              [18.473, -34.059],
              [18.473, -34.057],
              [18.471, -34.057],
              [18.471, -34.059],
            ],
          ],
        },
        properties: {
          PRTY_NMBR: '1029',
          ZONING: 'SR1',
          OFC_SBRB_NAME: 'Cafda Village',
          VALUATION: 1450000,
          // Arbitrary newly-added upstream sensitive columns
          ownerContactMobile: injectedSecretValue,
          newUpstreamOwnerEmail: 'owner@private.test',
          internalTaxNumber: '9988776655',
        },
      }),
    };

    const tool = createParcelLookupTool(deps);
    const ctx: AgentToolContext = {
      userId: 'u-1',
      tenantId: 't-1',
      sessionId: 's-1',
      traceId: 'trace-parcel-1',
      budgetRemainingCent: 100,
    };

    const res = await tool.handler({ erfNo: '1029' }, ctx);
    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const serialized = JSON.stringify(jsonBlock.data);

    // Approved fields preserved
    const feature = jsonBlock.data as { properties: Record<string, unknown> };
    assert.equal(feature.properties.PRTY_NMBR, '1029');
    assert.equal(feature.properties.ZONING, 'SR1');
    assert.equal(feature.properties.OFC_SBRB_NAME, 'Cafda Village');
    assert.equal(feature.properties.VALUATION, 1450000);

    // Unknown fields dropped
    assert.equal('ownerContactMobile' in feature.properties, false);
    assert.equal('newUpstreamOwnerEmail' in feature.properties, false);
    assert.equal('internalTaxNumber' in feature.properties, false);
    assert.equal(serialized.includes(injectedSecretValue), false);

    // Redacted audit log emitted with field names only (never values)
    assert.ok(auditEvents.length >= 1, 'expected redacted audit log event');
    const evt = auditEvents[0];
    assert.equal(evt.surface, 'agent-core:parcel_lookup');
    assert.ok(evt.strippedFields.includes('properties.ownerContactMobile'));
    assert.ok(evt.strippedFields.includes('properties.newUpstreamOwnerEmail'));
    assert.equal(JSON.stringify(evt).includes(injectedSecretValue), false);
  } finally {
    setDefaultPrivacyAuditLogger(null);
  }
});

test('AgentEngine loop.ts step output boundary strips unapproved parcel fields before ToolResult and SSE events', async () => {
  const streamedEvents: AgentStreamEvent[] = [];
  const leakyTool: CapeWiseTool = {
    name: 'cct_zoning',
    description: 'Stubbed zoning tool returning leaky parcel feature',
    inputSchema: {},
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async () => ({
      content: [
        {
          type: 'json',
          data: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: {
                  ZONING: 'GB7',
                  PRTY_NMBR: '5001',
                  brandNewOwnerCellphone: '083-111-2222',
                },
              },
            ],
          },
        },
        {
          type: 'text',
          text: 'Contact owner@example.com or 0821234567 for zoning details.',
        },
      ],
      evidence: [],
    }),
  };

  const evidenceCompileStub: CapeWiseTool = {
    name: 'evidence_compile',
    description: 'Stubbed terminal evidence compiler',
    inputSchema: {},
    tier: 'evidence',
    costEstimateCent: 0,
    requiresAuth: false,
    egress: [],
    handler: async () => ({ content: [{ type: 'json', data: { items: [] } }], evidence: [] }),
  };

  const engine = new AgentEngine([leakyTool, evidenceCompileStub], {
    fetch: globalThis.fetch.bind(globalThis),
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'run-boundary-1',
  });

  const runResult = await engine.run(
    { query: 'what is the zoning here', center: [18.4241, -33.9249] },
    {
      userId: 'u-boundary',
      tenantId: 't-boundary',
      sessionId: 's-boundary',
      traceId: 'trace-boundary-1',
      budgetRemainingCent: 100,
    },
    (evt) => {
      streamedEvents.push(evt);
    }
  );

  const runSerialized = JSON.stringify(runResult);
  const eventsSerialized = JSON.stringify(streamedEvents);

  assert.equal(runSerialized.includes('brandNewOwnerCellphone'), false);
  assert.equal(runSerialized.includes('083-111-2222'), false);
  assert.equal(runSerialized.includes('owner@example.com'), false);
  assert.equal(runSerialized.includes('0821234567'), false);
  assert.equal(eventsSerialized.includes('brandNewOwnerCellphone'), false);
  assert.equal(eventsSerialized.includes('owner@example.com'), false);
  assert.ok(runSerialized.includes('GB7'));
});

test('all 6 MCP tools omit actor, userId, tenantId, role, and sessionId and drop unknown dossier fields', async () => {
  const actorContext: McpActorContext = {
    userId: 'uid-sensitive-user-77',
    tenantId: 'tenant-sensitive-org-88',
    role: 'tenant_admin',
    isSuperAdmin: false,
    sessionId: 'sess-sensitive-99',
  };

  const svc = PropertySpatialContextService.getInstance();
  const originalAssemble = svc.assemblePropertyDossier.bind(svc);

  // Inject arbitrary unknown sensitive fields into assemblePropertyDossier output
  svc.assemblePropertyDossier = async () =>
    ({
      propertyIdentity: {
        erfNumber: '1029',
        suburb: 'Cafda Village, Retreat',
        address: '5 Retreat Road, Cafda Village',
        coordinates: [18.472, -34.058],
        assembledAt: '2026-12-28T00:00:00Z',
        ownerPersonalCell: '0825559999',
      },
      statutoryPlanning: {
        zoningCode: 'SR1',
        zoningDescription: 'Single Residential 1',
        municipalValuationZar: 1450000,
        estimatedMonthlyRatesZar: 513,
        applicableRebateZar: 300000,
        statutoryRatesBand: 'Band B',
        secretMortgageHolder: 'Private Bank Ltd',
      },
      environmentalContext: {
        weather: null,
        fireRisk: null,
        seismicRisk: null,
        earthObservation: null,
        floodVulnerabilityIndex: 'MODERATE',
      },
      transportAccessibility: null,
      compositeIntelligence: {
        compositeScore: 74,
        primaryOpportunities: ['Statutory residential rebate applies'],
        primaryRiskFlags: [],
      },
      provenanceTrail: [
        {
          layer: 'cadastre',
          source: 'City of Cape Town',
          license: 'Open Data',
          attribution: 'City of Cape Town',
          lifecycleState: 'LIVE',
          retrievedAt: '2026-12-28T00:00:00Z',
          confidence: 'CONFIRMED',
        },
      ],
      unexpectedTopLevelPii: { ownerIdNumber: '8802025009081' },
    }) as unknown as PropertySpatialDossier;

  const server = createCapewiseMcpServer(actorContext);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'privacy-test-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);

  try {
    const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [
      { name: 'search_parcels', args: { query: '1029' } },
      {
        name: 'get_property_dossier',
        args: { erfNumber: '1029', coordinates: [18.472, -34.058] },
      },
      {
        name: 'compute_zoning_envelope',
        args: { zoningCode: 'SR1', parcelAreaM2: 540, erfNumber: '1029' },
      },
      {
        name: 'calculate_municipal_rates',
        args: { marketValueZar: 1450000, zoningCode: 'SR1' },
      },
      {
        name: 'query_overpass_transit',
        args: { longitude: 18.472, latitude: -34.058, radiusMeters: 800 },
      },
      {
        name: 'get_satellite_ndvi',
        args: { longitude: 18.472, latitude: -34.058 },
      },
    ];

    const forbiddenTokens = [
      '"actor"',
      '"userId"',
      '"tenantId"',
      '"role"',
      '"sessionId"',
      actorContext.userId,
      actorContext.tenantId!,
      actorContext.role!,
      actorContext.sessionId!,
    ];

    for (const tc of toolCalls) {
      const res = await client.callTool({ name: tc.name, arguments: tc.args });
      assert.equal(Boolean(res.isError), false, `${tc.name} should succeed`);
      const text = (res.content[0] as { type: string; text: string }).text;

      for (const token of forbiddenTokens) {
        assert.equal(
          text.includes(token),
          false,
          `${tc.name} response must not expose ${token}`
        );
      }

      if (tc.name === 'get_property_dossier') {
        const parsed = JSON.parse(text) as { success: boolean; dossier: Record<string, unknown> };
        assert.equal(parsed.success, true);
        assert.equal(text.includes('ownerPersonalCell'), false);
        assert.equal(text.includes('secretMortgageHolder'), false);
        assert.equal(text.includes('unexpectedTopLevelPii'), false);
        assert.equal(text.includes('8802025009081'), false);
        // Documented fields preserved
        const identity = parsed.dossier.propertyIdentity as Record<string, unknown>;
        assert.equal(identity.erfNumber, '1029');
      }
    }
  } finally {
    svc.assemblePropertyDossier = originalAssemble;
    await client.close();
  }
});

test('llmPlanner.ts routes through LlmEgressGateway, drops unknown fields, and redacts PII', async () => {
  let capturedPrompt = '';
  const auditEvents: AuditRedactionEvent[] = [];

  const leakyRequest = {
    query:
      'Find rezoning options for John (john.smith@example.co.za, 082 555 1234, ID 9001015009087) near Sea Point',
    center: [18.389, -33.917] as [number, number],
    erfNo: '1029',
    suburb: 'Sea Point',
    // Unexpected identity fields injected on request
    userId: 'uid-planner-leak-1',
    tenantId: 'tenant-planner-leak-2',
  };

  const plan = await planWithLlm(leakyRequest, undefined, undefined, {
    auditLogger: (evt) => auditEvents.push(evt),
    generateContent: async (prompt) => {
      capturedPrompt = prompt;
      return JSON.stringify({
        intent: 'zoning_at_point',
        query: 'Find rezoning options near Sea Point',
        steps: [
          {
            stepId: '1',
            toolName: 'cct_zoning',
            rationale: 'Look up zoning at Sea Point coordinates',
            input: { lngLat: [18.389, -33.917] },
          },
          {
            stepId: '2',
            toolName: 'evidence_compile',
            rationale: 'Compile evidence',
            input: { items: [], notes: 'Zoning checked' },
          },
        ],
      });
    },
  });

  assert.ok(plan, 'expected validated plan');
  assert.equal(capturedPrompt.includes('john.smith@example.co.za'), false);
  assert.equal(capturedPrompt.includes('082 555 1234'), false);
  assert.equal(capturedPrompt.includes('9001015009087'), false);
  assert.equal(capturedPrompt.includes('uid-planner-leak-1'), false);
  assert.equal(capturedPrompt.includes('tenant-planner-leak-2'), false);
  assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
  assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
  assert.ok(capturedPrompt.includes('[REDACTED_SA_ID]'));
  assert.ok(capturedPrompt.includes('[18.389, -33.917]'));
  assert.equal(auditEvents.length, 1);
  assert.deepEqual(auditEvents[0].strippedFields, ['tenantId', 'userId']);
});

test('functions/src/gisAgent.ts preserves Firestore tenant binding, strips decoded.uid from Gemini prompt, and redacts PII', async () => {
  const firestoreWrites: Array<{ op: 'set' | 'update'; data: Record<string, unknown> }> = [];
  let capturedPrompt = '';

  const state: { statusCode: number; jsonBody: unknown } = { statusCode: 200, jsonBody: null };
  const res: GisAgentResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    send() {
      return res;
    },
    json(body: unknown) {
      state.jsonBody = body;
      return res;
    },
  };

  const deps: GisAgentDeps = {
    verifyIdToken: async () => ({
      uid: 'firebase-verified-uid-999',
      tenantId: 'tenant-secure-42',
    }),
    createReportDoc: () => ({
      id: 'report-privacy-1',
      set: async (data) => {
        firestoreWrites.push({ op: 'set', data });
      },
      update: async (data) => {
        firestoreWrites.push({ op: 'update', data });
      },
    }),
    serverTimestamp: () => 'SERVER_TS',
    generateContent: async (prompt) => {
      capturedPrompt = prompt;
      return 'Grounded spatial recommendation.';
    },
  };

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-session-token' },
      body: {
        query:
          'Evaluate erf 1029 for applicant alice@domain.co.za phone +27 71 444 8899 ID 8505055009082',
        phase: 'feasibility',
      },
    },
    res,
    deps
  );

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(state.statusCode, 200);

  // Firestore tenant isolation preserved
  const initialDoc = firestoreWrites.find((w) => w.op === 'set');
  assert.ok(initialDoc);
  assert.equal(initialDoc.data.userId, 'firebase-verified-uid-999');
  assert.equal(initialDoc.data.ownerUid, 'firebase-verified-uid-999');
  assert.equal(initialDoc.data.tenantId, 'tenant-secure-42');

  // Gemini prompt never receives decoded.uid or raw PII
  assert.ok(capturedPrompt.length > 0, 'expected generateContent to be called');
  assert.equal(capturedPrompt.includes('firebase-verified-uid-999'), false);
  assert.equal(capturedPrompt.includes('tenant-secure-42'), false);
  assert.equal(capturedPrompt.includes('alice@domain.co.za'), false);
  assert.equal(capturedPrompt.includes('+27 71 444 8899'), false);
  assert.equal(capturedPrompt.includes('8505055009082'), false);
  assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
  assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
  assert.ok(capturedPrompt.includes('[REDACTED_SA_ID]'));
  assert.ok(capturedPrompt.includes('erf 1029'));
});
