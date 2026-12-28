/**
 * ============================================================
 * FILE: src/services/reports/AgentRunSealingAdapter.ts
 * PURPOSE:
 *   Server-side sealing adapter that bridges standalone agent-core runs
 *   to the Firestore ReportSealStore without importing Firebase or
 *   ReportSealStore inside src/agent-core/.
 *
 * RESPONSIBILITIES:
 *   - Ensure every completed AgentRunResult has a deterministic SHA-256
 *     evidenceDigest and immutable ReportSealRecord (reportType: 'agent_osint_run').
 *   - Persist the seal record into ReportSealStore when a store is supplied.
 *   - Attach AgentRunSealMetadata onto run.seal for API and SSE responses.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by POST /api/agent/run (server.ts) and POST /api/agent/stream
 *   (src/server/routes/agentStreamRoutes.ts). Keeps src/agent-core/ pure.
 *
 * KEY ELEMENTS:
 *   - AgentRunSealInputMeta
 *   - AgentRunSealOutcome
 *   - sealAgentRun(run, meta, sealStore?)
 *
 * DEPENDENCIES:
 *   - ../../agent-core/index.ts (computeEvidenceBundleDigest, AgentRunResult, AgentRunSealMetadata)
 *   - ./ReportSealEngine.ts (createAgentRunSealRecord)
 *   - ./ReportSealStore.ts (ReportSealStore)
 *   - ./types.ts (AgentOsintRunSealPayload, ReportSealRecord)
 *
 * DATA FLOW:
 *   Input: Completed AgentRunResult + request/identity metadata + optional ReportSealStore
 *   Output: Mutates run.seal & run.evidenceDigest and persists ReportSealRecord to /report_seals
 *
 * AI AGENT NOTES:
 *   - Never introduce Postgres writes here; ReportSealStore (Firestore /report_seals)
 *     is the sole persistence target for agent run seals.
 *   - Coordinates are EPSG:4326 [lng, lat] and never [0, 0].
 * ============================================================
 */

import {
  computeEvidenceBundleDigest,
  type AgentRunResult,
  type AgentRunSealMetadata,
} from '../../agent-core/index.ts';
import { createAgentRunSealRecord } from './ReportSealEngine.ts';
import type { ReportSealStore } from './ReportSealStore.ts';
import type { AgentOsintRunSealPayload, ReportSealRecord } from './types.ts';

export interface AgentRunSealInputMeta {
  query: string;
  tenantId: string;
  userId: string;
  center?: [number, number];
  erfNo?: string;
  suburb?: string;
  sealedAt?: string;
}

export interface AgentRunSealOutcome {
  seal: AgentRunSealMetadata;
  record: ReportSealRecord;
  persisted: boolean;
}

export async function sealAgentRun(
  run: AgentRunResult,
  meta: AgentRunSealInputMeta,
  sealStore?: ReportSealStore
): Promise<AgentRunSealOutcome> {
  const sealedAt = meta.sealedAt ?? new Date().toISOString();
  const evidence = Array.isArray(run.evidence) ? run.evidence : [];
  const evidenceDigest = run.evidenceDigest || computeEvidenceBundleDigest(evidence);

  const payload: AgentOsintRunSealPayload = {
    traceId: run.traceId,
    query: meta.query,
    intent: run.plan?.intent ?? 'unknown',
    tenantId: meta.tenantId,
    userId: meta.userId,
    generatedAt: sealedAt,
    evidenceDigest,
    evidenceCount: evidence.length,
    evidenceIds: evidence.map((item) => item.id),
    ...(meta.center ? { coordinates: meta.center } : {}),
    ...(meta.erfNo ? { erfNumber: meta.erfNo } : {}),
    ...(meta.suburb ? { suburb: meta.suburb } : {}),
    converged: Boolean(run.converged),
    badges: Array.isArray(run.badges) ? [...run.badges] : [],
  };

  const record = createAgentRunSealRecord(payload);

  let persisted = false;
  if (sealStore) {
    try {
      await sealStore.saveSeal(record);
      persisted = true;
    } catch (err) {
      console.warn('[AGENT-SEAL] Failed to persist agent run seal to ReportSealStore:', err);
    }
  }

  const seal: AgentRunSealMetadata = {
    sealId: record.id,
    shortCode: record.shortCode,
    reportType: 'agent_osint_run',
    sealedAt: record.generatedAt,
    evidenceDigest,
    evidenceCount: evidence.length,
  };

  run.evidenceDigest = evidenceDigest;
  run.seal = seal;

  return { seal, record, persisted };
}
