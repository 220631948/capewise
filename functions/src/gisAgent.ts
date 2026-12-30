/**
 * ============================================================
 * FILE: functions/src/gisAgent.ts
 * PURPOSE:
 *   HTTP-triggered Firebase Cloud Function ("GIS Agent") that
 *   authenticates the caller via Firebase ID token, creates a
 *   pending report document in `gis_reports` bound to the verified
 *   token's uid and tenantId, and asynchronously invokes Gemini to
 *   produce spatial recommendations.
 *
 * RESPONSIBILITIES:
 *   - Expose a POST-only HTTPS endpoint (`firebase-functions/v2/https` `onRequest`)
 *   - Enforce Authorization: Bearer <idToken> via verifyIdToken(token, true)
 *   - Enforce bounded request body size and field string limits
 *   - Ignore any client-supplied userId/tenantId and bind from decoded token
 *   - Create `gis_reports/{id}` docs with `pending` status and return
 *     the report id to the caller before async AI generation
 *   - Update the report doc to `complete` or `error` when finished
 *
 * ARCHITECTURE ROLE:
 *   One of the functions re-exported from `functions/src/index.ts`
 *   (the Cloud Functions package entry point).
 *
 * KEY ELEMENTS:
 *   - gisAgent — exported HTTPS onRequest function
 *   - handleGisAgentRequest — testable handler with injectable auth/db/AI deps
 *   - `gis_reports` Firestore collection (pending -> processing -> complete|error)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (`onRequest`)
 *   - firebase-admin/firestore (`FieldValue.serverTimestamp`)
 *   - ./admin (`getAdminAuth`, `getAdminDb`)
 *   - @google/genai (`GoogleGenAI`, `ai.models.generateContent`)
 *   - env: GEMINI_API_KEY
 *
 * DATA FLOW:
 *   Input:
 *     Headers: Authorization: Bearer <Firebase ID token>
 *     POST body: { query: string (1..2000), phase?: string|number }
 *   Output:
 *     401 on missing/invalid/revoked token; 400/413 on invalid/oversized payload;
 *     200 { reportId } followed by async Firestore update on `gis_reports/{reportId}`.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Consolidated Gemini execution, structured map-action schema,
 *     `<untrusted_user_data>` framing, `AbortSignal` timeouts, ACL document
 *     building, and sanitized error handling into `src/agent-core/gis/gisAgentService.ts`.
 *   - 2026-12-11 (Security hardening): Enforced Bearer ID token verification
 *     with revocation check (`verifyIdToken(token, true)`), bound `userId`,
 *     `ownerUid`, and `tenantId` exclusively from verified token claims, and
 *     bounded request payload size and string lengths.
 *   - The heavy Gemini call is intentionally not awaited so the HTTP
 *     response returns instantly; failures surface only via the doc.
 *   - 2026-12-21: Migrated from root `firebase-functions` and `firebase-admin`
 *     namespaces to `firebase-functions/v2/https` (`onRequest`), `firebase-admin/firestore`,
 *     and `./admin`.
 *
 * AI AGENT NOTES:
 *   - Requires GEMINI_API_KEY at runtime; marks the report `error` with a
 *     sanitized message when it is missing or fails.
 *   - Never trust `req.body.userId` or `req.body.tenantId`.
 * ============================================================
 */
import { onRequest } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from './admin';
import {
  GIS_AGENT_MAX_PHASE_LENGTH,
  GIS_AGENT_MAX_QUERY_LENGTH,
  normalizeTenantId,
  startGisAgentJob,
  type GisAgentGenerateContentRequest,
  type GisReportDocRef,
} from '../../src/agent-core/gis/gisAgentService';

const MAX_BODY_BYTES = 16 * 1024;

export interface GisAgentRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  rawBody?: Buffer | string;
  body?: unknown;
}

export interface GisAgentResponse {
  status: (code: number) => GisAgentResponse;
  send: (body: unknown) => unknown;
  json: (body: unknown) => unknown;
}

export type GisAgentReportDoc = GisReportDocRef;

export interface GisAgentDeps {
  verifyIdToken: (token: string, checkRevoked: boolean) => Promise<{
    uid: string;
    tenantId?: unknown;
  }>;
  createReportDoc: () => GisAgentReportDoc;
  serverTimestamp: () => unknown;
  generateContent?: (
    params: GisAgentGenerateContentRequest
  ) => Promise<{ text?: string } | string | undefined>;
  timeoutMs?: number;
}

