/**
 * ============================================================
 * FILE: scripts/qa/storage-rules-suite.mjs
 * PURPOSE:
 *   Automated Firebase Storage security rules (`storage.rules`) test suite
 *   using `@firebase/rules-unit-testing` against the Firebase Storage emulator.
 *   Verifies authentication enforcement, owner/tenant isolation, role gates,
 *   branding content-type and size limits, and default-deny fallback.
 *
 * RESPONSIBILITIES:
 *   - Load `storage.rules` from the repository root into the Storage emulator
 *   - Seed objects via `withSecurityRulesDisabled` where read/delete rules are tested
 *   - Assert unauthenticated reads and writes are denied across all protected paths
 *   - Assert cross-tenant reads, writes, and metadata spoofing are denied
 *   - Assert authorized owner, tenant_admin, owner-role, and super_admin operations
 *     succeed within valid paths, MIME types (`image/png`), and size bounds (<= 200 KiB)
 *   - Assert default-deny fallback blocks unrecognized paths for all principals
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `scripts/qa/storage-rules-emulator-runner.mjs` (`npm run test:storage-rules`)
 *   and CI job `jobs.storage-rules` in `.github/workflows/ci.yml`.
 *   Intentionally named without `.test.mjs` so stateless `npm run test:discover`
 *   does not attempt to run emulator-backed tests without the Storage emulator.
 *
 * KEY ELEMENTS:
 *   - `initializeTestEnvironment`: binds `storage.rules` to the ephemeral Storage emulator
 *   - `assertSucceeds` / `assertFails`: proves both allow and deny rule directions
 *   - Five test groups: unauthenticated, avatars, users, tenant branding, default deny
 *
 * DEPENDENCIES:
 *   - `node:test`, `node:assert/strict`, `node:fs`, `node:path`, `node:url`
 *   - `@firebase/rules-unit-testing`
 *   - `firebase/storage`
 *
 * DATA FLOW:
 *   Input:  `storage.rules` + `FIREBASE_STORAGE_EMULATOR_HOST`
 *   Output: TAP test results from `node --test`; exit 0 iff all rule assertions pass
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to automate Firebase Storage security rules verification
 *     locally and on every PR in CI.
 *
 * AI AGENT NOTES:
 *   - Never relax `storage.rules` assertions to silence a failing security test.
 *   - Always call `testEnv.cleanup()` in `after()` so open handles do not hang Node.
 * ============================================================
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const STORAGE_RULES_PATH = resolve(REPO_ROOT, 'storage.rules');
const PROJECT_ID = 'capewise-storage-rules-test';
const MAX_BRANDING_BYTES = 200 * 1024;

// Minimal valid 1x1 PNG header bytes (sufficient for emulator contentType/size checks).
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TEXT_BYTES = new TextEncoder().encode('capewise-storage-rules-fixture');

function makePngBytes(byteLength) {
  const buf = new Uint8Array(byteLength);
  buf.set(PNG_SIGNATURE.subarray(0, Math.min(byteLength, PNG_SIGNATURE.length)));
  return buf;
}

function parseStorageEmulatorHost() {
  const raw = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (!raw || !raw.includes(':')) {
    throw new Error(
      'FIREBASE_STORAGE_EMULATOR_HOST must be set (run via `npm run test:storage-rules` or `firebase emulators:exec --only storage`).',
    );
  }
  const lastColon = raw.lastIndexOf(':');
  const host = raw.slice(0, lastColon);
  const port = Number(raw.slice(lastColon + 1));
  if (!host || !Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid FIREBASE_STORAGE_EMULATOR_HOST value: "${raw}"`);
  }
  return { host, port };
}

let testEnv;

before(async () => {
  const { host, port } = parseStorageEmulatorHost();
  const rules = readFileSync(STORAGE_RULES_PATH, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: { host, port, rules },
  });
});

beforeEach(async () => {
  await testEnv.clearStorage();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

async function seedObject(objectPath, data = TEXT_BYTES, metadata = { contentType: 'text/plain' }) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const storage = context.storage();
    await uploadBytes(ref(storage, objectPath), data, metadata);
  });
}

function unauthStorage() {
  return testEnv.unauthenticatedContext().storage();
}

function authStorage(uid, claims = {}) {
  return testEnv.authenticatedContext(uid, claims).storage();
}

describe('storage.rules — unauthenticated access', () => {
  it('denies unauthenticated reads and writes on all protected paths', async () => {
    await seedObject('avatars/user-a/profile.png', makePngBytes(64), { contentType: 'image/png' });
    await seedObject('users/user-a/exports/parcel.json');
    await seedObject('tenants/tenant-a/branding/logo.png', makePngBytes(64), {
      contentType: 'image/png',
    });

    const storage = unauthStorage();

    await assertFails(getBytes(ref(storage, 'avatars/user-a/profile.png')));
    await assertFails(
      uploadBytes(ref(storage, 'avatars/user-a/new.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );

    await assertFails(getBytes(ref(storage, 'users/user-a/exports/parcel.json')));
    await assertFails(
      uploadBytes(ref(storage, 'users/user-a/exports/new.json'), TEXT_BYTES, {
        contentType: 'application/json',
      }),
    );

    await assertFails(getBytes(ref(storage, 'tenants/tenant-a/branding/logo.png')));
    await assertFails(
      uploadBytes(ref(storage, 'tenants/tenant-a/branding/new.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );
  });
});

describe('storage.rules — /avatars/{userId}/{allPaths=**}', () => {
  it('allows authenticated users to read avatars and only the owner to write', async () => {
    await seedObject('avatars/user-a/avatar.png', makePngBytes(64), { contentType: 'image/png' });

    const owner = authStorage('user-a', { tenantId: 'tenant-a', role: 'standard_user' });
    const otherUser = authStorage('user-b', { tenantId: 'tenant-b', role: 'standard_user' });

    await assertSucceeds(getBytes(ref(owner, 'avatars/user-a/avatar.png')));
    await assertSucceeds(getBytes(ref(otherUser, 'avatars/user-a/avatar.png')));

    await assertSucceeds(
      uploadBytes(ref(owner, 'avatars/user-a/updated.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );
    await assertFails(
      uploadBytes(ref(otherUser, 'avatars/user-a/hijack.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );
  });
});

describe('storage.rules — /users/{userId}/{allPaths=**}', () => {
  it('restricts reads to the owner or super_admin and blocks cross-tenant reads', async () => {
    await seedObject('users/user-a/docs/notes.txt');

    const owner = authStorage('user-a', { tenantId: 'tenant-a', role: 'standard_user' });
    const sameTenantOther = authStorage('user-a2', { tenantId: 'tenant-a', role: 'tenant_admin' });
    const crossTenantUser = authStorage('user-b', { tenantId: 'tenant-b', role: 'standard_user' });
    const superAdmin = authStorage('user-super', { role: 'super_admin' });

    await assertSucceeds(getBytes(ref(owner, 'users/user-a/docs/notes.txt')));
    await assertSucceeds(getBytes(ref(superAdmin, 'users/user-a/docs/notes.txt')));
    await assertFails(getBytes(ref(sameTenantOther, 'users/user-a/docs/notes.txt')));
    await assertFails(getBytes(ref(crossTenantUser, 'users/user-a/docs/notes.txt')));
  });

  it('allows owner writes with matching tenant metadata and denies missing/spoofed tenant metadata or non-owner writes', async () => {
    const owner = authStorage('user-a', { tenantId: 'tenant-a', role: 'standard_user' });
    const soloOwner = authStorage('user-solo', { role: 'standard_user' });
    const crossTenantUser = authStorage('user-b', { tenantId: 'tenant-b', role: 'tenant_admin' });
    const superAdmin = authStorage('user-super', { role: 'super_admin' });

    // Owner with matching tenantId metadata succeeds
    await assertSucceeds(
      uploadBytes(ref(owner, 'users/user-a/uploads/matching.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
        customMetadata: { tenantId: 'tenant-a' },
      }),
    );

    // Owner with tenantId claim omitting customMetadata.tenantId fails closed
    await assertFails(
      uploadBytes(ref(owner, 'users/user-a/uploads/no-meta.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
      }),
    );

    // Owner attempting to tag an upload with another tenant's tenantId is denied
    await assertFails(
      uploadBytes(ref(owner, 'users/user-a/uploads/spoofed.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
        customMetadata: { tenantId: 'tenant-b' },
      }),
    );

    // Solo owner (empty tenantId claim) can write to their own user path
    await assertSucceeds(
      uploadBytes(ref(soloOwner, 'users/user-solo/uploads/file.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
      }),
    );

    // Cross-tenant user and super_admin cannot write under another user's path
    await assertFails(
      uploadBytes(ref(crossTenantUser, 'users/user-a/uploads/cross.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
        customMetadata: { tenantId: 'tenant-b' },
      }),
    );
    await assertFails(
      uploadBytes(ref(superAdmin, 'users/user-a/uploads/admin.txt'), TEXT_BYTES, {
        contentType: 'text/plain',
      }),
    );
  });
});

describe('storage.rules — /tenants/{tenantId}/branding/{allPaths=**}', () => {
  it('enforces tenant isolation on reads while allowing same-tenant members and super admins', async () => {
    await seedObject('tenants/tenant-a/branding/logo.png', makePngBytes(64), {
      contentType: 'image/png',
    });

    const sameTenantStandard = authStorage('user-a', {
      tenantId: 'tenant-a',
      role: 'standard_user',
    });
    const sameTenantAdmin = authStorage('admin-a', {
      tenantId: 'tenant-a',
      role: 'tenant_admin',
    });
    const crossTenantStandard = authStorage('user-b', {
      tenantId: 'tenant-b',
      role: 'standard_user',
    });
    const crossTenantAdmin = authStorage('admin-b', {
      tenantId: 'tenant-b',
      role: 'tenant_admin',
    });
    const superAdminRole = authStorage('super-1', { role: 'super_admin' });
    const superAdminFlag = authStorage('super-2', { isSuperAdmin: true });

    await assertSucceeds(getBytes(ref(sameTenantStandard, 'tenants/tenant-a/branding/logo.png')));
    await assertSucceeds(getBytes(ref(sameTenantAdmin, 'tenants/tenant-a/branding/logo.png')));
    await assertSucceeds(getBytes(ref(superAdminRole, 'tenants/tenant-a/branding/logo.png')));
    await assertSucceeds(getBytes(ref(superAdminFlag, 'tenants/tenant-a/branding/logo.png')));

    await assertFails(getBytes(ref(crossTenantStandard, 'tenants/tenant-a/branding/logo.png')));
    await assertFails(getBytes(ref(crossTenantAdmin, 'tenants/tenant-a/branding/logo.png')));
  });

  it('allows authorized tenant admins, owners, and super admins to write valid PNGs within 200 KiB', async () => {
    const tenantAdmin = authStorage('admin-a', { tenantId: 'tenant-a', role: 'tenant_admin' });
    const tenantOwner = authStorage('owner-a', { tenantId: 'tenant-a', role: 'owner' });
    const superAdminRole = authStorage('super-1', { role: 'super_admin' });
    const superAdminFlag = authStorage('super-2', { isSuperAdmin: true });

    await assertSucceeds(
      uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/logo.png'), makePngBytes(1024), {
        contentType: 'image/png',
      }),
    );

    // Exact 200 KiB boundary succeeds
    await assertSucceeds(
      uploadBytes(
        ref(tenantOwner, 'tenants/tenant-a/branding/max-size.png'),
        makePngBytes(MAX_BRANDING_BYTES),
        { contentType: 'image/png' },
      ),
    );

    await assertSucceeds(
      uploadBytes(ref(superAdminRole, 'tenants/tenant-a/branding/super-role.png'), makePngBytes(256), {
        contentType: 'image/png',
      }),
    );

    await assertSucceeds(
      uploadBytes(ref(superAdminFlag, 'tenants/tenant-a/branding/super-flag.png'), makePngBytes(256), {
        contentType: 'image/png',
      }),
    );
  });

  it('denies branding writes from standard users, cross-tenant admins, wrong MIME types, oversized files, and deletes', async () => {
    await seedObject('tenants/tenant-a/branding/existing.png', makePngBytes(64), {
      contentType: 'image/png',
    });

    const sameTenantStandard = authStorage('user-a', {
      tenantId: 'tenant-a',
      role: 'standard_user',
    });
    const crossTenantAdmin = authStorage('admin-b', {
      tenantId: 'tenant-b',
      role: 'tenant_admin',
    });
    const crossTenantOwner = authStorage('owner-b', {
      tenantId: 'tenant-b',
      role: 'owner',
    });
    const tenantAdmin = authStorage('admin-a', {
      tenantId: 'tenant-a',
      role: 'tenant_admin',
    });

    // Role / tenant denials with otherwise valid PNG payload
    await assertFails(
      uploadBytes(ref(sameTenantStandard, 'tenants/tenant-a/branding/std.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );
    await assertFails(
      uploadBytes(ref(crossTenantAdmin, 'tenants/tenant-a/branding/cross.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );
    await assertFails(
      uploadBytes(ref(crossTenantOwner, 'tenants/tenant-a/branding/cross-owner.png'), makePngBytes(64), {
        contentType: 'image/png',
      }),
    );

    // Invalid content types denied even for authorized tenant_admin
    await assertFails(
      uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/photo.jpg'), makePngBytes(64), {
        contentType: 'image/jpeg',
      }),
    );
    await assertFails(
      uploadBytes(ref(tenantAdmin, 'tenants/tenant-a/branding/vector.svg'), TEXT_BYTES, {
        contentType: 'image/svg+xml',
      }),
    );

    // Oversized PNG (200 KiB + 1 byte) denied even for authorized tenant_admin
    await assertFails(
      uploadBytes(
        ref(tenantAdmin, 'tenants/tenant-a/branding/too-large.png'),
        makePngBytes(MAX_BRANDING_BYTES + 1),
        { contentType: 'image/png' },
      ),
    );

    // Delete sets request.resource == null and must be denied
    await assertFails(deleteObject(ref(tenantAdmin, 'tenants/tenant-a/branding/existing.png')));
  });
});

describe('storage.rules — default-deny fallback', () => {
  it('denies reads and writes on unrecognized paths for every principal including super_admin', async () => {
    await seedObject('exports/tenant-a/report.pdf');
    await seedObject('tenants/tenant-a/private/secret.txt');

    const principals = [
      unauthStorage(),
      authStorage('user-a', { tenantId: 'tenant-a', role: 'standard_user' }),
      authStorage('admin-a', { tenantId: 'tenant-a', role: 'tenant_admin' }),
      authStorage('super-1', { role: 'super_admin', isSuperAdmin: true }),
    ];

    for (const storage of principals) {
      await assertFails(getBytes(ref(storage, 'exports/tenant-a/report.pdf')));
      await assertFails(
        uploadBytes(ref(storage, 'exports/tenant-a/new.pdf'), TEXT_BYTES, {
          contentType: 'application/pdf',
        }),
      );
      await assertFails(getBytes(ref(storage, 'tenants/tenant-a/private/secret.txt')));
      await assertFails(
        uploadBytes(ref(storage, 'tenants/tenant-a/private/write.txt'), TEXT_BYTES, {
          contentType: 'text/plain',
        }),
      );
      await assertFails(
        uploadBytes(ref(storage, 'unrecognized/root-file.png'), makePngBytes(64), {
          contentType: 'image/png',
        }),
      );
    }
  });
});
