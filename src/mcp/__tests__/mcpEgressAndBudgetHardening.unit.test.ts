/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpEgressAndBudgetHardening.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying MCP server egress SSRF hardening, manual redirect
 *   blocking on c3_service_velocity and resolveCoctHubServiceUrl, UTF-8
 *   byte-exact enforceMcpResponseBudget truncation, and budget enforcement
 *   across bridged, legacy, and run_spatial_agent MCP tools.
 *
 * RESPONSIBILITIES:
 *   - Verify bridged egress tools reject private-IP DNS answers (127.0.0.1)
 *     with EGRESS_PRIVATE_IP via createCapewiseMcpServerWithDeps
 *   - Verify c3_service_velocity and resolveCoctHubServiceUrl block HTTP 302
 *     redirects, opaqueredirect, private IPs, and non-allowlisted hosts
 *   - Verify enforceMcpResponseBudget stays <= maxBytes in UTF-8 bytes for
 *     45,011-byte multi-byte UTF-8 input, 40,011-byte escaped-quote input,
 *     emoji UTF-16 surrogate boundaries, and small maxBytes values
 *   - Verify bridged tools, run_spatial_agent, and legacy spatial tools
 *     truncate oversized responses via enforceMcpResponseBudget
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - In-memory MCP Client <-> Server transport harness
 *   - Deterministic local fetch and resolveHost stubs (zero live network calls)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @/mcp/capewiseMcpServer
 *   - @/registry/gisEndpoints
 *
 * DATA FLOW:
 *   Input: MCP tool call arguments + stubbed fetch/resolveHost responses
 *   Output: Strict assertions on SSRF errors, redirect blocking, and UTF-8 byte budgets
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify MCP egress, redirect, and byte-exact response
 *     budget hardening.
 *
 * AI AGENT NOTES:
 *   - Never issue live network requests in this suite; always inject stubbed
 *     fetch and resolveHost dependencies and reset module caches in beforeEach/afterEach.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServerWithDeps,
  enforceMcpResponseBudget,
  MCP_MAX_RESPONSE_BYTES,
  type CapewiseMcpServerDeps,
  type McpActorContext,
} from '../capewiseMcpServer.ts';
import {
  COCT_AGOL_LAYERS,
  COCT_AGOL_SERVICES_CATALOG_URL,
  resetCoctHubUrlCache,
  resolveCoctHubServiceUrl,
} from '../../registry/gisEndpoints.ts';

const ORIGINAL_FETCH = globalThis.fetch;

const PUBLIC_DNS_STUB: NonNullable<CapewiseMcpServerDeps['resolveHost']> = async () => [
  { address: '93.184.216.34', family: 4 },
];

const PRIVATE_DNS_STUB: NonNullable<CapewiseMcpServerDeps['resolveHost']> = async () => [
  { address: '127.0.0.1', family: 4 },
];

const VERIFIED_ACTOR: McpActorContext = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  role: 'standard_user',
  isSuperAdmin: false,
  sessionId: 'test-session',
};

