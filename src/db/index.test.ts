/**
 * ============================================================
 * FILE: src/db/index.test.ts
 * PURPOSE:
 *   Unit tests for synchronous PostgreSQL pool configuration
 *   (`buildPoolConfig`) in `src/db/index.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify explicit TCP `SQL_HOST` hostnames (e.g. Azure PostgreSQL)
 *     are preserved verbatim in production instead of being overwritten
 *     with a hardcoded Cloud SQL Unix socket path
 *   - Verify `/cloudsql/...`, `production-cloud-sql`, and explicit
 *     `CLOUD_SQL_CONNECTION_NAME` socket routing remain intact
 *   - Verify Firestore-only / unset `SQL_HOST` falls back to `'localhost'`
 *
 * ARCHITECTURE ROLE:
 *   Node test runner (`tsx --test`) unit suite for `src/db/index.ts`.
 *
 * KEY ELEMENTS:
 *   - Env save/restore helper
 *   - buildPoolConfig host resolution tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./index.ts (`buildPoolConfig`)
 *
 * DATA FLOW:
 *   Input: Synthetic `NODE_ENV`, `SQL_HOST`, and `CLOUD_SQL_CONNECTION_NAME` env values
 *   Output: TAP test assertions on `pg.PoolConfig.host`
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to lock in Azure TCP SQL_HOST preservation in production.
 *
 * AI AGENT NOTES:
 *   - Never open a live PostgreSQL socket during unit tests.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPoolConfig } from './index.ts';

function withEnv(
  overrides: Record<string, string | null>,
  fn: () => void,
): void {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    const value = overrides[key];
    if (value === null) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    fn();
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe('buildPoolConfig', () => {
  test('preserves explicit TCP SQL_HOST verbatim when NODE_ENV=production', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        SQL_HOST: 'capewise-pg.postgres.database.azure.com',
        CLOUD_SQL_CONNECTION_NAME: null,
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(config.host, 'capewise-pg.postgres.database.azure.com');
      },
    );
  });

  test('preserves explicit /cloudsql Unix socket path verbatim', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        SQL_HOST: '/cloudsql/custom-project:africa-south1:capewise-db',
        CLOUD_SQL_CONNECTION_NAME: null,
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(config.host, '/cloudsql/custom-project:africa-south1:capewise-db');
      },
    );
  });

  test('maps SQL_HOST=production-cloud-sql to /cloudsql/${cloudSqlInstance}', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        SQL_HOST: 'production-cloud-sql',
        CLOUD_SQL_CONNECTION_NAME: 'my-proj:asia-southeast1:my-db',
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(config.host, '/cloudsql/my-proj:asia-southeast1:my-db');
      },
    );

    withEnv(
      {
        NODE_ENV: 'development',
        SQL_HOST: 'production-cloud-sql',
        CLOUD_SQL_CONNECTION_NAME: null,
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(
          config.host,
          '/cloudsql/studio-77615614-4629c:asia-southeast1:urban-property-db',
        );
      },
    );
  });

  test('uses CLOUD_SQL_CONNECTION_NAME socket when SQL_HOST is unset', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        SQL_HOST: null,
        CLOUD_SQL_CONNECTION_NAME: 'explicit-proj:europe-west1:explicit-db',
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(config.host, '/cloudsql/explicit-proj:europe-west1:explicit-db');
      },
    );
  });

  test('falls back to localhost when both SQL_HOST and CLOUD_SQL_CONNECTION_NAME are unset', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        SQL_HOST: null,
        CLOUD_SQL_CONNECTION_NAME: null,
      },
      () => {
        const config = buildPoolConfig();
        assert.equal(config.host, 'localhost');
      },
    );
  });
});
