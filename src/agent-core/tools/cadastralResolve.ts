/**
 * ============================================================
 * FILE: src/agent-core/tools/cadastralResolve.ts
 * PURPOSE:
 *   First-class Cape Town cadastral entity resolution tool for the
 *   agent-core runtime. Resolves Erf + Suburb, SG21/SG26 parcel keys,
 *   Sectional Title schemes/units, and Cape Farm portions into validated
 *   EPSG:4326 [lng, lat] centroids, parcel polygons, and Tier-1
 *   cct-open-data evidence.
 *
 * RESPONSIBILITIES:
 *   - Parse and resolve cadastral identifiers using CadastralEntityResolver
 *     with injected deps.fetch and optional deps.getSuburbNames.
 *   - Return canonical JSON shape:
 *     { center, erfNo, suburb, sg26Code, geometry, candidates, disambiguationRequired }.
 *   - Emit structured suburb disambiguation candidates without silently
 *     selecting the first parcel when an erf matches multiple suburbs.
 *   - Emit Tier-1 EvidenceItem with source 'cct-open-data' and zero owner PII.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'cadastral_resolve' in src/agent-core/tools/registry.ts.
 *   Scheduled as step 1 by deterministicPlanner.ts (and preferred over
 *   osm_geocoder by llmPlanner.ts) when a spatial query references a Cape
 *   Town cadastral entity without pre-supplied map coordinates.
 *
 * KEY ELEMENTS:
 *   - CadastralResolveInput
 *   - createCadastralResolveTool(deps): CapeWiseTool<CadastralResolveInput>
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *   - ../../services/cadastralEntityResolver (CadastralEntityResolver, COCT_PROPERTY_FEATURE_SERVER)
 *
 * DATA FLOW:
 *   Input: { query?, erfNo?, suburb?, sg26Code?, sg21Code?, schemeName?, unitNumber?, farmNumber?, farmPortion? }
 *   Output: ToolResult with canonical JSON payload, human-readable text, and Tier-1 EvidenceItem.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial cadastral_resolve agent tool implementation.
 *
 * AI AGENT NOTES:
 *   - Never import Express, Firebase, or global fetch here; always use deps.fetch.
 *   - Keep EvidenceItem assertions free of owner PII (POPIA).
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  COCT_PROPERTY_FEATURE_SERVER,
  CadastralEntityResolver,
  type CadastralCandidate,
  type CadastralStructuredInput,
} from '../../services/cadastralEntityResolver';

export type CadastralResolveInput = CadastralStructuredInput;

function formatCandidateList(candidates: CadastralCandidate[]): string {
  return candidates
    .slice(0, 10)
    .map((c, idx) => {
      const parts = [
        `${idx + 1}. Erf ${c.erfNo ?? 'unknown'}`,
        c.suburb ? `in ${c.suburb}` : null,
        c.address ? `(${c.address})` : null,
        c.sg26Code ? `[SG26: ${c.sg26Code}]` : null,
      ].filter(Boolean);
      return parts.join(' ');
    })
    .join('\n');
}

export function createCadastralResolveTool(
  deps: AgentEngineDeps
): CapeWiseTool<CadastralResolveInput> {
  const resolver = new CadastralEntityResolver({
    fetch: deps.fetch,
    getSuburbNames: deps.getSuburbNames,
    endpoint: COCT_PROPERTY_FEATURE_SERVER,
  });

  return {
    name: 'cadastral_resolve',
    description:
      'Resolve a Cape Town cadastral identifier (Erf + Suburb, SG21/SG26 key, Sectional Title scheme, or Cape Farm portion) to validated EPSG:4326 [lng, lat] coordinates and parcel metadata from the CoCT Property FeatureServer.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Natural-language cadastral reference (e.g. "Erf 1234 in Sea Point", "C0160007000012340000000000", "Portion 4 of Cape Farm 712", "Unit 4, SS Sunset Boulevard")',
        },
        erfNo: { type: 'string', description: 'Optional erf number (e.g. "1234" or "20488-RE")' },
        suburb: { type: 'string', description: 'Optional Cape Town suburb name' },
        sg26Code: { type: 'string', description: 'Optional 26-character SG26 parcel key' },
        sg21Code: { type: 'string', description: 'Optional 21-character SG21 parcel key' },
        schemeName: { type: 'string', description: 'Optional sectional title scheme name' },
        unitNumber: { type: 'string', description: 'Optional sectional title unit/section number' },
        farmNumber: { type: 'string', description: 'Optional Cape Farm number' },
        farmPortion: { type: 'string', description: 'Optional farm portion number or "RE"' },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const resolution = await resolver.resolve(input);

      const payload = {
        center: resolution.center,
        erfNo: resolution.erfNo,
        suburb: resolution.suburb,
        sg26Code: resolution.sg26Code,
        geometry: resolution.geometry,
        candidates: resolution.candidates,
        disambiguationRequired: resolution.disambiguationRequired,
        entityType: resolution.entityType,
      };

      if (!resolution.found) {
        const label =
          input.query ??
          input.sg26Code ??
          input.sg21Code ??
          (input.erfNo ? `Erf ${input.erfNo}` : 'cadastral query');
        return {
          content: [
            {
              type: 'text',
              text: `No matching Cape Town cadastral parcel found for "${label}". Please verify the erf number, suburb, SG key, scheme name, or farm portion.`,
            },
            { type: 'json', data: payload },
          ],
          evidence: [],
        };
      }

      if (resolution.disambiguationRequired) {
        const distinctSuburbs = [
          ...new Set(
            resolution.candidates
              .map((c) => c.suburb)
              .filter((s): s is string => Boolean(s))
          ),
        ];
        const summary =
          `Multiple Cape Town parcels matched (${resolution.candidates.length} candidates across ${distinctSuburbs.length} suburbs). ` +
          `Please specify the suburb or SG26 code before running downstream spatial checks:\n` +
          formatCandidateList(resolution.candidates);

        const evidence: EvidenceItem = {
          id: `${ctx.traceId}:cadastral_resolve`,
          source: 'cct-open-data',
          sourceUrl: resolution.sourceUrl,
          toolName: 'cadastral_resolve',
          capturedAt: deps.now().toISOString(),
          geometryType: 'point',
          confidence: 'medium',
          tier: 1,
          assertions: [
            `Matched ${resolution.candidates.length} disambiguation candidates across suburbs: ${distinctSuburbs.join(', ')}`,
          ],
        };

        return {
          content: [
            { type: 'text', text: summary },
            { type: 'json', data: payload },
          ],
          evidence: [evidence],
        };
      }

      const [lng, lat] = resolution.center!;
      const geometryType: EvidenceItem['geometryType'] =
        resolution.geometry?.type === 'MultiPolygon'
          ? 'multipolygon'
          : resolution.geometry?.type === 'Polygon'
            ? 'polygon'
            : 'point';

      const parcelDesc = [
        resolution.erfNo ? `Erf ${resolution.erfNo}` : null,
        resolution.suburb ? `in ${resolution.suburb}` : null,
        resolution.sg26Code ? `(SG26: ${resolution.sg26Code})` : null,
      ]
        .filter(Boolean)
        .join(' ');

      const summary = `Resolved ${parcelDesc || 'Cape Town parcel'} to [${lng.toFixed(6)}, ${lat.toFixed(6)}] (EPSG:4326).`;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:cadastral_resolve`,
        source: 'cct-open-data',
        sourceUrl: resolution.sourceUrl,
        toolName: 'cadastral_resolve',
        capturedAt: deps.now().toISOString(),
        geometryType,
        confidence: 'high',
        tier: 1,
        assertions: [summary],
      };

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: payload },
        ],
        evidence: [evidence],
      };
    },
  };
}
