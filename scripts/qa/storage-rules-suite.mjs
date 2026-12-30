/**
 * ============================================================
 * FILE: scripts/qa/storage-rules-suite.mjs
 * PURPOSE:
 *   Automated Firebase Storage security rules (`storage.rules`) test suite
 *   executed against the Firebase Storage Emulator via `@firebase/rules-unit-testing`.
 *   Proves both ALLOW and DENY security boundaries across all match blocks in
 *   `storage.rules`.
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated reads and writes are denied on `/avatars/**`,
 *     `/users/**`, and `/tenants/**\/branding/**`
 *   - Verify `/avatars/{userId}/{allPaths=**}` allows authenticated reads and
 *     enforces owner-only writes
 *   - Verify `/users/{userId}/{allPaths=**}` enforces owner-or-super_admin reads,
 *     owner writes with matching `customMetadata.tenantId` (plus solo-owner writes),
 *     and denies missing/spoofed cross-tenant metadata and non-owner writes
 *   - Verify `/tenants/{tenantId}/branding/{allPaths=**}` enforces tenant-isolated
 *     reads/writes, allows `tenant_admin`, `owner`, `super_admin`, and
 *     `isSuperAdmin: true` to upload `image/png` up to `200 * 1024` bytes
 *     (including exact boundary), and denies `standard_user`, cross-tenant
 *     admins/owners, non-PNG MIME types, oversized PNGs (`200 * 1024 + 1` bytes),
 *     and deletes
 *   - Verify default-deny fallback (`/{allPaths=**}`) blocks reads and writes on
 *     unrecognized paths for all principals including `super_admin`
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `scripts/qa/storage-rules-emulator-runner.mjs` (`npm run test:storage-rules`)
 *   and the blocking `storage-rules` job in `.github/workflows/ci.yml`.
 *   Intentionally named `*-suite.mjs` (not `*.test.mjs`) so stateless
 *   `npm run test:discover` runs do not invoke it without a Storage Emulator.
 *
 * KEY ELEMENTS:
 *   - `initializeTestEnvironment` with `storage.rules` loaded from repo root
 *   - `assertSucceeds` / `assertFails` assertions via `firebase/storage` modular API
 *   - `makePngBytes(size)`: deterministic PNG-prefixed `Uint8Array` payload builder
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - @firebase/rules-unit-testing
 *   - firebase/storage
 *
 * DATA FLOW:
 *   Input:  `storage.rules`, `FIREBASE_STORAGE_EMULATOR_HOST`, synthetic auth contexts
 *   Output: Node test runner TAP results; exit 0 when all boundary assertions pass
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation covering all `storage.rules` security boundaries.
 *
 * AI AGENT NOTES:
 *   - Never relax assertions to hide a `storage.rules` regression; fix the rule or
 *     investigate the mismatch.
 *   - Always call `testEnv.cleanup()` in `after()` so Node exits cleanly.
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  ref,
  getBytes,
  uploadBytes,
  deleteObject,
} from 'firebase/storage';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const STORAGE_RULES_PATH = resolve(REPO_ROOT, 'storage.rules');
const MAX_BRANDING_BYTES = 200 * 1024;
const PROJECT_ID = 'capewise-storage-rules-test';

const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePngBytes(size) {
  const bytes = new Uint8Array(size);
  bytes.set(PNG_MAGIC.subarray(0, Math.min(size, PNG_MAGIC.length)), 0);
  return bytes;
}

function makeTextBytes(text) {
  return new TextEncoder().encode(text);
}

function parseStorageEmulatorHost(rawHost) {
  if (!rawHost || typeof rawHost !== 'string') {
    throw new Error(
      'FIREBASE_STORAGE_EMULATOR_HOST must be set (run via `npm run test:storage-rules`).',
    );
  }
  const trimmed = rawHost.trim().replace(/^https?:\/\//, '');
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0 || lastColon === trimmed.length - 1) {
    throw new Error(`Invalid FIREBASE_STORAGE_EMULATOR_HOST value: "${rawHost}"`);
  }
  const host = trimmed.slice(0, lastColon);
  const port = Number.parseInt(trimmed.slice(lastColon + 1), 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid Storage emulator port in "${rawHost}"`);
  }
  return { host, port };
}

let testEnv;

const SMALL_PNG = makePngBytes(1024);
const EXACT_LIMIT_PNG = makePngBytes(MAX_BRANDING_BYTES);
const OVERSIZED_PNG = makePngBytes(MAX_BRANDING_BYTES + 1);
const SAMPLE_TEXT = makeTextBytes('capewise-storage-rules-fixture');

function storageForUnauth() {
  return testEnv.unauthenticatedContext().storage();
}

function storageFor(uid, claims = {}) {
  return testEnv.authenticatedContext(uid, claims).storage();
}

before(async () => {
  const { host, port } = parseStorageEmulatorHost(process.env.FIREBASE_STORAGE_EMULATOR_HOST);
  const rules = readFileSync(STORAGE_RULES_PATH, 'utf8');

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: { host, port, rules },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminStorage = context.storage();
    await uploadBytes(ref(adminStorage, 'avatars/user-a/profile.png'), SMALL_PNG, {
      contentType: 'image/png',
    });
    await uploadBytes(ref(adminStorage, 'users/user-a/docs/note.txt'), SAMPLE_TEXT, {
      contentType: 'text/plain',
      customMetadata: { tenantId: 'tenant-a' },
    });
    await uploadBytes(ref(adminStorage, 'tenants/tenant-a/branding/logo.png'), SMALL_PNG, {
      contentType: 'image/png',
    });
    await uploadBytes(ref(adminStorage, 'private/unrecognized/secret.txt'), SAMPLE_TEXT, {
      contentType: 'text/plain',
    });
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

describe('Firebase Storage security rules (storage.rules)', () => {
  describe('Unauthenticated access', () => {
    it('denies unauthenticated reads and writes on /avatars/**', async () => {
      const storage = storageForUnauth();
      await assertFails(getBytes(ref(storage, 'avatars/user-a/profile.png')));
      await assertFails(
        uploadBytes(ref(storage, 'avatars/user-a/anon.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });

    it('denies unauthenticated reads and writes on /users/**', async () => {
      const storage = storageForUnauth();
      await assertFails(getBytes(ref(storage, 'users/user-a/docs/note.txt')));
      await assertFails(
        uploadBytes(ref(storage, 'users/user-a/docs/anon.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-a' },
        }),
      );
    });

    it('denies unauthenticated reads and writes on /tenants/**/branding/**', async () => {
      const storage = storageForUnauth();
      await assertFails(getBytes(ref(storage, 'tenants/tenant-a/branding/logo.png')));
      await assertFails(
        uploadBytes(ref(storage, 'tenants/tenant-a/branding/anon.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });
  });

  describe('/avatars/{userId}/{allPaths=**}', () => {
    it('allows any authenticated user to read avatars', async () => {
      const ownStorage = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      const otherStorage = storageFor('user-b', { role: 'standard_user', tenantId: 'tenant-b' });

      const ownBytes = await assertSucceeds(getBytes(ref(ownStorage, 'avatars/user-a/profile.png')));
      const otherBytes = await assertSucceeds(
        getBytes(ref(otherStorage, 'avatars/user-a/profile.png')),
      );
      assert.equal(ownBytes.byteLength, SMALL_PNG.byteLength);
      assert.equal(otherBytes.byteLength, SMALL_PNG.byteLength);
    });

    it('allows owner to write their own avatar and nested avatar paths', async () => {
      const ownStorage = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      await assertSucceeds(
        uploadBytes(ref(ownStorage, 'avatars/user-a/nested/avatar-v2.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });

    it('denies non-owner writes to another user avatar (including super_admin)', async () => {
      const otherStorage = storageFor('user-b', { role: 'standard_user', tenantId: 'tenant-a' });
      const superStorage = storageFor('user-super', { role: 'super_admin', isSuperAdmin: true });

      await assertFails(
        uploadBytes(ref(otherStorage, 'avatars/user-a/hijack.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertFails(
        uploadBytes(ref(superStorage, 'avatars/user-a/super-overwrite.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });
  });

  describe('/users/{userId}/{allPaths=**}', () => {
    it('allows owner and super_admin to read user files', async () => {
      const ownStorage = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      const superStorage = storageFor('user-super', { role: 'super_admin' });

      await assertSucceeds(getBytes(ref(ownStorage, 'users/user-a/docs/note.txt')));
      await assertSucceeds(getBytes(ref(superStorage, 'users/user-a/docs/note.txt')));
    });

    it('denies reads by other users (including same-tenant and cross-tenant tenant_admin)', async () => {
      const sameTenantUser = storageFor('user-a2', { role: 'standard_user', tenantId: 'tenant-a' });
      const sameTenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const crossTenantAdmin = storageFor('admin-b', { role: 'tenant_admin', tenantId: 'tenant-b' });

      await assertFails(getBytes(ref(sameTenantUser, 'users/user-a/docs/note.txt')));
      await assertFails(getBytes(ref(sameTenantAdmin, 'users/user-a/docs/note.txt')));
      await assertFails(getBytes(ref(crossTenantAdmin, 'users/user-a/docs/note.txt')));
    });

    it('allows owner writes with matching customMetadata.tenantId', async () => {
      const ownStorage = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      await assertSucceeds(
        uploadBytes(ref(ownStorage, 'users/user-a/docs/matching-tenant.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-a' },
        }),
      );
    });

    it('allows solo-owner writes when auth token has no tenantId claim', async () => {
      const soloNoClaim = storageFor('user-solo', { role: 'standard_user' });
      const soloEmptyClaim = storageFor('user-solo-empty', {
        role: 'standard_user',
        tenantId: '',
      });

      await assertSucceeds(
        uploadBytes(ref(soloNoClaim, 'users/user-solo/docs/solo-no-meta.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
        }),
      );
      await assertSucceeds(
        uploadBytes(
          ref(soloEmptyClaim, 'users/user-solo-empty/docs/solo-empty-claim.txt'),
          SAMPLE_TEXT,
          {
            contentType: 'text/plain',
            customMetadata: { source: 'solo' },
          },
        ),
      );
    });

    it('denies tenant-scoped owner writes with missing or spoofed cross-tenant metadata', async () => {
      const ownStorage = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });

      // Missing customMetadata entirely
      await assertFails(
        uploadBytes(ref(ownStorage, 'users/user-a/docs/missing-meta.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
        }),
      );

      // customMetadata present without tenantId
      await assertFails(
        uploadBytes(ref(ownStorage, 'users/user-a/docs/missing-tenant-key.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { label: 'no-tenant' },
        }),
      );

      // Spoofed cross-tenant tenantId
      await assertFails(
        uploadBytes(ref(ownStorage, 'users/user-a/docs/spoofed-tenant.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-b' },
        }),
      );
    });

    it('denies non-owner writes on /users/{userId}/** (including tenant_admin and super_admin)', async () => {
      const otherSameTenant = storageFor('user-a2', {
        role: 'standard_user',
        tenantId: 'tenant-a',
      });
      const tenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const superAdmin = storageFor('user-super', { role: 'super_admin', isSuperAdmin: true });

      await assertFails(
        uploadBytes(ref(otherSameTenant, 'users/user-a/docs/other.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-a' },
        }),
      );
      await assertFails(
        uploadBytes(ref(tenantAdmin, 'users/user-a/docs/admin.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-a' },
        }),
      );
      await assertFails(
        uploadBytes(ref(superAdmin, 'users/user-a/docs/super.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
          customMetadata: { tenantId: 'tenant-a' },
        }),
      );
    });
  });

  describe('/tenants/{tenantId}/branding/{allPaths=**}', () => {
    it('enforces tenant-isolated reads while permitting super_admin and isSuperAdmin', async () => {
      const sameTenantUser = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      const sameTenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const sameTenantOwner = storageFor('owner-a', { role: 'owner', tenantId: 'tenant-a' });
      const superByRole = storageFor('super-1', { role: 'super_admin' });
      const superByFlag = storageFor('super-2', { isSuperAdmin: true });
      const crossTenantUser = storageFor('user-b', { role: 'standard_user', tenantId: 'tenant-b' });
      const crossTenantAdmin = storageFor('admin-b', { role: 'tenant_admin', tenantId: 'tenant-b' });

      await assertSucceeds(getBytes(ref(sameTenantUser, 'tenants/tenant-a/branding/logo.png')));
      await assertSucceeds(getBytes(ref(sameTenantAdmin, 'tenants/tenant-a/branding/logo.png')));
      await assertSucceeds(getBytes(ref(sameTenantOwner, 'tenants/tenant-a/branding/logo.png')));
      await assertSucceeds(getBytes(ref(superByRole, 'tenants/tenant-a/branding/logo.png')));
      await assertSucceeds(getBytes(ref(superByFlag, 'tenants/tenant-a/branding/logo.png')));

      await assertFails(getBytes(ref(crossTenantUser, 'tenants/tenant-a/branding/logo.png')));
      await assertFails(getBytes(ref(crossTenantAdmin, 'tenants/tenant-a/branding/logo.png')));
    });

    it('allows tenant_admin, owner, super_admin, and isSuperAdmin to upload PNG up to exact 200 KiB limit', async () => {
      const tenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const tenantOwner = storageFor('owner-a', { role: 'owner', tenantId: 'tenant-a' });
      const superByRole = storageFor('super-1', { role: 'super_admin' });
      const superByFlag = storageFor('super-2', { isSuperAdmin: true });

      await assertSucceeds(
        uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/admin-logo.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertSucceeds(
        uploadBytes(
          ref(tenantOwner, 'tenants/tenant-a/branding/exact-200kib.png'),
          EXACT_LIMIT_PNG,
          { contentType: 'image/png' },
        ),
      );
      await assertSucceeds(
        uploadBytes(ref(superByRole, 'tenants/tenant-a/branding/super-role.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertSucceeds(
        uploadBytes(ref(superByFlag, 'tenants/tenant-a/branding/super-flag.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });

    it('denies uploads by standard_user and cross-tenant tenant_admin/owner', async () => {
      const standardUser = storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' });
      const crossTenantAdmin = storageFor('admin-b', { role: 'tenant_admin', tenantId: 'tenant-b' });
      const crossTenantOwner = storageFor('owner-b', { role: 'owner', tenantId: 'tenant-b' });

      await assertFails(
        uploadBytes(ref(standardUser, 'tenants/tenant-a/branding/std.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertFails(
        uploadBytes(ref(crossTenantAdmin, 'tenants/tenant-a/branding/xadmin.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertFails(
        uploadBytes(ref(crossTenantOwner, 'tenants/tenant-a/branding/xowner.png'), SMALL_PNG, {
          contentType: 'image/png',
        }),
      );
    });

    it('denies non-PNG MIME types even for authorized tenant_admin and super_admin', async () => {
      const tenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const superAdmin = storageFor('super-1', { role: 'super_admin', isSuperAdmin: true });

      await assertFails(
        uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/logo.jpg'), SMALL_PNG, {
          contentType: 'image/jpeg',
        }),
      );
      await assertFails(
        uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/logo.svg'), SAMPLE_TEXT, {
          contentType: 'image/svg+xml',
        }),
      );
      await assertFails(
        uploadBytes(ref(superAdmin, 'tenants/tenant-a/branding/readme.txt'), SAMPLE_TEXT, {
          contentType: 'text/plain',
        }),
      );
    });

    it('denies oversized PNG uploads (200 * 1024 + 1 bytes)', async () => {
      const tenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const superAdmin = storageFor('super-1', { role: 'super_admin', isSuperAdmin: true });

      await assertFails(
        uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/too-big.png'), OVERSIZED_PNG, {
          contentType: 'image/png',
        }),
      );
      await assertFails(
        uploadBytes(ref(superAdmin, 'tenants/tenant-a/branding/too-big-super.png'), OVERSIZED_PNG, {
          contentType: 'image/png',
        }),
      );
    });

    it('denies deletes on /tenants/{tenantId}/branding/** for all roles including super_admin', async () => {
      const tenantAdmin = storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' });
      const tenantOwner = storageFor('owner-a', { role: 'owner', tenantId: 'tenant-a' });
      const superByRole = storageFor('super-1', { role: 'super_admin' });
      const superByFlag = storageFor('super-2', { isSuperAdmin: true });

      await assertFails(deleteObject(ref(tenantAdmin, 'tenants/tenant-a/branding/logo.png')));
      await assertFails(deleteObject(ref(tenantOwner, 'tenants/tenant-a/branding/logo.png')));
      await assertFails(deleteObject(ref(superByRole, 'tenants/tenant-a/branding/logo.png')));
      await assertFails(deleteObject(ref(superByFlag, 'tenants/tenant-a/branding/logo.png')));
    });
  });

  describe('Default-deny fallback (/{allPaths=**})', () => {
    it('denies reads and writes on unrecognized paths for all principals including super_admin', async () => {
      const principals = [
        storageForUnauth(),
        storageFor('user-a', { role: 'standard_user', tenantId: 'tenant-a' }),
        storageFor('admin-a', { role: 'tenant_admin', tenantId: 'tenant-a' }),
        storageFor('super-1', { role: 'super_admin' }),
        storageFor('super-2', { isSuperAdmin: true }),
      ];

      for (let i = 0; i < principals.length; i += 1) {
        const storage = principals[i];
        await assertFails(getBytes(ref(storage, 'private/unrecognized/secret.txt')));
        await assertFails(
          uploadBytes(ref(storage, `private/unrecognized/attempt-${i}.txt`), SAMPLE_TEXT, {
            contentType: 'text/plain',
          }),
        );
      }
    });
  });
});
