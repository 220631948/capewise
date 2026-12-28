/**
 * ============================================================
 * FILE: src/server/services/dsrService.ts
 * PURPOSE:
 *   Unified multi-store Data Subject Rights (DSR) and automated
 *   retention purge service spanning Firebase Auth, Cloud Firestore,
 *   PostgreSQL (Drizzle ORM), and Azure Blob Storage.
 *
 * RESPONSIBILITIES:
 *   - Self-service account deletion with fresh-auth enforcement and
 *     idempotent multi-store cascade (Auth, Firestore, SQL, Azure Blob)
 *   - Privileged cascading tenant deletion across subcollections,
 *     tenant-scoped collections, PostgreSQL rows, and Azure Blob prefixes
 *   - POPIA Section 23 personal data export compilation
 *   - POPIA Section 11(3) processing objection persistence
 *   - Automated retention purge for expired relational rows and transient blobs
 *   - Minimal, non-PII compliance audit event logging (IDs + timestamps only)
 *
 * ARCHITECTURE ROLE:
 *   Core domain service consumed by src/server/routes/dsrRoutes.ts.
 *   All external stores are dependency-injected for deterministic unit testing.
 *
 * KEY ELEMENTS:
 *   - DsrError, DsrServiceDeps
 *   - assertFreshAuth, deleteUserAccount, deleteTenantCascade
 *   - exportUserPersonalData, getProcessingObjection, setProcessingObjection
 *   - purgeExpiredRelationalAndBlobRecords
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - drizzle-orm (eq, lt)
 *   - ../../lib/retentionPolicy
 *   - ../../db/index, ../../db/schema, ../../db/energySchema
 *
 * DATA FLOW:
 *   Input: Verified actor UID / tenantId / auth_time + injected store deps
 *   Output: Structured summary or JSON export payload + non-PII audit event
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 *
 * AI AGENT NOTES:
 *   - Audit logs and console output must NEVER include email addresses,
 *     message bodies, or other raw PII. Log only action IDs, opaque UIDs/tenantIds,
 *     counts, and timestamps.
 *   - All deletion operations must be idempotent so retries after partial
 *     network failures complete cleanly.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import {
  FRESH_AUTH_MAX_AGE_SECONDS,
  RETENTION_WINDOWS_DAYS,
  computeExpiryDate,
} from '../../lib/retentionPolicy.ts';
import { db as sqlDb } from '../../db/index.ts';
import * as sqlSchema from '../../db/schema.ts';
import * as energySchema from '../../db/energySchema.ts';

export class DsrError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'DsrError';
    this.code = code;
    this.status = status;
  }
}

export interface DsrFirestoreDocSnapshot {
  id: string;
  exists: boolean;
  ref: DsrFirestoreDocRef;
  data: () => Record<string, unknown> | undefined;
}

export interface DsrFirestoreQuerySnapshot {
  empty: boolean;
  docs: DsrFirestoreDocSnapshot[];
}

export interface DsrFirestoreDocRef {
  id: string;
  path?: string;
  get: () => Promise<DsrFirestoreDocSnapshot>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
  delete: () => Promise<unknown>;
  collection: (name: string) => DsrFirestoreCollectionRef;
}

export interface DsrFirestoreQuery {
  where: (field: string, op: string, value: unknown) => DsrFirestoreQuery;
  limit: (n: number) => DsrFirestoreQuery;
  get: () => Promise<DsrFirestoreQuerySnapshot>;
}

export interface DsrFirestoreCollectionRef extends DsrFirestoreQuery {
  doc: (id?: string) => DsrFirestoreDocRef;
  add?: (data: Record<string, unknown>) => Promise<{ id: string }>;
}

export interface DsrFirestoreBatch {
  delete: (ref: DsrFirestoreDocRef) => void;
  update: (ref: DsrFirestoreDocRef, data: Record<string, unknown>) => void;
  commit: () => Promise<unknown>;
}

export interface DsrFirestoreLike {
  collection: (name: string) => DsrFirestoreCollectionRef;
  batch: () => DsrFirestoreBatch;
  recursiveDelete?: (ref: DsrFirestoreDocRef) => Promise<unknown>;
}

export interface DsrAuthUserRecord {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
  creationTime: string | null;
  lastSignInTime: string | null;
}

export interface DsrAuthLike {
  getUser: (uid: string) => Promise<DsrAuthUserRecord | null>;
  deleteUser: (uid: string) => Promise<void>;
  revokeRefreshTokens?: (uid: string) => Promise<void>;
}

export interface DsrSqlAdapter {
  isActive: () => Promise<boolean>;
  deleteUserRows: (uid: string) => Promise<{ usersDeleted: number; surveyBatchesDeleted: number; inspectionsDeleted: number }>;
  deleteTenantRows: (tenantId: string) => Promise<{
    propertyNotesDeleted: number;
    fieldObservationsDeleted: number;
    propertyLeadsDeleted: number;
    fieldInspectionsDeleted: number;
    fieldImportBatchesDeleted: number;
    assessmentsDeleted: number;
    usersDetached: number;
  }>;
  exportUserRows: (uid: string) => Promise<{
    user: Record<string, unknown> | null;
    propertyNotes: Record<string, unknown>[];
    fieldObservations: Record<string, unknown>[];
    propertyLeads: Record<string, unknown>[];
    fieldImportBatches: Record<string, unknown>[];
    fieldInspections: Record<string, unknown>[];
  }>;
  purgeExpiredRows: (cutoffDate: Date) => Promise<{ expiredBatchesDeleted: number }>;
}

export interface DsrBlobAdapter {
  isConfigured: () => boolean;
  listByPrefix: (prefix: string) => Promise<Array<{ name: string; contentLength: number | null; lastModified: string | null }>>;
  deleteByPrefix: (prefix: string) => Promise<{ deletedCount: number }>;
  purgeExpiredByPrefix: (prefix: string, cutoffDate: Date) => Promise<{ deletedCount: number }>;
}

export interface DsrServiceDeps {
  getDb: () => DsrFirestoreLike | null;
  getAuth: () => DsrAuthLike | null;
  sql: DsrSqlAdapter;
  blob: DsrBlobAdapter;
  now?: () => Date;
  freshAuthMaxAgeSeconds?: number;
}

export interface ProcessingObjectionRecord {
  objected: boolean;
  scope: 'optional_analytics_and_profiling';
  updatedAt: string;
}

export interface AccountDeletionResult {
  actionId: string;
  deletedAt: string;
  firestoreDeletedCount: number;
  sqlDeleted: {
    usersDeleted: number;
    surveyBatchesDeleted: number;
    inspectionsDeleted: number;
  };
  blobsDeletedCount: number;
  authDeleted: boolean;
}

export interface TenantDeletionResult {
  actionId: string;
  tenantId: string;
  deletedAt: string;
  firestoreDeletedCount: number;
  usersDetachedCount: number;
  sqlDeleted: {
    propertyNotesDeleted: number;
    fieldObservationsDeleted: number;
    propertyLeadsDeleted: number;
    fieldInspectionsDeleted: number;
    fieldImportBatchesDeleted: number;
    assessmentsDeleted: number;
    usersDetached: number;
  };
  blobsDeletedCount: number;
}

export interface PopiaSection23Export {
  schemaVersion: '1.0';
  legalBasis: 'POPIA Section 23';
  actionId: string;
  exportedAt: string;
  subjectUid: string;
  data: {
    authentication: DsrAuthUserRecord | null;
    profile: Record<string, unknown> | null;
    userMirror: Record<string, unknown> | null;
    preferences: Record<string, unknown> | null;
    layerPreferences: Record<string, unknown> | null;
    processingObjection: ProcessingObjectionRecord;
    firestoreCollections: Record<string, Record<string, unknown>[]>;
    relationalRecords: {
      user: Record<string, unknown> | null;
      propertyNotes: Record<string, unknown>[];
      fieldObservations: Record<string, unknown>[];
      propertyLeads: Record<string, unknown>[];
      fieldImportBatches: Record<string, unknown>[];
      fieldInspections: Record<string, unknown>[];
    };
    uploadedFiles: Array<{ name: string; contentLength: number | null; lastModified: string | null }>;
  };
}

const FIRESTORE_BATCH_LIMIT = 400;
const MAX_BATCH_ITERATIONS = 50;

const USER_OWNED_COLLECTIONS: ReadonlyArray<{ collection: string; field: string; subcollection: string | null }> = [
  { collection: 'saved_projects', field: 'ownerUid', subcollection: null },
  { collection: 'bookmarks', field: 'ownerUid', subcollection: null },
  { collection: 'saved_views', field: 'ownerUid', subcollection: null },
  { collection: 'drawings', field: 'ownerUid', subcollection: null },
  { collection: 'annotations', field: 'ownerUid', subcollection: null },
  { collection: 'tasks', field: 'ownerUid', subcollection: null },
  { collection: 'watchlists', field: 'ownerUid', subcollection: null },
  { collection: 'match_logs', field: 'ownerUid', subcollection: null },
  { collection: 'project_evidence', field: 'ownerUid', subcollection: null },
  { collection: 'property_attachments', field: 'ownerUid', subcollection: null },
  { collection: 'property_notes', field: 'ownerUid', subcollection: null },
  { collection: 'field_observations', field: 'ownerUid', subcollection: null },
  { collection: 'property_leads', field: 'ownerUid', subcollection: null },
  { collection: 'deals', field: 'ownerUid', subcollection: null },
  { collection: 'gis_reports', field: 'ownerUid', subcollection: null },
  { collection: 'jobs', field: 'ownerUid', subcollection: null },
  { collection: 'support_tickets', field: 'uid', subcollection: null },
  { collection: 'diagnostics', field: 'userId', subcollection: null },
  { collection: 'imported_geojson', field: 'ownerId', subcollection: 'features' },
  { collection: 'import_jobs', field: 'ownerId', subcollection: 'rows' },
];

const TENANT_SUBCOLLECTIONS = [
  'roles',
  'config',
  'system_internal',
  'auditLogs',
  'api_keys',
  'apiKeys',
  'users',
] as const;

const TENANT_SCOPED_COLLECTIONS: ReadonlyArray<{ collection: string; subcollection: string | null }> = [
  { collection: 'saved_projects', subcollection: null },
  { collection: 'drawings', subcollection: null },
  { collection: 'annotations', subcollection: null },
  { collection: 'saved_views', subcollection: null },
  { collection: 'bookmarks', subcollection: null },
  { collection: 'deals', subcollection: null },
  { collection: 'erfs', subcollection: null },
  { collection: 'source_catalog', subcollection: null },
  { collection: 'imported_geojson', subcollection: 'features' },
  { collection: 'import_jobs', subcollection: 'rows' },
  { collection: 'jobs', subcollection: null },
  { collection: 'participatory_submissions', subcollection: null },
  { collection: 'property_notes', subcollection: null },
  { collection: 'field_observations', subcollection: null },
  { collection: 'property_leads', subcollection: null },
  { collection: 'propertyEnrichment', subcollection: null },
  { collection: 'gis_reports', subcollection: null },
  { collection: 'placeCache', subcollection: null },
  { collection: 'tenant_invites', subcollection: null },
  { collection: 'transactions', subcollection: null },
  { collection: 'report_seals', subcollection: null },
];

/**
 * Strip carriage returns and line feeds before writing opaque identifiers
 * into structured log lines (prevents log-forging / log-injection).
 */
