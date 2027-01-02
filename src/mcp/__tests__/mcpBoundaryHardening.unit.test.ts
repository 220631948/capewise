/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpBoundaryHardening.unit.test.ts
 * PURPOSE:
 *   Unit and InMemoryTransport regression tests verifying strict MCP boundary
 *   validation across schema conversion, recursive spatial guards, and
 *   resource URI percent-decoding.
 *
 * RESPONSIBILITIES:
 *   - Verify JSON Schema array union types (e.g., development_pipeline.parcelKey)
 *     and null branches convert to strict Zod unions and reject unsupported/empty arrays.
 *   - Verify nested objects with explicit properties reject undeclared keys by default
 *     and allow them only when additionalProperties: true, while preserving freeform
 *     object schemas without properties (polygonJson, parcelSource).
 *   - Verify assertSpatialInputsValid rejects inverted bounding boxes, nested
 *     Null-Island geometries (polygonJson, GeoJSON coordinates, Esri rings,
 *     coordinate objects), and avoids false positives on non-coordinate arrays.
 *   - Verify capewise:// resource templates return ErrorCode.InvalidParams (-32602)
 *     on malformed percent-encoding over InMemoryTransport.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by scripts/qa/run-discovered-tests.mjs
 *   and executed via `tsx --test src/mcp/__tests__/mcpBoundaryHardening.unit.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { jsonSchemaToZodShape, assertSpatialInputsValid } from '../jsonSchemaToZod.ts';
import {
  assertValidCoordinates,
  createCapewiseMcpServer,
  decodeResourceParam,
  type McpActorContext,
} from '../capewiseMcpServer.ts';
import { createDevelopmentPipelineTool } from '../../agent-core/tools/developmentPipeline.ts';
import { createCctFeatureTools } from '../../agent-core/tools/cctFeatureTools.ts';
import { siteAssemblyEvaluateTool } from '../../agent-core/tools/siteAssemblyEvaluate.ts';

function assertInvalidParamsMcpError(fn: () => unknown, label: string): void {
  assert.throws(
    fn,
    (err: unknown) => {
      assert.ok(err instanceof McpError, `${label}: expected McpError, got ${String(err)}`);
      assert.equal(
        err.code,
        ErrorCode.InvalidParams,
        `${label}: expected ErrorCode.InvalidParams (${ErrorCode.InvalidParams}), got ${err.code}`
      );
      return true;
    },
    label
  );
}

describe('jsonSchemaToZodShape boundary hardening', () => {
  it('converts development_pipeline.parcelKey union [string, number] into a strict Zod union', () => {
    const devTool = createDevelopmentPipelineTool({
      fetch,
      now: () => new Date(),
      newId: () => 'test-id',
    });
    const shape = jsonSchemaToZodShape(devTool.inputSchema);
    const schema = z.object(shape);

    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: '12345' }).success,
      true,
      'parcelKey should accept string'
    );
    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: 12345 }).success,
      true,
      'parcelKey should accept finite number'
    );
    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: { malicious: [1, 2, 3] } }).success,
      false,
      'parcelKey must reject arbitrary objects'
    );
    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: ['12345'] }).success,
      false,
      'parcelKey must reject arrays'
    );
    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: Number.NaN }).success,
      false,
      'parcelKey must reject NaN'
    );
    assert.equal(
      schema.safeParse({ center: [18.4241, -33.9249], parcelKey: true }).success,
      false,
      'parcelKey must reject booleans'
    );
  });

  it('supports null inside type arrays and rejects empty or unsupported type arrays', () => {
    const nullableShape = jsonSchemaToZodShape({
      type: 'object',
      properties: {
        note: { type: ['string', 'null'] },
        singleton: { type: ['integer'] },
      },
      required: ['note'],
    });
    const nullableSchema = z.object(nullableShape);

    assert.equal(nullableSchema.safeParse({ note: 'ok' }).success, true);
    assert.equal(nullableSchema.safeParse({ note: null }).success, true);
    assert.equal(nullableSchema.safeParse({ note: 42 }).success, false);
    assert.equal(nullableSchema.safeParse({ note: null, singleton: 5 }).success, true);
    assert.equal(nullableSchema.safeParse({ note: null, singleton: 5.5 }).success, false);

    assert.throws(
      () =>
        jsonSchemaToZodShape({
          type: 'object',
          properties: { bad: { type: [] } },
        }),
      /empty/i
    );

    assert.throws(
      () =>
        jsonSchemaToZodShape({
          type: 'object',
          properties: { bad: { type: ['string', 'bogusType'] } },
        }),
      /unsupported/i
    );
  });

  it('enforces .strict() on nested objects with declared properties unless additionalProperties: true', () => {
    const shape = jsonSchemaToZodShape({
      type: 'object',
      properties: {
        strictNested: {
          type: 'object',
          properties: {
            code: { type: 'string' },
          },
          required: ['code'],
        },
        openNested: {
          type: 'object',
          properties: {
            code: { type: 'string' },
          },
          additionalProperties: true,
        },
      },
    });
    const schema = z.object(shape);

    assert.equal(schema.safeParse({ strictNested: { code: 'SR1' } }).success, true);
    assert.equal(
      schema.safeParse({ strictNested: { code: 'SR1', unexpected: 1 } }).success,
      false,
      'nested object with properties must reject undeclared keys by default'
    );
    assert.equal(
      schema.safeParse({ openNested: { code: 'SR1', unexpected: 1 } }).success,
      true,
      'nested object with additionalProperties: true should accept extra keys'
    );
  });

  it('preserves z.record for freeform object payloads without declared properties', () => {
    const cctParcels = createCctFeatureTools(fetch).find((t) => t.name === 'cct_parcels');
    assert.ok(cctParcels, 'cct_parcels tool should exist');
    const cctShape = jsonSchemaToZodShape(cctParcels.inputSchema);
    const cctSchema = z.object(cctShape);

    assert.equal(
      cctSchema.safeParse({
        polygonJson: {
          type: 'Polygon',
          coordinates: [
            [
              [18.42, -33.92],
              [18.43, -33.92],
              [18.43, -33.93],
              [18.42, -33.92],
            ],
          ],
        },
      }).success,
      true,
      'cct_parcels.polygonJson should accept freeform polygon objects'
    );

    const assemblyShape = jsonSchemaToZodShape(siteAssemblyEvaluateTool.inputSchema);
    const assemblySchema = z.object(assemblyShape);
    assert.equal(
      assemblySchema.safeParse({
        proposedZoningCode: 'GR4',
        parcelSource: { features: [], customMeta: 'kept' },
      }).success,
      true,
      'site_assembly_evaluate.parcelSource should accept freeform objects'
    );
  });
});

describe('assertSpatialInputsValid hardening', () => {
  it('rejects inverted and degenerate bounding boxes with ErrorCode.InvalidParams', () => {
    assertInvalidParamsMcpError(
      () => assertSpatialInputsValid({ bbox: [18.5, -33.9, 18.4, -34.0] }, assertValidCoordinates),
      'inverted bbox'
    );
    assertInvalidParamsMcpError(
      () => assertSpatialInputsValid({ bbox: [18.4, -33.9, 18.4, -33.8] }, assertValidCoordinates),
      'equal minLng/maxLng bbox'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          { filter: { bbox: [18.5, -33.9, 18.4, -34.0] } },
          assertValidCoordinates
        ),
      'nested inverted bbox'
    );

    assert.doesNotThrow(() =>
      assertSpatialInputsValid({ bbox: [18.4, -34.0, 18.5, -33.9] }, assertValidCoordinates)
    );
  });

  it('rejects nested Null-Island geometries in polygonJson, GeoJSON coordinates, Esri rings, and coordinate objects', () => {
    const nullIslandRing = [
      [
        [0, 0],
        [0, 0.001],
        [0.001, 0.001],
        [0, 0],
      ],
    ];

    assertInvalidParamsMcpError(
      () => assertSpatialInputsValid({ polygonJson: nullIslandRing }, assertValidCoordinates),
      'raw array Null-Island polygonJson'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          { polygonJson: { type: 'Polygon', coordinates: nullIslandRing } },
          assertValidCoordinates
        ),
      'GeoJSON Null-Island polygonJson'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          { polygonJson: { rings: nullIslandRing, spatialReference: { wkid: 4326 } } },
          assertValidCoordinates
        ),
      'Esri rings Null-Island polygonJson'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            parcelSource: {
              features: [
                {
                  type: 'Feature',
                  geometry: { type: 'Polygon', coordinates: nullIslandRing },
                },
              ],
            },
          },
          assertValidCoordinates
        ),
      'FeatureCollection nested Null-Island geometry'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          { payload: { target: { lng: 0, lat: 0 } } },
          assertValidCoordinates
        ),
      'nested { lng, lat } Null-Island object'
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          { payload: { target: { longitude: 0, latitude: 0 } } },
          assertValidCoordinates
        ),
      'nested { longitude, latitude } Null-Island object'
    );
  });

  it('accepts valid nested Cape Town geometries, avoids false positives on non-coordinate arrays, and guards cycles', () => {
    const capeTownRing = [
      [
        [18.42, -33.92],
        [18.43, -33.92],
        [18.43, -33.93],
        [18.42, -33.92],
      ],
    ];

    assert.doesNotThrow(() =>
      assertSpatialInputsValid(
        {
          polygonJson: { type: 'Polygon', coordinates: capeTownRing },
          nonSpatialPair: [0, 0],
          yearRange: [2020, 2025],
          nested: { scores: [0, 0], location: { lng: 18.4241, lat: -33.9249 } },
        },
        assertValidCoordinates
      )
    );

    const cyclic: Record<string, unknown> = { label: 'loop', scores: [0, 0] };
    cyclic.self = cyclic;
    assert.doesNotThrow(() => assertSpatialInputsValid(cyclic, assertValidCoordinates));
  });

  it('rejects null feature geometries, unclosed rings, <4-point rings, over-cap vertices, and buffer-by-parcel work budgets', () => {
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            parcels: {
              type: 'FeatureCollection',
              features: [{ type: 'Feature', properties: {}, geometry: null }],
            },
          },
          assertValidCoordinates
        ),
      'null feature.geometry'
    );

    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            buffer: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.43, -33.93],
                    [18.42, -33.93],
                  ],
                ],
              },
            },
          },
          assertValidCoordinates
        ),
      'unclosed polygon ring'
    );

    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            buffer: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.42, -33.92],
                  ],
                ],
              },
            },
          },
          assertValidCoordinates
        ),
      'polygon ring with < 4 points'
    );

    const makeRing = (segments: number) => {
      const ring: [number, number][] = [];
      for (let i = 0; i < segments; i += 1) {
        const angle = (2 * Math.PI * i) / segments;
        ring.push([18.4241 + Math.cos(angle) * 0.005, -33.9249 + Math.sin(angle) * 0.005]);
      }
      ring.push([ring[0][0], ring[0][1]]);
      return ring;
    };

    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            buffer: {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [makeRing(2_000)] }, // 2001 vertices
            },
          },
          assertValidCoordinates
        ),
      'per-geometry vertex cap exceeded'
    );

    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            buffer: {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [makeRing(500)] }, // 501 vertices
            },
            parcels: {
              type: 'FeatureCollection',
              features: Array.from({ length: 100 }, () => ({
                type: 'Feature',
                geometry: { type: 'Polygon', coordinates: [makeRing(49)] }, // 50 vertices each -> 5000 * 501 = 2.505M > 2M
              })),
            },
          },
          assertValidCoordinates
        ),
      'buffer-by-parcel work budget exceeded'
    );

    // Valid LngLat[] centerline accepted; Null-Island LngLat[] centerline rejected
    assert.doesNotThrow(() =>
      assertSpatialInputsValid(
        {
          centerline: [
            [18.4241, -33.9249],
            [18.4290, -33.9249],
          ],
          halfWidthMeters: 15,
        },
        assertValidCoordinates
      )
    );
    assertInvalidParamsMcpError(
      () =>
        assertSpatialInputsValid(
          {
            centerline: [
              [18.4241, -33.9249],
              [0, 0],
            ],
            halfWidthMeters: 15,
          },
          assertValidCoordinates
        ),
      'Null-Island LngLat[] centerline'
    );
  });
});

describe('decodeResourceParam and InMemoryTransport MCP boundary checks', () => {
  it('decodeResourceParam throws InvalidParams on malformed percent-encoding and empty values', () => {
    assert.equal(decodeResourceParam('1029', 'erfNumber'), '1029');
    assert.equal(decodeResourceParam('Sea%20Point', 'suburb'), 'Sea Point');
    assertInvalidParamsMcpError(
      () => decodeResourceParam('%ZZ', 'erfNumber'),
      'malformed percent-encoding'
    );
    assertInvalidParamsMcpError(
      () => decodeResourceParam('%20%20', 'suburb'),
      'blank decoded value'
    );
  });

  it('returns ErrorCode.InvalidParams (-32602) over InMemoryTransport for malformed resource URIs and invalid bridged tool payloads', async () => {
    const verifiedActor: McpActorContext = {
      userId: 'test-user',
      tenantId: 'test-tenant',
      role: 'standard_user',
      isSuperAdmin: false,
      sessionId: 'test-session',
    };
    const server = createCapewiseMcpServer(verifiedActor);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const client = new Client({ name: 'boundary-hardening-test', version: '1.0.0' }, { capabilities: {} });
    await client.connect(clientTransport);

    try {
      const malformedUris = [
        'capewise://parcels/%ZZ',
        'capewise://dossiers/%ZZ',
        'capewise://suburbs/%ZZ',
      ];
      for (const uri of malformedUris) {
        await assert.rejects(
          async () => {
            await client.readResource({ uri });
          },
          (err: unknown) => {
            assert.ok(err instanceof McpError, `${uri}: expected McpError, got ${String(err)}`);
            assert.equal(
              err.code,
              ErrorCode.InvalidParams,
              `${uri}: expected -32602 (InvalidParams), got ${err.code}`
            );
            return true;
          },
          `${uri} must return -32602 InvalidParams`
        );
      }

      // Union-typed bridged tool rejects non-matching object payload at MCP schema validation time
      const devRes = await client.callTool({
        name: 'development_pipeline',
        arguments: {
          center: [18.4241, -33.9249],
          parcelKey: { malicious: [1, 2, 3] },
        },
      });
      assert.equal(devRes.isError, true, 'development_pipeline must reject object parcelKey with isError: true');
      const devText = (devRes.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
      assert.ok(
        devText.includes('-32602') && devText.includes('parcelKey'),
        `Expected -32602 parcelKey validation error, got: ${devText}`
      );

      // Bridged tool rejects nested Null-Island polygonJson with -32602 before upstream egress
      const cctRes = await client.callTool({
        name: 'cct_parcels',
        arguments: {
          polygonJson: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [0, 0.001],
                [0.001, 0.001],
                [0, 0],
              ],
            ],
          },
        },
      });
      assert.equal(cctRes.isError, true, 'cct_parcels must reject nested Null-Island polygonJson with isError: true');
      const cctText = (cctRes.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
      assert.ok(
        cctText.includes('-32602') && cctText.includes('Null-Island'),
        `Expected -32602 Null-Island rejection, got: ${cctText}`
      );
    } finally {
      await client.close();
      await server.close();
    }
  });
});
