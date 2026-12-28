/**
 * ============================================================
 * FILE: src/agent-core/tools/documentExtractVerify.ts
 * PURPOSE:
 *   Agent-core tool (`document_extract_verify`) for verifying extracted
 *   legal document fields (title deeds, Surveyor-General diagrams, CoCT
 *   zoning certificates) against live City of Cape Town cadastre truth.
 *   Produces a deterministic field-level discrepancy matrix (MATCH |
 *   MISMATCH | UNVERIFIED) with exact numeric extent delta and advisory
 *   disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] center (reject Null Island).
 *   - Resolve authoritative CoCT cadastre truth using injected deps.fetch
 *     (or provided cadastre baseline).
 *   - Cross-check erf number, registered extent (m²), zoning code, and
 *     servitude clauses deterministically.
 *   - Emit Tier-1/Tier-2 evidence items with explicit advisory disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Pure framework-free TypeScript tool registered in registry.ts under
 *   REGISTERED_TOOL_NAMES (`document_extract_verify`). Never imports
 *   Express or Firebase.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import type {
  CadastreTruthRecord,
  DueDiligenceDocumentType,
  ExtractedDocumentFields,
} from '../../types/dueDiligence';
import {
  DUE_DILIGENCE_ADVISORY_DISCLAIMER,
  crossCheckDocumentAgainstCadastre,
  resolveCadastreTruth,
} from '../../server/services/dueDiligence/cadastreCrossCheckService';

export interface DocumentExtractVerifyInput {
  fileName?: string;
  documentId?: string;
  documentType?: DueDiligenceDocumentType;
  center?: LngLat;
  erfNumber?: string;
  suburb?: string;
  parcelId?: string;
  registeredExtentSqm?: number | null;
  zoningCode?: string | null;
  servitudeClauses?: string[];
  restrictiveConditions?: string[];
  providedCadastre?: Partial<CadastreTruthRecord>;
}

function validateCenterIfPresent(center?: LngLat): void {
  if (!center) return;
  const [lon, lat] = center;
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    throw new Error('SpatialBoundaryFailure: document_extract_verify center out of EPSG:4326 range.');
  }
  if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
    throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
  }
}

export function createDocumentExtractVerifyTool(
  deps: AgentEngineDeps
): CapeWiseTool<DocumentExtractVerifyInput> {
  return {
    name: 'document_extract_verify',
    description:
      'Cross-check extracted legal document facts (title deed, Surveyor-General diagram, or zoning certificate) against City of Cape Town cadastre truth and produce an advisory discrepancy matrix.',
    inputSchema: {
      type: 'object',
      properties: {
        fileName: { type: 'string', description: 'Uploaded legal document filename' },
        documentId: { type: 'string', description: 'Optional document identifier' },
        documentType: {
          type: 'string',
          enum: ['title_deed', 'sg_diagram', 'zoning_certificate', 'unknown'],
          description: 'Legal document category',
        },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Optional [lng, lat] EPSG:4326 parcel coordinate',
        },
        erfNumber: { type: 'string', description: 'Extracted or target erf number' },
        suburb: { type: 'string', description: 'Extracted or target suburb' },
        parcelId: { type: 'string', description: 'Optional parcel identifier' },
        registeredExtentSqm: {
          type: 'number',
          description: 'Extracted registered extent in square meters',
        },
        zoningCode: { type: 'string', description: 'Extracted zoning code' },
        servitudeClauses: {
          type: 'array',
          items: { type: 'string' },
          description: 'Extracted servitude clauses (POPIA-redacted)',
        },
        restrictiveConditions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Extracted restrictive title conditions (POPIA-redacted)',
        },
      },
    },
    tier: 'evidence',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input: DocumentExtractVerifyInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      validateCenterIfPresent(input.center);
      const nowIso = deps.now().toISOString();

      const extracted: ExtractedDocumentFields = {
        documentType: input.documentType ?? 'unknown',
        erfNumber: input.erfNumber?.trim() || null,
        suburb: input.suburb?.trim() || null,
        registeredExtentSqm:
          typeof input.registeredExtentSqm === 'number' &&
          Number.isFinite(input.registeredExtentSqm) &&
          input.registeredExtentSqm > 0
            ? input.registeredExtentSqm
            : null,
        zoningCode: input.zoningCode?.trim() || null,
        servitudeClauses: Array.isArray(input.servitudeClauses) ? input.servitudeClauses : [],
        restrictiveConditions: Array.isArray(input.restrictiveConditions)
          ? input.restrictiveConditions
          : [],
        confidence: {
          documentType: input.documentType ? 'high' : 'unreadable',
          erfNumber: input.erfNumber ? 'high' : 'unreadable',
          suburb: input.suburb ? 'high' : 'unreadable',
          registeredExtentSqm:
            typeof input.registeredExtentSqm === 'number' && input.registeredExtentSqm > 0
              ? 'high'
              : 'unreadable',
          zoningCode: input.zoningCode ? 'high' : 'unreadable',
          servitudeClauses: Array.isArray(input.servitudeClauses) ? 'medium' : 'unreadable',
          restrictiveConditions: Array.isArray(input.restrictiveConditions)
            ? 'medium'
            : 'unreadable',
        },
        unverifiedReasons: {},
        piiRedacted: true,
        redactionSummary: {
          ownerNamesRedacted: 0,
          saIdNumbersRedacted: 0,
          bondAmountsRedacted: 0,
        },
      };

      const cadastreTruth = await resolveCadastreTruth(
        {
          erfNumber: extracted.erfNumber,
          suburb: extracted.suburb,
          parcelId: input.parcelId ?? null,
          center: input.center ?? null,
          providedCadastre: input.providedCadastre ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        }
      );

      const crossCheck = crossCheckDocumentAgainstCadastre(extracted, cadastreTruth);

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:document_extract_verify:${input.documentId || input.erfNumber || 'doc'}`,
        source: cadastreTruth.source === 'coct-live' ? 'cct-open-data' : 'document-cross-check',
        sourceUrl:
          cadastreTruth.source === 'coct-live'
            ? 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query'
            : '',
        toolName: 'document_extract_verify',
        capturedAt: nowIso,
        geometryType: input.center ? 'point' : 'none',
        confidence: crossCheck.summary.mismatchCount > 0 ? 'medium' : 'high',
        tier: cadastreTruth.source === 'coct-live' ? 1 : 2,
        assertions: [
          `Verified ${input.fileName || 'legal document'}: ${crossCheck.summary.matchCount} MATCH, ${crossCheck.summary.mismatchCount} MISMATCH, ${crossCheck.summary.unverifiedCount} UNVERIFIED.`,
          DUE_DILIGENCE_ADVISORY_DISCLAIMER,
        ],
      };

      return {
        content: [
          {
            type: 'json',
            data: {
              fileName: input.fileName || 'uploaded-document',
              documentType: extracted.documentType,
              extracted,
              cadastreTruth,
              discrepancyMatrix: crossCheck.discrepancyMatrix,
              summary: crossCheck.summary,
              advisoryDisclaimer: crossCheck.advisoryDisclaimer,
              verifiedAt: nowIso,
            },
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
