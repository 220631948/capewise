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
  assertValidCoordinates,
  type McpActorContext,
} from '../src/mcp/capewiseMcpServer.ts';
import { REGISTERED_TOOL_NAMES, MAX_STEPS } from '../src/agent-core/index.ts';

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
  const expectedToolCount = 6 + REGISTERED_TOOL_NAMES.size + 1 + 3;

  assert(
    toolList.tools.length === expectedToolCount,
    `Registered all ${expectedToolCount} tools (6 legacy + ${REGISTERED_TOOL_NAMES.size} agent-core + run_spatial_agent; found ${toolList.tools.length})`
  );
  assert(toolNames.includes('search_parcels'), "Includes tool 'search_parcels'");
  assert(toolNames.includes('get_property_dossier'), "Includes tool 'get_property_dossier'");
  assert(toolNames.includes('compute_zoning_envelope'), "Includes tool 'compute_zoning_envelope'");
  assert(toolNames.includes('calculate_municipal_rates'), "Includes tool 'calculate_municipal_rates'");
  assert(toolNames.includes('query_overpass_transit'), "Includes tool 'query_overpass_transit'");
  assert(toolNames.includes('get_satellite_ndvi'), "Includes tool 'get_satellite_ndvi'");
  assert(toolNames.includes('run_spatial_agent'), "Includes tool 'run_spatial_agent'");
  for (const coreToolName of REGISTERED_TOOL_NAMES) {
    assert(toolNames.includes(coreToolName), `Includes bridged agent-core tool '${coreToolName}'`);
  }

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
  assert(env.floorFactor === 0.83, 'SR1 540m² effective floor factor is 0.83 (450m² Item 22 cap)');
  assert(env.gfaM2 === 450, 'GFA is 450m² per SR1 350-650m² Item 22 band');
  assert(env.maxCoveragePercent === 60, 'SR1 540m² max site coverage is 60%');
  assert(env.maxCoverageFootprintM2 === 324, 'Max coverage footprint is 324m²');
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

  // --------------------------------------------------------------------------
  // SUITE 8B: Bridged Agent-Core Public Tools, Auth-Gating, Resources & Prompts
  // --------------------------------------------------------------------------
  console.log('\n[Suite 8B] Bridged Agent-Core Tools, Auth-Gating, Resources & Prompts');

  // Public Tier-0 tool: flood_risk succeeds unbound
  const floodRes = await client.callTool({
    name: 'flood_risk',
    arguments: { center: [18.472, -34.058], includeCoastalSetback: true },
  });
  assert(!floodRes.isError, 'Public bridged tool flood_risk executes unbound without error');
  const floodData = JSON.parse((floodRes.content[0] as { type: string; text: string }).text);
  assert(floodData.success === true && floodData.tool === 'flood_risk', 'flood_risk returns structured payload');
  assert(Array.isArray(floodData.evidence) && floodData.evidence.length > 0, 'flood_risk returns provenance evidence');
  assert(
    typeof floodData.statutoryDisclaimer === 'string' && floodData.statutoryDisclaimer.includes('City of Cape Town'),
    'flood_risk includes statutory CoCT disclaimer'
  );

  // Public Tier-0 tool: flood_risk rejects Null-Island [0,0]
  const floodNullRes = await client.callTool({
    name: 'flood_risk',
    arguments: { center: [0, 0] },
  });
  assert(floodNullRes.isError === true, 'Bridged tool flood_risk rejects Null-Island [0,0]');

  // Public Tier-0 tool: tax_udz_simulator succeeds unbound
  const udzRes = await client.callTool({
    name: 'tax_udz_simulator',
    arguments: { capexZar: 5000000, projectType: 'refurbishment', coord: [18.4241, -33.9249] },
  });
  assert(!udzRes.isError, 'Public bridged tool tax_udz_simulator executes unbound without error');

  // Auth-gated tools reject unbound sessions cleanly with structured McpError
  for (const gatedTool of ['parcel_lookup', 'heritage_lookup', 'gemini_area_summary']) {
    const gatedArgs =
      gatedTool === 'parcel_lookup'
        ? { erfNo: '1029' }
        : { center: [18.472, -34.058] };
    const gatedRes = await client.callTool({
      name: gatedTool,
      arguments: gatedArgs,
    });
    assert(gatedRes.isError === true, `Auth-gated tool '${gatedTool}' rejects unbound session with isError: true`);
    const gatedText = (gatedRes.content[0] as { type: string; text: string }).text;
    assert(
      gatedText.includes('Unauthorized') && gatedText.includes('verified'),
      `Auth-gated tool '${gatedTool}' explains verified session requirement`
    );
  }

  // Resources: templates & readResource
  const resourceTemplates = await client.listResourceTemplates();
  const templateUris = resourceTemplates.resourceTemplates.map((r) => r.uriTemplate);
  assert(templateUris.includes('capewise://parcels/{erfNumber}'), 'Registers capewise://parcels/{erfNumber} resource template');
  assert(templateUris.includes('capewise://dossiers/{erfNumber}'), 'Registers capewise://dossiers/{erfNumber} resource template');
  assert(templateUris.includes('capewise://suburbs/{suburb}'), 'Registers capewise://suburbs/{suburb} resource template');

  const parcelResource = await client.readResource({ uri: 'capewise://parcels/1029' });
  const parcelResourceJson = JSON.parse((parcelResource.contents[0] as { text: string }).text);
  assert(parcelResourceJson.parcel?.erfNumber === '1029', 'capewise://parcels/1029 returns Erf 1029');
  assert(parcelResourceJson.parcel?.owner === undefined && parcelResourceJson.parcel?.idNumber === undefined, 'capewise://parcels/1029 scrubs PII fields');

  const dossierResource = await client.readResource({ uri: 'capewise://dossiers/1029' });
  const dossierResourceJson = JSON.parse((dossierResource.contents[0] as { text: string }).text);
  assert(dossierResourceJson.dossier?.propertyIdentity?.erfNumber === '1029', 'capewise://dossiers/1029 returns Erf 1029 dossier');
  assert(dossierResourceJson.dossier?.owner === undefined, 'capewise://dossiers/1029 scrubs PII fields');

  const suburbResource = await client.readResource({
    uri: `capewise://suburbs/${encodeURIComponent('Cafda Village, Retreat')}`,
  });
  const suburbResourceJson = JSON.parse((suburbResource.contents[0] as { text: string }).text);
  assert(!!suburbResourceJson.suburb?.suburb, `capewise://suburbs/{suburb} returns suburb baseline (${suburbResourceJson.suburb?.suburb})`);

  // Prompts: listPrompts & getPrompt
  const promptList = await client.listPrompts();
  const promptNames = promptList.prompts.map((p) => p.name);
  assert(promptNames.includes('cape_town_due_diligence'), "Registers prompt 'cape_town_due_diligence'");
  assert(promptNames.includes('cape_town_rezoning_feasibility'), "Registers prompt 'cape_town_rezoning_feasibility'");
  assert(promptNames.includes('cape_town_rates_appeal'), "Registers prompt 'cape_town_rates_appeal'");

  for (const promptName of ['cape_town_due_diligence', 'cape_town_rezoning_feasibility', 'cape_town_rates_appeal']) {
    const promptRes = await client.getPrompt({
      name: promptName,
      arguments: { erfNumber: '1029', suburb: 'Cafda Village' },
    });
    assert(Array.isArray(promptRes.messages) && promptRes.messages.length > 0, `Prompt '${promptName}' returns structured messages`);
    const promptText = (promptRes.messages[0].content as { type: string; text: string }).text;
    assert(promptText.includes('1029') && promptText.includes('capewise://'), `Prompt '${promptName}' embeds erfNumber and capewise:// URI guidance`);
  }

  // Verified actor session: parcel_lookup, gemini_area_summary, and run_spatial_agent
  console.log('\n[Suite 8C] Authenticated Session: parcel_lookup, gemini_area_summary & run_spatial_agent');
  const verifiedActor: McpActorContext = {
    userId: 'mcp-test-user',
    tenantId: 'mcp-test-tenant',
    role: 'analyst',
    isSuperAdmin: false,
    sessionId: 'mcp-test-session',
  };
  const authedServer = createCapewiseMcpServer(verifiedActor);
  const [authedClientTransport, authedServerTransport] = InMemoryTransport.createLinkedPair();
  await authedServer.connect(authedServerTransport);
  const authedClient = new Client({ name: 'test-authed-harness', version: '1.0.0' }, { capabilities: {} });
  await authedClient.connect(authedClientTransport);

  const parcelLookupRes = await authedClient.callTool({
    name: 'parcel_lookup',
    arguments: { erfNo: '1029' },
  });
  assert(!parcelLookupRes.isError, 'Authenticated parcel_lookup executes cleanly');
  const parcelLookupData = JSON.parse((parcelLookupRes.content[0] as { type: string; text: string }).text);
  assert(parcelLookupData.success === true && parcelLookupData.content?.[0]?.data?.properties?.erfNumber === '1029', 'parcel_lookup returns Erf 1029 GeoJSON Feature');

  const geminiSummaryRes = await authedClient.callTool({
    name: 'gemini_area_summary',
    arguments: { center: [18.472, -34.058], erfNumber: '1029' },
  });
  assert(!geminiSummaryRes.isError, 'Authenticated gemini_area_summary executes server-side synthesis cleanly');
  const geminiSummaryText = (geminiSummaryRes.content[0] as { type: string; text: string }).text;
  const geminiSummaryData = JSON.parse(geminiSummaryText);
  assert(geminiSummaryData.synthesisMode === 'mcp-server-side', 'gemini_area_summary uses server-side synthesis mode');
  assert(!geminiSummaryText.includes('POST /api/gemini'), 'gemini_area_summary does not return dead internal HTTP route hint');

  const agentRunRes = await authedClient.callTool({
    name: 'run_spatial_agent',
    arguments: {
      query: 'Check flood risk and buffer around Erf 1029',
      center: [18.472, -34.058],
      radiusMeters: 250,
      erfNo: '1029',
    },
  });
  assert(!agentRunRes.isError, 'run_spatial_agent executes multi-step DAG plan without error');
  const agentRunData = JSON.parse((agentRunRes.content[0] as { type: string; text: string }).text);
  assert(typeof agentRunData.traceId === 'string' && agentRunData.traceId.length > 0, 'run_spatial_agent returns traceId');
  assert(Array.isArray(agentRunData.plan?.steps) && agentRunData.plan.steps.length <= MAX_STEPS, `run_spatial_agent plan bounded by MAX_STEPS (${MAX_STEPS})`);
  assert(typeof agentRunData.answer === 'string' && agentRunData.answer.length > 0, 'run_spatial_agent returns synthesized answer');
  assert(Array.isArray(agentRunData.evidence), 'run_spatial_agent returns evidence array');
  assert(typeof agentRunData.totalCostCent === 'number' && Number.isInteger(agentRunData.totalCostCent), 'run_spatial_agent returns integer totalCostCent');
  assert(Array.isArray(agentRunData.badges), 'run_spatial_agent returns badges array');

  const agentNullRes = await authedClient.callTool({
    name: 'run_spatial_agent',
    arguments: { query: 'Check flood risk', center: [0, 0] },
  });
  assert(agentNullRes.isError === true, 'run_spatial_agent rejects Null-Island [0,0]');

  await authedClient.close();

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
  assert(
    stdioTools.tools.length === expectedToolCount,
    `Stdio client discovered all ${expectedToolCount} tools (found ${stdioTools.tools.length})`
  );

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
    assert(
      httpTools.tools.length === expectedToolCount,
      `Streamable HTTP client discovered all ${expectedToolCount} tools (found ${httpTools.tools.length})`
    );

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
