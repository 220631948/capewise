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
 *   - 2027-01-01: Added cached non-superuser `location_geog` column availability
 *     probe (`detectLocationGeogAvailable` / `resetLocationGeogCacheForTests`) and
 *     Haversine degradation in `searchWorkspaceRecords` for non-PostGIS/unmigrated DBs.
 *
 * AI AGENT NOTES:
 *   - Keep fallback paths in sync with SQL behavior.
 * ============================================================
 */
import { db as sqlDb } from './index.ts';
import * as sqlSchema from './schema.ts';
import { eq, desc, sql, type SQL } from 'drizzle-orm';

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
        ...result[0],
        id: result[0]?.id,
        firestoreId: docId,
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
  sqlActive?: boolean;
}

export interface WorkspaceSearchSqlOptions {
  queryText: string;
  targetPropertyId?: string;
  tenantId: string;
  userUid: string;
  isSuperAdmin: boolean;
  center?: [number, number];
  radiusMeters?: number;
  limit: number;
  useLocationGeog?: boolean;
}

export const FIRESTORE_FALLBACK_COLLECTION_LIMIT = 150;

export const FIRESTORE_FALLBACK_SELECT_FIELDS: Record<WorkspaceRecordType, readonly string[]> = {
  property_note: ['propertyId', 'tenantId', 'userUid', 'ownerUid', 'title', 'content', 'isArchived', 'createdAt'],
  field_observation: ['propertyId', 'tenantId', 'userUid', 'ownerUid', 'observationText', 'riskRating', 'lat', 'lng', 'createdAt'],
  field_inspection: [
    'parcelId',
    'propertyId',
    'tenantId',
    'surveyorUserId',
    'userUid',
    'ownerUid',
    'observedLandUse',
    'buildingCondition',
    'accessStatus',
    'notes',
    'qaNotes',
    'lat',
    'lng',
    'createdAt',
  ],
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

interface PrecomputedLexicalQuery {
  tokens: string[];
  trigrams: Set<string>;
  hasTrigrams: boolean;
  normalizedTargetPropertyId: string | null;
}

function precomputeLexicalQuery(query: string, targetPropertyId?: string): PrecomputedLexicalQuery {
  const trimmed = (query || '').trim();
  const tokens = tokenizeForLexical(trimmed);
  const hasTrigrams = trimmed.length >= 3;
  const trigrams = hasTrigrams ? buildTrigrams(trimmed) : new Set<string>();
  return {
    tokens,
    trigrams,
    hasTrigrams,
    normalizedTargetPropertyId: targetPropertyId ? targetPropertyId.toLowerCase() : null,
  };
}

function trigramSimilarityWithPrecomputed(queryGrams: Set<string>, candidateText: string): number {
  if (queryGrams.size === 0) return 0;
  const candidateGrams = buildTrigrams(candidateText);
  if (candidateGrams.size === 0) return 0;
  let intersection = 0;
  for (const gram of queryGrams) {
    if (candidateGrams.has(gram)) intersection += 1;
  }
  const union = queryGrams.size + candidateGrams.size - intersection;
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
  precomputed: PrecomputedLexicalQuery,
  haystack: string,
  propertyId: string
): number {
  const lowerHaystack = haystack.toLowerCase();
  let tokenMatches = 0;
  for (const token of precomputed.tokens) {
    if (lowerHaystack.includes(token)) {
      tokenMatches += 1;
    }
  }
  const tokenScore = precomputed.tokens.length > 0 ? tokenMatches / precomputed.tokens.length : 0;
  const trgmScore = precomputed.hasTrigrams
    ? trigramSimilarityWithPrecomputed(precomputed.trigrams, haystack.slice(0, 400))
    : 0;
  const exactPropertyBoost =
    precomputed.normalizedTargetPropertyId &&
    propertyId &&
    propertyId.toLowerCase() === precomputed.normalizedTargetPropertyId
      ? 0.5
      : 0;
  return Number((tokenScore * 0.7 + trgmScore * 0.3 + exactPropertyBoost).toFixed(4));
}

function parseOptionalCoord(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/**
 * Builds the single unified `UNION ALL` PostgreSQL query across
 * `public.property_notes`, `public.field_observations`, and
 * `public.field_inspections` using stored `search_tsv` GIN indexes,
 * stored `location_geog` GIST indexes, functional lowercase B-tree
 * indexes, and conditional sargable predicates.
 */
export function buildWorkspaceSearchSql(opts: WorkspaceSearchSqlOptions): SQL {
  const hasQuery = opts.queryText.length > 0;
  const normalizedPropertyId = opts.targetPropertyId ? opts.targetPropertyId.toLowerCase() : null;
  const hasTargetProperty = normalizedPropertyId !== null;
  const hasCenter =
    Array.isArray(opts.center) &&
    opts.center.length === 2 &&
    Number.isFinite(opts.center[0]) &&
    Number.isFinite(opts.center[1]);
  const hasRadius = Boolean(hasCenter && typeof opts.radiusMeters === 'number' && opts.radiusMeters > 0);
  const useLocationGeog = opts.useLocationGeog ?? true;
  const centerWkt = hasCenter ? `SRID=4326;POINT(${opts.center![0]} ${opts.center![1]})` : null;
  const safeLimit = opts.limit;
  const spatialFetchLimit =
    hasRadius && !useLocationGeog
      ? Math.min(Math.max(safeLimit * 10, 50), FIRESTORE_FALLBACK_COLLECTION_LIMIT)
      : safeLimit;

  // 1. property_notes branch (uses search_tsv GIN + active/functional B-tree indexes)
  const noteConditions: SQL[] = [sql`pn.is_archived = false`];
  if (!opts.isSuperAdmin) {
    noteConditions.push(sql`pn.tenant_id = ${opts.tenantId}`);
    noteConditions.push(sql`u.uid = ${opts.userUid}`);
  }
  if (hasTargetProperty) {
    noteConditions.push(sql`lower(pn.property_id) = ${normalizedPropertyId}`);
  } else if (hasQuery) {
    noteConditions.push(sql`pn.search_tsv @@ websearch_to_tsquery('english', ${opts.queryText})`);
  }
  const noteRankExpr = hasQuery
    ? sql`coalesce(ts_rank_cd(pn.search_tsv, websearch_to_tsquery('english', ${opts.queryText})), 0)`
    : sql`0`;
  const noteBoostExpr = hasTargetProperty ? sql` + 0.5` : sql``;

  // 2. field_observations branch (uses search_tsv GIN + location_geog GIST + functional B-tree)
  const obsConditions: SQL[] = [];
  if (!opts.isSuperAdmin) {
    obsConditions.push(sql`fo.tenant_id = ${opts.tenantId}`);
    obsConditions.push(sql`u.uid = ${opts.userUid}`);
  }
  if (hasTargetProperty) {
    obsConditions.push(sql`lower(fo.property_id) = ${normalizedPropertyId}`);
  }
  if (hasRadius && centerWkt && useLocationGeog) {
    obsConditions.push(sql`fo.location_geog IS NOT NULL`);
    obsConditions.push(
      sql`ST_DWithin(fo.location_geog, ST_GeogFromText(${centerWkt}), ${opts.radiusMeters!}::double precision)`
    );
  } else if (hasRadius && !useLocationGeog) {
    obsConditions.push(sql`fo.lat IS NOT NULL`);
    obsConditions.push(sql`fo.lng IS NOT NULL`);
  }
  if (hasQuery && !hasTargetProperty && !hasRadius) {
    obsConditions.push(sql`fo.search_tsv @@ websearch_to_tsquery('english', ${opts.queryText})`);
  }
  if (obsConditions.length === 0) {
    obsConditions.push(sql`TRUE`);
  }
  const obsRankExpr = hasQuery
    ? sql`coalesce(ts_rank_cd(fo.search_tsv, websearch_to_tsquery('english', ${opts.queryText})), 0)`
    : sql`0`;
  const obsBoostExpr = hasTargetProperty ? sql` + 0.5` : sql``;
  const obsDistanceExpr =
    hasCenter && centerWkt && useLocationGeog
      ? sql`CASE WHEN fo.location_geog IS NOT NULL THEN ST_Distance(fo.location_geog, ST_GeogFromText(${centerWkt})) ELSE NULL END`
      : sql`NULL::double precision`;

  // 3. field_inspections branch (uses search_tsv GIN + location_geog GIST + functional B-tree)
  const inspConditions: SQL[] = [];
  if (!opts.isSuperAdmin) {
    inspConditions.push(sql`fi.tenant_id = ${opts.tenantId}`);
    inspConditions.push(sql`fi.surveyor_user_id = ${opts.userUid}`);
  }
  if (hasTargetProperty) {
    inspConditions.push(sql`lower(fi.parcel_id) = ${normalizedPropertyId}`);
  }
  if (hasRadius && centerWkt && useLocationGeog) {
    inspConditions.push(sql`fi.location_geog IS NOT NULL`);
    inspConditions.push(
      sql`ST_DWithin(fi.location_geog, ST_GeogFromText(${centerWkt}), ${opts.radiusMeters!}::double precision)`
    );
  } else if (hasRadius && !useLocationGeog) {
    inspConditions.push(sql`fi.lat IS NOT NULL`);
    inspConditions.push(sql`fi.lng IS NOT NULL`);
  }
  if (hasQuery && !hasTargetProperty && !hasRadius) {
    inspConditions.push(sql`fi.search_tsv @@ websearch_to_tsquery('english', ${opts.queryText})`);
  }
  if (inspConditions.length === 0) {
    inspConditions.push(sql`TRUE`);
  }
  const inspRankExpr = hasQuery
    ? sql`coalesce(ts_rank_cd(fi.search_tsv, websearch_to_tsquery('english', ${opts.queryText})), 0)`
    : sql`0`;
  const inspBoostExpr = hasTargetProperty ? sql` + 0.5` : sql``;
  const inspDistanceExpr =
    hasCenter && centerWkt && useLocationGeog
      ? sql`CASE WHEN fi.location_geog IS NOT NULL THEN ST_Distance(fi.location_geog, ST_GeogFromText(${centerWkt})) ELSE NULL END`
      : sql`NULL::double precision`;

  return sql`
    SELECT *
    FROM (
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
          (${noteRankExpr}${noteBoostExpr})::double precision AS score,
          pn.created_at AS "createdAt"
        FROM public.property_notes pn
        INNER JOIN public.users u ON u.id = pn.user_id
        WHERE ${sql.join(noteConditions, sql` AND `)}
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
          ${obsDistanceExpr} AS "distanceMeters",
          (${obsRankExpr}${obsBoostExpr})::double precision AS score,
          fo.created_at AS "createdAt"
        FROM public.field_observations fo
        INNER JOIN public.users u ON u.id = fo.user_id
        WHERE ${sql.join(obsConditions, sql` AND `)}
        ORDER BY score DESC, fo.created_at DESC
        LIMIT ${spatialFetchLimit}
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
          ${inspDistanceExpr} AS "distanceMeters",
          (${inspRankExpr}${inspBoostExpr})::double precision AS score,
          fi.created_at AS "createdAt"
        FROM public.field_inspections fi
        WHERE ${sql.join(inspConditions, sql` AND `)}
        ORDER BY score DESC, fi.created_at DESC
        LIMIT ${spatialFetchLimit}
      )
    ) AS unified_workspace_records
    ORDER BY score DESC, "createdAt" DESC
    LIMIT ${spatialFetchLimit}
  `;
}

export interface WorkspaceSearchTsvSupport {
  property_notes: boolean;
  field_observations: boolean;
  field_inspections: boolean;
}

export interface WorkspaceSearchSqlDeps {
  checkSqlActive?: () => Promise<boolean>;
  runTransaction?: <T>(fn: (tx: { execute: (query: any) => Promise<{ rows?: unknown[] }> }) => Promise<T>) => Promise<T>;
  searchTsvSupport?: WorkspaceSearchTsvSupport;
  hasLocationGeog?: () => Promise<boolean>;
}

let cachedLocationGeogAvailable: boolean | null = null;

export function resetLocationGeogCacheForTests(): void {
  cachedLocationGeogAvailable = null;
}

export function resetWorkspaceSearchTsvCacheForTests(): void {
  // No-op: buildWorkspaceSearchSql always targets stored search_tsv GIN columns.
}

/**
 * Checks once whether stored PostGIS `location_geog` columns exist on both
 * `public.field_observations` and `public.field_inspections` and caches the
 * result. Requires zero superuser privileges and never invokes `CREATE EXTENSION`.
 */
export async function detectLocationGeogAvailable(
  executeSql: (query: SQL) => Promise<{ rows?: unknown[] }> = (q) =>
    sqlDb.execute(q) as Promise<{ rows?: unknown[] }>
): Promise<boolean> {
  if (cachedLocationGeogAvailable !== null) {
    return cachedLocationGeogAvailable;
  }
  try {
    const res = await executeSql(sql`
      SELECT (
        EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'field_observations'
            AND column_name = 'location_geog'
        )
        AND EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'field_inspections'
            AND column_name = 'location_geog'
        )
      ) AS available
    `);
    const firstRow = (res.rows ?? [])[0] as Record<string, unknown> | undefined;
    const available = Boolean(firstRow?.available);
    cachedLocationGeogAvailable = available;
    return available;
  } catch {
    return false;
  }
}

/**
 * Searches tenant-scoped workspace records (`property_notes`,
 * `field_observations`, `field_inspections`) using a single unified
 * PostgreSQL `UNION ALL` query over stored `search_tsv` GIN indexes,
 * `location_geog` GIST indexes, and functional lowercase B-tree indexes
 * when SQL is active, and degrades cleanly to a bounded Firestore
 * keyword + trigram + Haversine fallback when SQL is inactive.
 * Enforces strict `tenantId` isolation (RLS `app.tenant_id`) and
 * `RequesterScope` on every returned row.
 */
export async function searchWorkspaceRecords(
  params: WorkspaceSearchParams,
  firestoreDb: any,
  scope: RequesterScope,
  sqlDeps?: WorkspaceSearchSqlDeps
): Promise<{ records: WorkspaceRecordHit[]; backend: 'postgres' | 'firestore-fallback' }> {
  const safeLimit = Math.min(Math.max(1, Math.floor(params.limit ?? 8)), 25);
  const queryText = (params.query || '').trim().slice(0, 500);
  const targetPropertyId = params.propertyId?.trim() || undefined;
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
    params.center[0] >= -180 &&
    params.center[0] <= 180 &&
    params.center[1] >= -90 &&
    params.center[1] <= 90 &&
    !(Math.abs(params.center[0]) < 0.001 && Math.abs(params.center[1]) < 0.001);
  const radiusMeters =
    hasCenter && typeof params.radiusMeters === 'number' && params.radiusMeters > 0
      ? Math.min(params.radiusMeters, 50_000)
      : undefined;

  const checkSql = sqlDeps?.checkSqlActive ?? isSqlActive;
  const runTx =
    sqlDeps?.runTransaction ??
    (<T,>(fn: (tx: { execute: (query: any) => Promise<{ rows?: unknown[] }> }) => Promise<T>) =>
      sqlDb.transaction(fn as any) as Promise<T>);
  const sqlReady = typeof params.sqlActive === 'boolean' ? params.sqlActive : await checkSql();

  if (sqlReady) {
    try {
      const hits = await runTx(async (tx) => {
        // Defense-in-depth RLS session binding
        if (tenantId) {
          await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
        }

        const useLocationGeog = hasCenter
          ? sqlDeps?.hasLocationGeog
            ? await sqlDeps.hasLocationGeog()
            : await detectLocationGeogAvailable((q) => tx.execute(q))
          : false;

        const unifiedQuery = buildWorkspaceSearchSql({
          queryText,
          targetPropertyId,
          tenantId,
          userUid: scope.uid,
          isSuperAdmin: scope.isSuperAdmin,
          center: hasCenter ? params.center : undefined,
          radiusMeters,
          limit: safeLimit,
          useLocationGeog,
        });

        const unifiedRows = await tx.execute(unifiedQuery);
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
            const lat = parseOptionalCoord(row.lat, -90, 90);
            const lng = parseOptionalCoord(row.lng, -180, 180);
            let distanceMeters = row.distanceMeters != null ? Number(row.distanceMeters) : null;
            if (hasCenter && !useLocationGeog) {
              if (lat !== null && lng !== null) {
                distanceMeters = haversineMeters(params.center!, [lng, lat]);
              }
              if (radiusMeters !== undefined && (distanceMeters === null || distanceMeters > radiusMeters)) {
                continue;
              }
            }
            results.push({
              id: String(row.id ?? ''),
              recordType: 'field_observation',
              propertyId: String(row.propertyId ?? ''),
              tenantId: String(row.tenantId ?? ''),
              userUid: String(row.userUid ?? ''),
              title: `Field Observation (Risk: ${String(row.riskRating ?? 'unspecified')})`,
              excerpt: String(row.excerpt ?? ''),
              riskRating: row.riskRating ? String(row.riskRating) : null,
              lat,
              lng,
              distanceMeters,
              score: Number(row.score ?? 0),
              createdAt: row.createdAt ? String(row.createdAt) : null,
            });
          } else {
            const lat = parseOptionalCoord(row.lat, -90, 90);
            const lng = parseOptionalCoord(row.lng, -180, 180);
            let distanceMeters = row.distanceMeters != null ? Number(row.distanceMeters) : null;
            if (hasCenter && !useLocationGeog) {
              if (lat !== null && lng !== null) {
                distanceMeters = haversineMeters(params.center!, [lng, lat]);
              }
              if (radiusMeters !== undefined && (distanceMeters === null || distanceMeters > radiusMeters)) {
                continue;
              }
            }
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
              lat,
              lng,
              distanceMeters,
              score: Number(row.score ?? 0),
              createdAt: row.createdAt ? String(row.createdAt) : null,
            });
          }
        }

        return applyRequesterScope(results, scope)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (typeof a.distanceMeters === 'number' && typeof b.distanceMeters === 'number') {
              return a.distanceMeters - b.distanceMeters;
            }
            return 0;
          })
          .slice(0, safeLimit);
      });

      return { records: hits, backend: 'postgres' };
    } catch (sqlErr) {
      console.error('[DB-SQL-ERROR] Workspace lexical search failed in SQL, falling back to Firestore:', sqlErr);
    }
  }

  // Bounded Firestore fallback when SQL is inactive or unreachable
  if (!firestoreDb || typeof firestoreDb.collection !== 'function') {
    return { records: [], backend: 'firestore-fallback' };
  }

  const collected: WorkspaceRecordHit[] = [];
  const precomputedQuery = precomputeLexicalQuery(queryText, targetPropertyId);
  const collectionReadLimit = Math.min(Math.max(safeLimit * 10, 50), FIRESTORE_FALLBACK_COLLECTION_LIMIT);

  const fetchCollection = async (
    collectionName: string,
    recordType: WorkspaceRecordType,
    propertyField: string
  ) => {
    try {
      let ref: any = firestoreDb.collection(collectionName);
      if (targetPropertyId) {
        ref = ref.where(propertyField, '==', targetPropertyId);
      } else if (!scope.isSuperAdmin && tenantId) {
        ref = ref.where('tenantId', '==', tenantId);
      }
      if (typeof ref.select === 'function') {
        ref = ref.select(...FIRESTORE_FALLBACK_SELECT_FIELDS[recordType]);
      }
      if (typeof ref.limit === 'function') {
        ref = ref.limit(collectionReadLimit);
      }
      const snapshot = await ref.get();
      let processedCount = 0;
      snapshot.forEach((doc: any) => {
        if (processedCount >= collectionReadLimit) return;
        processedCount += 1;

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

        const lat = parseOptionalCoord(data.lat, -90, 90);
        const lng = parseOptionalCoord(data.lng, -180, 180);
        let distanceMeters: number | null = null;
        if (hasCenter && radiusMeters !== undefined) {
          if (lat === null || lng === null) {
            if (!targetPropertyId || propId.toLowerCase() !== targetPropertyId.toLowerCase()) {
              return;
            }
          } else {
            distanceMeters = haversineMeters(params.center!, [lng, lat]);
            if (distanceMeters > radiusMeters) {
              return;
            }
          }
        }

        const haystack = `${propId} ${title} ${excerpt} ${data.observedLandUse ?? ''} ${data.riskRating ?? ''}`;
        const score = scoreFirestoreRecord(precomputedQuery, haystack, propId);
        if (queryText.length > 0 && score <= 0 && (!targetPropertyId || propId.toLowerCase() !== targetPropertyId.toLowerCase())) {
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