function sanitizeLogField(value: string): string {
  return value.replace(/[\r\n]+/g, '');
}

/**
 * Enforce recent authentication (Firebase `auth_time` claim in Unix seconds)
 * before executing irreversible self-service account deletion.
 */
export function assertFreshAuth(
  authTimeSeconds: unknown,
  nowDate: Date = new Date(),
  maxAgeSeconds: number = FRESH_AUTH_MAX_AGE_SECONDS,
): void {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds) || authTimeSeconds <= 0) {
    throw new DsrError(
      'Recent authentication is required to delete your account. Please sign in again and retry.',
      'REAUTHENTICATION_REQUIRED',
      403,
    );
  }
  const nowSeconds = Math.floor(nowDate.getTime() / 1000);
  const ageSeconds = nowSeconds - authTimeSeconds;
  if (ageSeconds > maxAgeSeconds) {
    throw new DsrError(
      'Your session is too old for account deletion. Please sign out, sign back in, and retry.',
      'REAUTHENTICATION_REQUIRED',
      403,
    );
  }
}

/**
 * Write a minimal, non-PII compliance audit event to `/platform/auditLogs/entries`.
 * Never records email addresses, display names, or free-text message bodies.
 */
async function writeComplianceAuditEvent(
  db: DsrFirestoreLike,
  params: {
    actionId: string;
    action: string;
    actorUid: string;
    resourceType: string;
    resourceId: string;
    timestamp: string;
    counts?: Record<string, number | boolean>;
  },
): Promise<void> {
  try {
    const entryRef = db.collection('platform').doc('auditLogs').collection('entries').doc(params.actionId);
    await entryRef.set({
      id: params.actionId,
      tenantId: 'platform',
      scope: 'platform',
      action: params.action,
      actor: {
        uid: params.actorUid,
      },
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      outcome: 'success',
      metadata: params.counts ?? {},
      timestamp: params.timestamp,
    });
  } catch (err) {
    console.error(
      `[DSR-AUDIT] Failed to persist compliance audit event action=${params.action} actionId=${params.actionId}:`,
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}

async function deleteCollectionDocsInBatches(
  db: DsrFirestoreLike,
  collectionRef: DsrFirestoreCollectionRef,
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < MAX_BATCH_ITERATIONS; i += 1) {
    const snap = await collectionRef.limit(FIRESTORE_BATCH_LIMIT).get();
    if (snap.empty || snap.docs.length === 0) break;
    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    deleted += snap.docs.length;
    if (snap.docs.length < FIRESTORE_BATCH_LIMIT) break;
  }
  return deleted;
}

async function deleteQueryInBatches(
  db: DsrFirestoreLike,
  collectionName: string,
  field: string,
  value: string,
  subcollection: string | null,
): Promise<number> {
  let deleted = 0;
  const colRef = db.collection(collectionName);
  for (let i = 0; i < MAX_BATCH_ITERATIONS; i += 1) {
    const snap = await colRef.where(field, '==', value).limit(FIRESTORE_BATCH_LIMIT).get();
    if (snap.empty || snap.docs.length === 0) break;

    if (subcollection) {
      for (const parentDoc of snap.docs) {
        deleted += await deleteCollectionDocsInBatches(db, parentDoc.ref.collection(subcollection));
      }
    }

    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    deleted += snap.docs.length;
    if (snap.docs.length < FIRESTORE_BATCH_LIMIT) break;
  }
  return deleted;
}

async function deleteDocIfExists(docRef: DsrFirestoreDocRef): Promise<number> {
  const snap = await docRef.get();
  if (!snap.exists) return 0;
  await docRef.delete();
  return 1;
}

/**
 * Self-service account deletion across Firebase Auth, Firestore, PostgreSQL, and Azure Blob Storage.
 * Idempotent: safe to retry after partial network failure.
 */
export async function deleteUserAccount(
  params: { uid: string; tenantId: string | null; authTimeSeconds: unknown },
  deps: DsrServiceDeps,
): Promise<AccountDeletionResult> {
  const nowDate = deps.now ? deps.now() : new Date();
  const maxAge = deps.freshAuthMaxAgeSeconds ?? FRESH_AUTH_MAX_AGE_SECONDS;
  assertFreshAuth(params.authTimeSeconds, nowDate, maxAge);

  const db = deps.getDb();
  if (!db) {
    throw new DsrError('Primary data store is temporarily unavailable.', 'STORE_UNAVAILABLE', 503);
  }
  const auth = deps.getAuth();
  if (!auth) {
    throw new DsrError('Authentication service is temporarily unavailable.', 'AUTH_UNAVAILABLE', 503);
  }

  const actionId = `dsr-del-acct-${randomUUID()}`;
  const deletedAt = nowDate.toISOString();
  let firestoreDeletedCount = 0;

  // 1. Resolve tenantId from user doc if not in claims so tenant membership doc is also cleaned.
  let effectiveTenantId = params.tenantId;
  if (!effectiveTenantId) {
    const userDocSnap = await db.collection('users').doc(params.uid).get();
    const userData = userDocSnap.exists ? userDocSnap.data() : undefined;
    if (typeof userData?.tenantId === 'string' && userData.tenantId.trim()) {
      effectiveTenantId = userData.tenantId.trim();
    }
  }

  // 2. Delete tenant-nested user document & mapPresets if present.
  if (effectiveTenantId) {
    const tenantUserRef = db.collection('tenants').doc(effectiveTenantId).collection('users').doc(params.uid);
    firestoreDeletedCount += await deleteCollectionDocsInBatches(db, tenantUserRef.collection('mapPresets'));
    firestoreDeletedCount += await deleteDocIfExists(tenantUserRef);
  }

  // 3. Delete user-owned top-level documents across collections in bounded batches.
  for (const spec of USER_OWNED_COLLECTIONS) {
    firestoreDeletedCount += await deleteQueryInBatches(
      db,
      spec.collection,
      spec.field,
      params.uid,
      spec.subcollection,
    );
  }

  // 4. Delete direct user profile & preference documents.
  for (const col of ['userPreferences', 'layer_preferences', 'user_profiles', 'users'] as const) {
    firestoreDeletedCount += await deleteDocIfExists(db.collection(col).doc(params.uid));
  }

  // 5. Delete PostgreSQL relational rows (idempotent).
  let sqlDeleted = { usersDeleted: 0, surveyBatchesDeleted: 0, inspectionsDeleted: 0 };
  if (await deps.sql.isActive()) {
    sqlDeleted = await deps.sql.deleteUserRows(params.uid);
  }

  // 6. Delete Azure Blob objects under users/{uid}/ (idempotent).
  let blobsDeletedCount = 0;
  if (deps.blob.isConfigured()) {
    const blobResult = await deps.blob.deleteByPrefix(`users/${params.uid}/`);
    blobsDeletedCount = blobResult.deletedCount;
  }

  // 7. Delete Firebase Auth account (idempotent if already removed).
  let authDeleted = false;
  try {
    if (typeof auth.revokeRefreshTokens === 'function') {
      await auth.revokeRefreshTokens(params.uid).catch(() => {});
    }
    await auth.deleteUser(params.uid);
    authDeleted = true;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/user-not-found') {
      authDeleted = false;
    } else {
      throw err;
    }
  }

  // 8. Record minimal, non-PII compliance audit event.
  await writeComplianceAuditEvent(db, {
    actionId,
    action: 'dsr.account_delete',
    actorUid: params.uid,
    resourceType: 'user_account',
    resourceId: params.uid,
    timestamp: deletedAt,
    counts: {
      firestoreDeletedCount,
      sqlUsersDeleted: sqlDeleted.usersDeleted,
      sqlSurveyBatchesDeleted: sqlDeleted.surveyBatchesDeleted,
      sqlInspectionsDeleted: sqlDeleted.inspectionsDeleted,
      blobsDeletedCount,
      authDeleted,
    },
  });

  console.log(
    `[DSR] account_delete completed actionId=${actionId} uid=${sanitizeLogField(params.uid)} firestore=${firestoreDeletedCount} blobs=${blobsDeletedCount}`,
  );

  return {
    actionId,
    deletedAt,
    firestoreDeletedCount,
    sqlDeleted,
    blobsDeletedCount,
    authDeleted,
  };
}

