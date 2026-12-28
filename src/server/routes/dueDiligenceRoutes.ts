/**
 * ============================================================
 * FILE: src/server/routes/dueDiligenceRoutes.ts
 * PURPOSE:
 *   Authenticated, tenant-isolated Express route handlers for
 *   multimodal legal document extraction and multi-parcel portfolio
 *   due-diligence runs:
 *     - POST /api/due-diligence/extract
 *     - POST /api/projects/:projectId/due-diligence/run
 *
 * RESPONSIBILITIES:
 *   - Accept multipart PDF/image uploads via multer memoryStorage
 *     (max 10 MB per document, max 10 documents per portfolio run).
 *   - Enforce server-side POPIA metadata scrubbing via scrubObject
 *     (fail closed if scrubbing throws) and never log raw deed text.
 *   - Enforce tenant quota via checkTenantQuota / recordTenantQuotaCall
 *     before outbound model calls (fail closed matching geminiRoutes.ts).
 *   - Validate MIME types and binary magic bytes before processing.
 *   - Run structured Gemini extraction (or structured fallback when
 *     GEMINI_API_KEY is absent) and deterministic CoCT/PostGIS cadastre
 *     cross-checking.
 *   - Persist compact, versioned `due_diligence` StatutoryDossierRecord
 *     entries into `statutory_dossiers` within MAX_PAYLOAD_BYTES (100 KB),
 *     enforcing strict tenant and owner isolation.
 *
 * ARCHITECTURE ROLE:
 *   Backend route module mounted in server.ts with inline `geminiLimiter`
 *   and `requireAuth()`. Uses explicit dependency injection so integration
 *   tests run cleanly without live Firebase or Gemini credentials.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import multer from 'multer';
import type { App } from 'firebase-admin/app';
import { FieldValue } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  checkTenantQuota,
  recordTenantQuotaCall,
  QUOTA_RESPONSES,
} from '../quota/tenantQuotaGuard.ts';
import {
  DocumentValidationError,
  MAX_DOCUMENT_BYTES,
  MAX_PORTFOLIO_DOCUMENTS,
  extractLegalDocument,
  type ExtractionServiceDeps,
} from '../services/dueDiligence/documentExtractionService.ts';
import {
  DUE_DILIGENCE_ADVISORY_DISCLAIMER,
  crossCheckDocumentAgainstCadastre,
  resolveCadastreTruth,
  type CadastreLookupDeps,
} from '../services/dueDiligence/cadastreCrossCheckService.ts';
import type {
  CadastreTruthRecord,
  DocumentVerificationResult,
  DueDiligenceDocumentType,
  DueDiligenceDossierPayload,
  DueDiligenceExtractResponse,
  DueDiligenceParcelSummary,
  DueDiligencePortfolioRunResponse,
} from '../../types/dueDiligence.ts';
import type { StatutoryDossierRecord } from '../../types/statutoryDossier.ts';

const COLLECTION_NAME = 'statutory_dossiers';
const PROJECTS_COLLECTION = 'saved_projects';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;
const MAX_PAYLOAD_BYTES = 100_000;

export interface DueDiligenceRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  now?: () => Date;
  generateId?: () => string;
  extractionDeps?: ExtractionServiceDeps;
  cadastreDeps?: CadastreLookupDeps;
  scrubMetadata?: <T>(obj: T) => T;
}

interface ParsedParcelHint {
  parcelId?: string;
  erfNumber?: string;
  suburb?: string;
  center?: [number, number];
  extentSqm?: number;
  zoningCode?: string;
  knownServitudes?: string[] | null;
}

const dueDiligenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOCUMENT_BYTES,
    files: MAX_PORTFOLIO_DOCUMENTS,
  },
});

export function createDueDiligenceUploadMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    dueDiligenceUpload.array('documents', MAX_PORTFOLIO_DOCUMENTS)(req, res, (err: unknown) => {
      if (!err) {
        return next();
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: `File exceeds the ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB per-document limit.`,
            code: 'FILE_TOO_LARGE',
          });
        }
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          return res.status(400).json({
            error: `A maximum of ${MAX_PORTFOLIO_DOCUMENTS} documents may be uploaded per due-diligence run (field name: "documents").`,
            code: 'TOO_MANY_FILES',
          });
        }
        return res.status(400).json({
          error: 'Invalid multipart upload payload.',
          code: 'UPLOAD_ERROR',
        });
      }
      return res.status(400).json({
        error: 'Unable to process uploaded files.',
        code: 'UPLOAD_ERROR',
      });
    });
  };
}

function canAccessRecord(
  record: { ownerUid?: unknown; tenantId?: unknown } | undefined,
  uid: string,
  tenantId: string | null,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  if (!record) return false;
  if (typeof record.ownerUid === 'string' && record.ownerUid === uid) return true;
  if (
    tenantId &&
    typeof record.tenantId === 'string' &&
    record.tenantId.length > 0 &&
    record.tenantId === tenantId
  ) {
    return true;
  }
  return false;
}

async function verifyProjectAccess(
  db: any,
  projectId: string,
  uid: string,
  tenantId: string | null,
  isSuperAdmin: boolean
): Promise<{ allowed: boolean; projectTenantId: string | null }> {
  const projectDoc = await db.collection(PROJECTS_COLLECTION).doc(projectId).get();
  if (!projectDoc.exists) {
    return { allowed: true, projectTenantId: tenantId };
  }
  const data = projectDoc.data() as { ownerUid?: unknown; tenantId?: unknown } | undefined;
  const allowed = canAccessRecord(data, uid, tenantId, isSuperAdmin);
  const resolvedTenant =
    typeof data?.tenantId === 'string' && data.tenantId.trim().length > 0
      ? data.tenantId.trim()
      : tenantId;
  return { allowed, projectTenantId: resolvedTenant };
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeJsonForFirestore(value: unknown): unknown {
  if (value === undefined) return null;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonForFirestore(item));
  }
  if (typeof value === 'object') {
    const entries: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined && !FORBIDDEN_OBJECT_KEYS.has(k)) {
        entries.push([k, sanitizeJsonForFirestore(v)]);
      }
    }
    return Object.fromEntries(entries);
  }
  return null;
}

function parseJsonField<T>(raw: unknown): T | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return null;
}

function extractUploadedFiles(req: Request): Express.Multer.File[] {
  const files = (req as Request & { files?: Express.Multer.File[] }).files;
  if (Array.isArray(files) && files.length > 0) {
    return files;
  }
  const single = (req as Request & { file?: Express.Multer.File }).file;
  if (single) return [single];
  return [];
}

function aggregateSummary(docs: DocumentVerificationResult[]) {
  return {
    totalDocuments: docs.length,
    matchCount: docs.reduce((acc, d) => acc + d.summary.matchCount, 0),
    mismatchCount: docs.reduce((acc, d) => acc + d.summary.mismatchCount, 0),
    unverifiedCount: docs.reduce((acc, d) => acc + d.summary.unverifiedCount, 0),
  };
}

function parseMetadataFromBody(body: Record<string, unknown>): {
  documentHint?: DueDiligenceDocumentType;
  parcelHint: ParsedParcelHint | null;
  parcels: ParsedParcelHint[];
  persistDossier: boolean;
  dossierId: string | null;
  title: string | null;
} {
  const rawHint = typeof body.documentType === 'string' ? body.documentType.trim() : '';
  const documentHint = (
    ['title_deed', 'sg_diagram', 'zoning_certificate', 'unknown'].includes(rawHint)
      ? rawHint
      : undefined
  ) as DueDiligenceDocumentType | undefined;

  const parsedParcel = parseJsonField<ParsedParcelHint>(body.parcel);
  const flatParcel: ParsedParcelHint | null =
    body.erfNumber || body.parcelId || body.suburb || body.extentSqm || body.zoningCode
      ? {
          parcelId: typeof body.parcelId === 'string' ? body.parcelId.trim() : undefined,
          erfNumber: typeof body.erfNumber === 'string' ? body.erfNumber.trim() : undefined,
          suburb: typeof body.suburb === 'string' ? body.suburb.trim() : undefined,
          extentSqm:
            body.extentSqm !== undefined && body.extentSqm !== ''
              ? Number(body.extentSqm)
              : undefined,
          zoningCode: typeof body.zoningCode === 'string' ? body.zoningCode.trim() : undefined,
        }
      : null;

  const parcelHint = parsedParcel ?? flatParcel;
  const parsedParcels = parseJsonField<ParsedParcelHint[]>(body.parcels);
  const parcels = Array.isArray(parsedParcels) ? parsedParcels : parcelHint ? [parcelHint] : [];

  const persistRaw = body.persistDossier;
  const persistDossier =
    persistRaw === true || persistRaw === 'true' || persistRaw === '1' || persistRaw === undefined;

  const dossierId =
    typeof body.dossierId === 'string' && body.dossierId.trim().length > 0
      ? body.dossierId.trim()
      : null;

  const title =
    typeof body.title === 'string' && body.title.trim().length > 0
      ? body.title.trim().slice(0, 180)
      : null;

  return {
    documentHint,
    parcelHint,
    parcels,
    persistDossier,
    dossierId,
    title,
  };
}

async function enforceQuotaOrReject(
  db: any,
  tenantId: string,
  res: Response,
  nowDate: Date
): Promise<{ ok: boolean; quotaKey: string }> {
  const today = nowDate.toISOString().split('T')[0];
  const quotaKey = `${tenantId}_${today}`;

  if (!db) {
    res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
    return { ok: false, quotaKey };
  }

  try {
    const quota = await checkTenantQuota(db, tenantId, quotaKey);
    if (quota.status === 'unavailable') {
      res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
      return { ok: false, quotaKey };
    }
    if (quota.status === 'exceeded') {
      res.status(429).json(QUOTA_RESPONSES.exceeded(quota.used, quota.limit));
      return { ok: false, quotaKey };
    }
    return { ok: true, quotaKey };
  } catch {
    res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
    return { ok: false, quotaKey };
  }
}

async function processUploadedDocuments(
  files: Express.Multer.File[],
  parcels: ParsedParcelHint[],
  documentHint: DueDiligenceDocumentType | undefined,
  deps: DueDiligenceRouteDependencies,
  nowIso: string
): Promise<{
  documents: DocumentVerificationResult[];
  parcelsChecked: DueDiligenceParcelSummary[];
  anyFallback: boolean;
  warning?: string;
}> {
  const documents: DocumentVerificationResult[] = [];
  const parcelSummaryMap = new Map<string, DueDiligenceParcelSummary>();
  let anyFallback = false;
  let firstWarning: string | undefined;

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const extraction = await extractLegalDocument(
      {
        buffer: file.buffer,
        mimeType: file.mimetype,
        fileName: file.originalname || `document-${i + 1}`,
        documentHint,
      },
      deps.extractionDeps
    );

    if (extraction.fallback) {
      anyFallback = true;
    }
    if (!firstWarning && extraction.warning) {
      firstWarning = extraction.warning;
    }

    // Match a parcel hint by extracted erfNumber or positional index
    const matchedHint =
      parcels.find(
        (p) =>
          p.erfNumber &&
          extraction.extracted.erfNumber &&
          p.erfNumber.replace(/\D/g, '') === extraction.extracted.erfNumber.replace(/\D/g, '')
      ) ??
      parcels[i] ??
      parcels[0] ??
      null;

    const providedCadastre: Partial<CadastreTruthRecord> | null = matchedHint
      ? {
          source: 'provided',
          parcelId: matchedHint.parcelId ?? null,
          erfNumber: matchedHint.erfNumber ?? null,
          suburb: matchedHint.suburb ?? null,
          extentSqm:
            typeof matchedHint.extentSqm === 'number' && Number.isFinite(matchedHint.extentSqm)
              ? matchedHint.extentSqm
              : null,
          zoningCode: matchedHint.zoningCode ?? null,
          knownServitudes: matchedHint.knownServitudes ?? null,
          retrievedAt: nowIso,
        }
      : null;

    const cadastreTruth = await resolveCadastreTruth(
      {
        erfNumber: extraction.extracted.erfNumber ?? matchedHint?.erfNumber ?? null,
        suburb: extraction.extracted.suburb ?? matchedHint?.suburb ?? null,
        parcelId: matchedHint?.parcelId ?? null,
        center: matchedHint?.center ?? null,
        providedCadastre,
      },
      deps.cadastreDeps
    );

    const crossCheck = crossCheckDocumentAgainstCadastre(extraction.extracted, cadastreTruth);
    const docId = deps.generateId ? deps.generateId() : `dd-doc-${crypto.randomUUID().slice(0, 12)}`;

    documents.push({
      documentId: docId,
      fileName: (file.originalname || `document-${i + 1}`).slice(0, 180),
      mimeType: file.mimetype,
      fileSizeBytes: file.size ?? file.buffer.length,
      fallback: extraction.fallback,
      ...(extraction.warning ? { warning: extraction.warning } : {}),
      extracted: extraction.extracted,
      cadastreTruth,
      discrepancyMatrix: crossCheck.discrepancyMatrix,
      summary: crossCheck.summary,
      advisoryDisclaimer: crossCheck.advisoryDisclaimer,
      verifiedAt: nowIso,
    });

    const summaryParcelId = cadastreTruth.parcelId || matchedHint?.parcelId || `erf-${cadastreTruth.erfNumber || 'unknown'}`;
    const summaryErf = cadastreTruth.erfNumber || extraction.extracted.erfNumber || 'UNKNOWN';
    const summarySuburb = cadastreTruth.suburb || extraction.extracted.suburb || 'Cape Town';
    const parcelKey = `${summaryParcelId}::${summaryErf}`;
    if (!parcelSummaryMap.has(parcelKey)) {
      parcelSummaryMap.set(parcelKey, {
        parcelId: summaryParcelId,
        erfNumber: summaryErf,
        suburb: summarySuburb,
        cadastreSource: cadastreTruth.source,
      });
    }
  }

  return {
    documents,
    parcelsChecked: Array.from(parcelSummaryMap.values()),
    anyFallback,
    warning: firstWarning,
  };
}

/**
 * POST /api/due-diligence/extract
 * Single-parcel or ad-hoc legal document extraction + cadastre cross-check.
 */
