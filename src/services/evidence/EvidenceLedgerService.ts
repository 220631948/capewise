/**
 * ============================================================
 * FILE: src/services/evidence/EvidenceLedgerService.ts
 * PURPOSE:
 *   Unified cryptographic evidence ledger service bridging agent-core runs,
 *   approved QField field survey inspections, PostgreSQL `evidence` table
 *   persistence (via Drizzle ORM), and Firestore `/report_seals` storage
 *   (via ReportSealStore).
 *
 * RESPONSIBILITIES:
 *   - Canonicalize and SHA-256 digest OSINT agent runs and field inspections.
 *   - Enforce strict tenant isolation (`tenantId` required on every write/query).
 *   - Persist tenant-scoped rows to Postgres `evidence` when SQL is active.
 *   - Save canonical immutable seal records to `ReportSealStore` when available.
 *   - Provide bounded tenant-scoped evidence listing for audit verification.
 *
 * ARCHITECTURE ROLE:
 *   Server-side provenance ledger outside `src/agent-core/` so agent-core
 *   remains portable and free of Drizzle / Express / Firebase imports.
 *   Consumed by `POST /api/agent/run`, `POST /api/agent/stream`, and
 *   `updateFieldInspectionQa` in `src/db/surveyOperations.ts`.
 *
 * KEY ELEMENTS:
 *   - EvidenceLedgerService
 *   - sealAndPersistAgentRun()
 *   - sealAndPersistFieldInspection()
 *   - listEvidenceByTenant()
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - drizzle-orm (eq, and, desc)
 *   - ../../db/index.ts (db)
 *   - ../../db/schema.ts (evidence)
 *   - ../../agent-core/index.ts (computeEvidenceItemDigest, computeEvidenceBlockDigest, types)
 *   - ../reports/ReportSealEngine.ts (canonicalizeObject, deriveShortCode)
 *   - ../reports/ReportSealStore.ts (ReportSealStore)
 *   - ../reports/types.ts (ReportSealRecord)
 *   - ../../types/evidence.ts (VerifiedEvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     Completed AgentRunResult or approved VerifiedEvidenceItem + verified tenantId
 *   Output:
 *     Deterministic 64-char SHA-256 seal summary + Postgres `evidence` row +
 *     `/report_seals/{sha256}` record.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unified evidence ledger implementation replacing
 *     deleted legacy EvidenceEngine / EvidenceFindingService modules.
 *
 * AI AGENT NOTES:
 *   - Never insert or query Postgres `evidence` without a non-empty `tenantId`.
 *   - Never emit `{ key: undefined }` object properties in Firestore payloads.
 *   - All coordinates remain EPSG:4326 [lng, lat].
 * ============================================================
 */

import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db as defaultSqlDb } from '../../db/index.ts';
import * as sqlSchema from '../../db/schema.ts';
import {
  computeEvidenceBlockDigest,
  computeEvidenceItemDigest,
  type AgentRunResult,
  type AgentRunSealSummary,
  type EvidenceItem,
  type LngLat,
} from '../../agent-core/index.ts';
import { canonicalizeObject, deriveShortCode } from '../reports/ReportSealEngine.ts';
import type { ReportSealStore } from '../reports/ReportSealStore.ts';
import type { ReportSealRecord } from '../reports/types.ts';
import type { VerifiedEvidenceItem } from '../../types/evidence.ts';

export interface EvidenceSqlInsertRow {
  propertyId: number | null;
  query: string;
  inputsJson: Record<string, unknown>;
  outputsJson: Record<string, unknown>;
  origin: string;
  resultType: string;
  provenance: string;
  version: string;
  tenantId: string;
}

export interface EvidenceSqlExecutor {
  insert: (table: typeof sqlSchema.evidence) => {
    values: (row: EvidenceSqlInsertRow) => Promise<unknown>;
  };
  select?: () => {
    from: (table: typeof sqlSchema.evidence) => {
      where: (condition: unknown) => {
        orderBy: (order: unknown) => {
          limit: (n: number) => Promise<unknown[]>;
        };
      };
    };
  };
}