async function connectTestMcpClient(
  deps?: CapewiseMcpServerDeps,
  actor: McpActorContext | null = null,
) {
  const server = createCapewiseMcpServerWithDeps(actor, deps);
  const client = new Client({ name: 'test-mcp-hardening-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

function getToolText(res: Awaited<ReturnType<Client['callTool']>>): string {
  const content = res.content as Array<{ type: string; text: string }>;
  assert.ok(Array.isArray(content) && content.length > 0, 'Expected non-empty tool content');
  return content[0].text;
}

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= str.length) return true;
      const next = str.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

beforeEach(() => {
  resetCoctHubUrlCache();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  resetCoctHubUrlCache();
});

describe('MCP bridged egress SSRF DNS hardening', () => {
  it('rejects private-IP DNS answers (127.0.0.1) with EGRESS_PRIVATE_IP on bridged egress tools', async () => {
    let fetchCalled = false;
    const stubFetch: typeof fetch = async () => {
      fetchCalled = true;
      return new Response(JSON.stringify([]), { status: 200 });
    };

    const { client, close } = await connectTestMcpClient(
      {
        fetch: stubFetch,
        resolveHost: PRIVATE_DNS_STUB,
      },
      VERIFIED_ACTOR,
    );

    try {
      await assert.rejects(
        async () => {
          const res = await client.callTool({
            name: 'cct_zoning',
            arguments: { lngLat: [18.4241, -33.9249] },
          });
          if (res.isError) {
            throw new Error(getToolText(res));
          }
        },
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          assert.match(msg, /EGRESS_PRIVATE_IP/);
          return true;
        },
      );
      assert.equal(fetchCalled, false, 'Base fetch must never be called after private-IP DNS rejection');
    } finally {
      await close();
    }
  });
});

describe('c3_service_velocity and resolveCoctHubServiceUrl egress & redirect hardening', () => {
  it('resolveCoctHubServiceUrl passes redirect: manual and falls back on HTTP 302 and opaqueredirect', async () => {
    const fallbackUrl = COCT_AGOL_LAYERS.serviceRequests.serviceUrl;
    const observedRedirects: Array<RequestRedirect | undefined> = [];

    const redirectFetch: typeof fetch = async (_input, init) => {
      observedRedirects.push(init?.redirect);
      return new Response(null, {
        status: 302,
        headers: { location: 'https://169.254.169.254/latest/meta-data/' },
      });
    };

    const resolved302 = await resolveCoctHubServiceUrl(
      'serviceRequests',
      fallbackUrl,
      redirectFetch,
      1_700_000_000_000,
    );
    assert.equal(resolved302, fallbackUrl);
    assert.equal(observedRedirects[0], 'manual');

    resetCoctHubUrlCache();
    const opaqueFetch: typeof fetch = async (_input, init) => {
      observedRedirects.push(init?.redirect);
      return {
        ok: false,
        status: 0,
        type: 'opaqueredirect',
        body: null,
        json: async () => ({ url: 'https://services6.arcgis.com/evil/FeatureServer' }),
      } as unknown as Response;
    };

    const resolvedOpaque = await resolveCoctHubServiceUrl(
      'serviceRequests',
      fallbackUrl,
      opaqueFetch,
      1_700_000_000_000,
    );
    assert.equal(resolvedOpaque, fallbackUrl);
    assert.equal(observedRedirects[1], 'manual');
  });

  it('resolveCoctHubServiceUrl rejects non-allowlisted host returned in AGOL catalog JSON', async () => {
    const fallbackUrl = COCT_AGOL_LAYERS.serviceRequests.serviceUrl;
    const evilHostFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          services: [
            {
              name: 'Service_Requests_2023_until_20_May_2026',
              type: 'FeatureServer',
              url: 'https://evil.example.com/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const resolved = await resolveCoctHubServiceUrl(
      'serviceRequests',
      fallbackUrl,
      evilHostFetch,
      1_700_000_000_000,
    );
    assert.equal(resolved, fallbackUrl);
  });

  it('c3_service_velocity blocks HTTP 302 redirects and returns safe egress_blocked envelope', async () => {
    const observedRedirects: Array<RequestRedirect | undefined> = [];
    const stubFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      observedRedirects.push(init?.redirect);
      if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example.com/redirect' },
        });
      }
      return new Response(null, {
        status: 302,
        headers: { location: 'https://127.0.0.1/internal' },
      });
    };

    const { client, close } = await connectTestMcpClient({
      fetch: stubFetch,
      resolveHost: PUBLIC_DNS_STUB,
    });

    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Sea Point' },
      });
      assert.equal(res.isError, undefined);
      const text = getToolText(res);
      assert.ok(Buffer.byteLength(text, 'utf8') <= MCP_MAX_RESPONSE_BYTES);
      const parsed = JSON.parse(text) as {
        value: unknown;
        source: string;
        reason: string;
        egressErrorCode?: string;
      };
      assert.equal(parsed.value, null);
      assert.equal(parsed.source, 'coct-c3-service-requests');
      assert.equal(parsed.reason, 'egress_blocked:egress_redirect_blocked');
      assert.equal(parsed.egressErrorCode, 'EGRESS_REDIRECT_BLOCKED');
      assert.ok(observedRedirects.every((r) => r === 'manual'));
    } finally {
      await close();
    }
  });

  it('c3_service_velocity blocks private-IP DNS resolution without leaking network details', async () => {
    let fetchCalled = false;
    const stubFetch: typeof fetch = async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ count: 99 }), { status: 200 });
    };

    const { client, close } = await connectTestMcpClient({
      fetch: stubFetch,
      resolveHost: PRIVATE_DNS_STUB,
    });

    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Woodstock' },
      });
      assert.equal(res.isError, undefined);
      const text = getToolText(res);
      const parsed = JSON.parse(text) as {
        value: unknown;
        reason: string;
        egressErrorCode?: string;
      };
      assert.equal(parsed.value, null);
      assert.equal(parsed.reason, 'egress_blocked:egress_private_ip');
      assert.equal(parsed.egressErrorCode, 'EGRESS_PRIVATE_IP');
      assert.equal(text.includes('127.0.0.1'), false, 'Error envelope must not leak internal IP');
      assert.equal(fetchCalled, false);
    } finally {
      await close();
    }
  });

  it('c3_service_velocity succeeds for allowlisted hosts resolving to public IPs', async () => {
    const stubFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
        return new Response(
          JSON.stringify({
            services: [
              {
                name: 'Service_Requests_2023_until_20_May_2026',
                type: 'FeatureServer',
                url: COCT_AGOL_LAYERS.serviceRequests.serviceUrl,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ count: 17 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const { client, close } = await connectTestMcpClient({
      fetch: stubFetch,
      resolveHost: PUBLIC_DNS_STUB,
    });

    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Claremont' },
      });
      assert.equal(res.isError, undefined);
      const parsed = JSON.parse(getToolText(res)) as { suburb: string; value: number; reason: null };
      assert.equal(parsed.suburb, 'Claremont');
      assert.equal(parsed.value, 17);
      assert.equal(parsed.reason, null);
    } finally {
      await close();
    }
  });
});

