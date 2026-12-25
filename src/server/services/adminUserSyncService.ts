/**
 * ============================================================
 * FILE: src/server/services/adminUserSyncService.ts
 * PURPOSE:
 *   Batched, paginated, diff-aware backend helpers for super-admin
 *   user diagnostics, identity mismatch reconciliation, and bulk
 *   role synchronization across Firebase Auth, Firestore, and PostgreSQL.
 *
 * RESPONSIBILITIES:
 *   - Paginate Firebase Auth listUsers(1000, pageToken) across all accounts
 *   - Batch-read Firestore user_profiles via chunked db.getAll(...)
 *   - Compute desired role, tenantId, and isSuperAdmin using claims-first
 *     precedence and skip no-op Auth and Firestore writes
 *   - Execute required setCustomUserClaims RPCs with bounded concurrency
 *   - Commit Firestore user_profiles and users writes in db.batch() chunks
 *     strictly below the 500-operation Firestore limit
 *   - Execute SQL user upserts as chunked multi-row onConflictDoUpdate
 *     statements and group legacy usr- SQL updates into a single transaction
 *   - Concurrently fetch Auth, SQL, and field-projected Firestore sources
 *     for GET /api/admin/user-mismatch-report
 *
 * ARCHITECTURE ROLE:
 *   Server-side service consumed by super-admin routes in server.ts.
 *
 * KEY ELEMENTS:
 *   - listAllAuthUsers
 *   - batchGetUserProfiles
 *   - computeUserSyncPlan
 *   - upsertSqlUsersInChunks
 *   - syncAdminUserRoles
 *   - fetchMismatchReportSources
 *   - reconcileFixUserMismatchSql
 *
 * DEPENDENCIES:
 *   - drizzle-orm (eq, sql)
 *   - firebase-admin/firestore (FieldValue)
 *
 * DATA FLOW:
 *   Input: Firebase Auth client, Firestore instance, Drizzle SQL client,
 *     and route parameters (usersToSync, desiredRole, superAdminRoles)
 *   Output: Batched sync summaries, diagnostic source snapshots, and
 *     reconciliation action logs
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to replace serial per-user loops and 1,000-user
 *     truncation in admin user sync and diagnostics endpoints.
 *
 * AI AGENT NOTES:
 *   - Keep Firestore batches strictly below 500 writes (max 200 users * 2 = 400 writes).
 *   - Never derive roles or privilege flags from email addresses.
 *   - Never pass undefined fields into Firestore payloads; use explicit null.
 * ============================================================
 */

import { eq, sql } from 'drizzle-orm';
import { FieldValue } from 'firebase-admin/firestore';

export const USER_PROFILE_DIAGNOSTIC_FIELDS = [
  'uid',
  'email',
  'fullName',
  'role',
  'tenantId',
  'tenantName',
  'isSuperAdmin',
] as const;

export const DEFAULT_AUTH_PAGE_SIZE = 1000;
export const DEFAULT_FIRESTORE_READ_CHUNK_SIZE = 200;
export const DEFAULT_FIRESTORE_WRITE_USERS_PER_BATCH = 200; // 200 users * 2 writes = 400 < 500 limit
export const DEFAULT_CLAIMS_CONCURRENCY = 15;
export const DEFAULT_SQL_UPSERT_CHUNK_SIZE = 250;

export interface AuthUserRecordLike {
  uid: string;
  email?: string;
  displayName?: string;
  disabled?: boolean;
  metadata?: {
    creationTime?: string;
    lastSignInTime?: string;
  };
  customClaims?: Record<string, any>;
}

export interface AuthListUsersResultLike {
  users: AuthUserRecordLike[];
  pageToken?: string;
}

export interface AuthClientLike {
  listUsers(maxResults?: number, pageToken?: string): Promise<AuthListUsersResultLike>;
  setCustomUserClaims?(uid: string, customUserClaims: Record<string, any> | null): Promise<void>;
}

export interface FirestoreDocSnapLike {
  id: string;
  exists: boolean;
  data(): Record<string, any> | undefined;
}

export interface FirestoreBatchLike {
  set(docRef: any, data: Record<string, any>, options?: { merge?: boolean }): any;
  commit(): Promise<any>;
}