export function createDueDiligenceExtractHandler(
  deps: DueDiligenceRouteDependencies
): RequestHandler {
  const scrubber = deps.scrubMetadata ?? scrubObject;

  return async (req: Request, res: Response) => {
    const nowDate = deps.now ? deps.now() : new Date();
    const nowIso = nowDate.toISOString();

    const files = extractUploadedFiles(req);
    if (files.length === 0) {
      return res.status(400).json({
        error: 'At least one PDF or image document is required (multipart field "documents").',
        code: 'NO_DOCUMENTS',
      });
    }
    if (files.length > MAX_PORTFOLIO_DOCUMENTS) {
      return res.status(400).json({
        error: `A maximum of ${MAX_PORTFOLIO_DOCUMENTS} documents may be uploaded per request.`,
        code: 'TOO_MANY_FILES',
      });
    }

    // Parse & POPIA-scrub request metadata (fail closed if scrubbing throws)
    const rawBody = (req.body && typeof req.body === 'object' ? { ...req.body } : {}) as Record<
      string,
      unknown
    >;
    const parsedMeta = parseMetadataFromBody(rawBody);
    try {
      scrubber(rawBody);
      scrubber(parsedMeta);
    } catch {
      return res.status(500).json({
        error: 'Request metadata could not be sanitised; extraction rejected.',
        code: 'PII_SCRUB_FAILED',
      });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const tenantId =
      typeof identity.tenantId === 'string' && identity.tenantId.trim()
        ? identity.tenantId.trim()
        : decodedToken.uid;

    const db = deps.getDb();
    const quotaGate = await enforceQuotaOrReject(db, tenantId, res, nowDate);
    if (!quotaGate.ok) return;

    try {
      const result = await processUploadedDocuments(
        files,
        parsedMeta.parcels,
        parsedMeta.documentHint,
        deps,
        nowIso
      );

      if (!result.anyFallback && db) {
        await recordTenantQuotaCall(db, tenantId, quotaGate.quotaKey, (n) =>
          FieldValue.increment(n)
        ).catch(() => {});
      }

      const responseBody: DueDiligenceExtractResponse = {
        success: true,
        fallback: result.anyFallback,
        ...(result.warning ? { warning: result.warning } : {}),
        documents: result.documents,
        overallSummary: aggregateSummary(result.documents),
        advisoryDisclaimer: DUE_DILIGENCE_ADVISORY_DISCLAIMER,
      };
      return res.status(200).json(responseBody);
    } catch (err: unknown) {
      if (err instanceof DocumentValidationError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      sendSafeError(res, err, { message: 'Document extraction and cross-check failed.' });
    }
  };
}

/**
 * POST /api/projects/:projectId/due-diligence/run
 * Multi-parcel portfolio due-diligence run with versioned `due_diligence`
 * StatutoryDossierRecord persistence in `statutory_dossiers`.
 */
export function createProjectDueDiligenceRunHandler(
  deps: DueDiligenceRouteDependencies
): RequestHandler {
  const scrubber = deps.scrubMetadata ?? scrubObject;

  return async (req: Request, res: Response) => {
    const nowDate = deps.now ? deps.now() : new Date();
    const nowIso = nowDate.toISOString();

    const projectId = String(req.params.projectId || '').trim();
    if (!ID_RE.test(projectId)) {
      return res.status(400).json({ error: 'Invalid projectId format.', code: 'INVALID_ID' });
    }

    const files = extractUploadedFiles(req);
    if (files.length === 0) {
      return res.status(400).json({
        error: 'At least one PDF or image document is required (multipart field "documents").',
        code: 'NO_DOCUMENTS',
      });
    }
    if (files.length > MAX_PORTFOLIO_DOCUMENTS) {
      return res.status(400).json({
        error: `A maximum of ${MAX_PORTFOLIO_DOCUMENTS} documents may be uploaded per portfolio run.`,
        code: 'TOO_MANY_FILES',
      });
    }

    const rawBody = (req.body && typeof req.body === 'object' ? { ...req.body } : {}) as Record<
      string,
      unknown
    >;
    const parsedMeta = parseMetadataFromBody(rawBody);
    try {
      scrubber(rawBody);
      scrubber(parsedMeta);
    } catch {
      return res.status(500).json({
        error: 'Request metadata could not be sanitised; due-diligence run rejected.',
        code: 'PII_SCRUB_FAILED',
      });
    }

    if (parsedMeta.dossierId && !ID_RE.test(parsedMeta.dossierId)) {
      return res.status(400).json({ error: 'Invalid dossierId format.', code: 'INVALID_ID' });
    }

    const db = deps.getDb();
    if (parsedMeta.persistDossier && (!deps.getAdminApp() || !db)) {
      return res.status(500).json({
        error: 'Statutory dossier persistence is unavailable.',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const tenantId =
      typeof identity.tenantId === 'string' && identity.tenantId.trim()
        ? identity.tenantId.trim()
        : null;
    const quotaTenantId = tenantId ?? uid;
    const isSuperAdmin = Boolean(identity.isSuperAdmin);

    if (db) {
      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot run due diligence on another workspace project.',
          code: 'FORBIDDEN',
        });
      }
    }

    const quotaGate = await enforceQuotaOrReject(db, quotaTenantId, res, nowDate);
    if (!quotaGate.ok) return;

    try {
      const result = await processUploadedDocuments(
        files,
        parsedMeta.parcels,
        parsedMeta.documentHint,
        deps,
        nowIso
      );

      if (!result.anyFallback && db) {
        await recordTenantQuotaCall(db, quotaTenantId, quotaGate.quotaKey, (n) =>
          FieldValue.increment(n)
        ).catch(() => {});
      }

      const overallSummary = aggregateSummary(result.documents);
      const runMode: 'single_parcel' | 'portfolio' =
        result.parcelsChecked.length > 1 || result.documents.length > 1
          ? 'portfolio'
          : 'single_parcel';

      const dossierPayload: DueDiligenceDossierPayload = {
        runMode,
        parcelsChecked: result.parcelsChecked,
        documents: result.documents,
        overallSummary,
        advisoryDisclaimer: DUE_DILIGENCE_ADVISORY_DISCLAIMER,
        executedAt: nowIso,
      };

      let persisted = false;
      let savedDossierId: string | null = null;
      let savedDossierVersion: number | null = null;

      if (parsedMeta.persistDossier && db) {
        const sanitizedPayload = sanitizeJsonForFirestore(dossierPayload) as Record<
          string,
          unknown
        >;
        const payloadBytes = Buffer.byteLength(JSON.stringify(sanitizedPayload), 'utf8');
        if (payloadBytes > MAX_PAYLOAD_BYTES) {
          return res.status(413).json({
            error: `Structured due-diligence payload exceeds maximum size (${MAX_PAYLOAD_BYTES} bytes).`,
            code: 'PAYLOAD_TOO_LARGE',
          });
        }

        const primaryParcel = result.parcelsChecked[0] ?? {
          parcelId: parsedMeta.parcelHint?.parcelId || 'unassigned',
          erfNumber: parsedMeta.parcelHint?.erfNumber || 'UNKNOWN',
          suburb: parsedMeta.parcelHint?.suburb || 'Cape Town',
          cadastreSource: 'unavailable' as const,
        };

        const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
        const targetId =
          parsedMeta.dossierId ||
          (deps.generateId ? deps.generateId() : `sd-dd-${crypto.randomUUID().slice(0, 12)}`);

        const docRef = db.collection(COLLECTION_NAME).doc(targetId);
        const existingSnap = await docRef.get();

        let nextVersion = 1;
        let createdAt = nowIso;
        let ownerUid = uid;
        let recordTenantId = access.projectTenantId;

        if (existingSnap.exists) {
          const existing = existingSnap.data() as StatutoryDossierRecord;
          if (existing.projectId !== projectId) {
            return res.status(403).json({
              error: 'Forbidden: Dossier belongs to a different project.',
              code: 'FORBIDDEN',
            });
          }
          if (!canAccessRecord(existing, uid, tenantId, isSuperAdmin)) {
            return res.status(403).json({
              error: 'Forbidden: Cannot overwrite another workspace dossier.',
              code: 'FORBIDDEN',
            });
          }
          nextVersion =
            typeof existing.version === 'number' && Number.isFinite(existing.version)
              ? existing.version + 1
              : 2;
          createdAt = existing.createdAt || nowIso;
          ownerUid = existing.ownerUid || uid;
          recordTenantId = existing.tenantId ?? access.projectTenantId;
        }

        const defaultTitle =
          runMode === 'portfolio'
            ? `Portfolio Due Diligence (${result.parcelsChecked.length} parcels · ${result.documents.length} docs)`
            : `Erf ${primaryParcel.erfNumber} Document Due Diligence`;

        const record: StatutoryDossierRecord<Record<string, unknown>> = {
          id: targetId,
          projectId,
          ownerUid,
          tenantId: recordTenantId,
          dossierType: 'due_diligence',
          erfNumber: primaryParcel.erfNumber,
          parcelId: primaryParcel.parcelId,
          suburb: primaryParcel.suburb,
          title: parsedMeta.title || defaultTitle,
          version: nextVersion,
          provenance: {
            parcelSource:
              primaryParcel.cadastreSource === 'coct-live' ||
              primaryParcel.cadastreSource === 'postgis' ||
              primaryParcel.cadastreSource === 'provided'
                ? 'live-cadastre'
                : 'DEMO_FIXTURE_CADASTRE',
            heritageSource: null,
            datasetId: 'due-diligence-cross-check',
            retrievedAt: nowIso,
          },
          payload: sanitizedPayload,
          createdAt,
          updatedAt: nowIso,
        };

        await docRef.set(record);
        persisted = true;
        savedDossierId = record.id;
        savedDossierVersion = record.version;
      }

      const responseBody: DueDiligencePortfolioRunResponse = {
        success: true,
        projectId,
        runMode,
        fallback: result.anyFallback,
        ...(result.warning ? { warning: result.warning } : {}),
        parcelsChecked: result.parcelsChecked,
        documents: result.documents,
        overallSummary,
        advisoryDisclaimer: DUE_DILIGENCE_ADVISORY_DISCLAIMER,
        dossierId: savedDossierId,
        dossierVersion: savedDossierVersion,
        persisted,
      };

      return res.status(persisted ? 201 : 200).json(responseBody);
    } catch (err: unknown) {
      if (err instanceof DocumentValidationError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      sendSafeError(res, err, { message: 'Portfolio due-diligence run failed.' });
    }
  };
}