export interface EvidenceLedgerServiceDeps {
  sqlDb?: EvidenceSqlExecutor;
  isSqlActive?: () => boolean;
  sealStore?: Pick<ReportSealStore, 'saveSeal'> | null;
  now?: () => Date;
}

export interface SealAgentRunInput {
  tenantId: string;
  userId: string;
  query: string;
  run: AgentRunResult;
  center?: LngLat;
  erfNo?: string;
  suburb?: string;
  propertyId?: number | null;
}

export interface SealFieldInspectionInput {
  tenantId: string;
  reviewerUid: string;
  inspectionId: string;
  evidenceItem: VerifiedEvidenceItem;
  propertyId?: number | null;
}

export interface FieldInspectionSealSummary {
  id: string;
  shortCode: string;
  sha256: string;
  evidenceId: string;
  sealedAt: string;
  persistedToPostgres: boolean;
  persistedToSealStore: boolean;
}

const DEFAULT_LEDGER_VERSION = '1.0.0';
const MAX_QUERY_LIMIT = 200;
const DEFAULT_QUERY_LIMIT = 50;

function assertValidTenantId(tenantId: string): string {
  const trimmed = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!trimmed) {
    throw new Error('EvidenceLedgerService requires a non-empty verified tenantId');
  }
  return trimmed;
}

function normalizeCoordinates(coords?: LngLat): [number, number] {
  if (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1])
  ) {
    return [coords[0], coords[1]];
  }
  // Cape Town CBD reference fallback when a query has no explicit point geometry
  return [18.4241, -33.9249];
}

function sha256Hex(canonicalJson: string): string {
  return crypto.createHash('sha256').update(canonicalJson).digest('hex').toLowerCase();
}

export class EvidenceLedgerService {
  private readonly sqlDb: EvidenceSqlExecutor;
  private readonly isSqlActiveFn: () => boolean;
  private readonly sealStore: Pick<ReportSealStore, 'saveSeal'> | null;
  private readonly nowFn: () => Date;

  constructor(deps: EvidenceLedgerServiceDeps = {}) {
    this.sqlDb = deps.sqlDb ?? (defaultSqlDb as unknown as EvidenceSqlExecutor);
    this.isSqlActiveFn = deps.isSqlActive ?? (() => Boolean(process.env.SQL_HOST));
    this.sealStore = deps.sealStore ?? null;
    this.nowFn = deps.now ?? (() => new Date());
  }

