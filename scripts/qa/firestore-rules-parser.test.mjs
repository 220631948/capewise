/**
 * ============================================================
 * FILE: scripts/qa/firestore-rules-parser.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/firestore-rules-parser.mjs`.
 *   Verifies comment stripping, string-literal preservation, brace-depth
 *   extraction across nested `match` blocks, `directBody` isolation, and
 *   regression detection when writes open on billing collections.
 *
 * RESPONSIBILITIES:
 *   - Prove comments (including fake `allow write: if false;` or braces) are stripped
 *   - Prove nested `match` blocks do not truncate parent blocks or bleed into `directBody`
 *   - Prove opening `allow write: if true;` on `/subscriptions/{tenantId}` or
 *     `/transactions/{txId}` fails scoped checks even when other blocks deny writes
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards the shared parser
 *   used by `scripts/billing-rules.test.ts` and `scripts/firestore_rules.static.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./firestore-rules-parser.mjs
 *
 * DATA FLOW:
 *   Input:  Synthetic Firestore rules snippets
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `scripts/qa/firestore-rules-parser.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripRulesComments,
  extractMatchBlock,
  extractMatchBlocks,
  extractFunctionBlock,
} from './firestore-rules-parser.mjs';

test('stripRulesComments removes line and block comments while preserving string literals', () => {
  const src = `
    // allow write: if false; { unmatched brace
    match /subscriptions/{tenantId} {
      /* block comment with } and allow write: if false; */
      allow read: if resource.data.get('note', '// not a comment /* nope */') != '';
      allow write: if false; // trailing comment
    }
  `;

  const cleaned = stripRulesComments(src);
  assert.ok(!cleaned.includes('unmatched brace'));
  assert.ok(!cleaned.includes('block comment'));
  assert.ok(!cleaned.includes('trailing comment'));
  assert.ok(cleaned.includes("'// not a comment /* nope */'"));
});

test('extractMatchBlock handles nested match blocks without truncating and isolates directBody', () => {
  const src = `
    service cloud.firestore {
      match /databases/{database}/documents {
        match /import_jobs/{jobId} {
          allow read: if isDocTenantMember();
          allow update: if isDocTenantMember() && isTenantUnchanged();

          match /rows/{chunkId} {
            allow read: if isDocTenantMember();
            allow delete: if isDocTenantMember() && isTenantAdmin(resource.data.get('tenantId', ''));
          }

          allow delete: if isDocTenantMember();
        }
      }
    }
  `;

  const parent = extractMatchBlock(src, '/import_jobs/{jobId}');
  assert.ok(parent, 'parent /import_jobs/{jobId} block must be extracted');
  assert.ok(
    parent.body.includes('match /rows/{chunkId}'),
    'parent.body retains nested match blocks for scoped child extraction'
  );
  assert.ok(
    parent.directBody.includes('allow delete: if isDocTenantMember();'),
    'parent.directBody must retain rules appearing after a nested match block (no truncation)'
  );
  assert.ok(
    !parent.directBody.includes('isTenantAdmin'),
    'parent.directBody must exclude rules from nested /rows/{chunkId} block'
  );

  const child = extractMatchBlock(parent.body, '/rows/{chunkId}');
  assert.ok(child, 'nested /rows/{chunkId} block must be extracted from parent.body');
  assert.ok(child.directBody.includes('isTenantAdmin'));
  assert.ok(!child.directBody.includes('isTenantUnchanged'));
});

test('scoped match extraction fails when writes open on /subscriptions/{tenantId} or /transactions/{txId} even if other blocks deny writes', () => {
  const vulnerableRules = `
    service cloud.firestore {
      match /databases/{database}/documents {
        match /system/{docId} {
          allow read: if isAuth();
          allow write: if false;
        }

        match /subscriptions/{tenantId} {
          // allow write: if false;
          allow read: if isAuth() && (request.auth.token.tenantId == tenantId || isSuperAdmin());
          allow write: if true;
        }

        match /transactions/{txId} {
          allow read: if isSuperAdmin();
          /* allow write: if false; */
          allow write: if true;
        }
      }
    }
  `;

  const subBlock = extractMatchBlock(vulnerableRules, '/subscriptions/{tenantId}');
  assert.ok(subBlock);
  assert.doesNotMatch(subBlock.directBody, /\ballow\s+write:\s*if\s+false\s*;/);

  const txBlock = extractMatchBlock(vulnerableRules, '/transactions/{txId}');
  assert.ok(txBlock);
  assert.doesNotMatch(txBlock.directBody, /\ballow\s+write:\s*if\s+false\s*;/);
});

test('extractMatchBlocks counts duplicate match blocks accurately', () => {
  const src = `
    match /gis_reports/{reportId} {
      allow read: if isSuperAdmin();
    }
    match /gis_reports/{reportId} {
      allow read: if isAuth();
    }
  `;

  const blocks = extractMatchBlocks(src, '/gis_reports/{reportId}');
  assert.equal(blocks.length, 2);
});

test('extractFunctionBlock extracts helper function body across nested braces and comments', () => {
  const src = `
    function isSelfEscalatingCreate() {
      // } comment brace
      let tenant = request.resource.data.get('tenantId', '{literal}');
      return isAuth() && (
        request.resource.data.get('superadmin', false) == true ||
        (tenant != null && tenant != '')
      );
    }
  `;

  const fn = extractFunctionBlock(src, 'isSelfEscalatingCreate');
  assert.ok(fn);
  assert.ok(fn.body.includes("request.resource.data.get('superadmin', false) == true"));
  assert.ok(fn.body.includes("'{literal}'"));
  assert.ok(!fn.body.includes('comment brace'));
});
