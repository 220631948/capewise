/**
 * ============================================================
 * FILE: src/server/services/cascadingDeletionService.ts
 * PURPOSE:
 *   Multi-store cascading deletion engine for Phase 1 privacy and tenant
 *   offboarding. Deletes user accounts and organization tenants across
 *   Firestore, PostgreSQL, Azure Blob Storage, and Firebase Auth without
 *   leaving orphaned records.
 *
 * RESPONSIBILITIES:
 *   - Delete user-owned Firestore documents and nested subcollections in bounded batches
 *   - Delete tenant documents, subcollections, tenant-scoped collections, and detach member bindings
 *   - Invoke PostgreSQL cascading deletion helpers (when SQL is configured)
 *   - Delete Azure Blob Storage objects under users/{uid}/ or tenants/{tenantId}/ prefixes
 *   - Delete Firebase Auth accounts last so transient upstream errors remain retryable
 *
 * ARCHITECTURE ROLE:
 *   Dependency-injected service consumed by cascadingDeletionRoutes.ts and server.ts.
 *   Contains zero live Firebase/SQL/Azure initialization at import time so unit tests
 *   can exercise every store path offline.
 *
 * KEY ELEMENTS:
 *   - deleteUserAccountCascade, deleteTenantCascade
 *   - USER_OWNER_UID_COLLECTIONS, TENANT_SCOPED_COLLECTIONS, TENANT_SUBCOLLECTIONS
 *   - CascadingDeletionDeps, AccountDeletionSummary, TenantDeletionSummary
 *
 * DEPENDENCIES:
 *   - None at runtime (all store clients injected via CascadingDeletionDeps)
 *
 * DATA FLOW:
 *   Input: Verified uid or tenantId + injected store clients
 *   Output: Structured deletion summary counts per store
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Phase 1 cascading account and tenant deletion.
 *
 * AI AGENT NOTES:
 *   - Never delete immutable audit logs or platform-wide statutory report seals.
 *   - Never log raw emails, names, or user message content.
 * ============================================================
 */

export interface AzureStorageConfigLike {
  connectionString: string;
  account: string;
  container: string;
}

export interface SqlDeletionSummaryLike {
  skipped: boolean;
  deletedRows: number;
}

export interface AzureBlobDeletionSummary {
  skipped: boolean;
  deletedCount: number;
}

export interface AccountDeletionSummary {
  firestoreDocsDeleted: number;
  sql: SqlDeletionSummaryLike;
  azureBlobs: AzureBlobDeletionSummary;
  firebaseAuthDeleted: boolean;
}

export interface TenantDeletionSummary {
  firestoreDocsDeleted: number;
  detachedMembers: number;
  sql: SqlDeletionSummaryLike;
  azureBlobs: AzureBlobDeletionSummary;
}

export interface CascadingDeletionDeps {
  getDb: () => any;
  getAdminAuth: () => any;
  getAzureStorageConfig: () => AzureStorageConfigLike | null;
  loadAzureBlobSdk?: () => Promise<typeof import('@azure/storage-blob') | null>;
  deleteUserSqlRecords: (uid: string) => Promise<SqlDeletionSummaryLike>;
  deleteTenantSqlRecords: (tenantId: string) => Promise<SqlDeletionSummaryLike>;
}

const FIRESTORE_DELETE_BATCH_SIZE = 400;
const MAX_DELETE_BATCH_ITERATIONS = 250;

export const USER_DIRECT_DOC_COLLECTIONS: readonly string[] = [
  'users',
  'user_profiles',
  'userPreferences',
  'layer_preferences',
];

export const USER_OWNER_UID_COLLECTIONS: readonly string[] = [
  'saved_projects',
  'drawings',
  'annotations',
  'saved_views',
  'bookmarks',
  'deals',
  'tasks',
  'watchlists',
  'match_logs',
  'project_evidence',
  'property_attachments',
  'jobs',
  'gis_reports',
  'property_notes',
  'field_observations',
  'property_leads',
];

export const USER_OWNER_ID_SUBCOLLECTION_PARENTS: ReadonlyArray<{
  collection: string;
  subcollection: string;
}> = [
  { collection: 'imported_geojson', subcollection: 'features' },
  { collection: 'import_jobs', subcollection: 'rows' },
];

