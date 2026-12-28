/**
 * ============================================================
 * FILE: scripts/test-helpers/productionServerEnv.ts
 * PURPOSE:
 *   Runtime-generated, secret-free production startup environment helper for
 *   local HTTP integration tests that spawn `server.ts` with
 *   `NODE_ENV=production`.
 *
 * RESPONSIBILITIES:
 *   - Generate an ephemeral 2048-bit RSA key pair at test runtime (cached per
 *     process) so `firebase-admin/app`'s `cert()` succeeds without committing
 *     any static private-key or secret literals
 *   - Provide valid test values for `FIREBASE_SERVICE_ACCOUNT_KEY`,
 *     `AUDIT_IP_SALT`, and `MAPS_MEDIA_SIGNING_SECRET`
 * ============================================================
 */

import { generateKeyPairSync } from 'node:crypto';

let cachedPrivateKeyPem: string | null = null;

function getEphemeralTestPrivateKeyPem(): string {
  if (!cachedPrivateKeyPem) {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    cachedPrivateKeyPem = privateKey;
  }
  return cachedPrivateKeyPem;
}

export function buildTestServiceAccountJson(projectId = 'capewise-fd-dev'): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    private_key_id: 'ephemeral-test-key',
    private_key: getEphemeralTestPrivateKeyPem(),
    client_email: `test-runner@${projectId}.iam.gserviceaccount.com`,
    client_id: '000000000000000000000',
  });
}

export function getTestProductionStartupEnv(
  projectId = 'capewise-fd-dev',
): Record<string, string> {
  return {
    FIREBASE_SERVICE_ACCOUNT_KEY: buildTestServiceAccountJson(projectId),
    AUDIT_IP_SALT: 'test-runtime-audit-salt-non-default',
    MAPS_MEDIA_SIGNING_SECRET: 'test-runtime-maps-media-signing-material',
  };
}
