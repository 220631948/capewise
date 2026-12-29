/**
 * ============================================================
 * FILE: src/server/dealRooms/dealRoomStore.ts
 * PURPOSE:
 *   Persistence abstraction for tokenized client deal rooms, scoped Q&A
 *   comments, and privacy-safe viewer engagement telemetry. Provides both
 *   a Firestore implementation for runtime use and an in-memory store for
 *   deterministic unit/integration tests.
 *
 * RESPONSIBILITIES:
 *   - CRUD operations on deal_rooms strictly keyed by roomId and tenantId
 *   - Subcollection storage for scoped comments (bounded to prevent unbounded growth)
 *   - Privacy-safe telemetry aggregation using hashed session keys (no raw IP/PII)
 *
 * ARCHITECTURE ROLE:
 *   Storage adapter consumed by src/server/routes/dealRoomsRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - DealRoomStore interface
 *   - FirestoreDealRoomStore
 *   - InMemoryDealRoomStore
 *   - createEmptyTelemetrySummary
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ../../types/dealRoom.ts
 * ============================================================
 */

import crypto from 'node:crypto';
import type {
  DealRoomComment,
  DealRoomRecord,
  DealRoomSourceType,
  DealRoomTelemetryEventType,
  DealRoomTelemetrySummary,
} from '../../types/dealRoom.ts';

export const DEAL_ROOMS_COLLECTION = 'deal_rooms';
export const DEAL_ROOM_COMMENTS_SUBCOLLECTION = 'comments';
export const MAX_RECENT_TELEMETRY_EVENTS = 50;
export const MAX_TRACKED_SESSION_HASHES = 500;
export const MAX_COMMENTS_PER_ROOM = 200;

export function createEmptyTelemetrySummary(): DealRoomTelemetrySummary {
  return {
    totalOpens: 0,
    uniqueSessionViews: 0,
    tabViews: {},
    dossierViews: {},
    lastViewedAt: null,
    lastActiveAt: null,
    recentEvents: [],
  };
}

export function hashViewerSession(roomId: string, rawSessionId: string): string {
  return crypto
    .createHash('sha256')
    .update(`${roomId}:${rawSessionId}`)
    .digest('hex')
    .slice(0, 24);
}

interface StoredDealRoomDoc extends DealRoomRecord {
  seenSessionHashes?: string[];
}

export interface DealRoomListFilters {
  sourceType?: DealRoomSourceType;
  sourceId?: string;
}

export interface DealRoomStore {
  createRoom(room: DealRoomRecord): Promise<DealRoomRecord>;
  getRoomById(roomId: string): Promise<DealRoomRecord | null>;
  listRoomsByTenant(tenantId: string, filters?: DealRoomListFilters): Promise<DealRoomRecord[]>;
  updateRoom(roomId: string, updates: Partial<DealRoomRecord>): Promise<DealRoomRecord | null>;
  listComments(roomId: string): Promise<DealRoomComment[]>;
  addComment(roomId: string, comment: DealRoomComment): Promise<{ comment: DealRoomComment; totalCount: number }>;
  recordTelemetry(
    roomId: string,
    input: {
      sessionId: string;
      eventType: DealRoomTelemetryEventType;
      target?: string;
      timestamp: string;
    },
  ): Promise<DealRoomTelemetrySummary | null>;
}

function stripInternalDocFields(doc: StoredDealRoomDoc): DealRoomRecord {
  const { seenSessionHashes: _ignored, ...publicRecord } = doc;
  return {
    ...publicRecord,
    telemetry: {
      totalOpens: publicRecord.telemetry?.totalOpens ?? 0,
      uniqueSessionViews: publicRecord.telemetry?.uniqueSessionViews ?? 0,
      tabViews: { ...(publicRecord.telemetry?.tabViews ?? {}) },
      dossierViews: { ...(publicRecord.telemetry?.dossierViews ?? {}) },
      lastViewedAt: publicRecord.telemetry?.lastViewedAt ?? null,
      lastActiveAt: publicRecord.telemetry?.lastActiveAt ?? null,
      recentEvents: Array.isArray(publicRecord.telemetry?.recentEvents)
        ? [...publicRecord.telemetry.recentEvents]
        : [],
    },
  };
}