  /**
   * Computes deterministic SHA-256 digests for all evidence items and the
   * overall agent run, persists a tenant-scoped row to Postgres `evidence`,
   * and writes an immutable canonical seal to `ReportSealStore`.
   */
  async sealAndPersistAgentRun(input: SealAgentRunInput): Promise<AgentRunSealSummary> {
    const tenantId = assertValidTenantId(input.tenantId);
    const sealedAt = input.run.seal?.sealedAt ?? this.nowFn().toISOString();

    const digestedEvidence: EvidenceItem[] = (input.run.evidence ?? []).map((item) => ({
      ...item,
      sha256: item.sha256 ?? computeEvidenceItemDigest(item),
    }));
    // Mutate run.evidence in place so callers receive digested items
    input.run.evidence = digestedEvidence;

    const blockDigest =
      input.run.seal?.blockDigest ?? computeEvidenceBlockDigest(digestedEvidence);

    const canonicalPayload: Record<string, unknown> = {
      type: 'agent_run',
      tenantId,
      userId: input.userId,
      traceId: input.run.traceId,
      query: input.query,
      intent: input.run.plan?.intent ?? 'unknown',
      blockDigest,
      itemCount: digestedEvidence.length,
      answerDigest: sha256Hex(input.run.answer ?? ''),
      sealedAt,
      ...(input.erfNo ? { erfNo: input.erfNo } : {}),
      ...(input.suburb ? { suburb: input.suburb } : {}),
    };

    const canonicalJson = canonicalizeObject(canonicalPayload);
    const sealId = sha256Hex(canonicalJson);
    const shortCode = deriveShortCode(sealId);

    let persistedToPostgres = false;
    if (this.isSqlActiveFn()) {
      try {
        const inputsJson: Record<string, unknown> = {
          traceId: input.run.traceId,
          userId: input.userId,
          intent: input.run.plan?.intent ?? 'unknown',
          ...(input.erfNo ? { erfNo: input.erfNo } : {}),
          ...(input.suburb ? { suburb: input.suburb } : {}),
          ...(input.center ? { center: input.center } : {}),
        };
        const outputsJson: Record<string, unknown> = {
          sealId,
          shortCode,
          blockDigest,
          itemCount: digestedEvidence.length,
          converged: input.run.converged,
          totalCostCent: input.run.totalCostCent,
          badges: input.run.badges,
          evidence: digestedEvidence,
          sealedAt,
        };
        await this.sqlDb.insert(sqlSchema.evidence).values({
          propertyId: input.propertyId ?? null,
          query: input.query.slice(0, 2000),
          inputsJson,
          outputsJson,
          origin: 'agent_run',
          resultType: input.run.plan?.intent ?? 'osint_agent_run',
          provenance: 'custom',
          version: DEFAULT_LEDGER_VERSION,
          tenantId,
        });
        persistedToPostgres = true;
      } catch (err) {
        console.warn(
          '[EVIDENCE-LEDGER] Failed to persist agent run evidence to Postgres:',
          err instanceof Error ? err.message : err
        );
      }
    }

    let persistedToSealStore = false;
    if (this.sealStore) {
      try {
        const record: ReportSealRecord = {
          id: sealId,
          shortCode,
          parcelId: input.erfNo || `agent:${input.run.traceId}`,
          erfNumber: input.erfNo || 'UNSPECIFIED',
          allotmentArea: input.suburb || 'Cape Town',
          valuationZar: 0,
          monthlyRatesZar: 0,
          zoningCode: 'OSINT_AGENT_RUN',
          coordinates: normalizeCoordinates(input.center),
          tenantId,
          ...(input.userId ? { generatedByUserId: input.userId } : {}),
          generatedAt: sealedAt,
          expiresAt: null,
          reportType: 'agent_run',
          canonicalJson,
        };
        await this.sealStore.saveSeal(record);
        persistedToSealStore = true;
      } catch (err) {
        console.warn(
          '[EVIDENCE-LEDGER] Failed to persist agent run seal to ReportSealStore:',
          err instanceof Error ? err.message : err
        );
      }
    }

    const summary: AgentRunSealSummary = {
      id: sealId,
      shortCode,
      blockDigest,
      itemCount: digestedEvidence.length,
      sealedAt,
      persistedToPostgres,
      persistedToSealStore,
    };
    input.run.seal = summary;
    return summary;
  }

