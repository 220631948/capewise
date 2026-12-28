/**
 * ============================================================
 * FILE: scripts/test-support/inProcessAppHarness.ts
 * PURPOSE:
 *   Shared offline test harness for mounting server.ts createApp()
 *   on an ephemeral loopback port with deterministic in-memory
 *   Firestore, Firebase Admin Auth, signed payment provider, and
 *   artifact blob store stubs.
 * RESPONSIBILITIES:
 *   - Provide an in-memory Firestore stub supporting docs, subcollections,
 *     where/orderBy/limit queries, and runTransaction
 *   - Provide a Firebase Admin Auth stub mapping synthetic bearer tokens
 *     to deterministic user claims
 *   - Provide an HMAC-SHA256 signed IPaymentProvider stub (not MockPaymentProvider)
 *   - Provide an in-memory ArtifactBlobStore stub for sealed PDF upload/download
 *   - Manage ephemeral HTTP server lifecycle via withTestApp()
 * ARCHITECTURE ROLE:
 *   Shared test support module for in-process HTTP route suites under scripts/.
 * KEY ELEMENTS:
 *   - InMemoryFirestore, createFakeAdminAuth, SignedTestPaymentProvider
 *   - InMemoryArtifactBlobStore, withTestApp
 * DEPENDENCIES:
 *   - node:assert/strict, node:crypto, node:http
 *   - ../../server.ts
 *   - ../../src/services/commercial/PaymentGatewayService.ts
 *   - ../../src/server/commercial/commercialArtifactService.ts
 * DATA FLOW:
 *   Input: Test dependency overrides and callback receiving baseUrl
 *   Output: Ephemeral loopback server bound to 127.0.0.1:0, torn down in finally
 * CHANGE NOTES:
 *   - Initial shared harness for billing, commercial, and error-path HTTP suites.
 * AI AGENT NOTES:
 *   - Uses low-entropy synthetic tokens and HMAC-SHA256 only; never uses live keys.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { createApp, type CreateAppOverrides } from '../../server.ts';
import type {
  CreateProviderSessionParams,
  IPaymentProvider,
  PayFastSubscriptionActionResult,
} from '../../src/services/commercial/PaymentGatewayService.ts';
import type { ArtifactBlobStore } from '../../src/server/commercial/commercialArtifactService.ts';

export const TEST_HMAC_SECRET = 'capewise-unit-test-hmac-secret-key';
export const TEST_WEBHOOK_SECRET = 'capewise-unit-test-webhook-secret-key';

export interface FakeAuthUser {
  uid: string;
  email: string;
  role: string;
  tenantId: string | null;
  isSuperAdmin?: boolean;
  permissions?: string[];
}

export class InMemoryFirestore {
  private readonly store = new Map<string, Record<string, unknown>>();
  private autoIdCounter = 0;

  setDoc(path: string, data: Record<string, unknown>): void {
    this.store.set(path, structuredClone(data));
  }

  getDoc(path: string): Record<string, unknown> | undefined {
    const existing = this.store.get(path);
    return existing ? structuredClone(existing) : undefined;
  }

  private makeDocRef(docPath: string) {
    const parts = docPath.split('/');
    const id = parts[parts.length - 1];
    return {
      id,
      path: docPath,
      get: async () => {
        const data = this.store.get(docPath);
        return {
          id,
          exists: data !== undefined,
          data: () => (data !== undefined ? structuredClone(data) : undefined),
        };
      },
      set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        if (opts?.merge && this.store.has(docPath)) {
          this.store.set(docPath, { ...this.store.get(docPath), ...structuredClone(data) });
        } else {
          this.store.set(docPath, structuredClone(data));
        }
      },
      update: async (data: Record<string, unknown>) => {
        const current = this.store.get(docPath) ?? {};
        this.store.set(docPath, { ...current, ...structuredClone(data) });
      },
      delete: async () => {
        this.store.delete(docPath);
      },
      collection: (subName: string) => this.makeCollectionRef(`${docPath}/${subName}`),
    };
  }

  private makeQuery(
    colPath: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    orderField: string | null = null,
    orderDir: 'asc' | 'desc' = 'asc',
    limitCount: number | null = null,
  ) {
    const queryObj = {
      where: (field: string, op: string, value: unknown) =>
        this.makeQuery(colPath, [...filters, { field, op, value }], orderField, orderDir, limitCount),
      orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
        this.makeQuery(colPath, filters, field, dir, limitCount),
      limit: (count: number) =>
        this.makeQuery(colPath, filters, orderField, orderDir, count),
      get: async () => {
        const prefix = `${colPath}/`;
        let entries: Array<{ id: string; data: Record<string, unknown> }> = [];
        for (const [key, val] of this.store.entries()) {
          if (!key.startsWith(prefix)) continue;
          const remainder = key.slice(prefix.length);
          if (remainder.includes('/')) continue;
          entries.push({ id: remainder, data: structuredClone(val) });
        }

        for (const f of filters) {
          entries = entries.filter(({ data }) => {
            const actual = data[f.field];
            if (f.op === '==') return actual === f.value;
            if (f.op === '!=') return actual !== f.value;
            return true;
          });
        }

        if (orderField) {
          entries.sort((a, b) => {
            const av = String(a.data[orderField] ?? '');
            const bv = String(b.data[orderField] ?? '');
            return orderDir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
          });
        }

        if (limitCount !== null) {
          entries = entries.slice(0, limitCount);
        }

        const docs = entries.map((entry) => ({
          id: entry.id,
          exists: true,
          data: () => structuredClone(entry.data),
        }));
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
        };
      },
    };
    return queryObj;
  }

  private makeCollectionRef(colPath: string) {
    return {
      doc: (id?: string) => {
        const docId = id ?? `auto_${++this.autoIdCounter}`;
        return this.makeDocRef(`${colPath}/${docId}`);
      },
      add: async (data: Record<string, unknown>) => {
        const docId = `auto_${++this.autoIdCounter}`;
        const ref = this.makeDocRef(`${colPath}/${docId}`);
        await ref.set(data);
        return ref;
      },
      ...this.makeQuery(colPath),
    };
  }

  collection(name: string) {
    return this.makeCollectionRef(name);
  }

  async runTransaction<T>(
    fn: (tx: {
      get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
      set: (ref: { set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void> }, data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
      update: (ref: { update: (data: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) => Promise<void>;
    }) => Promise<T>,
  ): Promise<T> {
    const tx = {
      get: (ref: { get: () => Promise<unknown> }) => ref.get(),
      set: (
        ref: { set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void> },
        data: Record<string, unknown>,
        opts?: { merge?: boolean },
      ) => ref.set(data, opts),
      update: (
        ref: { update: (data: Record<string, unknown>) => Promise<void> },
        data: Record<string, unknown>,
      ) => ref.update(data),
    };
    return fn(tx);
  }
}

export function createFakeAdminAuth(tokenToUser: Record<string, FakeAuthUser>) {
  const byUid = new Map<string, FakeAuthUser>();
  for (const user of Object.values(tokenToUser)) {
    byUid.set(user.uid, user);
  }

  return {
    async verifyIdToken(token: string) {
      const user = tokenToUser[token];
      if (!user) {
        throw new Error('Invalid test token');
      }
      return {
        uid: user.uid,
        email: user.email,
        role: user.role,
        tenantId: user.tenantId,
        isSuperAdmin: Boolean(user.isSuperAdmin),
        permissions: user.permissions,
      };
    },
    async getUser(uid: string) {
      const user = byUid.get(uid);
      if (!user) {
        const err = new Error('User not found') as Error & { code?: string };
        err.code = 'auth/user-not-found';
        throw err;
      }
      return {
        uid: user.uid,
        email: user.email,
        customClaims: {
          role: user.role,
          tenantId: user.tenantId,
          isSuperAdmin: Boolean(user.isSuperAdmin),
        },
      };
    },
  };
}

export function signTestWebhookPayload(payload: Record<string, unknown>): string {
  return createHmac('sha256', TEST_WEBHOOK_SECRET)
    .update(JSON.stringify(payload))
    .digest('hex');
}

export class SignedTestPaymentProvider implements IPaymentProvider {
  public name = 'payfast';
  public cancelResult: PayFastSubscriptionActionResult = { success: true, message: 'Canceled' };
  public unpauseResult: PayFastSubscriptionActionResult = { success: true, message: 'Resumed' };
  public updateAmountResult: PayFastSubscriptionActionResult = { success: true, message: 'Updated' };
  public cancelError: Error | null = null;

  async createSession(params: CreateProviderSessionParams): Promise<{ sessionId: string; checkoutUrl: string }> {
    const hexSuffix = createHmac('sha256', TEST_WEBHOOK_SECRET)
      .update(params.reference)
      .digest('hex')
      .slice(0, 16);
    const sessionId = `pf_ord_${hexSuffix}`;
    return {
      sessionId,
      checkoutUrl: `https://sandbox.payfast.test/checkout?session=${sessionId}&amount=${params.amountZar}`,
    };
  }

  async verifyWebhook(headers: Record<string, unknown>, rawBody: unknown): Promise<boolean> {
    const provided = String(headers['x-test-signature'] || '');
    if (!provided) return false;
    const expected = signTestWebhookPayload((rawBody ?? {}) as Record<string, unknown>);
    return provided === expected;
  }

  async cancelSubscription(): Promise<PayFastSubscriptionActionResult> {
    if (this.cancelError) throw this.cancelError;
    return this.cancelResult;
  }

  async unpauseSubscription(): Promise<PayFastSubscriptionActionResult> {
    return this.unpauseResult;
  }

  async updateSubscriptionAmount(): Promise<PayFastSubscriptionActionResult> {
    return this.updateAmountResult;
  }
}

export class InMemoryArtifactBlobStore implements ArtifactBlobStore {
  public readonly blobs = new Map<string, Buffer>();

  async uploadPdf(blobName: string, pdfBytes: Buffer): Promise<{ blobName: string; sizeBytes: number }> {
    this.blobs.set(blobName, Buffer.from(pdfBytes));
    return { blobName, sizeBytes: pdfBytes.length };
  }

  async downloadPdf(blobName: string): Promise<Buffer | null> {
    const found = this.blobs.get(blobName);
    return found ? Buffer.from(found) : null;
  }
}

export async function withTestApp(
  overrides: CreateAppOverrides,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = await createApp({
    includeFrontendMiddleware: false,
    skipAdminInit: true,
    ...overrides,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}