function applyTelemetryMutation(
  doc: StoredDealRoomDoc,
  input: {
    sessionId: string;
    eventType: DealRoomTelemetryEventType;
    target?: string;
    timestamp: string;
  },
): { telemetry: DealRoomTelemetrySummary; seenSessionHashes: string[] } {
  const current = doc.telemetry ?? createEmptyTelemetrySummary();
  const seenHashes = Array.isArray(doc.seenSessionHashes) ? [...doc.seenSessionHashes] : [];
  const sessionHash = hashViewerSession(doc.id, input.sessionId);
  const isNewSession = !seenHashes.includes(sessionHash);

  if (isNewSession) {
    seenHashes.push(sessionHash);
    if (seenHashes.length > MAX_TRACKED_SESSION_HASHES) {
      seenHashes.shift();
    }
  }

  const tabViews = { ...(current.tabViews ?? {}) };
  const dossierViews = { ...(current.dossierViews ?? {}) };
  let totalOpens = current.totalOpens ?? 0;
  let uniqueSessionViews = current.uniqueSessionViews ?? 0;
  let lastViewedAt = current.lastViewedAt ?? null;

  if (isNewSession) {
    uniqueSessionViews += 1;
  }

  if (input.eventType === 'room_open') {
    totalOpens += 1;
    lastViewedAt = input.timestamp;
  } else if (input.eventType === 'tab_view' && input.target) {
    tabViews[input.target] = (tabViews[input.target] ?? 0) + 1;
  } else if (input.eventType === 'dossier_view' && input.target) {
    dossierViews[input.target] = (dossierViews[input.target] ?? 0) + 1;
  }

  const recentEvents = [
    {
      type: input.eventType,
      ...(input.target ? { target: input.target } : {}),
      timestamp: input.timestamp,
    },
    ...(Array.isArray(current.recentEvents) ? current.recentEvents : []),
  ].slice(0, MAX_RECENT_TELEMETRY_EVENTS);

  return {
    telemetry: {
      totalOpens,
      uniqueSessionViews,
      tabViews,
      dossierViews,
      lastViewedAt: lastViewedAt ?? input.timestamp,
      lastActiveAt: input.timestamp,
      recentEvents,
    },
    seenSessionHashes: seenHashes,
  };
}

export class FirestoreDealRoomStore implements DealRoomStore {
  private readonly db: any;

  constructor(db: any) {
    this.db = db;
  }

  async createRoom(room: DealRoomRecord): Promise<DealRoomRecord> {
    const docData: StoredDealRoomDoc = {
      ...room,
      seenSessionHashes: [],
    };
    await this.db.collection(DEAL_ROOMS_COLLECTION).doc(room.id).set(docData);
    return stripInternalDocFields(docData);
  }

  async getRoomById(roomId: string): Promise<DealRoomRecord | null> {
    const snap = await this.db.collection(DEAL_ROOMS_COLLECTION).doc(roomId).get();
    if (!snap || !snap.exists) return null;
    const data = snap.data() as StoredDealRoomDoc | undefined;
    if (!data) return null;
    return stripInternalDocFields({ ...data, id: data.id || roomId });
  }

  async listRoomsByTenant(
    tenantId: string,
    filters: DealRoomListFilters = {},
  ): Promise<DealRoomRecord[]> {
    let queryRef = this.db
      .collection(DEAL_ROOMS_COLLECTION)
      .where('tenantId', '==', tenantId);

    if (filters.sourceType) {
      queryRef = queryRef.where('sourceType', '==', filters.sourceType);
    }
    if (filters.sourceId) {
      queryRef = queryRef.where('sourceId', '==', filters.sourceId);
    }

    const snap = await queryRef.get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    const rooms = docs
      .map((doc: any) => {
        const data = doc.data() as StoredDealRoomDoc;
        return stripInternalDocFields({ ...data, id: data.id || doc.id });
      })
      .filter((room: DealRoomRecord) => room.tenantId === tenantId);

    rooms.sort((a: DealRoomRecord, b: DealRoomRecord) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
    );
    return rooms;
  }

  async updateRoom(
    roomId: string,
    updates: Partial<DealRoomRecord>,
  ): Promise<DealRoomRecord | null> {
    const docRef = this.db.collection(DEAL_ROOMS_COLLECTION).doc(roomId);
    const snap = await docRef.get();
    if (!snap || !snap.exists) return null;
    const existing = snap.data() as StoredDealRoomDoc;
    const merged: StoredDealRoomDoc = {
      ...existing,
      ...updates,
      id: existing.id || roomId,
    };
    await docRef.set(merged, { merge: true });
    return stripInternalDocFields(merged);
  }