  /**
   * Computes a deterministic SHA-256 seal for an approved QField
   * VerifiedEvidenceItem, persists a tenant-scoped row to Postgres `evidence`,
   * and writes an immutable seal record to `ReportSealStore`.
   */
  async sealAndPersistFieldInspection(
    input: SealFieldInspectionInput
  ): Promise<FieldInspectionSealSummary> {
    const tenantId = assertValidTenantId(input.tenantId);
    const sealedAt = input.evidenceItem.verifiedAt ?? this.nowFn().toISOString();

    const canonicalPayload: Record<string, unknown> = {
      type: 'field_inspection',
      tenantId,
      inspectionId: input.inspectionId,
      reviewerUid: input.reviewerUid,
      evidenceItem: input.evidenceItem,
      sealedAt,
    };

    const canonicalJson = canonicalizeObject(canonicalPayload);
    const sealId = sha256Hex(canonicalJson);
    const shortCode = deriveShortCode(sealId);

    let persistedToPostgres = false;
    if (this.isSqlActiveFn()) {
      try {
        const inputsJson: Record<string, unknown> = {
          inspectionId: input.inspectionId,
          projectId: input.evidenceItem.projectId,
          propertyId: input.evidenceItem.propertyId,
          reviewerUid: input.reviewerUid,
          provenance: input.evidenceItem.provenance,
          ...(input.evidenceItem.coordinates
            ? { coordinates: input.evidenceItem.coordinates }
            : {}),
        };
        const outputsJson: Record<string, unknown> = {
          evidenceId: input.evidenceItem.id,
          sealId,
          shortCode,
          sha256: sealId,
          verified: input.evidenceItem.verified,
          verifiedAt: sealedAt,
          title: input.evidenceItem.title,
          description: input.evidenceItem.description,
          ...(input.evidenceItem.rawPayload
            ? { rawPayload: input.evidenceItem.rawPayload }
            : {}),
        };
        await this.sqlDb.insert(sqlSchema.evidence).values({
          propertyId: input.propertyId ?? null,
          query: input.evidenceItem.title,
          inputsJson,
          outputsJson,
          origin: 'field_inspection',
          resultType: input.evidenceItem.type,
          provenance: 'postgres',
          version: DEFAULT_LEDGER_VERSION,
          tenantId,
        });
        persistedToPostgres = true;
      } catch (err) {
        console.warn(
          '[EVIDENCE-LEDGER] Failed to persist field inspection evidence to Postgres:',
          err instanceof Error ? err.message : err
        );
      }
    }

    let persistedToSealStore = false;
    if (this.sealStore) {
      try {
        const record: ReportSealRecord = {
          id: sealId,
          shortCode,
          parcelId: input.evidenceItem.propertyId,
          erfNumber: input.evidenceItem.propertyId,
          allotmentArea: 'Cape Town',
          valuationZar: 0,
          monthlyRatesZar: 0,
          zoningCode: 'FIELD_INSPECTION',
          coordinates: normalizeCoordinates(input.evidenceItem.coordinates),
          tenantId,
          ...(input.reviewerUid ? { generatedByUserId: input.reviewerUid } : {}),
          generatedAt: sealedAt,
          expiresAt: null,
          reportType: 'field_inspection',
          canonicalJson,
        };
        await this.sealStore.saveSeal(record);
        persistedToSealStore = true;
      } catch (err) {
        console.warn(
          '[EVIDENCE-LEDGER] Failed to persist field inspection seal to ReportSealStore:',
          err instanceof Error ? err.message : err
        );
      }
    }

    return {
      id: sealId,
      shortCode,
      sha256: sealId,
      evidenceId: input.evidenceItem.id,
      sealedAt,
      persistedToPostgres,
      persistedToSealStore,
    };
  }

  /**
   * Lists tenant-scoped evidence rows from Postgres with a bounded LIMIT.
   */
  async listEvidenceByTenant(
    tenantId: string,
    options: { limit?: number; resultType?: string } = {}
  ): Promise<unknown[]> {
    const verifiedTenantId = assertValidTenantId(tenantId);
    if (!this.isSqlActiveFn() || !this.sqlDb.select) {
      return [];
    }
    const boundedLimit = Math.min(
      Math.max(Math.floor(options.limit ?? DEFAULT_QUERY_LIMIT), 1),
      MAX_QUERY_LIMIT
    );
    const condition = options.resultType
      ? and(
          eq(sqlSchema.evidence.tenantId, verifiedTenantId),
          eq(sqlSchema.evidence.resultType, options.resultType)
        )
      : eq(sqlSchema.evidence.tenantId, verifiedTenantId);

    return this.sqlDb
      .select()
      .from(sqlSchema.evidence)
      .where(condition)
      .orderBy(desc(sqlSchema.evidence.createdAt))
      .limit(boundedLimit);
  }
}