function getDefaultDeps(): GisAgentDeps {
  const db = getAdminDb();
  const auth = getAdminAuth();
  return {
    verifyIdToken: (token, checkRevoked) => auth.verifyIdToken(token, checkRevoked),
    createReportDoc: () => db.collection('gis_reports').doc(),
    serverTimestamp: () => FieldValue.serverTimestamp(),
  };
}

function extractBearerToken(headers?: Record<string, string | string[] | undefined>): string | null {
  if (!headers) return null;
  const raw = headers.authorization ?? headers.Authorization;
  const headerValue = Array.isArray(raw) ? raw[0] : raw;
  if (typeof headerValue !== 'string') return null;
  const match = headerValue.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : null;
}

export async function handleGisAgentRequest(
  req: GisAgentRequest,
  res: GisAgentResponse,
  deps: GisAgentDeps = getDefaultDeps()
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  const token = extractBearerToken(req.headers);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  let decoded: { uid: string; tenantId?: unknown };
  try {
    decoded = await deps.verifyIdToken(token, true);
  } catch {
    res.status(401).json({ error: 'Invalid or revoked authentication token' });
    return;
  }

  if (!decoded || typeof decoded.uid !== 'string' || decoded.uid.trim().length === 0) {
    res.status(401).json({ error: 'Invalid authentication token subject' });
    return;
  }

  const rawContentLength = req.headers?.['content-length'];
  const contentLengthHeader = Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength;
  if (contentLengthHeader !== undefined) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      res.status(413).json({ error: `Request body exceeds ${MAX_BODY_BYTES} byte limit` });
      return;
    }
  }

  if (req.rawBody !== undefined) {
    const byteLength = Buffer.isBuffer(req.rawBody)
      ? req.rawBody.byteLength
      : Buffer.byteLength(String(req.rawBody), 'utf8');
    if (byteLength > MAX_BODY_BYTES) {
      res.status(413).json({ error: `Request body exceeds ${MAX_BODY_BYTES} byte limit` });
      return;
    }
  }

  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object' });
    return;
  }

  let serializedSize: number;
  try {
    serializedSize = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
  } catch {
    res.status(400).json({ error: 'Invalid request body' });
    return;
  }
  if (serializedSize > MAX_BODY_BYTES) {
    res.status(413).json({ error: `Request body exceeds ${MAX_BODY_BYTES} byte limit` });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const { query, phase } = body;

  if (typeof query !== 'string' || query.trim().length === 0) {
    res.status(400).json({ error: 'Query must be a non-empty string' });
    return;
  }
  if (query.length > GIS_AGENT_MAX_QUERY_LENGTH) {
    res.status(400).json({ error: `Query must be at most ${GIS_AGENT_MAX_QUERY_LENGTH} characters` });
    return;
  }

  if (phase !== undefined && phase !== null) {
    if (typeof phase === 'string') {
      if (phase.length > GIS_AGENT_MAX_PHASE_LENGTH) {
        res.status(400).json({ error: `Phase must be at most ${GIS_AGENT_MAX_PHASE_LENGTH} characters` });
        return;
      }
    } else if (!(typeof phase === 'number' && Number.isFinite(phase))) {
      res.status(400).json({ error: 'Phase must be a string or finite number' });
      return;
    }
  }

  const safeUserId = decoded.uid;
  const safeTenantId = normalizeTenantId(decoded.tenantId);

  const wrappedGenerateContent = deps.generateContent
    ? async (params: GisAgentGenerateContentRequest): Promise<{ text?: string }> => {
        const result = await deps.generateContent!(params);
        if (typeof result === 'string') {
          return { text: result };
        }
        return result ?? {};
      }
    : undefined;

  const { reportId, completion } = await startGisAgentJob({
    query,
    phase,
    userId: safeUserId,
    tenantId: safeTenantId,
    createReportDoc: deps.createReportDoc,
    serverTimestamp: deps.serverTimestamp,
    apiKey: process.env.GEMINI_API_KEY,
    timeoutMs: deps.timeoutMs,
    generateContent: wrappedGenerateContent,
  });

  res.json({ reportId });
  void completion;
}

export const gisAgent = onRequest(async (req, res) => {
  await handleGisAgentRequest(req, res);
});