/**
 * Privileged cascading tenant deletion across Firestore subcollections,
 * tenant-scoped collections, PostgreSQL rows, and Azure Blob prefixes.
 * Idempotent: safe to retry after partial network failure.
 */
export async function deleteTenantCascade(
  params: { tenantId: string; actorUid: string },
  deps: DsrServiceDeps,
): Promise<TenantDeletionResult> {
  const cleanTenantId = params.tenantId.trim();
  if (
    !cleanTenantId ||
    cleanTenantId.includes('/') ||
    cleanTenantId.includes('..') ||
    /[\r\n]/.test(cleanTenantId)
  ) {
    throw new DsrError('Invalid tenantId.', 'INVALID_TENANT_ID', 400);
  }

  const db = deps.getDb();
  if (!db) {
    throw new DsrError('Primary data store is temporarily unavailable.', 'STORE_UNAVAILABLE', 503);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const actionId = `dsr-del-tenant-${randomUUID()}`;
  const deletedAt = nowDate.toISOString();
  let firestoreDeletedCount = 0;

  // 1. Delete tenant subcollections (including nested users/{uid}/mapPresets) and tenant doc.
  const tenantRef = db.collection('tenants').doc(cleanTenantId);
  const tenantUsersSnap = await tenantRef.collection('users').limit(FIRESTORE_BATCH_LIMIT).get();
  for (const userDoc of tenantUsersSnap.docs) {
    firestoreDeletedCount += await deleteCollectionDocsInBatches(db, userDoc.ref.collection('mapPresets'));
  }

  for (const sub of TENANT_SUBCOLLECTIONS) {
    if (sub === 'system_internal') {
      const sysRef = tenantRef.collection('system_internal');
      const sysSnap = await sysRef.limit(FIRESTORE_BATCH_LIMIT).get();
      for (const sysDoc of sysSnap.docs) {
        firestoreDeletedCount += await deleteCollectionDocsInBatches(db, sysDoc.ref.collection('auditLogs'));
      }
    }
    firestoreDeletedCount += await deleteCollectionDocsInBatches(db, tenantRef.collection(sub));
  }

  if (typeof db.recursiveDelete === 'function') {
    await db.recursiveDelete(tenantRef);
    firestoreDeletedCount += 1;
  } else {
    firestoreDeletedCount += await deleteDocIfExists(tenantRef);
  }

  // 2. Delete direct subscription doc keyed by tenantId.
  firestoreDeletedCount += await deleteDocIfExists(db.collection('subscriptions').doc(cleanTenantId));

  // 3. Delete all tenant-scoped top-level collections (with nested subcollections).
  for (const spec of TENANT_SCOPED_COLLECTIONS) {
    firestoreDeletedCount += await deleteQueryInBatches(
      db,
      spec.collection,
      'tenantId',
      cleanTenantId,
      spec.subcollection,
    );
  }

  // 4. Detach tenantId from users and user_profiles documents referencing this tenant.
  let usersDetachedCount = 0;
  for (const colName of ['users', 'user_profiles'] as const) {
    for (let i = 0; i < MAX_BATCH_ITERATIONS; i += 1) {
      const snap = await db.collection(colName).where('tenantId', '==', cleanTenantId).limit(FIRESTORE_BATCH_LIMIT).get();
      if (snap.empty || snap.docs.length === 0) break;
      const batch = db.batch();
      for (const d of snap.docs) {
        batch.update(d.ref, { tenantId: null, tenantName: null, updatedAt: deletedAt });
      }
      await batch.commit();
      usersDetachedCount += snap.docs.length;
      if (snap.docs.length < FIRESTORE_BATCH_LIMIT) break;
    }
  }

  // 5. Delete PostgreSQL tenant rows across schema.ts and energySchema.ts.
  let sqlDeleted = {
    propertyNotesDeleted: 0,
    fieldObservationsDeleted: 0,
    propertyLeadsDeleted: 0,
    fieldInspectionsDeleted: 0,
    fieldImportBatchesDeleted: 0,
    assessmentsDeleted: 0,
    usersDetached: 0,
  };
  if (await deps.sql.isActive()) {
    sqlDeleted = await deps.sql.deleteTenantRows(cleanTenantId);
  }

  // 6. Delete Azure Blob objects under tenants/{tenantId}/ and tenant-overlays/{tenantId}/.
  let blobsDeletedCount = 0;
  if (deps.blob.isConfigured()) {
    const primaryBlobs = await deps.blob.deleteByPrefix(`tenants/${cleanTenantId}/`);
    const overlayBlobs = await deps.blob.deleteByPrefix(`tenant-overlays/${cleanTenantId}/`);
    blobsDeletedCount = primaryBlobs.deletedCount + overlayBlobs.deletedCount;
  }

  // 7. Write minimal non-PII compliance audit event.
  await writeComplianceAuditEvent(db, {
    actionId,
    action: 'dsr.tenant_delete',
    actorUid: params.actorUid,
    resourceType: 'tenant',
    resourceId: cleanTenantId,
    timestamp: deletedAt,
    counts: {
      firestoreDeletedCount,
      usersDetachedCount,
      sqlAssessmentsDeleted: sqlDeleted.assessmentsDeleted,
      sqlInspectionsDeleted: sqlDeleted.fieldInspectionsDeleted,
      blobsDeletedCount,
    },
  });

  console.log(
    `[DSR] tenant_delete completed actionId=${actionId} tenantId=${sanitizeLogField(cleanTenantId)} firestore=${firestoreDeletedCount} blobs=${blobsDeletedCount}`,
  );

  return {
    actionId,
    tenantId: cleanTenantId,
    deletedAt,
    firestoreDeletedCount,
    usersDetachedCount,
    sqlDeleted,
    blobsDeletedCount,
  };
}

/**
 * POPIA Section 23 Data Subject Access Export.
 * Compiles all personal data for the authenticated user into a structured JSON bundle.
 */
export async function exportUserPersonalData(
  params: { uid: string },
  deps: DsrServiceDeps,
): Promise<PopiaSection23Export> {
  const db = deps.getDb();
  if (!db) {
    throw new DsrError('Primary data store is temporarily unavailable.', 'STORE_UNAVAILABLE', 503);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const actionId = `dsr-export-${randomUUID()}`;
  const exportedAt = nowDate.toISOString();

  // 1. Firebase Auth profile
  const auth = deps.getAuth();
  const authRecord = auth ? await auth.getUser(params.uid).catch(() => null) : null;

  // 2. Direct user Firestore docs
  const [profileSnap, userSnap, prefsSnap, layerPrefsSnap] = await Promise.all([
    db.collection('user_profiles').doc(params.uid).get(),
    db.collection('users').doc(params.uid).get(),
    db.collection('userPreferences').doc(params.uid).get(),
    db.collection('layer_preferences').doc(params.uid).get(),
  ]);

  const prefsData = prefsSnap.exists ? (prefsSnap.data() ?? null) : null;
  const objectionRaw = prefsData?.processingObjection as Record<string, unknown> | undefined;
  const processingObjection: ProcessingObjectionRecord = {
    objected: objectionRaw?.objected === true,
    scope: 'optional_analytics_and_profiling',
    updatedAt: typeof objectionRaw?.updatedAt === 'string' ? objectionRaw.updatedAt : exportedAt,
  };

  // 3. User-owned Firestore collections (bounded per collection)
  const firestoreCollections: Record<string, Record<string, unknown>[]> = {};
  for (const spec of USER_OWNED_COLLECTIONS) {
    const snap = await db.collection(spec.collection).where(spec.field, '==', params.uid).limit(500).get();
    if (!snap.empty && snap.docs.length > 0) {
      firestoreCollections[spec.collection] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() ?? {}),
      }));
    }
  }

  // 4. PostgreSQL relational records
  let relationalRecords: PopiaSection23Export['data']['relationalRecords'] = {
    user: null,
    propertyNotes: [],
    fieldObservations: [],
    propertyLeads: [],
    fieldImportBatches: [],
    fieldInspections: [],
  };
  if (await deps.sql.isActive()) {
    relationalRecords = await deps.sql.exportUserRows(params.uid);
  }

  // 5. Azure Blob uploaded files inventory
  let uploadedFiles: Array<{ name: string; contentLength: number | null; lastModified: string | null }> = [];
  if (deps.blob.isConfigured()) {
    uploadedFiles = await deps.blob.listByPrefix(`users/${params.uid}/`);
  }

  // 6. Minimal non-PII compliance audit event
  await writeComplianceAuditEvent(db, {
    actionId,
    action: 'dsr.data_export',
    actorUid: params.uid,
    resourceType: 'user_account',
    resourceId: params.uid,
    timestamp: exportedAt,
    counts: {
      collectionCount: Object.keys(firestoreCollections).length,
      uploadedFilesCount: uploadedFiles.length,
    },
  });

  console.log(`[DSR] data_export completed actionId=${actionId} uid=${sanitizeLogField(params.uid)}`);

  return {
    schemaVersion: '1.0',
    legalBasis: 'POPIA Section 23',
    actionId,
    exportedAt,
    subjectUid: params.uid,
    data: {
      authentication: authRecord,
      profile: profileSnap.exists ? (profileSnap.data() ?? null) : null,
      userMirror: userSnap.exists ? (userSnap.data() ?? null) : null,
      preferences: prefsData,
      layerPreferences: layerPrefsSnap.exists ? (layerPrefsSnap.data() ?? null) : null,
      processingObjection,
      firestoreCollections,
      relationalRecords,
      uploadedFiles,
    },
  };
}

