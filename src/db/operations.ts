/**
 * ============================================================
 * FILE: src/db/operations.ts
 * PURPOSE:
 *   SQL-backed data operations that mirror or supplement Firestore
 *   records: user synchronization, property notes, field observations
 *   and CRM property-lead intake. Guards all queries behind an
 *   isSqlActive() flag so the app works without Postgres configured.
 *
 * RESPONSIBILITIES:
 *   - Sync a Firebase user into the users table
 *   - CRUD for property notes and field observations (SQL + Firestore)
 *   - CRM/property-lead record creation and queries
 *   - Graceful no-op fallback when SQL is not active
 *   - Read-side ownership scoping via RequesterScope/applyRequesterScope
 *     (Phase C): getters take a verified scope and filter rows by owner
 *     uid unless the requester is super_admin
 *
 * ARCHITECTURE ROLE:
 *   Data-access layer binding Drizzle ORM to feature workflows.
 *
 * KEY ELEMENTS:
 *   - isSqlActive(), syncUser, getPropertyNotes
 *   - Field observation + property-lead helpers (Firestore mirror)
 *   - RequesterScope, applyRequesterScope (ownership filter)
 *
 * DEPENDENCIES:
 *   - ./index (sqlDb), ./schema (sqlSchema)
 *   - drizzle-orm (eq, desc), @/lib/firebase (db)
 *
 * DATA FLOW:
 *   Input:
 *     firestoreDb: any, user/property/lead payloads
 *   Output:
 *     Firestore writes + SQL upserts depending on isSqlActive()
 *
 * CHANGE NOTES:
 *   - SQL gated by process.env.SQL_HOST.
 *   - Phase C (Task 1): getPropertyNotes/getFieldObservations/getPropertyLeads
 *     take a required RequesterScope third arg and filter SQL + Firestore
 *     return paths by owner uid (super_admin bypass); catch->[] unchanged.
 *   - Lexical RAG optimization: searchWorkspaceRecords uses stored search_tsv
 *     GIN columns, conditional predicates, a single UNION ALL query inside the
 *     RLS transaction, and bounded/projected Firestore fallback with precomputed
 *     query tokens and trigrams.
 *
 * AI AGENT NOTES:
 *   - Keep fallback paths in sync with SQL behavior.
 * ============================================================
 */
import { db as sqlDb } from './index.ts';
import * as sqlSchema from './schema.ts';
import { eq, desc, sql } from 'drizzle-orm';

// Health-check cache for isSqlActive() — avoids hammering PostgreSQL on every
// operation. Cached result is valid for 30 seconds.
let sqlHealthCache: { active: boolean; checkedAt: number } | null = null;
const SQL_HEALTH_TTL_MS = 30_000;

// Helper to determine if custom Cloud SQL connection is configured and active.
// Performs a lightweight SELECT 1 health check (cached) so the app fails fast
// when SQL_HOST is set but PostgreSQL isn't reachable, rather than on the first
// query. Returns false when SQL_HOST is unset (Firestore-only mode).
export const isSqlActive = async (): Promise<boolean> => {
  if (!process.env.SQL_HOST) return false;

  const now = Date.now();
  if (sqlHealthCache && now - sqlHealthCache.checkedAt < SQL_HEALTH_TTL_MS) {
    return sqlHealthCache.active;
  }

  try {
    await sqlDb.execute(sql`SELECT 1`);
    sqlHealthCache = { active: true, checkedAt: now };
    return true;
  } catch {
    sqlHealthCache = { active: false, checkedAt: now };
    return false;
  }
};

// Phase C (Task 1): verified requester scope for read-side ownership.
// super_admin sees all rows; everyone else sees only rows stamped with
// their own uid (and matching tenantId when tenant-scoped).
// Deny-by-default: rows with an empty userUid never match.
export interface RequesterScope {
  uid: string;
  isSuperAdmin: boolean;
  tenantId?: string;
}

export function applyRequesterScope<T extends { userUid?: string | null; tenantId?: string | null }>(
  rows: T[],
  scope: RequesterScope
): T[] {
  if (scope.isSuperAdmin) return rows;
  return rows.filter((row) => {
    const ownerMatches = (row.userUid || '') === scope.uid;
    if (!ownerMatches) return false;
    if (scope.tenantId && row.tenantId && row.tenantId !== scope.tenantId) {
      return false;
    }
    return true;
  });
}

// 1. Sync Firebase UID and email user to SQL DB
export async function syncUser(uid: string, email: string, firestoreDb: any) {
  
  // A. Always sync to Firestore first for backup
  try {
    const userRef = firestoreDb.collection('users').doc(uid);
    await userRef.set({
      uid,
      email,
      lastLoginAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }, { merge: true });
  } catch (err) {
    console.warn('[DB-WARN] Failed to write user sync to Firestore:', err);
  }

  // B. Sync to Cloud SQL PostgreSQL if active
  if (await isSqlActive()) {
    try {
      const result = await sqlDb.insert(sqlSchema.users)
        .values({ uid, email })
        .onConflictDoUpdate({
          target: sqlSchema.users.uid,
          set: { email }
        })
        .returning();
      return result[0];
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to sync user to SQL:', sqlErr);
    }
  }
  
  return null;
}