describe('enforceMcpResponseBudget UTF-8 byte-exact truncation', () => {
  it('bounds 45,011-byte multi-byte UTF-8 input to <= MCP_MAX_RESPONSE_BYTES', () => {
    // 'é' is 2 bytes in UTF-8; '中' is 3 bytes in UTF-8. Build an exact 45,011-byte payload.
    const multiBytePayload = '中'.repeat(15_003) + 'ab'; // 15,003 * 3 + 2 = 45,011 bytes
    assert.equal(Buffer.byteLength(multiBytePayload, 'utf8'), 45_011);

    const output = enforceMcpResponseBudget(multiBytePayload, MCP_MAX_RESPONSE_BYTES);
    const byteLen = Buffer.byteLength(output, 'utf8');
    assert.ok(byteLen <= MCP_MAX_RESPONSE_BYTES, `Expected <= ${MCP_MAX_RESPONSE_BYTES}, got ${byteLen}`);

    const parsed = JSON.parse(output) as {
      _truncated: boolean;
      _maxBytes: number;
      _notice: string;
      preview: string;
    };
    assert.equal(parsed._truncated, true);
    assert.equal(parsed._maxBytes, MCP_MAX_RESPONSE_BYTES);
    assert.ok(typeof parsed._notice === 'string' && parsed._notice.length > 0);
    assert.ok(typeof parsed.preview === 'string' && parsed.preview.length > 0);
  });

  it('bounds 40,011-byte escaped-quote input to <= MCP_MAX_RESPONSE_BYTES', () => {
    const escapedQuotePayload = '"'.repeat(40_011);
    assert.equal(Buffer.byteLength(escapedQuotePayload, 'utf8'), 40_011);

    const output = enforceMcpResponseBudget(escapedQuotePayload, MCP_MAX_RESPONSE_BYTES);
    const byteLen = Buffer.byteLength(output, 'utf8');
    assert.ok(byteLen <= MCP_MAX_RESPONSE_BYTES, `Expected <= ${MCP_MAX_RESPONSE_BYTES}, got ${byteLen}`);

    const parsed = JSON.parse(output) as { _truncated: boolean; preview: string };
    assert.equal(parsed._truncated, true);
    assert.ok(parsed.preview.length > 0);
  });

  it('never splits UTF-16 surrogate pairs on emoji boundaries', () => {
    const emojiPayload = '🏡'.repeat(2_000); // each '🏡' is 2 UTF-16 code units, 4 UTF-8 bytes
    for (const maxBytes of [255, 256, 257, 258, 259, 513, 1024]) {
      const output = enforceMcpResponseBudget(emojiPayload, maxBytes);
      assert.ok(
        Buffer.byteLength(output, 'utf8') <= maxBytes,
        `Exceeded maxBytes=${maxBytes}: got ${Buffer.byteLength(output, 'utf8')}`,
      );
      const parsed = JSON.parse(output) as { _truncated: boolean; preview?: string };
      assert.equal(parsed._truncated, true);
      if (typeof parsed.preview === 'string') {
        assert.equal(
          hasLoneSurrogate(parsed.preview),
          false,
          `Found lone surrogate in preview for maxBytes=${maxBytes}`,
        );
      }
    }
  });

  it('handles small maxBytes values cleanly with valid JSON <= maxBytes', () => {
    const oversized = 'A'.repeat(2_000);
    for (const maxBytes of [32, 64, 100, 128, 192, 256, 512]) {
      const output = enforceMcpResponseBudget(oversized, maxBytes);
      const byteLen = Buffer.byteLength(output, 'utf8');
      assert.ok(byteLen <= maxBytes, `Expected <= ${maxBytes}, got ${byteLen}`);
      const parsed = JSON.parse(output) as { _truncated?: boolean };
      assert.equal(parsed._truncated, true);
    }
  });
});