export const TENANT_SUBCOLLECTIONS: readonly string[] = [
  'roles',
  'config',
  'system_internal',
  'api_keys',
  'apiKeys',
  'overlays',
  'branding',
];

export const TENANT_SCOPED_COLLECTIONS: readonly string[] = [
  'saved_projects',
  'drawings',
  'annotations',
  'saved_views',
  'bookmarks',
  'deals',
  'erfs',
  'source_catalog',
  'jobs',
  'participatory_submissions',
  'property_notes',
  'field_observations',
  'property_leads',
  'propertyEnrichment',
  'gis_reports',
  'placeCache',
  'tenant_invites',
  'property_data',
];

async function deleteCollectionRefInBatches(db: any, colRef: any): Promise<number> {
  if (!colRef) return 0;
  let totalDeleted = 0;

  for (let i = 0; i < MAX_DELETE_BATCH_ITERATIONS; i++) {
    const queryRef = typeof colRef.limit === 'function' ? colRef.limit(FIRESTORE_DELETE_BATCH_SIZE) : colRef;
    const snap = await queryRef.get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    if (docs.length === 0) break;

    if (typeof db.batch === 'function') {
      const batch = db.batch();
      for (const docSnap of docs) {
        batch.delete(docSnap.ref);
      }
      await batch.commit();
    } else {
      for (const docSnap of docs) {
        await docSnap.ref.delete();
      }
    }

    totalDeleted += docs.length;
    if (docs.length < FIRESTORE_DELETE_BATCH_SIZE) break;
  }

  return totalDeleted;
}

async function deleteQueryInBatches(
  db: any,
  collectionName: string,
  field: string,
  value: string,
  subcollectionName?: string,
): Promise<number> {
  let totalDeleted = 0;

  for (let i = 0; i < MAX_DELETE_BATCH_ITERATIONS; i++) {
    const colRef = db.collection(collectionName);
    if (!colRef || typeof colRef.where !== 'function') break;
    const queryRef = colRef.where(field, '==', value).limit(FIRESTORE_DELETE_BATCH_SIZE);
    const snap = await queryRef.get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    if (docs.length === 0) break;

    if (subcollectionName) {
      for (const docSnap of docs) {
        if (docSnap.ref && typeof docSnap.ref.collection === 'function') {
          totalDeleted += await deleteCollectionRefInBatches(db, docSnap.ref.collection(subcollectionName));
        }
      }
    }

    if (typeof db.batch === 'function') {
      const batch = db.batch();
      for (const docSnap of docs) {
        batch.delete(docSnap.ref);
      }
      await batch.commit();
    } else {
      for (const docSnap of docs) {
        await docSnap.ref.delete();
      }
    }

    totalDeleted += docs.length;
    if (docs.length < FIRESTORE_DELETE_BATCH_SIZE) break;
  }

  return totalDeleted;
}

async function deleteAzureBlobsByPrefix(
  prefix: string,
  deps: Pick<CascadingDeletionDeps, 'getAzureStorageConfig' | 'loadAzureBlobSdk'>,
): Promise<AzureBlobDeletionSummary> {
  const cfg = deps.getAzureStorageConfig();
  if (!cfg) {
    return { skipped: true, deletedCount: 0 };
  }

  const sdk = deps.loadAzureBlobSdk
    ? await deps.loadAzureBlobSdk()
    : await import('@azure/storage-blob').catch(() => null);
  if (!sdk) {
    return { skipped: true, deletedCount: 0 };
  }

  const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
  const containerClient = service.getContainerClient(cfg.container);
  let deletedCount = 0;

  for await (const blob of containerClient.listBlobsFlat({ prefix })) {
    const result = await containerClient.getBlockBlobClient(blob.name).deleteIfExists();
    if (result?.succeeded !== false) {
      deletedCount += 1;
    }
  }

  return { skipped: false, deletedCount };
}

/**
 * Cascades self-service account deletion across Firestore, PostgreSQL,
 * Azure Blob Storage, and Firebase Authentication.
 */
