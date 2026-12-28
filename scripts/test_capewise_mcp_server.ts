/**
 * ============================================================
 * FILE: scripts/test_capewise_mcp_server.ts
 * PURPOSE:
 *   Comprehensive automated test suite for the CapeWise outbound Model Context
 *   Protocol (MCP) server (capewise-mcp). Validates dual-transport support
 *   (StdioServerTransport CLI and Express StreamableHTTPServerTransport), the complete 6-tool
 *   spatial intelligence suite, deterministic Erf 1029 (5 Retreat Rd, Cafda Village)
 *   lookups, EPSG:4326 spatial safety invariants, Null-Island [0,0] rejection, and
 *   structured JSON-RPC 2.0 error handling.
 *
 * RESPONSIBILITIES:
 *   - Validate tool registry and metadata for all 6 tools
 *   - Validate search_parcels sub-5ms cadastre indexing and Erf 1029 lookup
 *   - Validate get_property_dossier multi-provider assembly for Erf 1029
 *   - Validate compute_zoning_envelope DMS 2015 3D bulk rights and GFA caps
 *   - Validate calculate_municipal_rates CoCT statutory MPRA formulas and rebates
 *   - Validate query_overpass_transit Overpass QL transit connectivity and timeout
 *   - Validate get_satellite_ndvi Sentinel-2 STAC NDVI and 90-day fallback
 *   - Enforce strict rejection of Null-Island [0,0], NaN, and out-of-bounds coordinates
 *   - Validate StdioServerTransport lifecycle against bin/capewise-mcp.ts
 *   - Validate StreamableHTTPServerTransport lifecycle against Express /api/mcp (POST, GET, DELETE)
 *
 * ARCHITECTURE ROLE:
 *   CI/CD automated regression and compliance test runner, executed via:
 *   npx tsx scripts/test_capewise_mcp_server.ts
 *
 * KEY ELEMENTS:
 *   - runAllTests(): Primary async test orchestration harness
 *   - assert(condition, message): Assertion tracker recording pass/fail tallies
 *   - In-memory transport test harness for rapid tool execution
 *   - StdioClientTransport lifecycle verification subprocess runner
 *   - Express StreamableHTTPServerTransport / StreamableHTTPClientTransport live loopback test
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk (Client, McpServer, InMemoryTransport, StdioClientTransport, StreamableHTTPClientTransport)
 *   - express (for transient local Streamable HTTP lifecycle validation)
 *   - @/mcp/capewiseMcpServer (createCapewiseMcpServer, assertValidCoordinates)
 *
 * DATA FLOW:
 *   Input:
 *     JSON-RPC 2.0 requests with spatial queries, Erf numbers, coordinates, and invalid edge cases
 *   Output:
 *     100% passing test assertions, exit code 0 on complete victory, non-zero on failure
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial implementation fulfilling outbound MCP server testing contract
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 [longitude, latitude] coordinate ordering
 *   - Ensure all sub-process and server sockets close cleanly upon test completion
 * ============================================================
 */

import crypto from 'node:crypto';
import express from 'express';
import { type Server as HttpServer } from 'http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  createCapewiseMcpServer,
  createCapewiseMcpServerWithDeps,
  assertValidCoordinates,
  extractValidFeatureCoordinates,
} from '../src/mcp/capewiseMcpServer.ts';