export interface FirestoreCollectionLike {
  doc(id: string): any;
  select(...fields: string[]): {
    get(): Promise<{ docs: Array<{ id: string; data(): Record<string, any> }> }>;
  };
  get(): Promise<{ docs: Array<{ id: string; data(): Record<string, any> }> }>;
}

export interface FirestoreLike {
  collection(path: string): FirestoreCollectionLike;
  getAll(...docRefs: any[]): Promise<FirestoreDocSnapLike[]>;
  batch(): FirestoreBatchLike;
}

export interface SqlUserRow {
  id: number;
  uid: string;
  email: string;
  tenantId?: string | null;
  createdAt?: any;
}

export interface SqlUsersTableLike {
  id: any;
  uid: any;
  email: any;
}

export interface SqlDbLike {
  select(): {
    from(table: any): PromiseLike<any[]>;
  };
  insert(table: any): {
    values(rows: Array<{ uid: string; email: string }>): {
      onConflictDoUpdate(config: { target: any; set: Record<string, any> }): PromiseLike<any>;
    };
  };
  update(table: any): {
    set(values: Record<string, any>): {
      where(condition: any): PromiseLike<any>;
    };
  };
  transaction<T>(fn: (tx: Pick<SqlDbLike, 'update' | 'insert' | 'select'>) => Promise<T>): Promise<T>;
}

export interface UserSyncPlan {
  uid: string;
  email: string;
  displayLabel: string;
  currentClaims: Record<string, any>;
  effectiveRole: string;
  isSuperRole: boolean;
  fsIsSuperAdmin: boolean;
  tenantId: string | null;
  needsAuthUpdate: boolean;
  needsFirestoreUpdate: boolean;
}

