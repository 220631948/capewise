/**
 * ============================================================
 * FILE: scripts/storage_rules.static.test.ts
 * PURPOSE:
 *   Static contract verification test suite for Firebase Storage Security Rules
 *   (storage.rules). Validates size caps, safe MIME content-type allowlists,
 *   delete rule separation, tenant metadata preservation, and default-deny
 *   posture without requiring the live Firebase Storage emulator.
 *
 * RESPONSIBILITIES:
 *   - Verify /avatars/{userId}/{allPaths=**} enforces 2 MB cap and raster-only MIME allowlist
 *   - Verify /users/{userId}/{allPaths=**} enforces 100 MB cap, safe MIME allowlist, and tenant metadata guard
 *   - Verify both paths split allow create, update from allow delete so deletions work with null request.resource
 *   - Verify active web content types (text/html, image/svg+xml, application/javascript, application/xhtml+xml) are excluded
 *   - Verify /tenants/{tenantId}/branding/{allPaths=**} and default-deny rules remain intact
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered static security rules regression suite (mirrors scripts/firestore_rules.static.test.ts).
 *
 * KEY ELEMENTS:
 *   - node:test assertions parsing storage.rules match blocks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - storage.rules
 *
 * DATA FLOW:
 *   Input: storage.rules source text
 *   Output: Pass/fail test assertions on rule structure and guards
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created static contract test suite for storage.rules size and contentType enforcement.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'storage.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

function extractMatchBlock(pathPattern: string): string {
  const escaped = pathPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`match\\s+${escaped}\\s*\\{([\\s\\S]*?)\\n    \\}`);
  const match = rulesContent.match(re);
  assert.ok(match, `match ${pathPattern} block must exist in storage.rules`);
  return match[1];
}

test('Storage Rules: /avatars/{userId}/{allPaths=**} enforces 2 MB cap, raster-only MIME allowlist, and split delete rule', () => {
  const body = extractMatchBlock('/avatars/{userId}/{allPaths=**}');

  assert.ok(
    body.includes('allow read: if request.auth != null;'),
    'Avatars must remain readable only by authenticated users',
  );
  assert.ok(
    !body.includes('allow write:'),
    'Avatars must split allow write into allow create, update and allow delete',
  );
  assert.ok(
    body.includes('allow create, update:'),
    'Avatars must define an explicit allow create, update rule',
  );
  assert.ok(
    body.includes('request.auth != null') && body.includes('request.auth.uid == userId'),
    'Avatars create/update must require owner UID',
  );
  assert.ok(
    body.includes('request.resource != null'),
    'Avatars create/update must guard against null request.resource',
  );
  assert.ok(
    body.includes('request.resource.size <= 2 * 1024 * 1024'),
    'Avatars create/update must enforce a 2 MB size cap',
  );
  assert.ok(
    body.includes('request.resource.contentType != null') &&
      body.includes("request.resource.contentType.matches('image/(png|jpeg|webp|gif)')"),
    'Avatars create/update must allow only safe raster image MIME types',
  );
  assert.ok(
    !body.includes('image/svg+xml') && !body.includes('text/html'),
    'Avatars must not allow SVG or HTML content types',
  );
  assert.ok(
    body.includes('allow delete: if request.auth != null && request.auth.uid == userId;'),
    'Avatars must allow owner deletion without requiring request.resource',
  );
});

test('Storage Rules: /users/{userId}/{allPaths=**} enforces 100 MB cap, safe MIME allowlist, tenant metadata check, and split delete rule', () => {
  const body = extractMatchBlock('/users/{userId}/{allPaths=**}');

  assert.ok(
    body.includes('allow read:') &&
      body.includes('request.auth.uid == userId') &&
      body.includes("request.auth.token.get('role', '') == 'super_admin'"),
    'User storage reads must remain restricted to owner or super_admin',
  );
  assert.ok(
    !body.includes('allow write:'),
    'User storage must split allow write into allow create, update and allow delete',
  );
  assert.ok(
    body.includes('allow create, update:'),
    'User storage must define an explicit allow create, update rule',
  );
  assert.ok(
    body.includes('request.resource != null'),
    'User storage create/update must guard against null request.resource',
  );
  assert.ok(
    body.includes('request.resource.size <= 100 * 1024 * 1024'),
    'User storage create/update must enforce the 100 MB MAX_UPLOAD_BYTES cap',
  );
  assert.ok(
    body.includes('request.resource.contentType != null') &&
      body.includes("request.resource.contentType.matches('image/(png|jpeg|webp|gif)')"),
    'User storage create/update must allow safe raster images',
  );

  for (const allowedType of [
    'application/pdf',
    'text/csv',
    'application/json',
    'application/geo+json',
    'application/zip',
    'text/plain',
  ]) {
    assert.ok(
      body.includes(`'${allowedType}'`),
      `User storage allowlist must include ${allowedType}`,
    );
  }

  for (const blockedType of [
    'text/html',
    'image/svg+xml',
    'application/javascript',
    'application/xhtml+xml',
  ]) {
    assert.ok(
      !body.includes(blockedType),
      `User storage allowlist must exclude active web content type ${blockedType}`,
    );
  }

  assert.ok(
    body.includes("request.resource.metadata.tenantId == request.auth.token.get('tenantId', '')"),
    'User storage create/update must preserve the tenantId metadata guard',
  );
  assert.ok(
    body.includes('allow delete: if request.auth != null && request.auth.uid == userId;'),
    'User storage must allow owner deletion without requiring request.resource',
  );
});

test('Storage Rules: /tenants/{tenantId}/branding/{allPaths=**} and default-deny remain intact', () => {
  const brandingBody = extractMatchBlock('/tenants/{tenantId}/branding/{allPaths=**}');
  assert.ok(
    brandingBody.includes("request.resource.contentType == 'image/png'") &&
      brandingBody.includes('request.resource.size <= 200 * 1024'),
    'Tenant branding rules must retain image/png and 200 KB bounds',
  );

  const defaultDenyBody = extractMatchBlock('/{allPaths=**}');
  assert.ok(
    defaultDenyBody.includes('allow read, write: if false;'),
    'Default catch-all rule must deny all reads and writes',
  );
});