/**
 * Read current POPIA Section 11(3) processing objection state for the authenticated user.
 */
export async function getProcessingObjection(
  uid: string,
  deps: DsrServiceDeps,
): Promise<ProcessingObjectionRecord> {
  const db = deps.getDb();
  if (!db) {
    throw new DsrError('Primary data store is temporarily unavailable.', 'STORE_UNAVAILABLE', 503);
  }

  const snap = await db.collection('userPreferences').doc(uid).get();
  const data = snap.exists ? snap.data() : undefined;
  const raw = data?.processingObjection as Record<string, unknown> | undefined;

  return {
    objected: raw?.objected === true,
    scope: 'optional_analytics_and_profiling',
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

/**
 * POPIA Section 11(3) processing objection update.
 * Stores the preference in userPreferences/{uid} (and mirrors on user_profiles/{uid})
 * and records a minimal non-PII compliance audit event.
 */
export async function setProcessingObjection(
  params: { uid: string; objected: boolean },
  deps: DsrServiceDeps,
): Promise<{ actionId: string; objection: ProcessingObjectionRecord }> {
  const db = deps.getDb();
  if (!db) {
    throw new DsrError('Primary data store is temporarily unavailable.', 'STORE_UNAVAILABLE', 503);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const updatedAt = nowDate.toISOString();
  const actionId = `dsr-obj-${randomUUID()}`;
  const objection: ProcessingObjectionRecord = {
    objected: params.objected,
    scope: 'optional_analytics_and_profiling',
    updatedAt,
  };

  await db.collection('userPreferences').doc(params.uid).set(
    {
      processingObjection: objection,
      analyticsOptOut: params.objected,
      updatedAt,
    },
    { merge: true },
  );

  // Mirror minimal boolean flag on user_profiles/{uid} for fast client reads.
  await db.collection('user_profiles').doc(params.uid).set(
    {
      processingObjection: params.objected,
      updatedAt,
    },
    { merge: true },
  );

  await writeComplianceAuditEvent(db, {
    actionId,
    action: 'dsr.processing_objection',
    actorUid: params.uid,
    resourceType: 'user_preferences',
    resourceId: params.uid,
    timestamp: updatedAt,
    counts: {
      objected: params.objected,
    },
  });

  const objectedLabel = params.objected === true ? 'true' : 'false';
  console.log(
    `[DSR] processing_objection updated actionId=${actionId} uid=${sanitizeLogField(params.uid)} objected=${objectedLabel}`,
  );

  return { actionId, objection };
}

/**
 * Purge expired relational rows and stale transient Azure blobs per published retention windows.
 */
export async function purgeExpiredRelationalAndBlobRecords(
  params: { actorUid: string },
  deps: DsrServiceDeps,
): Promise<{
  actionId: string;
  executedAt: string;
  expiredBatchesDeleted: number;
  expiredBlobsDeleted: number;
}> {
  const db = deps.getDb();
  const nowDate = deps.now ? deps.now() : new Date();
  const actionId = `ret-purge-${randomUUID()}`;
  const executedAt = nowDate.toISOString();

  const sqlCutoff = computeExpiryDate(-RETENTION_WINDOWS_DAYS.fieldImportBatches, nowDate);
  const blobCutoff = computeExpiryDate(-RETENTION_WINDOWS_DAYS.transientBlobs, nowDate);

  let expiredBatchesDeleted = 0;
  if (await deps.sql.isActive()) {
    const sqlRes = await deps.sql.purgeExpiredRows(sqlCutoff);
    expiredBatchesDeleted = sqlRes.expiredBatchesDeleted;
  }

  let expiredBlobsDeleted = 0;
  if (deps.blob.isConfigured()) {
    const tempRes = await deps.blob.purgeExpiredByPrefix('temp/', blobCutoff);
    const exportRes = await deps.blob.purgeExpiredByPrefix('exports/', blobCutoff);
    expiredBlobsDeleted = tempRes.deletedCount + exportRes.deletedCount;
  }

  if (db) {
    await writeComplianceAuditEvent(db, {
      actionId,
      action: 'retention.purge_run',
      actorUid: params.actorUid,
      resourceType: 'retention_policy',
      resourceId: 'scheduled_or_admin',
      timestamp: executedAt,
      counts: {
        expiredBatchesDeleted,
        expiredBlobsDeleted,
      },
    });
  }

  console.log(
    `[RETENTION] purge_run completed actionId=${actionId} sqlBatches=${expiredBatchesDeleted} blobs=${expiredBlobsDeleted}`,
  );

  return {
    actionId,
    executedAt,
    expiredBatchesDeleted,
    expiredBlobsDeleted,
  };
}

/**
 * Production Drizzle PostgreSQL adapter implementing DsrSqlAdapter.
 */
export function createDrizzleSqlAdapter(): DsrSqlAdapter {
  const isActive = async (): Promise<boolean> => {
    if (!process.env.SQL_HOST) return false;
    try {
      await sqlDb.select({ id: sqlSchema.users.id }).from(sqlSchema.users).limit(1);
      return true;
    } catch {
      return false;
    }
  };

  return {
    isActive,
    async deleteUserRows(uid: string) {
      const deletedInspections = await sqlDb
        .delete(sqlSchema.fieldInspections)
        .where(eq(sqlSchema.fieldInspections.surveyorUserId, uid))
        .returning({ id: sqlSchema.fieldInspections.id });

      const deletedBatches = await sqlDb
        .delete(sqlSchema.fieldImportBatches)
        .where(eq(sqlSchema.fieldImportBatches.surveyorUserId, uid))
        .returning({ id: sqlSchema.fieldImportBatches.id });

      // Deleting users cascades to property_notes, field_observations, and property_leads.
      const deletedUsers = await sqlDb
        .delete(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, uid))
        .returning({ id: sqlSchema.users.id });

      return {
        usersDeleted: deletedUsers.length,
        surveyBatchesDeleted: deletedBatches.length,
        inspectionsDeleted: deletedInspections.length,
      };
    },
    async deleteTenantRows(tenantId: string) {
      const [
        deletedNotes,
        deletedObs,
        deletedLeads,
        deletedInspections,
        deletedBatches,
        deletedAssessments,
        detachedUsers,
      ] = await Promise.all([
        sqlDb
          .delete(sqlSchema.propertyNotes)
          .where(eq(sqlSchema.propertyNotes.tenantId, tenantId))
          .returning({ id: sqlSchema.propertyNotes.id }),
        sqlDb
          .delete(sqlSchema.fieldObservations)
          .where(eq(sqlSchema.fieldObservations.tenantId, tenantId))
          .returning({ id: sqlSchema.fieldObservations.id }),
        sqlDb
          .delete(sqlSchema.propertyLeads)
          .where(eq(sqlSchema.propertyLeads.tenantId, tenantId))
          .returning({ id: sqlSchema.propertyLeads.id }),
        sqlDb
          .delete(sqlSchema.fieldInspections)
          .where(eq(sqlSchema.fieldInspections.tenantId, tenantId))
          .returning({ id: sqlSchema.fieldInspections.id }),
        sqlDb
          .delete(sqlSchema.fieldImportBatches)
          .where(eq(sqlSchema.fieldImportBatches.tenantId, tenantId))
          .returning({ id: sqlSchema.fieldImportBatches.id }),
        sqlDb
          .delete(energySchema.assessments)
          .where(eq(energySchema.assessments.tenantId, tenantId))
          .returning({ id: energySchema.assessments.id }),
        sqlDb
          .update(sqlSchema.users)
          .set({ tenantId: null })
          .where(eq(sqlSchema.users.tenantId, tenantId))
          .returning({ id: sqlSchema.users.id }),
      ]);

      return {
        propertyNotesDeleted: deletedNotes.length,
        fieldObservationsDeleted: deletedObs.length,
        propertyLeadsDeleted: deletedLeads.length,
        fieldInspectionsDeleted: deletedInspections.length,
        fieldImportBatchesDeleted: deletedBatches.length,
        assessmentsDeleted: deletedAssessments.length,
        usersDetached: detachedUsers.length,
      };
    },
    async exportUserRows(uid: string) {
      const userRows = await sqlDb
        .select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, uid))
        .limit(1);
      const userRow = userRows[0] ?? null;

      const [notes, observations, leads, batches, inspections] = await Promise.all([
        userRow
          ? sqlDb.select().from(sqlSchema.propertyNotes).where(eq(sqlSchema.propertyNotes.userId, userRow.id)).limit(500)
          : Promise.resolve([]),
        userRow
          ? sqlDb.select().from(sqlSchema.fieldObservations).where(eq(sqlSchema.fieldObservations.userId, userRow.id)).limit(500)
          : Promise.resolve([]),
        userRow
          ? sqlDb.select().from(sqlSchema.propertyLeads).where(eq(sqlSchema.propertyLeads.userId, userRow.id)).limit(500)
          : Promise.resolve([]),
        sqlDb
          .select()
          .from(sqlSchema.fieldImportBatches)
          .where(eq(sqlSchema.fieldImportBatches.surveyorUserId, uid))
          .limit(500),
        sqlDb
          .select()
          .from(sqlSchema.fieldInspections)
          .where(eq(sqlSchema.fieldInspections.surveyorUserId, uid))
          .limit(500),
      ]);

      return {
        user: userRow as Record<string, unknown> | null,
        propertyNotes: notes as Record<string, unknown>[],
        fieldObservations: observations as Record<string, unknown>[],
        propertyLeads: leads as Record<string, unknown>[],
        fieldImportBatches: batches as Record<string, unknown>[],
        fieldInspections: inspections as Record<string, unknown>[],
      };
    },
    async purgeExpiredRows(cutoffDate: Date) {
      const deleted = await sqlDb
        .delete(sqlSchema.fieldImportBatches)
        .where(lt(sqlSchema.fieldImportBatches.importedAt, cutoffDate))
        .returning({ id: sqlSchema.fieldImportBatches.id });
      return { expiredBatchesDeleted: deleted.length };
    },
  };
}