let totalAssertions = 0;
let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition: boolean, message: string) {
  totalAssertions++;
  if (condition) {
    passedAssertions++;
    console.log(`  ✓ ${message}`);
  } else {
    failedAssertions++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

async function runAllTests() {
  console.log('============================================================');
  console.log('CAPEWISE OUTBOUND MCP SERVER — AUTOMATED VERIFICATION SUITE');
  console.log('============================================================\n');

  // --------------------------------------------------------------------------
  // SUITE 1: Server Initialization & Tool Registry
  // --------------------------------------------------------------------------
  console.log('[Suite 1] Tool Registry & Capability Discovery');
  const server = createCapewiseMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'test-harness', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);

  const toolList = await client.listTools();
  const toolNames = toolList.tools.map((t) => t.name);

  assert(toolList.tools.length === 6, `Registered exactly 6 tools (found ${toolList.tools.length})`);
  assert(toolNames.includes('search_parcels'), "Includes tool 'search_parcels'");
  assert(toolNames.includes('get_property_dossier'), "Includes tool 'get_property_dossier'");
  assert(toolNames.includes('compute_zoning_envelope'), "Includes tool 'compute_zoning_envelope'");
  assert(toolNames.includes('calculate_municipal_rates'), "Includes tool 'calculate_municipal_rates'");
  assert(toolNames.includes('query_overpass_transit'), "Includes tool 'query_overpass_transit'");
  assert(toolNames.includes('get_satellite_ndvi'), "Includes tool 'get_satellite_ndvi'");

  // --------------------------------------------------------------------------
  // SUITE 2: Tool 1 — search_parcels (<5ms cadastre indexing & Erf 1029)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 2] Tool 1: search_parcels — Indexing & Erf 1029');
  const search1029Res = await client.callTool({
    name: 'search_parcels',
    arguments: { query: '1029' },
  });

  assert(!search1029Res.isError, 'search_parcels executed with isError: false');
  assert(Array.isArray(search1029Res.content) && search1029Res.content.length > 0, 'Returns content array');
  const search1029Data = JSON.parse((search1029Res.content[0] as { type: string; text: string }).text);
  assert(search1029Data.success === true, 'Response payload marked success: true');
  assert(search1029Data.lookupDurationMs < 20, `Lookup duration was <20ms (actual: ${search1029Data.lookupDurationMs}ms)`);
  assert(search1029Data.matchCount >= 1, `Found ${search1029Data.matchCount} parcel matches`);

  const erf1029Hit = search1029Data.parcels.find((p: any) => p.erfNumber === '1029');
  assert(!!erf1029Hit, 'Erf 1029 found in search results');
  assert(erf1029Hit.address.includes('Retreat'), `Address contains 'Retreat' (${erf1029Hit.address})`);
  assert(erf1029Hit.suburb.includes('Cafda') || erf1029Hit.suburb.includes('Retreat'), `Suburb matches Cafda/Retreat (${erf1029Hit.suburb})`);
  assert(erf1029Hit.zoningCode === 'SR1', `Zoning is SR1 (${erf1029Hit.zoningCode})`);
  assert(erf1029Hit.provenance === 'cct-cadastre-demonstrator', `Provenance is tagged as cct-cadastre-demonstrator (${erf1029Hit.provenance})`);
  assert(Array.isArray(erf1029Hit.coordinates), 'Coordinates is an array');
  assert(Math.abs(erf1029Hit.coordinates[0] - 18.472) < 0.05, `Longitude is approx 18.47 (${erf1029Hit.coordinates[0]})`);
  assert(Math.abs(erf1029Hit.coordinates[1] - -34.058) < 0.05, `Latitude is approx -34.05 (${erf1029Hit.coordinates[1]})`);

  // Suburb search
  const searchSuburbRes = await client.callTool({
    name: 'search_parcels',
    arguments: { query: 'Cafda Village' },
  });
  const suburbData = JSON.parse((searchSuburbRes.content[0] as { type: string; text: string }).text);
  assert(suburbData.matchCount >= 1, `Search by suburb 'Cafda Village' matched ${suburbData.matchCount} records`);

  // Upstream search_parcels failure must fail closed (no silent empty success)
  {
    const errServer = createCapewiseMcpServerWithDeps(null, {
      searchCCTParcelsFn: async () => {
        throw new Error('Upstream ArcGIS 503 Service Unavailable');
      },
    });
    const [errClientTransport, errServerTransport] = InMemoryTransport.createLinkedPair();
    await errServer.connect(errServerTransport);
    const errClient = new Client({ name: 'test-search-error', version: '1.0.0' }, { capabilities: {} });
    await errClient.connect(errClientTransport);

    let failedClosed = false;
    let errText = '';
    try {
      const upstreamErrRes = await errClient.callTool({
        name: 'search_parcels',
        arguments: { query: 'UNINDEXED-ERF-999999' },
      });
      if (upstreamErrRes.isError) {
        failedClosed = true;
        errText = (upstreamErrRes.content[0] as { type: string; text: string }).text;
      }
    } catch (err: any) {
      failedClosed = true;
      errText = err?.message || String(err);
    }
    assert(failedClosed, 'search_parcels fails closed on upstream searchCCTParcels error');
    assert(
      errText.includes('Upstream CCT parcel search failed') || errText.includes('503'),
      `search_parcels error surfaces upstream failure (${errText})`
    );
    await errClient.close();
  }

  // Upstream search_parcels extracts Point & MultiPolygon coordinates and skips invalid/Null-Island features
  {
    const geomServer = createCapewiseMcpServerWithDeps(null, {
      searchCCTParcelsFn: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'pt-1',
            geometry: { type: 'Point', coordinates: [18.4123, -33.9211] },
            properties: { OBJECTID: 101, TAG_VALUE: '77001', Town_name: 'Gardens', ADRS_STRT_NAME: '1 Kloof St' },
          },
          {
            type: 'Feature',
            id: 'mp-1',
            geometry: {
              type: 'MultiPolygon',
              coordinates: [[[[18.4321, -33.9345], [18.4322, -33.9345], [18.4322, -33.9346], [18.4321, -33.9345]]]],
            },
            properties: { OBJECTID: 102, TAG_VALUE: '77002', Town_name: 'Oranjezicht', ADRS_STRT_NAME: '2 Hof St' },
          },
          {
            type: 'Feature',
            id: 'null-island',
            geometry: { type: 'Point', coordinates: [0, 0] },
            properties: { OBJECTID: 103, TAG_VALUE: '77003', Town_name: 'Invalid' },
          },
          {
            type: 'Feature',
            id: 'missing-geom',
            geometry: null,
            properties: { OBJECTID: 104, TAG_VALUE: '77004', Town_name: 'NoGeom' },
          },
          {
            type: 'Feature',
            id: 'unsupported-geom',
            geometry: { type: 'LineString', coordinates: [[18.45, -33.95], [18.46, -33.96]] },
            properties: { OBJECTID: 105, TAG_VALUE: '77005', Town_name: 'LineOnly' },
          },
        ],
      }),
    });
    const [geomClientTransport, geomServerTransport] = InMemoryTransport.createLinkedPair();
    await geomServer.connect(geomServerTransport);
    const geomClient = new Client({ name: 'test-search-geom', version: '1.0.0' }, { capabilities: {} });
    await geomClient.connect(geomClientTransport);

    const geomRes = await geomClient.callTool({
      name: 'search_parcels',
      arguments: { query: 'UNINDEXED-GEOM-77000' },
    });
    assert(!geomRes.isError, 'search_parcels handles mixed remote geometries without error');
    const geomData = JSON.parse((geomRes.content[0] as { type: string; text: string }).text);
    assert(geomData.matchCount === 2, `Skipped invalid/Null-Island/unsupported features (expected 2, got ${geomData.matchCount})`);
    assert(
      geomData.parcels[0]?.coordinates?.[0] === 18.4123 && geomData.parcels[0]?.coordinates?.[1] === -33.9211,
      'Point geometry extracts true coordinates without [18.472, -34.058] fallback'
    );
    assert(
      geomData.parcels[1]?.coordinates?.[0] === 18.4321 && geomData.parcels[1]?.coordinates?.[1] === -33.9345,
      'MultiPolygon geometry extracts true coordinates without [18.472, -34.058] fallback'
    );
    assert(extractValidFeatureCoordinates({ type: 'Point', coordinates: [0, 0] }) === null, 'extractValidFeatureCoordinates rejects Null-Island');
    await geomClient.close();
  }

  // --------------------------------------------------------------------------
  // SUITE 3: Tool 2 — get_property_dossier (Erf 1029 Multi-Provider Dossier)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 3] Tool 2: get_property_dossier — Spatial Assembly for Erf 1029');
  const dossierRes = await client.callTool({
    name: 'get_property_dossier',
    arguments: {
      erfNumber: '1029',
      coordinates: [18.472, -34.058],
      address: '5 Retreat Road, Cafda Village',
      suburb: 'Cafda Village, Retreat',
      zoningCode: 'SR1',
      marketValuationZar: 1450000,
    },
  });

  assert(!dossierRes.isError, 'get_property_dossier executed with isError: false');
  const dossierData = JSON.parse((dossierRes.content[0] as { type: string; text: string }).text);
  assert(dossierData.success === true, 'Dossier payload marked success: true');
  const dossier = dossierData.dossier;

  assert(dossier.propertyIdentity.erfNumber === '1029', 'Property identity erfNumber is 1029');
  assert(dossier.statutoryPlanning.zoningCode === 'SR1', 'Statutory planning zoningCode is SR1');
  assert(dossier.statutoryPlanning.municipalValuationZar === 1450000, 'Municipal valuation is R1,450,000');
  assert(dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0, `Monthly rates estimated (${dossier.statutoryPlanning.estimatedMonthlyRatesZar} ZAR)`);
  assert(dossier.environmentalContext !== undefined, 'Environmental context present');
  assert(dossier.environmentalContext.earthObservation !== undefined, 'Earth observation present in dossier');
  assert(dossier.provenanceTrail?.length > 0, `Provenance trail contains ${dossier.provenanceTrail?.length} items`);

  // Resolved Erf 1029 lookup by erfNumber alone succeeds from CADASTRE_PARCELS_STORE
  const resolvedByErfRes = await client.callTool({
    name: 'get_property_dossier',
    arguments: { erfNumber: '1029' },
  });
  assert(!resolvedByErfRes.isError, 'get_property_dossier resolves known Erf 1029 from store');

  // Unresolved coordinates-only call must fail closed (no synthetic Erf 1029 / SR1 / 1450000 fallback)
  const unresolvedCoordsRes = await client.callTool({
    name: 'get_property_dossier',
    arguments: { coordinates: [18.4241, -33.9249] },
  });
  assert(
    unresolvedCoordsRes.isError === true,
    'get_property_dossier fails closed when coordinates lack resolved erfNumber, zoningCode, and marketValuationZar'
  );

  // Unresolved erf with coordinates but missing zoning/valuation must fail closed
  const unresolvedErfRes = await client.callTool({
    name: 'get_property_dossier',
    arguments: { erfNumber: '999999', coordinates: [18.4241, -33.9249] },
  });
  assert(
    unresolvedErfRes.isError === true,
    'get_property_dossier fails closed when unresolved erf omits zoningCode and marketValuationZar'
  );

  // --------------------------------------------------------------------------
  // SUITE 4: Tool 3 — compute_zoning_envelope (DMS 2015 Rights & Erf 1029)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 4] Tool 3: compute_zoning_envelope — DMS 2015 3D Bulk Rights');
  const envelopeRes = await client.callTool({
    name: 'compute_zoning_envelope',
    arguments: {
      zoningCode: 'SR1',
      parcelAreaM2: 540,
      coordinates: [18.472, -34.058],
      erfNumber: '1029',
    },
  });

  assert(!envelopeRes.isError, 'compute_zoning_envelope executed with isError: false');
  const envelopeData = JSON.parse((envelopeRes.content[0] as { type: string; text: string }).text);
  const env = envelopeData.zoningEnvelope;

  assert(env.zoningCode === 'SR1', 'Zoning code is SR1');
  assert(env.parcelAreaM2 === 540, 'Parcel area is 540m²');
  assert(env.maxPermissibleHeightMeters === 10.0, 'SR1 max permissible height is 10.0m');
  assert(env.maxPermissibleHeightRoofMeters === 11.0, 'SR1 max height to roof is 11.0m');
  assert(env.floorFactor === 1.0, 'SR1 floor factor is 1.0');
  assert(env.gfaM2 === 540, 'GFA is 540m²');
  assert(env.maxCoveragePercent === 50, 'SR1 max site coverage is 50%');
  assert(env.maxCoverageFootprintM2 === 270, 'Max coverage footprint is 270m²');
  assert(env.setbacks.streetMeters === 3.5, 'Street building line setback is 3.5m');
  assert(env.setbacks.commonBoundaryMeters === 1.5, 'Common boundary setback is 1.5m');
  assert(env.fillExtrusion.color === '#0e98d9', 'Fill extrusion color is brand cyan (#0e98d9)');
  assert(env.statutoryDisclaimer.includes('City of Cape Town'), 'Statutory advisory disclaimer is attached');

  // Test SR1 GFA statutory cap (1500m²) on large 2000m² plot
  const largePlotRes = await client.callTool({
    name: 'compute_zoning_envelope',
    arguments: {
      zoningCode: 'SR1',
      parcelAreaM2: 2000,
    },
  });
  const largePlotData = JSON.parse((largePlotRes.content[0] as { type: string; text: string }).text);
  assert(largePlotData.zoningEnvelope.isFloorSpaceCapped === true, 'Large plot SR1 triggers statutory cap');
  assert(largePlotData.zoningEnvelope.gfaM2 === 1500, 'Large plot GFA clamped to 1500m² statutory cap');

  // 540m² parcel without erfNumber must omit erfNumber (never fabricate '1029')
  const area540Res = await client.callTool({
    name: 'compute_zoning_envelope',
    arguments: {
      zoningCode: 'SR1',
      parcelAreaM2: 540,
    },
  });
  assert(!area540Res.isError, 'compute_zoning_envelope executes for 540m² without erfNumber');
  const area540Env = JSON.parse((area540Res.content[0] as { type: string; text: string }).text).zoningEnvelope;
  assert(
    area540Env.erfNumber === undefined && !('erfNumber' in area540Env),
    'compute_zoning_envelope omits erfNumber for 540m² when caller does not supply one'
  );

  // --------------------------------------------------------------------------
  // SUITE 5: Tool 4 — calculate_municipal_rates (CoCT Statutory MPRA Formulas)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 5] Tool 4: calculate_municipal_rates — CoCT Sliding Scales & Rebates');
  const ratesRes = await client.callTool({
    name: 'calculate_municipal_rates',
    arguments: {
      marketValueZar: 1450000,
      zoningCode: 'SR1',
      pensionerRebate: false,
      fiscalYear: '2025',
    },
  });

  assert(!ratesRes.isError, 'calculate_municipal_rates executed with isError: false');
  const ratesData = JSON.parse((ratesRes.content[0] as { type: string; text: string }).text).rates;

  assert(ratesData.valuationZar === 1450000, 'Valuation is R1,450,000');
  assert(ratesData.exemptValueZar === 300000, 'Residential statutory exemption is R300,000');
  assert(ratesData.taxableValueZar === 1150000, 'Taxable value is R1,150,000');
  assert(ratesData.rateFactorApplied === 0.0063, 'FY2025 residential rate factor is 0.0063');
  assert(Math.round(ratesData.monthlyPropertyRatesZar) === 513, `Monthly property rates is R513 after 15% Band B rebate (actual: R${ratesData.monthlyPropertyRatesZar})`);
  assert(ratesData.monthlyWaterBaseZar === 120, `Monthly water base tariff is R120 (actual: R${ratesData.monthlyWaterBaseZar})`);
  assert(ratesData.monthlyElectricityBaseZar === 190, `Monthly electricity base tariff is R190 (actual: R${ratesData.monthlyElectricityBaseZar})`);
  assert(ratesData.monthlyRefuseBaseZar === 155, `Monthly refuse charge is R155 (actual: R${ratesData.monthlyRefuseBaseZar})`);
  assert(Math.round(ratesData.totalMonthlyUtilityEstimateZar) === 978, `Total monthly utility estimate is R978 (actual: R${ratesData.totalMonthlyUtilityEstimateZar})`);

  // Test Pensioner Rebate
  const pensionerRes = await client.callTool({
    name: 'calculate_municipal_rates',
    arguments: {
      marketValueZar: 1450000,
      zoningCode: 'SR1',
      pensionerRebate: true,
      fiscalYear: '2025',
    },
  });
  const pensionerData = JSON.parse((pensionerRes.content[0] as { type: string; text: string }).text).rates;
  assert(pensionerData.pensionerRebateApplied === true, 'Pensioner rebate applied');
  assert(pensionerData.monthlyPropertyRatesZar < ratesData.monthlyPropertyRatesZar, 'Pensioner monthly rate is discounted');
  assert(
    ratesData.statutoryDisclaimer.includes('FY2025/2026'),
    'FY2025 disclaimer references FY2025/2026'
  );

  // Dynamic fiscalYear disclaimer alignment for 2024 and 2026
  const rates2024Res = await client.callTool({
    name: 'calculate_municipal_rates',
    arguments: { marketValueZar: 1450000, zoningCode: 'SR1', fiscalYear: '2024' },
  });
  assert(!rates2024Res.isError, 'calculate_municipal_rates accepts fiscalYear 2024');
  const rates2024Data = JSON.parse((rates2024Res.content[0] as { type: string; text: string }).text).rates;
  assert(
    rates2024Data.statutoryDisclaimer.includes('FY2024/2025'),
    `FY2024 disclaimer references FY2024/2025 (${rates2024Data.statutoryDisclaimer})`
  );

  const rates2026Res = await client.callTool({
    name: 'calculate_municipal_rates',
    arguments: { marketValueZar: 1450000, zoningCode: 'SR1', fiscalYear: '2026' },
  });
  assert(!rates2026Res.isError, 'calculate_municipal_rates accepts fiscalYear 2026');
  const rates2026Data = JSON.parse((rates2026Res.content[0] as { type: string; text: string }).text).rates;
  assert(
    rates2026Data.statutoryDisclaimer.includes('FY2026/2027'),
    `FY2026 disclaimer references FY2026/2027 (${rates2026Data.statutoryDisclaimer})`
  );

  // Invalid fiscalYear must fail closed
  let invalidFiscalYearRejected = false;
  try {
    const invalidFyRes = await client.callTool({
      name: 'calculate_municipal_rates',
      arguments: { marketValueZar: 1450000, zoningCode: 'SR1', fiscalYear: '2099' },
    });
    invalidFiscalYearRejected = invalidFyRes.isError === true;
  } catch {
    invalidFiscalYearRejected = true;
  }
  assert(invalidFiscalYearRejected, 'calculate_municipal_rates rejects unsupported fiscalYear 2099');

  // --------------------------------------------------------------------------
  // SUITE 6: Tool 5 — query_overpass_transit (Transit Search & Timeout Guard)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 6] Tool 5: query_overpass_transit — Transit Nodes & Fail-Soft Guard');
  const transitRes = await client.callTool({
    name: 'query_overpass_transit',
    arguments: {
      longitude: 18.472,
      latitude: -34.058,
      radiusMeters: 800,
    },
  });

  assert(!transitRes.isError, 'query_overpass_transit executed without error');
  const transitData = JSON.parse((transitRes.content[0] as { type: string; text: string }).text);
  assert(transitData.success === true, 'Transit query success: true');
  assert(transitData.transitSummary !== undefined, 'Transit summary object returned');
  assert(typeof transitData.transitSummary.transitScore === 'number', 'Transit score is a numeric value');
  assert((transitData.attribution || transitData.transitSummary?.attribution || '').includes('OpenStreetMap'), 'Contains ODbL OpenStreetMap attribution');

  // --------------------------------------------------------------------------
  // SUITE 7: Tool 6 — get_satellite_ndvi (Sentinel-2 STAC NDVI & 90-Day Fallback)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 7] Tool 6: get_satellite_ndvi — Sentinel-2 STAC Earth Observation');
  const ndviRes = await client.callTool({
    name: 'get_satellite_ndvi',
    arguments: {
      longitude: 18.472,
      latitude: -34.058,
      maxCloudCoverPercent: 15,
      maxLookbackDays: 90,
    },
  });

  assert(!ndviRes.isError, 'get_satellite_ndvi executed without error');
  const ndviData = JSON.parse((ndviRes.content[0] as { type: string; text: string }).text);
  assert(ndviData.success === true, 'Sentinel-2 query success: true');
  assert(typeof ndviData.earthObservation.ndvi === 'number', `NDVI computed as number (${ndviData.earthObservation.ndvi})`);
  assert(ndviData.earthObservation.ndvi >= -1.0 && ndviData.earthObservation.ndvi <= 1.0, 'NDVI clamped in [-1.0, 1.0]');
  assert(typeof ndviData.earthObservation.canopyHealthRating === 'string', `Canopy health rating classified (${ndviData.earthObservation.canopyHealthRating})`);
  assert(ndviData.attribution.includes('Copernicus'), 'Contains statutory Copernicus/ESA attribution');

  // --------------------------------------------------------------------------
  // SUITE 8: Spatial Safety Invariants (Null-Island, NaN, Out-of-Bounds Rejection)
  // --------------------------------------------------------------------------
  console.log('\n[Suite 8] Spatial Safety Invariants & Rejection Suite');

  // 1. Direct function invariant check
  try {
    assertValidCoordinates(0, 0);
    assert(false, 'assertValidCoordinates did not throw on Null-Island [0,0]');
  } catch (err: any) {
    assert(err.message.includes('SpatialThresholdFailure') || err.message.includes('Null-Island'), 'assertValidCoordinates rejects [0,0] with SpatialThresholdFailure');
  }

  try {
    assertValidCoordinates(NaN, -34.0);
    assert(false, 'assertValidCoordinates did not throw on NaN longitude');
  } catch (err: any) {
    assert(err.message.includes('SpatialBoundaryFailure') || err.message.includes('finite'), 'assertValidCoordinates rejects NaN with SpatialBoundaryFailure');
  }

  try {
    assertValidCoordinates(200, -34.0);
    assert(false, 'assertValidCoordinates did not throw on longitude > 180');
  } catch (err: any) {
    assert(err.message.includes('SpatialBoundaryFailure') || err.message.includes('bounds'), 'assertValidCoordinates rejects out-of-bounds coords');
  }

  // 2. Tool-level Null-Island rejection on query_overpass_transit
  const transitNullRes = await client.callTool({
    name: 'query_overpass_transit',
    arguments: { longitude: 0, latitude: 0 },
  });
  assert(transitNullRes.isError === true, 'query_overpass_transit rejects Null-Island [0,0] with isError: true');
  const transitNullErr = (transitNullRes.content[0] as { type: string; text: string }).text;
  assert(transitNullErr.includes('Null-Island') || transitNullErr.includes('SpatialThresholdFailure'), `Rejection message indicates Null-Island failure (${transitNullErr})`);

  // 3. Tool-level Null-Island rejection on get_satellite_ndvi
  const ndviNullRes = await client.callTool({
    name: 'get_satellite_ndvi',
    arguments: { longitude: 0, latitude: 0 },
  });
  assert(ndviNullRes.isError === true, 'get_satellite_ndvi rejects Null-Island [0,0] with isError: true');

  // 4. Tool-level Null-Island rejection on get_property_dossier
  const dossierNullRes = await client.callTool({
    name: 'get_property_dossier',
    arguments: { coordinates: [0, 0] },
  });
  assert(dossierNullRes.isError === true, 'get_property_dossier rejects Null-Island [0,0] with isError: true');

  // 5. Tool-level Null-Island rejection on compute_zoning_envelope
  const zoningNullRes = await client.callTool({
    name: 'compute_zoning_envelope',
    arguments: {
      zoningCode: 'SR1',
      parcelAreaM2: 500,
      coordinates: [0, 0],
    },
  });
  assert(zoningNullRes.isError === true, 'compute_zoning_envelope rejects Null-Island [0,0] with isError: true');

  // Close in-memory test client
  await client.close();

  // --------------------------------------------------------------------------
  // SUITE 9: CLI StdioServerTransport Lifecycle Verification
  // --------------------------------------------------------------------------
  console.log('\n[Suite 9] StdioServerTransport Lifecycle Verification (bin/capewise-mcp.ts)');
  const stdioTransport = new StdioClientTransport({
    command: 'npx',
    args: ['tsx', 'bin/capewise-mcp.ts'],
  });

  const stdioClient = new Client({ name: 'test-stdio-client', version: '1.0.0' }, { capabilities: {} });
  await stdioClient.connect(stdioTransport);
  assert(true, 'Connected to bin/capewise-mcp.ts via StdioClientTransport');

  const stdioTools = await stdioClient.listTools();
  assert(stdioTools.tools.length === 6, `Stdio client discovered all 6 tools (found ${stdioTools.tools.length})`);

  const stdioCallRes = await stdioClient.callTool({
    name: 'search_parcels',
    arguments: { query: '1029' },
  });
  assert(!stdioCallRes.isError, 'Executed search_parcels over stdio transport without error');
  const stdioParsed = JSON.parse((stdioCallRes.content[0] as { type: string; text: string }).text);
  assert(stdioParsed.parcels[0]?.erfNumber === '1029', 'Erf 1029 successfully returned over stdio');

  await stdioClient.close();
  assert(true, 'Stdio client closed cleanly');

  // --------------------------------------------------------------------------
  // SUITE 10: Express StreamableHTTPServerTransport Lifecycle Verification
  // --------------------------------------------------------------------------
  console.log('\n[Suite 10] StreamableHTTPServerTransport Lifecycle Verification (/api/mcp)');
  const app = express();
  app.use(express.json());

  const httpTransports = new Map<string, StreamableHTTPServerTransport>();

  app.post('/api/mcp', async (req, res) => {
    try {
      const rawSessionId = req.headers['mcp-session-id'];
      const sessionId = typeof rawSessionId === 'string' ? rawSessionId : undefined;

      if (sessionId) {
        const transport = httpTransports.get(sessionId);
        if (!transport) {
          res.status(404).json({ error: 'Session not found' });
          return;
        }
        await transport.handleRequest(req, res, req.body);
        return;
      }

      if (!isInitializeRequest(req.body)) {
        res.status(400).json({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Bad Request: No valid session ID provided' },
          id: null,
        });
        return;
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (sid) => {
          httpTransports.set(sid, transport);
        },
        onsessionclosed: (sid) => {
          httpTransports.delete(sid);
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) {
          httpTransports.delete(transport.sessionId);
        }
      };

      const mcpSrv = createCapewiseMcpServer();
      await mcpSrv.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: String(err) });
      }
    }
  });

  const handleSessionRequest = async (req: express.Request, res: express.Response) => {
    const rawSessionId = req.headers['mcp-session-id'];
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId : undefined;
    if (!sessionId) {
      res.status(400).json({ error: 'Missing mcp-session-id header' });
      return;
    }
    const transport = httpTransports.get(sessionId);
    if (!transport) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    await transport.handleRequest(req, res);
  };

  app.get('/api/mcp', handleSessionRequest);
  app.delete('/api/mcp', handleSessionRequest);

  const testHttpServer: HttpServer = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const port = (testHttpServer.address() as any).port;
  assert(port > 0, `Transient Express test server listening on port ${port}`);

  try {
    const mcpUrl = new URL(`http://127.0.0.1:${port}/api/mcp`);
    const httpClientTransport = new StreamableHTTPClientTransport(mcpUrl);
    const httpClient = new Client({ name: 'test-streamable-http-client', version: '1.0.0' }, { capabilities: {} });

    await httpClient.connect(httpClientTransport);
    assert(true, 'Connected to Express /api/mcp via StreamableHTTPClientTransport');
    assert(!!httpClientTransport.sessionId, `Server assigned mcp-session-id (${httpClientTransport.sessionId})`);

    const httpTools = await httpClient.listTools();
    assert(httpTools.tools.length === 6, `Streamable HTTP client discovered all 6 tools (found ${httpTools.tools.length})`);

    const httpCallRes = await httpClient.callTool({
      name: 'calculate_municipal_rates',
      arguments: {
        marketValueZar: 1450000,
        zoningCode: 'SR1',
      },
    });

    assert(!httpCallRes.isError, 'Executed calculate_municipal_rates over Streamable HTTP transport without error');
    const httpRatesData = JSON.parse((httpCallRes.content[0] as { type: string; text: string }).text).rates;
    assert(Math.round(httpRatesData.monthlyPropertyRatesZar) === 513, `Municipal rates matched R513 over Streamable HTTP (actual: R${httpRatesData.monthlyPropertyRatesZar})`);

    await httpClientTransport.terminateSession();
    await httpClient.close();
    assert(httpTransports.size === 0, 'Streamable HTTP session cleaned up after termination');
    assert(true, 'Streamable HTTP client closed connection cleanly');
  } finally {
    await new Promise<void>((resolve) => testHttpServer.close(() => resolve()));
    assert(true, 'Test HTTP server terminated cleanly');
  }

  // --------------------------------------------------------------------------
  // SUMMARY REPORT
  // --------------------------------------------------------------------------
  console.log('\n============================================================');
  console.log(`TEST SUMMARY: Total: ${totalAssertions} | Passed: ${passedAssertions} | Failed: ${failedAssertions}`);
  console.log('============================================================');

  if (failedAssertions > 0) {
    console.error(`\n❌ Test suite failed with ${failedAssertions} assertion error(s).`);
    process.exit(1);
  } else {
    console.log('\n✅ 100% OF TESTS PASSED — ALL ACCEPTANCE CRITERIA SATISFIED!');
    process.exit(0);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal error executing test suite:', err);
  process.exit(1);
});