// 2. Fetch Property Notes (Keep-like notes)
export async function getPropertyNotes(propertyId: string, firestoreDb: any, scope: RequesterScope) {
  
  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.propertyNotes.id,
        propertyId: sqlSchema.propertyNotes.propertyId,
        title: sqlSchema.propertyNotes.title,
        content: sqlSchema.propertyNotes.content,
        color: sqlSchema.propertyNotes.color,
        isArchived: sqlSchema.propertyNotes.isArchived,
        isPinned: sqlSchema.propertyNotes.isPinned,
        createdAt: sqlSchema.propertyNotes.createdAt,
        updatedAt: sqlSchema.propertyNotes.updatedAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.propertyNotes)
      .innerJoin(sqlSchema.users, eq(sqlSchema.propertyNotes.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.propertyNotes.propertyId, propertyId))
      .orderBy(desc(sqlSchema.propertyNotes.isPinned), desc(sqlSchema.propertyNotes.createdAt));
       
      return applyRequesterScope(results, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to load notes from SQL, falling back to Firestore:', sqlErr);
    }
  }

  // Firestore Fallback
  try {
    const snapshot = await firestoreDb.collection('property_notes')
      .where('propertyId', '==', propertyId)
      .get();
    
    const notes: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      notes.push({
        id: doc.id, // String ID for firestore
        propertyId: data.propertyId,
        title: data.title,
        content: data.content,
        color: data.color || 'white',
        isArchived: data.isArchived || false,
        isPinned: data.isPinned || false,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        userEmail: data.userEmail || '',
        userUid: data.userUid || ''
      });
    });
    
    // Sort pinned first, then by date desc
    notes.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return applyRequesterScope(notes, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for loading notes:', fsErr);
    return [];
  }
}

// 3. Save / Add a Property Note
export async function savePropertyNote(
  propertyId: string, 
  item: { 
    userUid: string; 
    userEmail: string; 
    title: string; 
    content: string; 
    color?: string; 
    isPinned?: boolean; 
  }, 
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();

  // A. Always save to Firestore first as durable fallback
  let docId = '';
  try {
    const collectionRef = firestoreDb.collection('property_notes');
    const newDoc = collectionRef.doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      title: item.title,
      content: item.content,
      color: item.color || 'white',
      isArchived: false,
      isPinned: item.isPinned || false,
      createdAt: now,
      updatedAt: now,
      // firestore.rules gates create on
      //   isRequestTenantMatch() || isRequestOwnerMatch()
      // = resource.tenantId == auth.tenantId, or resource.ownerUid == auth.uid.
      // Writing neither field made every non-super-admin create fail the rule;
      // the catch below only logged it, so the API still returned success and
      // the note was silently absent from Firestore.
      ...(tenantId ? { tenantId, ownerUid: item.userUid } : { ownerUid: item.userUid }),
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Failed to save note to Firestore:', fsErr);
  }

  // B. Save to SQL if active
  if (await isSqlActive()) {
    try {
      // Find SQL user ID
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        // Create user inline in SQL if missing
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: tenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyNotes)
        .values({
          userId: sqlUserId,
          tenantId: tenantId || '',
          propertyId,
          title: item.title,
          content: item.content,
          color: item.color || 'white',
          isArchived: false,
          isPinned: item.isPinned || false
        })
        .returning();

      return { 
        id: result[0]?.id, 
        firestoreId: docId, 
        ...result[0] 
      };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save note to Cloud SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// 4. Archive, Delete, or Update a Note
export async function deletePropertyNote(noteId: string | number, firestoreDb: any) {
  
  // Standard Firestore delete (if ID is string)
  if (typeof noteId === 'string') {
    try {
      await firestoreDb.collection('property_notes').doc(noteId).delete();
    } catch (fsErr) {
      console.error('[DB-FS-ERROR] Firestore delete failed:', fsErr);
    }
  }

  // Cloud SQL Delete (if active and ID can be numeric or fallback to match string)
  if (await isSqlActive()) {
    try {
      const numericId = typeof noteId === 'number' ? noteId : parseInt(noteId, 10);
      if (!isNaN(numericId)) {
        await sqlDb.delete(sqlSchema.propertyNotes)
          .where(eq(sqlSchema.propertyNotes.id, numericId));
      }
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to delete note from SQL:', sqlErr);
    }
  }

  return { success: true };
}

// 5. Fetch Field Observations
export async function getFieldObservations(propertyId: string, firestoreDb: any, scope: RequesterScope) {

  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.fieldObservations.id,
        propertyId: sqlSchema.fieldObservations.propertyId,
        observationText: sqlSchema.fieldObservations.observationText,
        riskRating: sqlSchema.fieldObservations.riskRating,
        lat: sqlSchema.fieldObservations.lat,
        lng: sqlSchema.fieldObservations.lng,
        createdAt: sqlSchema.fieldObservations.createdAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.fieldObservations)
      .innerJoin(sqlSchema.users, eq(sqlSchema.fieldObservations.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.fieldObservations.propertyId, propertyId))
      .orderBy(desc(sqlSchema.fieldObservations.createdAt));

      return applyRequesterScope(results, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed loading observations from SQL, using Firestore fallback:', sqlErr);
    }
  }

  // Firestore fallback
  try {
    const snapshot = await firestoreDb.collection('field_observations')
      .where('propertyId', '==', propertyId)
      .get();

    const results: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      results.push({
        id: doc.id,
        propertyId: data.propertyId,
        observationText: data.observationText,
        riskRating: data.riskRating,
        lat: data.lat || '',
        lng: data.lng || '',
        createdAt: data.createdAt,
        userUid: data.userUid || '',
        userEmail: data.userEmail || ''
      });
    });

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return applyRequesterScope(results, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for observations:', fsErr);
    return [];
  }
}