describe('MCP tool response budget enforcement across bridged, agent, and legacy tools', () => {
  it('truncates oversized bridged tool output through enforceMcpResponseBudget', async () => {
    const hugeZoneCode = `GR2-${'Cape Town "Heritage" Parcel 中 '.repeat(1200)}`;
    const stubFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'z-1',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.43, -33.93],
                    [18.42, -33.93],
                    [18.42, -33.92],
                  ],
                ],
              },
              properties: {
                INT_ZONE_CODE: hugeZoneCode,
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const { client, close } = await connectTestMcpClient(
      {
        fetch: stubFetch,
        resolveHost: PUBLIC_DNS_STUB,
      },
      VERIFIED_ACTOR,
    );

    try {
      const res = await client.callTool({
        name: 'cct_zoning',
        arguments: { lngLat: [18.4241, -33.9249] },
      });
      assert.equal(res.isError, undefined);
      const text = getToolText(res);
      assert.ok(Buffer.byteLength(text, 'utf8') <= MCP_MAX_RESPONSE_BYTES);
      const parsed = JSON.parse(text) as { _truncated?: boolean; _maxBytes?: number };
      assert.equal(parsed._truncated, true);
      assert.equal(parsed._maxBytes, MCP_MAX_RESPONSE_BYTES);
    } finally {
      await close();
    }
  });

  it('truncates oversized run_spatial_agent output through enforceMcpResponseBudget', async () => {
    const hugeZoneCode = `GR2-${'Z'.repeat(35_000)}`;
    const stubFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'z-1',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.43, -33.93],
                    [18.42, -33.93],
                    [18.42, -33.92],
                  ],
                ],
              },
              properties: {
                INT_ZONE_CODE: hugeZoneCode,
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const { client, close } = await connectTestMcpClient(
      {
        fetch: stubFetch,
        resolveHost: PUBLIC_DNS_STUB,
      },
      VERIFIED_ACTOR,
    );

    try {
      const res = await client.callTool({
        name: 'run_spatial_agent',
        arguments: {
          query: 'What is the zoning at this point?',
          center: [18.4241, -33.9249],
        },
      });
      assert.equal(res.isError, undefined);
      const text = getToolText(res);
      assert.ok(Buffer.byteLength(text, 'utf8') <= MCP_MAX_RESPONSE_BYTES);
      const parsed = JSON.parse(text) as { _truncated?: boolean; _maxBytes?: number };
      assert.equal(parsed._truncated, true);
      assert.equal(parsed._maxBytes, MCP_MAX_RESPONSE_BYTES);
    } finally {
      await close();
    }
  });

  it('truncates oversized legacy spatial tool (compute_zoning_envelope) output through enforceMcpResponseBudget', async () => {
    const hugeErf = `ERF-${'9'.repeat(40_000)}`;
    const { client, close } = await connectTestMcpClient({
      resolveHost: PUBLIC_DNS_STUB,
    });

    try {
      const res = await client.callTool({
        name: 'compute_zoning_envelope',
        arguments: {
          zoningCode: 'SR1',
          parcelAreaM2: 600,
          erfNumber: hugeErf,
        },
      });
      assert.equal(res.isError, undefined);
      const text = getToolText(res);
      assert.ok(Buffer.byteLength(text, 'utf8') <= MCP_MAX_RESPONSE_BYTES);
      const parsed = JSON.parse(text) as { _truncated?: boolean; _maxBytes?: number };
      assert.equal(parsed._truncated, true);
      assert.equal(parsed._maxBytes, MCP_MAX_RESPONSE_BYTES);
    } finally {
      await close();
    }
  });

  it('publishes configured osm_geocoder hosts in _meta.egress and derives openWorldHint from tool.egress', async () => {
    const prevNominatim = process.env.GEOCODER_NOMINATIM_BASE_URL;
    const prevLegacyNominatim = process.env.NOMINATIM_BASE_URL;
    const prevOpenCage = process.env.OPENCAGE_API_KEY;
    const prevGeocodingKey = process.env.GEOCODING_API_KEY;

    try {
      // 1. Configured geocoder publishes host in _meta.egress and sets openWorldHint: true
      process.env.GEOCODER_NOMINATIM_BASE_URL = 'https://nominatim.internal.test';
      delete process.env.NOMINATIM_BASE_URL;
      delete process.env.OPENCAGE_API_KEY;
      delete process.env.GEOCODING_API_KEY;

      const configured = await connectTestMcpClient(
        { resolveHost: PUBLIC_DNS_STUB },
        VERIFIED_ACTOR,
      );
      try {
        const listed = await configured.client.listTools();
        const geocoder = listed.tools.find((t) => t.name === 'osm_geocoder');
        assert.ok(geocoder, 'osm_geocoder must be listed in MCP tools');
        assert.equal(geocoder.annotations?.openWorldHint, true);
        assert.deepEqual(
          (geocoder._meta as { egress?: string[] } | undefined)?.egress,
          ['nominatim.internal.test'],
        );
      } finally {
        await configured.close();
      }

      // 2. Unconfigured geocoder reports empty _meta.egress and openWorldHint: false
      delete process.env.GEOCODER_NOMINATIM_BASE_URL;
      const unconfigured = await connectTestMcpClient(
        { resolveHost: PUBLIC_DNS_STUB },
        VERIFIED_ACTOR,
      );
      try {
        const listed = await unconfigured.client.listTools();
        const geocoder = listed.tools.find((t) => t.name === 'osm_geocoder');
        assert.ok(geocoder, 'osm_geocoder must be listed in MCP tools');
        assert.equal(geocoder.annotations?.openWorldHint, false);
        assert.deepEqual(
          (geocoder._meta as { egress?: string[] } | undefined)?.egress,
          [],
        );
      } finally {
        await unconfigured.close();
      }
    } finally {
      if (prevNominatim === undefined) delete process.env.GEOCODER_NOMINATIM_BASE_URL;
      else process.env.GEOCODER_NOMINATIM_BASE_URL = prevNominatim;
      if (prevLegacyNominatim === undefined) delete process.env.NOMINATIM_BASE_URL;
      else process.env.NOMINATIM_BASE_URL = prevLegacyNominatim;
      if (prevOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = prevOpenCage;
      if (prevGeocodingKey === undefined) delete process.env.GEOCODING_API_KEY;
      else process.env.GEOCODING_API_KEY = prevGeocodingKey;
    }
  });
});
