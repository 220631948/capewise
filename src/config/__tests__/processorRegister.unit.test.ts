/**
 * ============================================================
 * FILE: src/config/__tests__/processorRegister.unit.test.ts
 * PURPOSE:
 *   Enforce 100% parity between external origins allowed in
 *   PRODUCTION_CONTENT_SECURITY_POLICY (script-src and connect-src)
 *   and the POPIA Section 72 processor register in
 *   src/config/processorRegister.ts.
 *
 * RESPONSIBILITIES:
 *   - Parse script-src and connect-src from PRODUCTION_CONTENT_SECURITY_POLICY
 *   - Assert every external origin (https://, wss://, http://, ws://) maps
 *     to at least one declared entry in PROCESSOR_REGISTER
 *   - Assert every entry in PROCESSOR_REGISTER has unique IDs and non-empty
 *     POPIA Section 72 disclosure fields
 *
 * ARCHITECTURE ROLE:
 *   Automated compliance guardrail preventing silent Section 72 disclosure
 *   drift whenever a new third-party host is added to the CSP.
 *
 * KEY ELEMENTS:
 *   - PROCESSOR_REGISTER, getRegisteredCspOrigins
 *   - PRODUCTION_CONTENT_SECURITY_POLICY
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../processorRegister
 *   - ../../server/contentSecurityPolicy
 *
 * DATA FLOW:
 *   Input: PRODUCTION_CONTENT_SECURITY_POLICY + PROCESSOR_REGISTER
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial CSP-to-processor-register parity test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROCESSOR_REGISTER,
  getRegisteredCspOrigins,
} from '../processorRegister';
import { PRODUCTION_CONTENT_SECURITY_POLICY } from '../../server/contentSecurityPolicy';

function extractExternalOriginsFromCsp(
  policy: string,
  targetDirectives: readonly string[],
): string[] {
  const targetSet = new Set(targetDirectives);
  const origins = new Set<string>();

  for (const rawDirective of policy.split(';')) {
    const trimmed = rawDirective.trim();
    if (!trimmed) continue;
    const [name, ...values] = trimmed.split(/\s+/);
    if (!targetSet.has(name)) continue;

    for (const token of values) {
      if (/^(?:https?|wss?):\/\//i.test(token)) {
        origins.add(token);
      }
    }
  }

  return [...origins];
}

describe('POPIA Section 72 Processor Register (src/config/processorRegister.ts)', () => {
  it('declares unique IDs and complete Section 72 metadata for every processor', () => {
    assert.ok(PROCESSOR_REGISTER.length > 0, 'PROCESSOR_REGISTER must not be empty');
    const seenIds = new Set<string>();

    for (const entry of PROCESSOR_REGISTER) {
      assert.ok(entry.id.trim().length > 0, 'processor entry id must be non-empty');
      assert.ok(!seenIds.has(entry.id), `duplicate processor id: ${entry.id}`);
      seenIds.add(entry.id);

      assert.ok(entry.name.trim().length > 0, `${entry.id} must have a name`);
      assert.ok(entry.hostingRegion.trim().length > 0, `${entry.id} must have a hostingRegion`);
      assert.ok(entry.dataScope.trim().length > 0, `${entry.id} must have a dataScope`);
      assert.ok(
        entry.section72Safeguard.trim().length > 0,
        `${entry.id} must have a section72Safeguard`,
      );
      assert.ok(
        !/§\s*\d+/.test(
          `${entry.name} ${entry.hostingRegion} ${entry.dataScope} ${entry.section72Safeguard}`,
        ),
        `${entry.id} must spell out Section numbers instead of using §N markers`,
      );
    }
  });

  it('covers 100% of external origins in PRODUCTION_CONTENT_SECURITY_POLICY script-src and connect-src', () => {
    const externalOrigins = extractExternalOriginsFromCsp(
      PRODUCTION_CONTENT_SECURITY_POLICY,
      ['script-src', 'connect-src'],
    );
    assert.ok(
      externalOrigins.length > 0,
      'expected at least one external origin in PRODUCTION_CONTENT_SECURITY_POLICY',
    );

    const registeredOrigins = getRegisteredCspOrigins();
    const unregistered = externalOrigins.filter((origin) => !registeredOrigins.has(origin));

    assert.deepEqual(
      unregistered,
      [],
      `Every external origin in PRODUCTION_CONTENT_SECURITY_POLICY (script-src, connect-src) must be declared in src/config/processorRegister.ts. Unregistered: ${unregistered.join(', ')}`,
    );
  });

  it('includes all core platform, analytics, and geospatial processors', () => {
    const names = PROCESSOR_REGISTER.map((entry) => entry.name);
    for (const expectedFragment of [
      'Azure',
      'Firebase',
      'Firestore',
      'Gemini',
      'Algolia',
      'Google Analytics',
      'Sentry',
      'Google Maps',
      'Open-Meteo',
      'OpenCage',
      'OpenAQ',
      'OpenStreetMap',
      'Element84',
      'Carto',
    ]) {
      assert.ok(
        names.some((name) => name.includes(expectedFragment)),
        `PROCESSOR_REGISTER must include a processor matching "${expectedFragment}"`,
      );
    }
  });
});
