/**
 * ============================================================
 * FILE: scripts/qa/verify-user-facing-jargon-leaks.test.mjs
 * PURPOSE:
 *   Unit tests and positive/negative controls for the TypeScript AST-based
 *   jargon lint gate (scripts/qa/verify-user-facing-jargon-leaks.mjs).
 *
 * RESPONSIBILITIES:
 *   - Verify JSX text and toast literals containing Firestore, Firebase,
 *     standard_user, tenant_admin, super_admin, tenantId, and sci-fi auth
 *     phrases are flagged with accurate file and line numbers
 *   - Verify comments, imports, console logs, TypeScript types, and role/query
 *     comparisons never trigger false positives
 *   - Verify documented allowlist entries (including <details>-scoped specs)
 *   - Verify CLI exits non-zero with file:line diagnostics on a leaking fixture
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run jargon:gate`; wired into `npm run test:unit`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path, node:child_process
 *   - typescript
 *   - ./verify-user-facing-jargon-leaks.mjs
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { scanSourceText } from './verify-user-facing-jargon-leaks.mjs';

describe('verify-user-facing-jargon-leaks AST scanner', () => {
  it('flags banned backend vendors, raw role enums, tenantId, and sci-fi phrases in JSX and toasts', () => {
    const sample = [
      'export function Demo({ toast }: { toast: (arg: any) => void }) {',
      '  const notify = () => toast({ title: "Synced", description: "Loaded from Firestore" });',
      '  return (',
      '    <div>',
      '      <p>Your identity is managed by Firebase.</p>',
      '      <span>Role: standard_user</span>',
      '      <span>Scope: tenantId</span>',
      '      <button>Forgot Security Key?</button>',
      '      <label>Email Designation</label>',
      '      <footer>Encrypted Relay · Identity Sync</footer>',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const hits = scanSourceText('src/components/Demo.tsx', sample, ts);
    const matches = hits.map((h) => `${h.trigger}:${h.line}:${h.match}`);

    assert.ok(matches.includes('J1:2:Firestore'), `Expected Firestore on line 2, got ${matches}`);
    assert.ok(matches.includes('J1:5:Firebase'), `Expected Firebase on line 5, got ${matches}`);
    assert.ok(matches.includes('J2:6:standard_user'), `Expected standard_user on line 6, got ${matches}`);
    assert.ok(matches.includes('J3:7:tenantId'), `Expected tenantId on line 7, got ${matches}`);
    assert.ok(matches.includes('J4:8:Security Key'), `Expected Security Key on line 8, got ${matches}`);
    assert.ok(matches.includes('J4:9:Email Designation'), `Expected Email Designation on line 9, got ${matches}`);
    assert.ok(matches.includes('J4:10:Encrypted Relay'), `Expected Encrypted Relay on line 10, got ${matches}`);
    assert.ok(matches.includes('J4:10:Identity Sync'), `Expected Identity Sync on line 10, got ${matches}`);
  });

  it('ignores comments, imports, console logs, type unions, comparisons, and Firestore query keys', () => {
    const sample = [
      '// Firebase Firestore standard_user tenant_admin super_admin tenantId Security Key',
      'import { collection, where } from "firebase/firestore";',
      'type UserRole = "super_admin" | "tenant_admin" | "standard_user";',
      'export function Clean({ role, db }: { role: UserRole; db: any }) {',
      '  console.warn("Failed to sync from Firestore for tenantId:", role);',
      '  const q = where("tenantId", "==", "abc");',
      '  const isAdmin = role === "super_admin" || role === "tenant_admin";',
      '  switch (role) {',
      '    case "standard_user":',
      '      return <span>Property Analyst</span>;',
      '    default:',
      '      return <span>{isAdmin ? "Workspace Administrator" : "Member"}</span>;',
      '  }',
      '}',
    ].join('\n');

    const hits = scanSourceText('src/components/Clean.tsx', sample, ts);
    assert.deepEqual(hits, []);
  });

  it('respects documented allowlists including <details>-scoped technical disclosures', () => {
    const privacySample = 'export const P = () => <p>Subprocessor: Firebase Authentication and Cloud Firestore.</p>;';
    assert.deepEqual(scanSourceText('src/pages/PrivacyPage.tsx', privacySample, ts), []);

    const exportDialogSample = [
      'export const D = () => (',
      '  <div>',
      '    <p>Plain summary for spreadsheets.</p>',
      '    <details>',
      '      <summary>Technical specs</summary>',
      '      <p>BOM UTF-8, RFC4180 quoted strings.</p>',
      '    </details>',
      '  </div>',
      ');',
    ].join('\n');
    assert.deepEqual(scanSourceText('src/components/export/ExportChoiceDialog.tsx', exportDialogSample, ts), []);

    // Outside <details>, BOM UTF-8 in ExportChoiceDialog must still fail!
    const leakedOutsideDetails = 'export const D = () => <p>BOM UTF-8 CSV</p>;';
    const leakHits = scanSourceText('src/components/export/ExportChoiceDialog.tsx', leakedOutsideDetails, ts);
    assert.equal(leakHits.length, 1);
    assert.equal(leakHits[0].trigger, 'J5');

    // ImportPage allows Null Island inside <details>, but rejects it outside <details>.
    const importDetailsSample = [
      'export const I = () => (',
      '  <div>',
      '    <p>Standard GPS coordinates.</p>',
      '    <details>',
      '      <summary>Coordinate reference & validation details</summary>',
      '      <p>Null Island [0,0] is rejected.</p>',
      '    </details>',
      '  </div>',
      ');',
    ].join('\n');
    assert.deepEqual(scanSourceText('src/pages/app/ImportPage.tsx', importDetailsSample, ts), []);

    const importLeakedOutside = 'export const I = () => <p>Null Island [0,0] is rejected.</p>;';
    const importLeakHits = scanSourceText('src/pages/app/ImportPage.tsx', importLeakedOutside, ts);
    assert.equal(importLeakHits.length, 1);
    assert.equal(importLeakHits[0].trigger, 'J5');
  });

  it('flags expanded triggers (unhyphenated Null Island, fail-closed, Stale mocks, FeatureServer, ITN, manage_billing, billing ledger, tenant layer, your tenant)', () => {
    const sample = [
      'export function ExpandedLeaks() {',
      '  return (',
      '    <div>',
      '      <p>Null Island [0,0] is rejected.</p>',
      '      <p>Checkout is in fail-closed mode.</p>',
      '      <p>Stale mocks have been purged.</p>',
      '      <p>Direct CoCT Property FeatureServer lookup.</p>',
      '      <p>Updates once ITN confirmation settles.</p>',
      '      <p>Requires manage_billing permission.</p>',
      '      <p>Loading billing ledger...</p>',
      '      <p>Persisted to tenant layer.</p>',
      '      <p>Scoped to your tenant.</p>',
      '      <AlertCard statutoryNotices={["Screening remains fail-closed until verified."]} />',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const hits = scanSourceText('src/components/ExpandedLeaks.tsx', sample, ts);
    const matches = hits.map((h) => `${h.trigger}:${h.line}:${h.match}`);

    assert.ok(matches.includes('J5:4:Null Island'), `Expected J5 Null Island on line 4, got ${matches}`);
    assert.ok(matches.includes('J6:5:fail-closed'), `Expected J6 fail-closed on line 5, got ${matches}`);
    assert.ok(matches.includes('J6:6:Stale mocks'), `Expected J6 Stale mocks on line 6, got ${matches}`);
    assert.ok(matches.includes('J7:7:FeatureServer'), `Expected J7 FeatureServer on line 7, got ${matches}`);
    assert.ok(matches.includes('J7:8:ITN'), `Expected J7 ITN on line 8, got ${matches}`);
    assert.ok(matches.includes('J8:9:manage_billing'), `Expected J8 manage_billing on line 9, got ${matches}`);
    assert.ok(matches.includes('J8:10:billing ledger'), `Expected J8 billing ledger on line 10, got ${matches}`);
    assert.ok(matches.includes('J9:11:tenant layer'), `Expected J9 tenant layer on line 11, got ${matches}`);
    assert.ok(matches.includes('J9:12:your tenant'), `Expected J9 your tenant on line 12, got ${matches}`);
    assert.ok(matches.includes('J6:13:fail-closed'), `Expected J6 fail-closed in statutoryNotices on line 13, got ${matches}`);
  });

  it('ignores expanded trigger words in comments, console logs, permission checks, and plain-language copy', () => {
    const sample = [
      '// fail-closed Stale mocks FeatureServer ITN manage_billing billing ledger tenant layer your tenant Null Island',
      'export function CleanExpanded({ perms }: { perms: string[] }) {',
      '  console.info("Checking manage_billing and ITN webhook for FeatureServer fail-closed mode");',
      '  const canBill = perms.includes("manage_billing");',
      '  return (',
      '    <div>',
      '      <p>{canBill ? "Workspace billing settings" : "Contact your workspace administrator."}</p>',
      '      <p>Saved to your workspace layer after payment confirmation.</p>',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const hits = scanSourceText('src/components/CleanExpanded.tsx', sample, ts);
    assert.deepEqual(hits, []);
  });

  it('CLI exits with status 1 and file:line diagnostics when a fixture leaks Firestore or standard_user', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'jargon-gate-fixture-'));
    try {
      const fixtureFile = join(tmp, 'LeakingFixture.tsx');
      writeFileSync(
        fixtureFile,
        [
          'export const LeakingFixture = () => (',
          '  <div>',
          '    <p>Loaded from Firestore</p>',
          '    <span>standard_user</span>',
          '  </div>',
          ');',
        ].join('\n'),
        'utf8',
      );

      let exitCode = 0;
      let stdout = '';
      try {
        stdout = execFileSync(
          process.execPath,
          [resolve('scripts/qa/verify-user-facing-jargon-leaks.mjs'), '--dir', tmp],
          { encoding: 'utf8' },
        );
      } catch (err) {
        exitCode = err.status ?? 1;
        stdout = err.stdout?.toString() ?? '';
      }

      assert.equal(exitCode, 1);
      assert.match(stdout, /JARGON J1 .*LeakingFixture\.tsx:3 \[Firestore\]/);
      assert.match(stdout, /JARGON J2 .*LeakingFixture\.tsx:4 \[standard_user\]/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