/**
 * Production Azure Blob Storage adapter implementing DsrBlobAdapter.
 */
export function createAzureBlobAdapter(
  getConfig: () => { connectionString: string; account: string; container: string } | null,
  loadSdk: () => Promise<typeof import('@azure/storage-blob') | null>,
): DsrBlobAdapter {
  return {
    isConfigured: () => Boolean(getConfig()),
    async listByPrefix(prefix: string) {
      const cfg = getConfig();
      if (!cfg) return [];
      const sdk = await loadSdk();
      if (!sdk) return [];
      const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
      const container = service.getContainerClient(cfg.container);
      const results: Array<{ name: string; contentLength: number | null; lastModified: string | null }> = [];
      for await (const blob of container.listBlobsFlat({ prefix })) {
        results.push({
          name: blob.name,
          contentLength: typeof blob.properties.contentLength === 'number' ? blob.properties.contentLength : null,
          lastModified: blob.properties.lastModified ? blob.properties.lastModified.toISOString() : null,
        });
        if (results.length >= 1000) break;
      }
      return results;
    },
    async deleteByPrefix(prefix: string) {
      const cfg = getConfig();
      if (!cfg) return { deletedCount: 0 };
      const sdk = await loadSdk();
      if (!sdk) return { deletedCount: 0 };
      const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
      const container = service.getContainerClient(cfg.container);
      let deletedCount = 0;
      for await (const blob of container.listBlobsFlat({ prefix })) {
        const res = await container.getBlockBlobClient(blob.name).deleteIfExists();
        if (res.succeeded) deletedCount += 1;
      }
      return { deletedCount };
    },
    async purgeExpiredByPrefix(prefix: string, cutoffDate: Date) {
      const cfg = getConfig();
      if (!cfg) return { deletedCount: 0 };
      const sdk = await loadSdk();
      if (!sdk) return { deletedCount: 0 };
      const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
      const container = service.getContainerClient(cfg.container);
      let deletedCount = 0;
      for await (const blob of container.listBlobsFlat({ prefix })) {
        const lastMod = blob.properties.lastModified;
        if (lastMod && lastMod.getTime() < cutoffDate.getTime()) {
          const res = await container.getBlockBlobClient(blob.name).deleteIfExists();
          if (res.succeeded) deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}
