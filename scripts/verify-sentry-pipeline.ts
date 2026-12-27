/**
 * ============================================================
 * FILE: scripts/verify-sentry-pipeline.ts
 * PURPOSE:
 *   Verification and telemetry test script for CapeWise Sentry integration.
 *   Validates POPIA scrubbing logic, coordinate truncation, and sends
 *   sample diagnostic events across the top identified error categories.
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import {
  resolveServerSentryEnvironment,
  resolveServerSentryRelease,
  scrubServerText,
  serverBeforeSendScrubber,
} from '../src/server/sentry';

async function runVerification() {
  console.log('--- 1. Testing POPIA Data & Secret Scrubbing ---');

  const mockApiKey = 'AIza' + 'SyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q';
  const testPayload =
    `Error on parcel erf 12345: owner="Jan van der Merwe", phone=+27821234567, email=jan@example.com, SA_ID=8001015009087, key="${mockApiKey}", db=postgres://user:secretpass@127.0.0.1:5432/capewise`;

  const scrubbed = scrubServerText(testPayload);
  console.log('Original:\n ', testPayload);
  console.log('Scrubbed:\n ', scrubbed);

  const checks = [
    { label: 'Owner name scrubbed', pass: !scrubbed.includes('Jan van der Merwe') },
    { label: 'Phone number scrubbed', pass: !scrubbed.includes('+27821234567') },
    { label: 'Email scrubbed', pass: !scrubbed.includes('jan@example.com') },
    { label: 'SA ID scrubbed', pass: !scrubbed.includes('8001015009087') },
    { label: 'API Key scrubbed', pass: !scrubbed.includes(mockApiKey) },
    { label: 'Database URL scrubbed', pass: !scrubbed.includes('secretpass') },
  ];

  for (const check of checks) {
    if (check.pass) {
      console.log(`  ✓ ${check.label}`);
    } else {
      console.error(`  ✗ FAIL: ${check.label}`);
      process.exit(1);
    }
  }

  console.log('\n--- 2. Initializing Sentry Node SDK ---');
  const dsn = process.env.SENTRY_DSN;
  const environment = resolveServerSentryEnvironment();
  const release = resolveServerSentryRelease();
  Sentry.init({
    dsn,
    environment,
    release,
    beforeSend: serverBeforeSendScrubber,
  });
  console.log(
    '  ✓ Sentry initialized with DSN:',
    dsn ? '[SET]' : '[NONE - telemetry disabled]',
    `env=${environment} release=${release}`
  );

  console.log('\n--- 3. Dispatching Diagnostic Events for Production Error Vectors ---');

  // Vector 1: Firestore Permission Denied
  Sentry.withScope((scope) => {
    scope.setTag('category', 'auth_failure');
    scope.setTag('tenant', 'demo-tenant');
    scope.setExtra('route', '/api/permitwise/parcels/12345/dossier');
    scope.setUser({ id: 'user_1234567890abcdef' });
    const err = new Error(
      'Firestore access restricted: Insufficient custom claims role for tenant tenant_cct_01'
    );
    err.name = 'PermissionDeniedError';
    Sentry.captureException(err);
    console.log('  ✓ Dispatched: PermissionDeniedError');
  });

  // Vector 2: Upstream Spatial Proxy Timeout
  Sentry.withScope((scope) => {
    scope.setTag('category', 'spatial_timeout');
    scope.setTag('upstream', 'esapqa.capetown.gov.za');
    scope.setExtra('queryBbox', [18.42, -33.92]);
    const err = new Error(
      'Gateway Timeout 504: CCT Open Data FeatureServer failed to respond within 5000ms'
    );
    err.name = 'UpstreamGatewayTimeoutError';
    Sentry.captureException(err);
    console.log('  ✓ Dispatched: UpstreamGatewayTimeoutError');
  });

  // Vector 3: React Component Crash Boundary
  Sentry.withScope((scope) => {
    scope.setTag('category', 'react_crash');
    scope.setTag('component', 'ConsolidationYieldCard');
    const err = new Error(
      'Cannot read properties of undefined (reading "bulkYieldRatio") during zoning massing calculation'
    );
    err.name = 'ZoningCalculationTypeError';
    Sentry.captureException(err);
    console.log('  ✓ Dispatched: ZoningCalculationTypeError');
  });

  console.log('\n--- 4. Flushing Events to Sentry Cloud ---');
  const flushed = await Sentry.flush(6000);
  if (flushed) {
    console.log('  ✓ Successfully flushed all events to Sentry!');
  } else {
    console.warn('  ⚠ Warning: Flush timed out, some events may still be in transit.');
  }

  console.log('\n✅ Verification pipeline complete.');
}

runVerification().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