// 6. Save Field Observation
export async function saveFieldObservation(
  propertyId: string,
  item: {
    userUid: string;
    userEmail: string;
    observationText: string;
    riskRating: string;
    lat?: string;
    lng?: string;
  },
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();

  // Firestore first
  let docId = '';
  try {
    const newDoc = firestoreDb.collection('field_observations').doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      observationText: item.observationText,
      riskRating: item.riskRating,
      lat: item.lat || '',
      lng: item.lng || '',
      createdAt: now,
      // Same contract as savePropertyNote above: the create rule matches on
      // resource.tenantId == auth token tenantId, or resource.ownerUid == uid.
      ...(tenantId ? { tenantId, ownerUid: item.userUid } : { ownerUid: item.userUid }),
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Observation failed in Firestore:', fsErr);
  }

  // SQL if active
  if (await isSqlActive()) {
    try {
      // Find SQL user ID
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: tenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.fieldObservations)
        .values({
          userId: sqlUserId,
          tenantId: tenantId || '',
          propertyId,
          observationText: item.observationText,
          riskRating: item.riskRating,
          lat: item.lat || null,
          lng: item.lng || null
        })
        .returning();

      return { id: result[0]?.id, firestoreId: docId };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save observation to SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// 7. Fetch Property CRM Leads
export async function getPropertyLeads(propertyId: string, firestoreDb: any, scope: RequesterScope) {

  if (await isSqlActive()) {
    try {
      const results = await sqlDb.select({
        id: sqlSchema.propertyLeads.id,
        propertyId: sqlSchema.propertyLeads.propertyId,
        clientName: sqlSchema.propertyLeads.clientName,
        clientContact: sqlSchema.propertyLeads.clientContact,
        interestLevel: sqlSchema.propertyLeads.interestLevel,
        notes: sqlSchema.propertyLeads.notes,
        budgetZar: sqlSchema.propertyLeads.budgetZar,
        createdAt: sqlSchema.propertyLeads.createdAt,
        userEmail: sqlSchema.users.email,
        userUid: sqlSchema.users.uid
      })
      .from(sqlSchema.propertyLeads)
      .innerJoin(sqlSchema.users, eq(sqlSchema.propertyLeads.userId, sqlSchema.users.id))
      .where(eq(sqlSchema.propertyLeads.propertyId, propertyId))
      .orderBy(desc(sqlSchema.propertyLeads.createdAt));

      return applyRequesterScope(results, scope);
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed fetching leads from SQL, using Firestore:', sqlErr);
    }
  }

  // Firestore fallback
  try {
    const snapshot = await firestoreDb.collection('property_leads')
      .where('propertyId', '==', propertyId)
      .get();

    const results: any[] = [];
    snapshot.forEach((doc: any) => {
      const data = doc.data();
      results.push({
        id: doc.id,
        propertyId: data.propertyId,
        clientName: data.clientName,
        clientContact: data.clientContact,
        interestLevel: data.interestLevel,
        notes: data.notes || '',
        budgetZar: data.budgetZar || 0,
        createdAt: data.createdAt,
        userUid: data.userUid || '',
        userEmail: data.userEmail || ''
      });
    });

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return applyRequesterScope(results, scope);
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] Firestore fallback failed for leads:', fsErr);
    return [];
  }
}

// 8. Save Property Lead Link
export async function savePropertyLead(
  propertyId: string,
  item: {
    userUid: string;
    userEmail: string;
    clientName: string;
    clientContact: string;
    interestLevel: string;
    notes?: string;
    budgetZar?: number;
  },
  firestoreDb: any,
  tenantId?: string
) {
  const now = new Date().toISOString();

  // Firestore saving
  let docId = '';
  try {
    const newDoc = firestoreDb.collection('property_leads').doc();
    docId = newDoc.id;
    await newDoc.set({
      id: docId,
      propertyId,
      clientName: item.clientName,
      clientContact: item.clientContact,
      interestLevel: item.interestLevel,
      notes: item.notes || '',
      budgetZar: item.budgetZar || 0,
      createdAt: now,
      userUid: item.userUid,
      userEmail: item.userEmail
    });
  } catch (fsErr) {
    console.error('[DB-FS-ERROR] CRM Lead saving failed in Firestore:', fsErr);
  }

  // SQL connection mapping
  if (await isSqlActive()) {
    try {
      const userList = await sqlDb.select()
        .from(sqlSchema.users)
        .where(eq(sqlSchema.users.uid, item.userUid))
        .limit(1);

      let sqlUserId: number;
      if (userList.length === 0) {
        const newUser = await sqlDb.insert(sqlSchema.users)
          .values({ uid: item.userUid, email: item.userEmail, tenantId: tenantId || null })
          .returning();
        sqlUserId = newUser[0].id;
      } else {
        sqlUserId = userList[0].id;
      }

      const result = await sqlDb.insert(sqlSchema.propertyLeads)
        .values({
          userId: sqlUserId,
          tenantId: tenantId || '',
          propertyId,
          clientName: item.clientName,
          clientContact: item.clientContact,
          interestLevel: item.interestLevel,
          notes: item.notes || null,
          budgetZar: item.budgetZar || null
        })
        .returning();

      return { id: result[0]?.id, firestoreId: docId };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Failed to save CRM Lead to SQL:', sqlErr);
    }
  }

  return { id: docId, firestoreId: docId };
}

// ============================================================
// 9. Lexical + Spatial Workspace Search (SQL + Firestore fallback)
// ============================================================

export type WorkspaceRecordType = 'property_note' | 'field_observation' | 'field_inspection';

export interface WorkspaceSearchParams {
  query: string;
  propertyId?: string;
  center?: [number, number]; // EPSG:4326 [lng, lat]
  radiusMeters?: number;
  limit?: number;
  /** Optional pre-resolved SQL health flag from callers to avoid duplicate isSqlActive() checks. */
  sqlActive?: boolean;
}

export interface WorkspaceSearchSqlTx {
  execute: (query: ReturnType<typeof sql>) => Promise<{ rows?: Array<Record<string, unknown>> }>;
}

export interface WorkspaceSearchTsvSupport {
  property_notes: boolean;
  field_observations: boolean;
  field_inspections: boolean;
}

export interface WorkspaceSearchDeps {
  checkSqlActive?: () => Promise<boolean>;
  sqlDb?: {
    transaction: <T>(fn: (tx: WorkspaceSearchSqlTx) => Promise<T>) => Promise<T>;
  };
  runTransaction?: <T>(fn: (tx: WorkspaceSearchSqlTx) => Promise<T>) => Promise<T>;
  searchTsvSupport?: WorkspaceSearchTsvSupport;
}

export type WorkspaceSearchSqlDeps = WorkspaceSearchDeps;

export function resetWorkspaceSearchTsvCacheForTests(): void {
  // Stored search_tsv columns are always used directly; retained for test compatibility.
}

export const FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION = 100;

export function computeFirestoreFallbackLimit(safeLimit: number): number {
  return Math.min(Math.max(safeLimit * 5, 25), FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION);
}

const FIRESTORE_COLLECTION_PROJECTIONS: Record<WorkspaceRecordType, readonly string[]> = {
  property_note: ['propertyId', 'tenantId', 'userUid', 'ownerUid', 'title', 'content', 'isArchived', 'createdAt'],
  field_observation: [
    'propertyId',
    'tenantId',
    'userUid',
    'ownerUid',
    'observationText',
    'riskRating',
    'lat',
    'lng',
    'createdAt',
  ],
  field_inspection: [
    'parcelId',
    'propertyId',
    'tenantId',
    'surveyorUserId',
    'userUid',
    'ownerUid',
    'observedLandUse',
    'buildingCondition',
    'notes',
    'qaNotes',
    'accessStatus',
    'lat',
    'lng',
    'createdAt',
  ],
};

const FIRESTORE_COLLECTION_OWNER_FIELD: Record<WorkspaceRecordType, string> = {
  property_note: 'userUid',
  field_observation: 'userUid',
  field_inspection: 'surveyorUserId',
};

export interface WorkspaceRecordHit {
  id: string;
  recordType: WorkspaceRecordType;
  propertyId: string;
  tenantId: string;
  userUid: string;
  title: string;
  excerpt: string;
  riskRating?: string | null;
  observedLandUse?: string | null;
  buildingCondition?: string | null;
  lat?: number | null;
  lng?: number | null;
  distanceMeters?: number | null;
  score: number;
  createdAt?: string | null;
  [extraKey: string]: unknown;
}

function tokenizeForLexical(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function buildTrigrams(text: string): Set<string> {
  const norm = `  ${(text || '').toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const grams = new Set<string>();
  for (let i = 0; i <= norm.length - 3; i += 1) {
    grams.add(norm.slice(i, i + 3));
  }
  return grams;
}

interface PrecomputedFirestoreQuery {
  tokens: string[];
  trigrams: Set<string>;
  hasTrigrams: boolean;
  normalizedTargetPropertyId: string;
}

function precomputeFirestoreQuery(query: string, targetPropertyId?: string): PrecomputedFirestoreQuery {
  const hasTrigrams = query.trim().length >= 3;
  return {
    tokens: tokenizeForLexical(query),
    trigrams: hasTrigrams ? buildTrigrams(query) : new Set<string>(),
    hasTrigrams,
    normalizedTargetPropertyId: targetPropertyId ? targetPropertyId.toLowerCase() : '',
  };
}

function trigramSimilarityPrecomputed(queryGrams: Set<string>, text: string): number {
  if (queryGrams.size === 0) return 0;
  const textGrams = buildTrigrams(text);
  if (textGrams.size === 0) return 0;
  let intersection = 0;
  for (const gram of queryGrams) {
    if (textGrams.has(gram)) intersection += 1;
  }
  const union = queryGrams.size + textGrams.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function scoreFirestoreRecord(
  prepared: PrecomputedFirestoreQuery,
  haystack: string,
  propertyId: string
): number {
  const { tokens, trigrams, hasTrigrams, normalizedTargetPropertyId } = prepared;
  const lowerHaystack = haystack.toLowerCase();
  let tokenMatches = 0;
  for (const token of tokens) {
    if (lowerHaystack.includes(token)) {
      tokenMatches += 1;
    }
  }
  const tokenScore = tokens.length > 0 ? tokenMatches / tokens.length : 0;
  const trgmScore = hasTrigrams ? trigramSimilarityPrecomputed(trigrams, haystack.slice(0, 400)) : 0;
  const exactPropertyBoost =
    normalizedTargetPropertyId && propertyId && propertyId.toLowerCase() === normalizedTargetPropertyId
      ? 0.5
      : 0;
  return Number((tokenScore * 0.7 + trgmScore * 0.3 + exactPropertyBoost).toFixed(4));
}

function parseOptionalCoord(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function buildScoreSql(
  tsvColumn: ReturnType<typeof sql>,
  queryText: string,
  hasTargetProperty: boolean
): ReturnType<typeof sql> {
  if (queryText && hasTargetProperty) {
    return sql`(coalesce(ts_rank_cd(${tsvColumn}, websearch_to_tsquery('english', ${queryText})), 0) + 0.5)::double precision`;
  }
  if (queryText) {
    return sql`coalesce(ts_rank_cd(${tsvColumn}, websearch_to_tsquery('english', ${queryText})), 0)::double precision`;
  }
  if (hasTargetProperty) {
    return sql`0.5::double precision`;
  }
  return sql`0::double precision`;
}

function buildDistanceSql(
  latColumn: ReturnType<typeof sql>,
  lngColumn: ReturnType<typeof sql>,
  center?: [number, number]
): ReturnType<typeof sql> {
  if (!center) {
    return sql`NULL::double precision`;
  }
  const [centerLng, centerLat] = center;
  return sql`CASE
    WHEN ${latColumn} ~ '^-?[0-9]+(\\.[0-9]+)?$' AND ${lngColumn} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN
      ST_Distance(
        ST_SetSRID(ST_MakePoint(${lngColumn}::double precision, ${latColumn}::double precision), 4326)::geography,
        ST_SetSRID(ST_MakePoint(${centerLng}, ${centerLat}), 4326)::geography
      )
    ELSE NULL
  END::double precision`;
}

function buildSpatialFilterSql(
  latColumn: ReturnType<typeof sql>,
  lngColumn: ReturnType<typeof sql>,
  center: [number, number],
  radiusMeters: number
): ReturnType<typeof sql> {
  const [centerLng, centerLat] = center;
  return sql`(
    ${latColumn} ~ '^-?[0-9]+(\\.[0-9]+)?$'
    AND ${lngColumn} ~ '^-?[0-9]+(\\.[0-9]+)?$'
    AND ST_DWithin(
      ST_SetSRID(ST_MakePoint(${lngColumn}::double precision, ${latColumn}::double precision), 4326)::geography,
      ST_SetSRID(ST_MakePoint(${centerLng}, ${centerLat}), 4326)::geography,
      ${radiusMeters}
    )
  )`;
}

/**
 * Searches tenant-scoped workspace records (`property_notes`,
 * `field_observations`, `field_inspections`) using stored PostgreSQL
 * `search_tsv` GIN indexes + optional PostGIS `ST_DWithin` in a single
 * `UNION ALL` query when SQL is active, and degrades cleanly to a bounded,
 * field-projected Firestore keyword + trigram + Haversine fallback when SQL
 * is inactive. Enforces strict `tenantId` isolation (RLS `app.tenant_id`) and
 * `RequesterScope` on every returned row.
 */
export async function searchWorkspaceRecords(
  params: WorkspaceSearchParams,
  firestoreDb: any,
  scope: RequesterScope,
  deps: WorkspaceSearchDeps = {}
): Promise<{ records: WorkspaceRecordHit[]; backend: 'postgres' | 'firestore-fallback' }> {
  const safeLimit = Math.min(Math.max(1, Math.floor(params.limit ?? 8)), 25);
  const queryText = (params.query || '').trim().slice(0, 500);
  const targetPropertyId = params.propertyId?.trim() || undefined;
  const hasTargetProperty = Boolean(targetPropertyId);
  const tenantId = scope.tenantId?.trim() || '';

  // Deny-by-default: non-super-admin without a verified uid cannot search.
  if (!scope.isSuperAdmin && !scope.uid) {
    return { records: [], backend: 'firestore-fallback' };
  }

  const hasCenter =
    Array.isArray(params.center) &&
    params.center.length === 2 &&
    Number.isFinite(params.center[0]) &&
    Number.isFinite(params.center[1]) &&
    !(Math.abs(params.center[0]) < 0.001 && Math.abs(params.center[1]) < 0.001);
  const validCenter = hasCenter ? (params.center as [number, number]) : undefined;
  const radiusMeters =
    validCenter && typeof params.radiusMeters === 'number' && params.radiusMeters > 0
      ? Math.min(params.radiusMeters, 50_000)
      : undefined;

  const sqlActive =
    typeof params.sqlActive === 'boolean'
      ? params.sqlActive
      : await (deps.checkSqlActive ?? isSqlActive)();

  if (sqlActive) {
    try {
      const runTx =
        deps.runTransaction ??
        (<T,>(fn: (tx: WorkspaceSearchSqlTx) => Promise<T>) => {
          const dbClient = deps.sqlDb ?? (sqlDb as unknown as WorkspaceSearchDeps['sqlDb'])!;
          return dbClient.transaction(fn);
        });
      const hits = await runTx(async (tx) => {
        // Defense-in-depth RLS session binding
        if (tenantId) {
          await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
        }

        const applyLexicalFilter = Boolean(queryText && !hasTargetProperty);

        // Conditional predicates for property_notes (uses idx_property_notes_search_tsv_gin / idx_property_notes_tenant_property)
        const noteConditions: ReturnType<typeof sql>[] = [sql`pn.is_archived = false`];
        if (!scope.isSuperAdmin) {
          noteConditions.push(sql`pn.tenant_id = ${tenantId}`);
          noteConditions.push(sql`u.uid = ${scope.uid}`);
        }
        if (targetPropertyId) {
          noteConditions.push(sql`pn.property_id = ${targetPropertyId}`);
        }
        if (applyLexicalFilter) {
          noteConditions.push(sql`pn.search_tsv @@ websearch_to_tsquery('english', ${queryText})`);
        }
        const noteWhereSql = sql`WHERE ${sql.join(noteConditions, sql` AND `)}`;
        const noteScoreSql = buildScoreSql(sql`pn.search_tsv`, queryText, hasTargetProperty);

        // Conditional predicates for field_observations (uses idx_field_observations_search_tsv_gin / idx_field_observations_tenant_property)
        const obsConditions: ReturnType<typeof sql>[] = [];
        if (!scope.isSuperAdmin) {
          obsConditions.push(sql`fo.tenant_id = ${tenantId}`);
          obsConditions.push(sql`u.uid = ${scope.uid}`);
        }
        if (targetPropertyId) {
          obsConditions.push(sql`fo.property_id = ${targetPropertyId}`);
        }
        if (applyLexicalFilter) {
          obsConditions.push(sql`fo.search_tsv @@ websearch_to_tsquery('english', ${queryText})`);
        }
        if (validCenter && radiusMeters !== undefined) {
          obsConditions.push(buildSpatialFilterSql(sql`fo.lat`, sql`fo.lng`, validCenter, radiusMeters));
        }
        const obsWhereSql =
          obsConditions.length > 0 ? sql`WHERE ${sql.join(obsConditions, sql` AND `)}` : sql``;
        const obsScoreSql = buildScoreSql(sql`fo.search_tsv`, queryText, hasTargetProperty);
        const obsDistanceSql = buildDistanceSql(sql`fo.lat`, sql`fo.lng`, validCenter);

        // Conditional predicates for field_inspections (uses idx_field_inspections_search_tsv_gin / idx_field_inspections_tenant_parcel)
        const inspConditions: ReturnType<typeof sql>[] = [];
        if (!scope.isSuperAdmin) {
          inspConditions.push(sql`fi.tenant_id = ${tenantId}`);
          inspConditions.push(sql`fi.surveyor_user_id = ${scope.uid}`);
        }
        if (targetPropertyId) {
          inspConditions.push(sql`fi.parcel_id = ${targetPropertyId}`);
        }
        if (applyLexicalFilter) {
          inspConditions.push(sql`fi.search_tsv @@ websearch_to_tsquery('english', ${queryText})`);
        }
        if (validCenter && radiusMeters !== undefined) {
          inspConditions.push(buildSpatialFilterSql(sql`fi.lat`, sql`fi.lng`, validCenter, radiusMeters));
        }
        const inspWhereSql =
          inspConditions.length > 0 ? sql`WHERE ${sql.join(inspConditions, sql` AND `)}` : sql``;
        const inspScoreSql = buildScoreSql(sql`fi.search_tsv`, queryText, hasTargetProperty);
        const inspDistanceSql = buildDistanceSql(sql`fi.lat`, sql`fi.lng`, validCenter);

        // Single UNION ALL query across all three workspace tables inside the RLS transaction
        const unifiedRows = await tx.execute(sql`
          (
            SELECT
              pn.id::text AS id,
              'property_note'::text AS "recordType",
              pn.property_id AS "propertyId",
              pn.tenant_id AS "tenantId",
              u.uid AS "userUid",
              pn.title AS title,
              pn.content AS excerpt,
              NULL::text AS "riskRating",
              NULL::text AS "observedLandUse",
              NULL::text AS "buildingCondition",
              NULL::text AS lat,
              NULL::text AS lng,
              NULL::double precision AS "distanceMeters",
              ${noteScoreSql} AS score,
              pn.created_at AS "createdAt"
            FROM public.property_notes pn
            INNER JOIN public.users u ON u.id = pn.user_id
            ${noteWhereSql}
            ORDER BY score DESC, pn.created_at DESC
            LIMIT ${safeLimit}
          )
          UNION ALL
          (
            SELECT
              fo.id::text AS id,
              'field_observation'::text AS "recordType",
              fo.property_id AS "propertyId",
              fo.tenant_id AS "tenantId",
              u.uid AS "userUid",
              NULL::text AS title,
              fo.observation_text AS excerpt,
              fo.risk_rating AS "riskRating",
              NULL::text AS "observedLandUse",
              NULL::text AS "buildingCondition",
              fo.lat AS lat,
              fo.lng AS lng,
              ${obsDistanceSql} AS "distanceMeters",
              ${obsScoreSql} AS score,
              fo.created_at AS "createdAt"
            FROM public.field_observations fo
            INNER JOIN public.users u ON u.id = fo.user_id
            ${obsWhereSql}
            ORDER BY score DESC, fo.created_at DESC
            LIMIT ${safeLimit}
          )
          UNION ALL
          (
            SELECT
              fi.id::text AS id,
              'field_inspection'::text AS "recordType",
              fi.parcel_id AS "propertyId",
              fi.tenant_id AS "tenantId",
              fi.surveyor_user_id AS "userUid",
              NULL::text AS title,
              coalesce(fi.notes, fi.qa_notes, fi.observed_land_use, fi.access_status) AS excerpt,
              NULL::text AS "riskRating",
              fi.observed_land_use AS "observedLandUse",
              fi.building_condition AS "buildingCondition",
              fi.lat AS lat,
              fi.lng AS lng,
              ${inspDistanceSql} AS "distanceMeters",
              ${inspScoreSql} AS score,
              fi.created_at AS "createdAt"
            FROM public.field_inspections fi
            ${inspWhereSql}
            ORDER BY score DESC, fi.created_at DESC
            LIMIT ${safeLimit}
          )
          ORDER BY score DESC, "createdAt" DESC NULLS LAST
          LIMIT ${safeLimit}
        `);

        const results: WorkspaceRecordHit[] = [];
        for (const row of (unifiedRows.rows ?? []) as Array<Record<string, unknown>>) {
          const recordType = String(row.recordType ?? 'property_note') as WorkspaceRecordType;
          if (recordType === 'property_note') {
            results.push({
              id: String(row.id ?? ''),
              recordType: 'property_note',
              propertyId: String(row.propertyId ?? ''),
              tenantId: String(row.tenantId ?? ''),
              userUid: String(row.userUid ?? ''),
              title: String(row.title ?? 'Parcel Note'),
              excerpt: String(row.excerpt ?? ''),
              score: Number(row.score ?? 0),
              createdAt: row.createdAt ? String(row.createdAt) : null,
            });
          } else if (recordType === 'field_observation') {
            results.push({
              id: String(row.id ?? ''),
              recordType: 'field_observation',
              propertyId: String(row.propertyId ?? ''),
              tenantId: String(row.tenantId ?? ''),
              userUid: String(row.userUid ?? ''),
              title: `Field Observation (Risk: ${String(row.riskRating ?? 'unspecified')})`,
              excerpt: String(row.excerpt ?? ''),
              riskRating: row.riskRating ? String(row.riskRating) : null,
              lat: parseOptionalCoord(row.lat),
              lng: parseOptionalCoord(row.lng),
              distanceMeters: row.distanceMeters != null ? Number(row.distanceMeters) : null,
              score: Number(row.score ?? 0),
              createdAt: row.createdAt ? String(row.createdAt) : null,
            });
          } else {
            results.push({
              id: String(row.id ?? ''),
              recordType: 'field_inspection',
              propertyId: String(row.propertyId ?? ''),
              tenantId: String(row.tenantId ?? ''),
              userUid: String(row.userUid ?? ''),
              title: `Field Inspection (${String(row.observedLandUse ?? row.buildingCondition ?? 'site record')})`,
              excerpt: String(row.excerpt ?? ''),
              observedLandUse: row.observedLandUse ? String(row.observedLandUse) : null,
              buildingCondition: row.buildingCondition ? String(row.buildingCondition) : null,
              lat: parseOptionalCoord(row.lat),
              lng: parseOptionalCoord(row.lng),
              distanceMeters: row.distanceMeters != null ? Number(row.distanceMeters) : null,
              score: Number(row.score ?? 0),
              createdAt: row.createdAt ? String(row.createdAt) : null,
            });
          }
        }

        return applyRequesterScope(results, scope)
          .sort((a, b) => b.score - a.score)
          .slice(0, safeLimit);
      });

      return { records: hits, backend: 'postgres' };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Workspace lexical search failed in SQL, falling back to Firestore:', sqlErr);
    }
  }

  // Bounded, field-projected Firestore fallback when SQL is inactive or unreachable
  if (!firestoreDb || typeof firestoreDb.collection !== 'function') {
    return { records: [], backend: 'firestore-fallback' };
  }

  const collected: WorkspaceRecordHit[] = [];
  const preparedQuery = precomputeFirestoreQuery(queryText, targetPropertyId);
  const firestoreCollectionCap = computeFirestoreFallbackLimit(safeLimit);

  const fetchCollection = async (
    collectionName: string,
    recordType: WorkspaceRecordType,
    propertyField: string
  ) => {
    try {
      let ref: any = firestoreDb.collection(collectionName);
      if (targetPropertyId) {
        ref = ref.where(propertyField, '==', targetPropertyId);
      }
      if (!scope.isSuperAdmin) {
        if (tenantId) {
          ref = ref.where('tenantId', '==', tenantId);
        } else if (scope.uid) {
          ref = ref.where(FIRESTORE_COLLECTION_OWNER_FIELD[recordType], '==', scope.uid);
        }
      }
      if (typeof ref.select === 'function') {
        ref = ref.select(...FIRESTORE_COLLECTION_PROJECTIONS[recordType]);
      }
      if (typeof ref.limit === 'function') {
        ref = ref.limit(firestoreCollectionCap);
      }
      const snapshot = await ref.get();
      snapshot.forEach((doc: any) => {
        const data = (typeof doc.data === 'function' ? doc.data() : doc) || {};
        if (recordType === 'property_note' && data.isArchived) return;

        const rowTenant = String(data.tenantId ?? '');
        if (!scope.isSuperAdmin && tenantId && rowTenant && rowTenant !== tenantId) {
          return;
        }

        const propId = String(data[propertyField] ?? data.propertyId ?? data.parcelId ?? '');
        const userUid = String(data.userUid ?? data.ownerUid ?? data.surveyorUserId ?? '');
        const title =
          recordType === 'property_note'
            ? String(data.title ?? 'Parcel Note')
            : recordType === 'field_observation'
              ? `Field Observation (Risk: ${String(data.riskRating ?? 'unspecified')})`
              : `Field Inspection (${String(data.observedLandUse ?? data.buildingCondition ?? 'site record')})`;
        const excerpt =
          recordType === 'property_note'
            ? String(data.content ?? '')
            : recordType === 'field_observation'
              ? String(data.observationText ?? '')
              : String(data.notes ?? data.qaNotes ?? data.observedLandUse ?? data.accessStatus ?? '');

        const lat = parseOptionalCoord(data.lat);
        const lng = parseOptionalCoord(data.lng);
        let distanceMeters: number | null = null;
        if (validCenter && radiusMeters !== undefined) {
          if (lat === null || lng === null) {
            if (!preparedQuery.normalizedTargetPropertyId || propId.toLowerCase() !== preparedQuery.normalizedTargetPropertyId) {
              return;
            }
          } else {
            distanceMeters = haversineMeters(validCenter, [lng, lat]);
            if (distanceMeters > radiusMeters) {
              return;
            }
          }
        }

        const haystack = `${propId} ${title} ${excerpt} ${data.observedLandUse ?? ''} ${data.riskRating ?? ''}`;
        const score = scoreFirestoreRecord(preparedQuery, haystack, propId);
        if (
          queryText.length > 0 &&
          score <= 0 &&
          (!preparedQuery.normalizedTargetPropertyId || propId.toLowerCase() !== preparedQuery.normalizedTargetPropertyId)
        ) {
          return;
        }

        collected.push({
          ...data,
          id: String(doc.id ?? data.id ?? ''),
          recordType,
          propertyId: propId,
          tenantId: rowTenant,
          userUid,
          title,
          excerpt,
          riskRating: data.riskRating ?? null,
          observedLandUse: data.observedLandUse ?? null,
          buildingCondition: data.buildingCondition ?? null,
          lat,
          lng,
          distanceMeters,
          score,
          createdAt: data.createdAt ? String(data.createdAt) : null,
        });
      });
    } catch (fsErr) {
      console.error(`[DB-FS-ERROR] Firestore fallback failed for ${collectionName}:`, fsErr);
    }
  };

  await Promise.all([
    fetchCollection('property_notes', 'property_note', 'propertyId'),
    fetchCollection('field_observations', 'field_observation', 'propertyId'),
    fetchCollection('field_inspections', 'field_inspection', 'parcelId'),
  ]);

  const scoped = applyRequesterScope(collected, scope)
    .sort((a, b) => b.score - a.score)
    .slice(0, safeLimit);

  return { records: scoped, backend: 'firestore-fallback' };
}