export async function deleteUserAccountCascade(
  uid: string,
  tenantId: string | null | undefined,
  deps: CascadingDeletionDeps,
): Promise<AccountDeletionSummary> {
  const db = deps.getDb();
  if (!db) {
    throw new Error('Firestore Admin client is unavailable.');
  }

  let firestoreDocsDeleted = 0;

  // 1. Delete user-owned Firestore documents across all user-scoped collections
  for (const collectionName of USER_OWNER_UID_COLLECTIONS) {
    firestoreDocsDeleted += await deleteQueryInBatches(db, collectionName, 'ownerUid', uid);
  }

  // 2. Delete user-owned collections that store ownerId + subcollections
  for (const { collection, subcollection } of USER_OWNER_ID_SUBCOLLECTION_PARENTS) {
    firestoreDocsDeleted += await deleteQueryInBatches(db, collection, 'ownerId', uid, subcollection);
  }

  // 3. Delete tenant-nested map presets if caller belongs to a tenant
  const cleanTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (cleanTenantId) {
    const tenantUserRef = db.collection('tenants').doc(cleanTenantId).collection('users').doc(uid);
    if (typeof tenantUserRef.collection === 'function') {
      firestoreDocsDeleted += await deleteCollectionRefInBatches(db, tenantUserRef.collection('mapPresets'));
    }
    if (typeof tenantUserRef.delete === 'function') {
      await tenantUserRef.delete();
      firestoreDocsDeleted += 1;
    }
  }

  // 4. Delete direct UID-keyed documents (users, user_profiles, userPreferences, layer_preferences)
  for (const collectionName of USER_DIRECT_DOC_COLLECTIONS) {
    const docRef = db.collection(collectionName).doc(uid);
    const snap = typeof docRef.get === 'function' ? await docRef.get() : { exists: true };
    if (snap?.exists !== false) {
      await docRef.delete();
      firestoreDocsDeleted += 1;
    }
  }

  // 5. Delete PostgreSQL relational rows (users + cascading notes/observations/leads/surveys)
  const sqlSummary = await deps.deleteUserSqlRecords(uid);

  // 6. Delete user-scoped Azure Blob Storage uploads under users/{uid}/
  const azureBlobs = await deleteAzureBlobsByPrefix(`users/${uid}/`, deps);

  // 7. Delete Firebase Auth identity last so transient upstream errors remain retryable
  const adminAuth = deps.getAdminAuth();
  if (!adminAuth) {
    throw new Error('Firebase Admin Auth client is unavailable.');
  }

  let firebaseAuthDeleted = false;
  try {
    await adminAuth.deleteUser(uid);
    firebaseAuthDeleted = true;
  } catch (err: any) {
    if (err?.code === 'auth/user-not-found') {
      firebaseAuthDeleted = false;
    } else {
      throw err;
    }
  }

  return {
    firestoreDocsDeleted,
    sql: sqlSummary,
    azureBlobs,
    firebaseAuthDeleted,
  };
}

/**
 * Cascades organization/tenant deletion across Firestore subcollections,
 * tenant-scoped Firestore collections, member bindings/claims, PostgreSQL tables,
 * and Azure Blob Storage under tenants/{tenantId}/.
 */
