/**
 * ============================================================
 * FILE: src/db/index.test.ts
 * PURPOSE:
 *   Unit tests for `buildPoolConfig` in `src/db/index.ts`, verifying that
 *   explicit TCP `SQL_HOST` values (e.g. Azure Database for PostgreSQL) are
 *   preserved in production while Cloud SQL Unix sockets continue to work
 *   when explicitly requested.
 *
 * RUN:
 *   npx tsx --test src/db/index.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPoolConfig } from './index.ts';

describe('buildPoolConfig — host resolution across Azure TCP and GCP Cloud SQL', () => {
  test('preserves explicit TCP SQL_HOST in production (Azure Database for PostgreSQL)', () => {
    const config = buildPoolConfig({
      NODE_ENV: 'production',
      SQL_HOST: 'capewise-pg.postgres.database.azure.com',
      SQL_USER: 'capewise_app',
      SQL_DB_NAME: 'capewise',
    });

    assert.equal(config.host, 'capewise-pg.postgres.database.azure.com');
  });

  test('preserves explicit /cloudsql Unix socket path in SQL_HOST', () => {
    const config = buildPoolConfig({
      NODE_ENV: 'production',
      SQL_HOST: '/cloudsql/project:region:instance',
    });

    assert.equal(config.host, '/cloudsql/project:region:instance');
  });

  test('resolves Cloud SQL Unix socket when SQL_HOST equals production-cloud-sql', () => {
    const defaultSocketConfig = buildPoolConfig({
      NODE_ENV: 'production',
      SQL_HOST: 'production-cloud-sql',
    });
    assert.equal(
      defaultSocketConfig.host,
      '/cloudsql/studio-77615614-4629c:asia-southeast1:urban-property-db',
    );

    const customSocketConfig = buildPoolConfig({
      NODE_ENV: 'production',
      SQL_HOST: 'production-cloud-sql',
      CLOUD_SQL_CONNECTION_NAME: 'custom-proj:africa-south1:capewise-db',
    });
    assert.equal(
      customSocketConfig.host,
      '/cloudsql/custom-proj:africa-south1:capewise-db',
    );
  });

  test('resolves Cloud SQL Unix socket when SQL_HOST is omitted and CLOUD_SQL_CONNECTION_NAME is set', () => {
    const config = buildPoolConfig({
      NODE_ENV: 'production',
      CLOUD_SQL_CONNECTION_NAME: 'explicit-proj:europe-west1:pg-main',
    });

    assert.equal(config.host, '/cloudsql/explicit-proj:europe-west1:pg-main');
  });

  test('defaults to localhost when both SQL_HOST and CLOUD_SQL_CONNECTION_NAME are omitted', () => {
    const prodConfig = buildPoolConfig({
      NODE_ENV: 'production',
    });
    assert.equal(prodConfig.host, 'localhost');

    const devConfig = buildPoolConfig({
      NODE_ENV: 'development',
    });
    assert.equal(devConfig.host, 'localhost');
  });
});