export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  if (chunkSize <= 0) {
    throw new Error(`chunkSize must be positive, received ${chunkSize}`);
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

/**
 * Paginates Firebase Auth listUsers(1000, pageToken) until pageToken is exhausted.
 */
export async function listAllAuthUsers(
  authClient: Pick<AuthClientLike, 'listUsers'>,
  pageSize = DEFAULT_AUTH_PAGE_SIZE,
): Promise<AuthUserRecordLike[]> {
  const allUsers: AuthUserRecordLike[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const result = await authClient.listUsers(pageSize, pageToken);
    if (Array.isArray(result.users) && result.users.length > 0) {
      allUsers.push(...result.users);
    }
    const nextPageToken = result.pageToken || undefined;
    if (nextPageToken && nextPageToken === pageToken) {
      break;
    }
    pageToken = nextPageToken;
  } while (pageToken);

  return allUsers;
}

/**
 * Batch-reads Firestore user_profiles documents using chunked db.getAll calls.
 */
export async function batchGetUserProfiles(
  db: FirestoreLike | null | undefined,
  uids: readonly string[],
  chunkSize = DEFAULT_FIRESTORE_READ_CHUNK_SIZE,
): Promise<Map<string, Record<string, any> | null>> {
  const profileMap = new Map<string, Record<string, any> | null>();
  if (!db || uids.length === 0) {
    return profileMap;
  }

  const uniqueUids = Array.from(new Set(uids));
  const collectionRef = db.collection('user_profiles');
  const chunks = chunkArray(uniqueUids, chunkSize);

  for (const chunk of chunks) {
    try {
      const refs = chunk.map((uid) => collectionRef.doc(uid));
      const snapshots = await db.getAll(...refs);
      for (const snap of snapshots) {
        profileMap.set(snap.id, snap.exists ? (snap.data() || null) : null);
      }
    } catch (err) {
      console.warn(
        '[ADMIN_USER_SYNC] Batch user_profiles read chunk failed:',
        err instanceof Error ? err.message : String(err),
      );
      for (const uid of chunk) {
        if (!profileMap.has(uid)) {
          profileMap.set(uid, null);
        }
      }
    }
  }

  return profileMap;
}

/**
 * Computes desired role, tenantId, and isSuperAdmin flags using claims-first
 * precedence and determines whether Auth claims or Firestore profiles differ.
 */
export function computeUserSyncPlan(
  user: AuthUserRecordLike,
  fsData: Record<string, any> | null | undefined,
  desiredRole: string | null | undefined,
  superAdminRoles: readonly string[],
): UserSyncPlan {
  const currentClaims = user.customClaims || {};
  const effectiveRole: string =
    desiredRole || currentClaims.role || fsData?.role || 'standard_user';
  const isSuperRole = superAdminRoles.includes(effectiveRole);
  const fsIsSuperAdmin = effectiveRole === 'super_admin';
  const tenantId: string | null =
    currentClaims.tenantId || fsData?.tenantId || (isSuperRole ? null : 'tenant_companya');

  const currentClaimTenantId = currentClaims.tenantId ?? null;
  const authClaimsMatch =
    currentClaims.role === effectiveRole &&
    currentClaimTenantId === tenantId &&
    currentClaims.isSuperAdmin === isSuperRole;

  const fsTenantId = fsData?.tenantId ?? null;
  const firestoreMatches =
    Boolean(fsData) &&
    fsData?.role === effectiveRole &&
    fsTenantId === tenantId &&
    fsData?.isSuperAdmin === fsIsSuperAdmin;

  return {
    uid: user.uid,
    email: user.email || `${user.uid}@companya.com`,
    displayLabel: user.email || user.uid,
    currentClaims,
    effectiveRole,
    isSuperRole,
    fsIsSuperAdmin,
    tenantId,
    needsAuthUpdate: !authClaimsMatch,
    needsFirestoreUpdate: !firestoreMatches,
  };
}

/**
 * Executes chunked multi-row SQL upserts into sqlUsersTable.
 */
export async function upsertSqlUsersInChunks(
  sqlDb: Pick<SqlDbLike, 'insert'>,
  sqlUsersTable: Pick<SqlUsersTableLike, 'uid'>,
  rows: ReadonlyArray<{ uid: string; email: string }>,
  chunkSize = DEFAULT_SQL_UPSERT_CHUNK_SIZE,
): Promise<{ totalRows: number; chunkCount: number }> {
  if (rows.length === 0) {
    return { totalRows: 0, chunkCount: 0 };
  }

  // Deduplicate by uid so a single INSERT ... ON CONFLICT DO UPDATE statement
  // never targets the same conflict key twice.
  const dedupedByUid = new Map<string, { uid: string; email: string }>();
  for (const row of rows) {
    dedupedByUid.set(row.uid, row);
  }
  const uniqueRows = Array.from(dedupedByUid.values());
  const chunks = chunkArray(uniqueRows, chunkSize);

  for (const chunk of chunks) {
    await sqlDb
      .insert(sqlUsersTable)
      .values(chunk)
      .onConflictDoUpdate({
        target: sqlUsersTable.uid,
        set: { email: sql`excluded.email` },
      });
  }

  return { totalRows: uniqueRows.length, chunkCount: chunks.length };
}

export interface SyncAdminUserRolesParams {
  usersToSync: AuthUserRecordLike[];
  desiredRole?: string | null;
  superAdminRoles: readonly string[];
  authClient: Required<Pick<AuthClientLike, 'setCustomUserClaims'>>;
  db: FirestoreLike | null | undefined;
  sqlDb?: Pick<SqlDbLike, 'insert'> | null;
  sqlUsersTable?: Pick<SqlUsersTableLike, 'uid'>;
  sqlHostConfigured: boolean;
  claimsConcurrency?: number;
  firestoreReadChunkSize?: number;
  firestoreWriteUsersPerBatch?: number;
  sqlUpsertChunkSize?: number;
  timestampFactory?: () => any;
}

export interface SyncAdminUserRolesResult {
  syncedCount: number;
  updatedAuthCount: number;
  skippedAuthCount: number;
  updatedFirestoreCount: number;
  skippedFirestoreCount: number;
  sqlUpsertedCount: number;
  sqlChunkCount: number;
  actionsTaken: string[];
}

/**
 * Performs batched, diff-aware role synchronization across Firebase Auth,
 * Firestore (user_profiles + users), and PostgreSQL (sqlUsersTable).
 */
export async function syncAdminUserRoles(
  params: SyncAdminUserRolesParams,
): Promise<SyncAdminUserRolesResult> {
  const {
    usersToSync,
    desiredRole,
    superAdminRoles,
    authClient,
    db,
    sqlDb,
    sqlUsersTable,
    sqlHostConfigured,
    claimsConcurrency = DEFAULT_CLAIMS_CONCURRENCY,
    firestoreReadChunkSize = DEFAULT_FIRESTORE_READ_CHUNK_SIZE,
    firestoreWriteUsersPerBatch = DEFAULT_FIRESTORE_WRITE_USERS_PER_BATCH,
    sqlUpsertChunkSize = DEFAULT_SQL_UPSERT_CHUNK_SIZE,
    timestampFactory = () => FieldValue.serverTimestamp(),
  } = params;

  const actionsTaken: string[] = [];
  if (usersToSync.length === 0) {
    return {
      syncedCount: 0,
      updatedAuthCount: 0,
      skippedAuthCount: 0,
      updatedFirestoreCount: 0,
      skippedFirestoreCount: 0,
      sqlUpsertedCount: 0,
      sqlChunkCount: 0,
      actionsTaken,
    };
  }

  // Enforce Firestore <500 writes/batch invariant (2 writes per user -> max 249 users/batch).
  const safeFirestoreUsersPerBatch = Math.max(1, Math.min(firestoreWriteUsersPerBatch, 249));

  // 1. Batch-read existing Firestore user_profiles
  const profileMap = await batchGetUserProfiles(
    db,
    usersToSync.map((u) => u.uid),
    firestoreReadChunkSize,
  );

  // 2. Compute diff-based sync plans
  const plans = usersToSync.map((u) =>
    computeUserSyncPlan(u, profileMap.get(u.uid) ?? null, desiredRole, superAdminRoles),
  );

  // 3. Apply required Firebase Auth custom claims updates with bounded concurrency
  const authUpdates = plans.filter((p) => p.needsAuthUpdate);
  const skippedAuthCount = plans.length - authUpdates.length;

  await runWithConcurrency(authUpdates, claimsConcurrency, async (plan) => {
    await authClient.setCustomUserClaims(plan.uid, {
      ...plan.currentClaims,
      role: plan.effectiveRole,
      tenantId: plan.tenantId,
      isSuperAdmin: plan.isSuperRole,
    });
  });

  for (const plan of authUpdates) {
    actionsTaken.push(
      `Updated Auth claims for '${plan.displayLabel}' to role '${plan.effectiveRole}'.`,
    );
  }

  // 4. Commit required Firestore writes (user_profiles + users) in bounded batches (<500 ops)
  let updatedFirestoreCount = 0;
  let skippedFirestoreCount = 0;

  if (db) {
    const fsUpdates = plans.filter((p) => p.needsFirestoreUpdate);
    updatedFirestoreCount = fsUpdates.length;
    skippedFirestoreCount = plans.length - fsUpdates.length;

    const userProfilesCol = db.collection('user_profiles');
    const usersCol = db.collection('users');
    const fsChunks = chunkArray(fsUpdates, safeFirestoreUsersPerBatch);

    for (const chunk of fsChunks) {
      const batch = db.batch();
      const updatedAt = timestampFactory();
      for (const plan of chunk) {
        const updateData = {
          role: plan.effectiveRole,
          isSuperAdmin: plan.fsIsSuperAdmin,
          tenantId: plan.tenantId,
          updatedAt,
        };
        batch.set(userProfilesCol.doc(plan.uid), updateData, { merge: true });
        batch.set(usersCol.doc(plan.uid), updateData, { merge: true });
      }
      await batch.commit();
    }

    for (const plan of fsUpdates) {
      actionsTaken.push(
        `Updated Firestore profile for '${plan.displayLabel}' to role '${plan.effectiveRole}'.`,
      );
    }
  }

  // 5. Execute chunked multi-row SQL upserts
  let sqlUpsertedCount = 0;
  let sqlChunkCount = 0;
  if (sqlHostConfigured && sqlDb && sqlUsersTable) {
    try {
      const sqlRows = plans.map((p) => ({ uid: p.uid, email: p.email }));
      const sqlRes = await upsertSqlUsersInChunks(
        sqlDb,
        sqlUsersTable,
        sqlRows,
        sqlUpsertChunkSize,
      );
      sqlUpsertedCount = sqlRes.totalRows;
      sqlChunkCount = sqlRes.chunkCount;
      actionsTaken.push(
        `Synchronized ${sqlUpsertedCount} SQL user record(s) in ${sqlChunkCount} batch(es).`,
      );
    } catch (sqlErr: any) {
      console.warn('[SYNC_ROLES] SQL sync notice:', sqlErr?.message || String(sqlErr));
    }
  }

  return {
    syncedCount: usersToSync.length,
    updatedAuthCount: authUpdates.length,
    skippedAuthCount,
    updatedFirestoreCount,
    skippedFirestoreCount,
    sqlUpsertedCount,
    sqlChunkCount,
    actionsTaken,
  };
}

export interface FetchMismatchReportSourcesParams {
  authClient: Pick<AuthClientLike, 'listUsers'>;
  db: FirestoreLike | null | undefined;
  sqlDb?: Pick<SqlDbLike, 'select'> | null;
  sqlUsersTable?: any;
  sqlHostConfigured: boolean;
  authPageSize?: number;
}

export interface FetchMismatchReportSourcesResult {
  authUsers: Array<{
    uid: string;
    email: string;
    displayName: string;
    creationTime: string | undefined;
    lastSignInTime: string | undefined;
    disabled: boolean | undefined;
    role: string;
    tenantId: string | null;
  }>;
  sqlUsers: SqlUserRow[];
  sqlActive: boolean;
  sqlError: string | null;
  firestoreUsers: Array<Record<string, any>>;
}

/**
 * Concurrently fetches paginated Firebase Auth users, PostgreSQL users, and
 * field-projected Firestore user_profiles for GET /api/admin/user-mismatch-report.
 */
export async function fetchMismatchReportSources(
  params: FetchMismatchReportSourcesParams,
): Promise<FetchMismatchReportSourcesResult> {
  const {
    authClient,
    db,
    sqlDb,
    sqlUsersTable,
    sqlHostConfigured,
    authPageSize = DEFAULT_AUTH_PAGE_SIZE,
  } = params;

  const authPromise = listAllAuthUsers(authClient, authPageSize).then((records) =>
    records.map((u) => ({
      uid: u.uid,
      email: u.email || '',
      displayName: u.displayName || '',
      creationTime: u.metadata?.creationTime,
      lastSignInTime: u.metadata?.lastSignInTime,
      disabled: u.disabled,
      role: u.customClaims?.role || 'user',
      tenantId: u.customClaims?.tenantId || null,
    })),
  );

  const sqlPromise: Promise<{
    sqlUsers: SqlUserRow[];
    sqlActive: boolean;
    sqlError: string | null;
  }> = (async () => {
    if (!sqlHostConfigured || !sqlDb || !sqlUsersTable) {
      return {
        sqlUsers: [],
        sqlActive: false,
        sqlError: 'SQL_HOST environment variable not set. Running in fallback simulation mode.',
      };
    }
    try {
      const rows = await sqlDb.select().from(sqlUsersTable);
      return {
        sqlUsers: rows,
        sqlActive: true,
        sqlError: null,
      };
    } catch (err: any) {
      console.warn('[DIAGNOSTICS] Could not query SQL users table:', err?.message || String(err));
      return {
        sqlUsers: [],
        sqlActive: false,
        sqlError: err?.message || String(err),
      };
    }
  })();

  const firestorePromise: Promise<Array<Record<string, any>>> = (async () => {
    if (!db) return [];
    try {
      const snap = await db
        .collection('user_profiles')
        .select(...USER_PROFILE_DIAGNOSTIC_FIELDS)
        .get();
      return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    } catch (fsErr: any) {
      console.warn(
        '[DIAGNOSTICS] Could not query Firestore user_profiles:',
        fsErr?.message || String(fsErr),
      );
      return [];
    }
  })();

  const [authUsers, sqlResult, firestoreUsers] = await Promise.all([
    authPromise,
    sqlPromise,
    firestorePromise,
  ]);

  return {
    authUsers,
    sqlUsers: sqlResult.sqlUsers,
    sqlActive: sqlResult.sqlActive,
    sqlError: sqlResult.sqlError,
    firestoreUsers,
  };
}

export interface ReconcileFixUserMismatchSqlParams {
  authClient: Pick<AuthClientLike, 'listUsers'>;
  sqlDb?: SqlDbLike | null;
  sqlUsersTable?: SqlUsersTableLike;
  sqlHostConfigured: boolean;
  authPageSize?: number;
  sqlUpsertChunkSize?: number;
}

export interface ReconcileFixUserMismatchSqlResult {
  authUsers: AuthUserRecordLike[];
  authEmailMap: Map<string, AuthUserRecordLike>;
  actionsTaken: string[];
  legacyUpdatedCount: number;
  sqlChunkCount: number;
}

/**
 * Concurrently loads paginated Firebase Auth users and SQL users, updates
 * legacy usr- rows in a single SQL transaction, and upserts all Auth users
 * into SQL in chunked multi-row statements.
 */
export async function reconcileFixUserMismatchSql(
  params: ReconcileFixUserMismatchSqlParams,
): Promise<ReconcileFixUserMismatchSqlResult> {
  const {
    authClient,
    sqlDb,
    sqlUsersTable,
    sqlHostConfigured,
    authPageSize = DEFAULT_AUTH_PAGE_SIZE,
    sqlUpsertChunkSize = DEFAULT_SQL_UPSERT_CHUNK_SIZE,
  } = params;

  const actionsTaken: string[] = [];
  let legacyUpdatedCount = 0;
  let sqlChunkCount = 0;

  const [authUsers, sqlLoadResult] = await Promise.all([
    listAllAuthUsers(authClient, authPageSize),
    sqlHostConfigured && sqlDb && sqlUsersTable
      ? Promise.resolve(sqlDb.select().from(sqlUsersTable))
          .then((rows) => ({ rows: rows as SqlUserRow[], error: null as Error | null }))
          .catch((err: unknown) => ({
            rows: [] as SqlUserRow[],
            error: err instanceof Error ? err : new Error(String(err)),
          }))
      : Promise.resolve(null),
  ]);

  const authEmailMap = new Map<string, AuthUserRecordLike>(
    authUsers.filter((u) => Boolean(u.email)).map((u) => [u.email!.toLowerCase(), u]),
  );

  if (sqlLoadResult && sqlDb && sqlUsersTable) {
    if (sqlLoadResult.error) {
      actionsTaken.push(`SQL Sync Notice: ${sqlLoadResult.error.message}`);
    } else {
      try {
        const legacyUpdates: Array<{
          id: number;
          email: string;
          oldUid: string;
          newUid: string;
        }> = [];

        for (const sqlUser of sqlLoadResult.rows) {
          if (sqlUser.uid === 'usr-3' || sqlUser.uid.startsWith('usr-')) {
            const matchingAuth = sqlUser.email
              ? authEmailMap.get(sqlUser.email.toLowerCase())
              : null;
            if (matchingAuth) {
              legacyUpdates.push({
                id: sqlUser.id,
                email: sqlUser.email,
                oldUid: sqlUser.uid,
                newUid: matchingAuth.uid,
              });
            }
          }
        }

        if (legacyUpdates.length > 0) {
          await sqlDb.transaction(async (tx) => {
            for (const item of legacyUpdates) {
              await tx
                .update(sqlUsersTable)
                .set({ uid: item.newUid })
                .where(eq(sqlUsersTable.id, item.id));
            }
          });
          legacyUpdatedCount = legacyUpdates.length;
          for (const item of legacyUpdates) {
            actionsTaken.push(
              `Updated SQL record ID ${item.id} ('${item.email}') UID from '${item.oldUid}' to Firebase Auth UID '${item.newUid}'.`,
            );
          }
        }

        const authRowsWithEmail = authUsers
          .filter((u): u is AuthUserRecordLike & { email: string } => Boolean(u.email))
          .map((u) => ({ uid: u.uid, email: u.email }));

        const upsertRes = await upsertSqlUsersInChunks(
          sqlDb,
          sqlUsersTable,
          authRowsWithEmail,
          sqlUpsertChunkSize,
        );
        sqlChunkCount = upsertRes.chunkCount;
        actionsTaken.push(
          `Synchronized ${authUsers.length} Firebase Auth users into SQL users table.`,
        );
      } catch (sqlErr: any) {
        actionsTaken.push(`SQL Sync Notice: ${sqlErr?.message || String(sqlErr)}`);
      }
    }
  }

  return {
    authUsers,
    authEmailMap,
    actionsTaken,
    legacyUpdatedCount,
    sqlChunkCount,
  };
}
