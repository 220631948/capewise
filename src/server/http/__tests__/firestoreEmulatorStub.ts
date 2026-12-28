/**
 * ============================================================
 * FILE: src/server/http/__tests__/firestoreEmulatorStub.ts
 * PURPOSE:
 *   Lightweight in-memory gRPC Firestore v1 emulator stub for live Express
 *   HTTP integration tests (avoids Java emulator dependency and gRPC retry hangs).
 *
 * RESPONSIBILITIES:
 *   - Serve google.firestore.v1.Firestore RPCs (GetDocument, BatchGetDocuments,
 *     BeginTransaction, Commit, Rollback, RunQuery) over loopback gRPC.
 *   - Encode/decode Firestore Value fields (string, integer, double, boolean, null, map, array).
 *   - Expose seedDoc/getDoc/listCollection helpers for deterministic test assertions.
 *
 * ARCHITECTURE ROLE:
 *   Test-only helper consumed by HTTP route integration tests in src/server/http/ and scripts/.
 * ============================================================
 */

import path from 'node:path';
import crypto from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

type PlainObject = Record<string, unknown>;

interface FirestoreValue {
  nullValue?: 'NULL_VALUE' | 0;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number;
  stringValue?: string;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
}

interface StoredDoc {
  name: string;
  fields: Record<string, FirestoreValue>;
  createTime: { seconds: number; nanos: number };
  updateTime: { seconds: number; nanos: number };
}

function nowTimestamp(): { seconds: number; nanos: number } {
  const ms = Date.now();
  return { seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: 'NULL_VALUE' };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as PlainObject)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val && val.nullValue !== undefined) return null;
  if ('booleanValue' in val && val.booleanValue !== undefined) return Boolean(val.booleanValue);
  if ('integerValue' in val && val.integerValue !== undefined) return Number(val.integerValue);
  if ('doubleValue' in val && val.doubleValue !== undefined) return Number(val.doubleValue);
  if ('stringValue' in val && val.stringValue !== undefined) return String(val.stringValue);
  if ('arrayValue' in val && val.arrayValue) {
    return (val.arrayValue.values || []).map((v) => decodeFirestoreValue(v));
  }
  if ('mapValue' in val && val.mapValue) {
    return decodeFirestoreFields(val.mapValue.fields || {});
  }
  return null;
}

export function encodeFirestoreFields(obj: PlainObject): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