export async function deleteTenantCascade(
  tenantId: string,
  deps: CascadingDeletionDeps,
): Promise<TenantDeletionSummary> {
  const db = deps.getDb();
  if (!db) {
    throw new Error('Firestore Admin client is unavailable.');
  }

  const adminAuth = deps.getAdminAuth();
  let firestoreDocsDeleted = 0;
  let detachedMembers = 0;

  // 1. Delete tenant-scoped top-level Firestore collections
  for (const collectionName of TENANT_SCOPED_COLLECTIONS) {
    firestoreDocsDeleted += await deleteQueryInBatches(db, collectionName, 'tenantId', tenantId);
  }

  // 2. Delete tenant-scoped collections with subcollections
  for (const { collection, subcollection } of USER_OWNER_ID_SUBCOLLECTION_PARENTS) {
    firestoreDocsDeleted += await deleteQueryInBatches(db, collection, 'tenantId', tenantId, subcollection);
  }

  // 3. Delete subscription document keyed by tenantId
  const subscriptionRef = db.collection('subscriptions').doc(tenantId);
  const subSnap = typeof subscriptionRef.get === 'function' ? await subscriptionRef.get() : { exists: false };
  if (subSnap?.exists) {
    await subscriptionRef.delete();
    firestoreDocsDeleted += 1;
  }

  // 4. Delete tenant subcollections (including nested users/{uid}/mapPresets) and tenants/{tenantId}
  const tenantRef = db.collection('tenants').doc(tenantId);
  for (const subName of TENANT_SUBCOLLECTIONS) {
    if (typeof tenantRef.collection === 'function') {
      firestoreDocsDeleted += await deleteCollectionRefInBatches(db, tenantRef.collection(subName));
    }
  }

  if (typeof tenantRef.collection === 'function') {
    const tenantUsersCol = tenantRef.collection('users');
    const userDocRefs: any[] =
      typeof tenantUsersCol.listDocuments === 'function'
        ? await tenantUsersCol.listDocuments()
        : ((await tenantUsersCol.get())?.docs || []).map((d: any) => d.ref);

    for (const userDocRef of userDocRefs) {
      if (typeof userDocRef.collection === 'function') {
        firestoreDocsDeleted += await deleteCollectionRefInBatches(db, userDocRef.collection('mapPresets'));
      }
      if (typeof userDocRef.delete === 'function') {
        await userDocRef.delete();
        firestoreDocsDeleted += 1;
      }
    }
  }

  const tenantSnap = typeof tenantRef.get === 'function' ? await tenantRef.get() : { exists: true };
  if (tenantSnap?.exists !== false) {
    await tenantRef.delete();
    firestoreDocsDeleted += 1;
  }

  // 5. Detach member user profiles and clear stale tenantId Firebase Auth custom claims
  const seenMemberUids = new Set<string>();
  for (const memberCollection of ['users', 'user_profiles'] as const) {
    const colRef = db.collection(memberCollection);
    if (!colRef || typeof colRef.where !== 'function') continue;

    for (let i = 0; i < MAX_DELETE_BATCH_ITERATIONS; i++) {
      const snap = await colRef.where('tenantId', '==', tenantId).limit(FIRESTORE_DELETE_BATCH_SIZE).get();
      const docs = Array.isArray(snap?.docs) ? snap.docs : [];
      if (docs.length === 0) break;

      const batch = typeof db.batch === 'function' ? db.batch() : null;
      for (const docSnap of docs) {
        const data = (typeof docSnap.data === 'function' ? docSnap.data() : {}) || {};
        const uid = typeof data.uid === 'string' && data.uid ? data.uid : docSnap.id;
        const isSuper =
          data.isSuperAdmin === true ||
          data.superadmin === true ||
          data.role === 'super_admin' ||
          data.role === 'superadmin';
        const patch: Record<string, unknown> = { tenantId: null };
        if (!isSuper) {
          patch.role = 'standard_user';
        }
        if (batch) {
          batch.set(docSnap.ref, patch, { merge: true });
        } else if (typeof docSnap.ref.set === 'function') {
          await docSnap.ref.set(patch, { merge: true });
        }
        if (uid && !seenMemberUids.has(uid)) {
          seenMemberUids.add(uid);
        }
      }
      if (batch) {
        await batch.commit();
      }
      if (docs.length < FIRESTORE_DELETE_BATCH_SIZE) break;
    }
  }

  if (adminAuth && typeof adminAuth.getUser === 'function' && typeof adminAuth.setCustomUserClaims === 'function') {
    for (const uid of seenMemberUids) {
      try {
        const userRecord = await adminAuth.getUser(uid);
        const existingClaims = (userRecord?.customClaims || {}) as Record<string, unknown>;
        if (existingClaims.tenantId === tenantId) {
          const isSuper =
            existingClaims.isSuperAdmin === true ||
            existingClaims.superadmin === true ||
            existingClaims.role === 'super_admin' ||
            existingClaims.role === 'superadmin';
          await adminAuth.setCustomUserClaims(uid, {
            ...existingClaims,
            tenantId: null,
            ...(isSuper ? {} : { role: 'standard_user' }),
          });
        }
      } catch (err: any) {
        if (err?.code !== 'auth/user-not-found') {
          throw err;
        }
      }
    }
  }
  detachedMembers = seenMemberUids.size;

  // 6. Delete tenant-scoped PostgreSQL rows across src/db/schema.ts and energySchema.ts
  const sqlSummary = await deps.deleteTenantSqlRecords(tenantId);

  // 7. Delete tenant-scoped Azure Blob Storage objects under tenants/{tenantId}/
  const azureBlobs = await deleteAzureBlobsByPrefix(`tenants/${tenantId}/`, deps);

  return {
    firestoreDocsDeleted,
    detachedMembers,
    sql: sqlSummary,
    azureBlobs,
  };
}