  async listComments(roomId: string): Promise<DealRoomComment[]> {
    const snap = await this.db
      .collection(DEAL_ROOMS_COLLECTION)
      .doc(roomId)
      .collection(DEAL_ROOM_COMMENTS_SUBCOLLECTION)
      .get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    const comments = docs.map((doc: any) => {
      const data = doc.data() as DealRoomComment;
      return { ...data, id: data.id || doc.id };
    });
    comments.sort((a: DealRoomComment, b: DealRoomComment) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || '')),
    );
    return comments;
  }

  async addComment(
    roomId: string,
    comment: DealRoomComment,
  ): Promise<{ comment: DealRoomComment; totalCount: number }> {
    const existing = await this.listComments(roomId);
    const nextCount = existing.length + 1;
    const roomRef = this.db.collection(DEAL_ROOMS_COLLECTION).doc(roomId);
    await roomRef
      .collection(DEAL_ROOM_COMMENTS_SUBCOLLECTION)
      .doc(comment.id)
      .set(comment);
    await roomRef.set({ commentCount: nextCount, updatedAt: comment.createdAt }, { merge: true });
    return { comment, totalCount: nextCount };
  }

  async recordTelemetry(
    roomId: string,
    input: {
      sessionId: string;
      eventType: DealRoomTelemetryEventType;
      target?: string;
      timestamp: string;
    },
  ): Promise<DealRoomTelemetrySummary | null> {
    const docRef = this.db.collection(DEAL_ROOMS_COLLECTION).doc(roomId);
    const snap = await docRef.get();
    if (!snap || !snap.exists) return null;
    const existing = snap.data() as StoredDealRoomDoc;
    const { telemetry, seenSessionHashes } = applyTelemetryMutation(
      { ...existing, id: existing.id || roomId },
      input,
    );
    await docRef.set({ telemetry, seenSessionHashes }, { merge: true });
    return telemetry;
  }
}

export class InMemoryDealRoomStore implements DealRoomStore {
  private readonly rooms = new Map<string, StoredDealRoomDoc>();
  private readonly comments = new Map<string, DealRoomComment[]>();

  async createRoom(room: DealRoomRecord): Promise<DealRoomRecord> {
    const stored: StoredDealRoomDoc = {
      ...structuredClone(room),
      seenSessionHashes: [],
    };
    this.rooms.set(room.id, stored);
    if (!this.comments.has(room.id)) {
      this.comments.set(room.id, []);
    }
    return stripInternalDocFields(structuredClone(stored));
  }

  async getRoomById(roomId: string): Promise<DealRoomRecord | null> {
    const stored = this.rooms.get(roomId);
    if (!stored) return null;
    return stripInternalDocFields(structuredClone(stored));
  }

  async listRoomsByTenant(
    tenantId: string,
    filters: DealRoomListFilters = {},
  ): Promise<DealRoomRecord[]> {
    const results: DealRoomRecord[] = [];
    for (const doc of this.rooms.values()) {
      if (doc.tenantId !== tenantId) continue;
      if (filters.sourceType && doc.sourceType !== filters.sourceType) continue;
      if (filters.sourceId && doc.sourceId !== filters.sourceId) continue;
      results.push(stripInternalDocFields(structuredClone(doc)));
    }
    results.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return results;
  }

  async updateRoom(
    roomId: string,
    updates: Partial<DealRoomRecord>,
  ): Promise<DealRoomRecord | null> {
    const existing = this.rooms.get(roomId);
    if (!existing) return null;
    const merged: StoredDealRoomDoc = {
      ...existing,
      ...structuredClone(updates),
      id: existing.id,
    };
    this.rooms.set(roomId, merged);
    return stripInternalDocFields(structuredClone(merged));
  }

  async listComments(roomId: string): Promise<DealRoomComment[]> {
    const list = this.comments.get(roomId) ?? [];
    return structuredClone(list).sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)),
    );
  }

  async addComment(
    roomId: string,
    comment: DealRoomComment,
  ): Promise<{ comment: DealRoomComment; totalCount: number }> {
    const list = this.comments.get(roomId) ?? [];
    list.push(structuredClone(comment));
    this.comments.set(roomId, list);
    const room = this.rooms.get(roomId);
    if (room) {
      room.commentCount = list.length;
      room.updatedAt = comment.createdAt;
    }
    return { comment: structuredClone(comment), totalCount: list.length };
  }

  async recordTelemetry(
    roomId: string,
    input: {
      sessionId: string;
      eventType: DealRoomTelemetryEventType;
      target?: string;
      timestamp: string;
    },
  ): Promise<DealRoomTelemetrySummary | null> {
    const existing = this.rooms.get(roomId);
    if (!existing) return null;
    const { telemetry, seenSessionHashes } = applyTelemetryMutation(existing, input);
    existing.telemetry = telemetry;
    existing.seenSessionHashes = seenSessionHashes;
    return structuredClone(telemetry);
  }
}
