/**
 * ============================================================
 * FILE: scripts/qa/verify-no-superseded-hotfix-duplication.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-no-superseded-hotfix-duplication.mjs`,
 *   confirming clean PRs pass, duplicate `vite/preload-helper` patches in
 *   `vite.config.ts` fail, feature PRs touching `vite.config.ts` alongside
 *   `src/` files fail, and dedicated build/config PRs pass.
 *
 * RESPONSIBILITIES:
 *   - Test clean feature diffs (pass).
 *   - Test duplicate `vite/preload-helper` patch in `vite.config.ts` (fail).
 *   - Test mixed `vite.config.ts` + `src/...` feature diff (fail).
 *   - Test dedicated build/config refactor removing `preload-helper` from
 *     `vite.config.ts` and moving it to `config/viteChunkRules.ts` (pass).
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-no-superseded-hotfix-duplication.mjs
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { verifyDiffAgainstHotfixGuard } from './verify-no-superseded-hotfix-duplication.mjs';

describe('verify-no-superseded-hotfix-duplication', () => {
  it('passes on a clean feature PR diff', () => {
    const diff = `diff --git a/src/pages/Landing.tsx b/src/pages/Landing.tsx
--- a/src/pages/Landing.tsx
+++ b/src/pages/Landing.tsx
@@ -10,0 +11 @@
+const greeting = 'CapeWise';
`;
    const result = verifyDiffAgainstHotfixGuard(diff);
    assert.equal(result.ok, true);
    assert.equal(result.violations.length, 0);
  });

  it('flags a diff that re-applies the vite/preload-helper patch in vite.config.ts', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -118,0 +119 @@
+    id.includes('vite/preload-helper') ||
`;
    const result = verifyDiffAgainstHotfixGuard(diff);
    assert.equal(result.ok, false);
    assert.equal(result.violations[0].ruleId, 'vite-preload-helper-in-vite-config');
  });

  it('flags a feature PR that modifies vite.config.ts alongside unrelated src/ files', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -295 +295 @@
-        interval: 1000,
+        interval: 1500,
diff --git a/src/components/map/MapCanvas.tsx b/src/components/map/MapCanvas.tsx
--- a/src/components/map/MapCanvas.tsx
+++ b/src/components/map/MapCanvas.tsx
@@ -10,0 +11 @@
+const zoom = 12;
`;
    const result = verifyDiffAgainstHotfixGuard(diff);
    assert.equal(result.ok, false);
    assert.equal(result.violations[0].ruleId, 'vite-config-mixed-with-feature-files');

    const optedIn = verifyDiffAgainstHotfixGuard(diff, { allowViteConfig: true });
    assert.equal(optedIn.ok, true);
  });

  it('passes on a dedicated build/config PR moving chunk rules out of vite.config.ts', () => {
    const diff = `diff --git a/vite.config.ts b/vite.config.ts
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -118,3 +118 @@
-    id.includes('vite/preload-helper') ||
+import {viteCodeSplittingGroups} from './config/viteChunkRules';
diff --git a/config/viteChunkRules.ts b/config/viteChunkRules.ts
--- /dev/null
+++ b/config/viteChunkRules.ts
@@ -0,0 +1,2 @@
+export function manualChunks(id: string) {
+  if (id.includes('vite/preload-helper')) return 'vendor-react';
+}
`;
    const result = verifyDiffAgainstHotfixGuard(diff);
    assert.equal(result.ok, true);
    assert.equal(result.violations.length, 0);
  });
});