export function decodeFirestoreFields(fields: Record<string, FirestoreValue> = {}): PlainObject {
  const out: PlainObject = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

interface FirestoreFilter {
  compositeFilter?: {
    op?: string | number;
    filters?: FirestoreFilter[];
  };
  fieldFilter?: {
    field?: { fieldPath?: string };
    op?: string | number;
    value?: FirestoreValue;
  };
}

interface GrpcUnaryCall<TReq> {
  request: TReq;
}

interface GrpcWriteStream<TReq, TRes> {
  request: TReq;
  write: (chunk: TRes) => void;
  end: () => void;
}

type GrpcUnaryCallback<TRes> = (err: { code: number; message: string } | null, res?: TRes) => void;

interface FirestoreWrite {
  update?: {
    name: string;
    fields?: Record<string, FirestoreValue>;
  };
  updateMask?: {
    fieldPaths?: string[];
  };
  delete?: string;
}

function matchesFilter(docData: PlainObject, filter: FirestoreFilter | undefined): boolean {
  if (!filter) return true;
  if (filter.compositeFilter) {
    const filters = filter.compositeFilter.filters || [];
    const op = filter.compositeFilter.op;
    if (op === 'OR' || op === 2) {
      return filters.some((f) => matchesFilter(docData, f));
    }
    return filters.every((f) => matchesFilter(docData, f));
  }
  if (filter.fieldFilter) {
    const fieldPath = filter.fieldFilter.field?.fieldPath || '';
    const op = filter.fieldFilter.op;
    const targetVal = decodeFirestoreValue(filter.fieldFilter.value);
    const actualVal = docData[fieldPath];
    if (op === 'EQUAL' || op === 5) {
      return actualVal === targetVal;
    }
    if (op === 'NOT_EQUAL' || op === 6) {
      return actualVal !== targetVal;
    }
    if (op === 'GREATER_THAN' || op === 3) {
      return Number(actualVal) > Number(targetVal);
    }
    if (op === 'GREATER_THAN_OR_EQUAL' || op === 4) {
      return Number(actualVal) >= Number(targetVal);
    }
    if (op === 'LESS_THAN' || op === 1) {
      return Number(actualVal) < Number(targetVal);
    }
    if (op === 'LESS_THAN_OR_EQUAL' || op === 2) {
      return Number(actualVal) <= Number(targetVal);
    }
  }
  return true;
}

export interface FirestoreEmulatorStub {
  host: string;
  port: number;
  seedDoc: (collection: string, docId: string, data: PlainObject) => void;
  getDoc: (collection: string, docId: string) => PlainObject | null;
  listCollection: (collection: string) => Array<{ id: string; data: PlainObject }>;
  close: () => Promise<void>;
}

export async function startFirestoreEmulatorStub(projectId: string): Promise<FirestoreEmulatorStub> {
  const firestoreRoot = path.resolve(process.cwd(), 'node_modules/@google-cloud/firestore/build/protos');
  const protoPath = path.join(firestoreRoot, 'google/firestore/v1/firestore.proto');
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: false,
    oneofs: true,
    includeDirs: [firestoreRoot],
  });
  const proto = grpc.loadPackageDefinition(packageDefinition) as unknown as {
    google: { firestore: { v1: { Firestore: { service: grpc.ServiceDefinition } } } };
  };
  const FirestoreService = proto.google.firestore.v1.Firestore.service;

  const docs = new Map<string, StoredDoc>();
  const dbPrefix = `projects/${projectId}/databases/(default)/documents`;
  const docFullName = (collection: string, docId: string) => `${dbPrefix}/${collection}/${docId}`;

  const server = new grpc.Server();
  server.addService(FirestoreService, {
    GetDocument: (call: GrpcUnaryCall<{ name: string }>, callback: GrpcUnaryCallback<StoredDoc>) => {
      const name = call.request.name;
      const found = docs.get(name);
      if (!found) {
        callback({ code: grpc.status.NOT_FOUND, message: `Document not found: ${name}` });
        return;
      }
      callback(null, found);
    },

    BatchGetDocuments: (
      call: GrpcWriteStream<
        { documents?: string[]; newTransaction?: unknown },
        { found?: StoredDoc; missing?: string; readTime: { seconds: number; nanos: number }; transaction?: Buffer }
      >
    ) => {
      const requestedNames = call.request.documents || [];
      const readTime = nowTimestamp();
      const txBytes = call.request.newTransaction ? crypto.randomBytes(16) : undefined;
      for (let i = 0; i < requestedNames.length; i++) {
        const name = requestedNames[i];
        const found = docs.get(name);
        const txField = i === 0 && txBytes ? { transaction: txBytes } : {};
        if (found) {
          call.write({ found, readTime, ...txField });
        } else {
          call.write({ missing: name, readTime, ...txField });
        }
      }
      call.end();
    },

    BeginTransaction: (_call: GrpcUnaryCall<unknown>, callback: GrpcUnaryCallback<{ transaction: Buffer }>) => {
      callback(null, { transaction: crypto.randomBytes(16) });
    },

    Rollback: (_call: GrpcUnaryCall<unknown>, callback: GrpcUnaryCallback<Record<string, never>>) => {
      callback(null, {});
    },

    Commit: (
      call: GrpcUnaryCall<{ writes?: FirestoreWrite[] }>,
      callback: GrpcUnaryCallback<{
        writeResults: Array<{ updateTime: { seconds: number; nanos: number } }>;
        commitTime: { seconds: number; nanos: number };
      }>
    ) => {
      const writes = call.request.writes || [];
      const commitTime = nowTimestamp();
      const writeResults = [];

      for (const write of writes) {
        if (write.update) {
          const name = write.update.name;
          const existing = docs.get(name);
          let nextFields = write.update.fields || {};
          if (write.updateMask?.fieldPaths?.length && existing) {
            nextFields = { ...existing.fields };
            for (const fp of write.updateMask.fieldPaths) {
              if (write.update.fields && fp in write.update.fields) {
                nextFields[fp] = write.update.fields[fp];
              }
            }
          }
          docs.set(name, {
            name,
            fields: nextFields,
            createTime: existing?.createTime || commitTime,
            updateTime: commitTime,
          });
        } else if (write.delete) {
          docs.delete(write.delete);
        }
        writeResults.push({ updateTime: commitTime });
      }

      callback(null, { writeResults, commitTime });
    },

    RunQuery: (
      call: GrpcWriteStream<
        {
          parent?: string;
          structuredQuery?: {
            from?: Array<{ collectionId?: string }>;
            where?: FirestoreFilter;
            limit?: number | { value?: number };
          };
        },
        { document?: StoredDoc; readTime: { seconds: number; nanos: number } }
      >
    ) => {
      const parent: string = call.request.parent || dbPrefix;
      const structuredQuery = call.request.structuredQuery || {};
      const collectionId: string | undefined = structuredQuery.from?.[0]?.collectionId;
      const whereFilter = structuredQuery.where;
      const limitVal =
        typeof structuredQuery.limit === 'number'
          ? structuredQuery.limit
          : structuredQuery.limit?.value;
      const readTime = nowTimestamp();

      const prefix = collectionId ? `${parent}/${collectionId}/` : `${parent}/`;
      const matched: StoredDoc[] = [];

      for (const [name, doc] of docs.entries()) {
        if (!name.startsWith(prefix)) continue;
        // Direct child of collection
        const remainder = name.slice(prefix.length);
        if (remainder.includes('/')) continue;
        const plain = decodeFirestoreFields(doc.fields);
        if (matchesFilter(plain, whereFilter)) {
          matched.push(doc);
          if (typeof limitVal === 'number' && matched.length >= limitVal) {
            break;
          }
        }
      }

      if (matched.length === 0) {
        call.write({ readTime });
      } else {
        for (const doc of matched) {
          call.write({ document: doc, readTime });
        }
      }
      call.end();
    },
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
      if (err) reject(err);
      else resolve(boundPort);
    });
  });

  return {
    host: `127.0.0.1:${port}`,
    port,
    seedDoc(collection: string, docId: string, data: PlainObject) {
      const ts = nowTimestamp();
      const name = docFullName(collection, docId);
      docs.set(name, {
        name,
        fields: encodeFirestoreFields(data),
        createTime: ts,
        updateTime: ts,
      });
    },
    getDoc(collection: string, docId: string): PlainObject | null {
      const found = docs.get(docFullName(collection, docId));
      return found ? decodeFirestoreFields(found.fields) : null;
    },
    listCollection(collection: string): Array<{ id: string; data: PlainObject }> {
      const prefix = `${dbPrefix}/${collection}/`;
      const out: Array<{ id: string; data: PlainObject }> = [];
      for (const [name, doc] of docs.entries()) {
        if (name.startsWith(prefix) && !name.slice(prefix.length).includes('/')) {
          out.push({
            id: name.slice(prefix.length),
            data: decodeFirestoreFields(doc.fields),
          });
        }
      }
      return out;
    },
    async close() {
      await new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      });
    },
  };
}
