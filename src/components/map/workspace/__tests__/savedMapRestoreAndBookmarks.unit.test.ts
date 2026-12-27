/**
 * ============================================================
 * FILE: src/components/map/workspace/__tests__/savedMapRestoreAndBookmarks.unit.test.ts
 * PURPOSE:
 *   Unit and contract regression tests verifying unified saved map restoration,
 *   doc-ID-first selected parcel lookup with legacy/demo fallbacks, drawer
 *   opening, and honest viewport-only bookmark dialog messaging.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveSavedMapParcel queries Firestore doc ID first, then legacy
 *     erfNumber, then local/demo parcel fallback, while respecting cancellation
 *   - Verify MapPage.tsx routes location.state.savedMapId through restoreSavedMap
 *     and opens the parcel detail drawer when a selected parcel resolves
 *   - Verify AddBookmarkDialog.tsx communicates viewport-only bookmark scope
 *     and guides users with active layers to Save Map View
 *   - Verify useBookmarks.ts Bookmark schema and handleFocusBookmark remain
 *     viewport-only
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test suite running under `tsx --test` with zero browser or
 *   live Firestore dependencies.
 *
 * KEY ELEMENTS:
 *   - resolveSavedMapParcel lookup priority & cancellation tests
 *   - MapPage restoreSavedMap unification & parcel drawer assertions
 *   - AddBookmarkDialog honest messaging & Bookmark schema guardrail assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/components/map/workspace/saveViewPayload (resolveSavedMapParcel)
 *
 * DATA FLOW:
 *   Input: Synthetic parcel fixtures, mock async lookup callbacks, source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for unified saved map restore and viewport-only
 *     bookmark scope verification.
 *
 * AI AGENT NOTES:
 *   - Keep tests pure and free of live Firebase/DOM dependencies.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveSavedMapParcel } from '@/components/map/workspace/saveViewPayload';

interface MockParcel {
  id: string;
  erfNumber: string;
  suburb: string;
}

const REPO_ROOT = process.cwd();

describe('resolveSavedMapParcel', () => {
  it('queries Firestore document ID first and skips fallback lookups when found', async () => {
    const calls: string[] = [];
    const liveParcel: MockParcel = {
      id: 'erf-doc-1029',
      erfNumber: '1029',
      suburb: 'Cafda Village',
    };

    const result = await resolveSavedMapParcel<MockParcel>({
      parcelId: 'erf-doc-1029',
      lookupByDocId: async (id) => {
        calls.push(`doc:${id}`);
        return liveParcel;
      },
      lookupByErfNumber: async (erfNumber) => {
        calls.push(`erfNumber:${erfNumber}`);
        return null;
      },
      lookupFallback: (id) => {
        calls.push(`fallback:${id}`);
        return null;
      },
    });

    assert.deepEqual(result, liveParcel);
    assert.deepEqual(calls, ['doc:erf-doc-1029']);
  });

  it('falls back to legacy erfNumber lookup when document ID lookup returns null', async () => {
    const calls: string[] = [];
    const legacyParcel: MockParcel = {
      id: 'erf-doc-4455',
      erfNumber: '4455',
      suburb: 'Sea Point',
    };

    const result = await resolveSavedMapParcel<MockParcel>({
      parcelId: '4455',
      lookupByDocId: async (id) => {
        calls.push(`doc:${id}`);
        return null;
      },
      lookupByErfNumber: async (erfNumber) => {
        calls.push(`erfNumber:${erfNumber}`);
        return legacyParcel;
      },
      lookupFallback: (id) => {
        calls.push(`fallback:${id}`);
        return null;
      },
    });

    assert.deepEqual(result, legacyParcel);
    assert.deepEqual(calls, ['doc:4455', 'erfNumber:4455']);
  });

  it('falls back to local/demo parcel store when remote lookups return null or throw', async () => {
    const calls: string[] = [];
    const demoParcel: MockParcel = {
      id: 'wcgp-demo-1',
      erfNumber: '9001',
      suburb: 'Camps Bay',
    };

    const result = await resolveSavedMapParcel<MockParcel>({
      parcelId: 'wcgp-demo-1',
      lookupByDocId: async (id) => {
        calls.push(`doc:${id}`);
        throw new Error('Firestore unavailable');
      },
      lookupByErfNumber: async (erfNumber) => {
        calls.push(`erfNumber:${erfNumber}`);
        throw new Error('Firestore unavailable');
      },
      lookupFallback: (id) => {
        calls.push(`fallback:${id}`);
        return id === demoParcel.id ? demoParcel : null;
      },
    });

    assert.deepEqual(result, demoParcel);
    assert.deepEqual(calls, ['doc:wcgp-demo-1', 'erfNumber:wcgp-demo-1', 'fallback:wcgp-demo-1']);
  });

  it('aborts cleanly without returning a parcel when cancelled during async lookup', async () => {
    let cancelled = false;
    const calls: string[] = [];

    const result = await resolveSavedMapParcel<MockParcel>({
      parcelId: 'erf-doc-99',
      isCancelled: () => cancelled,
      lookupByDocId: async (id) => {
        calls.push(`doc:${id}`);
        cancelled = true;
        return { id, erfNumber: '99', suburb: 'Gardens' };
      },
      lookupByErfNumber: async (erfNumber) => {
        calls.push(`erfNumber:${erfNumber}`);
        return null;
      },
      lookupFallback: (id) => {
        calls.push(`fallback:${id}`);
        return null;
      },
    });

    assert.equal(result, null);
    assert.deepEqual(calls, ['doc:erf-doc-99']);
  });

  it('returns null without running lookups for empty or whitespace parcel IDs', async () => {
    let called = false;
    const result = await resolveSavedMapParcel<MockParcel>({
      parcelId: '   ',
      lookupByDocId: async () => {
        called = true;
        return null;
      },
      lookupByErfNumber: async () => {
        called = true;
        return null;
      },
      lookupFallback: () => {
        called = true;
        return null;
      },
    });

    assert.equal(result, null);
    assert.equal(called, false);
  });
});

describe('MapPage saved map restoration and bookmark contracts', () => {
  const mapPageSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/pages/app/MapPage.tsx'), 'utf8');

  it('delegates resolved.savedMapId restoration to the shared restoreSavedMap helper', () => {
    const branchStart = mapPageSrc.indexOf('} else if (resolved.savedMapId && savedMaps.length > 0) {');
    assert.notEqual(branchStart, -1, 'resolved.savedMapId branch should exist in MapPage.tsx');
    const branchEnd = mapPageSrc.indexOf("} else if (focusResolution?.kind === 'focusErf') {", branchStart);
    assert.notEqual(branchEnd, -1, 'focusErf branch should follow resolved.savedMapId branch');

    const savedMapBranch = mapPageSrc.slice(branchStart, branchEnd);
    assert.match(
      savedMapBranch,
      /restoreSavedMap\(sm,\s*\{\s*isCancelled:\s*\(\)\s*=>\s*cancelled\s*\}\)/,
      'resolved.savedMapId branch must invoke restoreSavedMap with cancellation guard',
    );
    assert.doesNotMatch(
      savedMapBranch,
      /setViewState\(/,
      'resolved.savedMapId branch must not duplicate setViewState restore logic',
    );
  });

  it('resolves selectedParcelId via doc(db, "erfs", id) first, keeps fallbacks, and opens the parcel drawer', () => {
    const helperStart = mapPageSrc.indexOf('const restoreSavedMap = useCallback(');
    const helperEnd = mapPageSrc.indexOf('const handleFocusBookmark = useCallback(', helperStart);
    assert.notEqual(helperStart, -1);
    assert.notEqual(helperEnd, -1);

    const restoreHelper = mapPageSrc.slice(helperStart, helperEnd);
    const docLookupIdx = restoreHelper.indexOf("getDoc(doc(db, 'erfs', id))");
    const erfNumberLookupIdx = restoreHelper.indexOf("where('erfNumber', '==', erfNumber)");
    const demoFallbackIdx = restoreHelper.indexOf('CADASTRE_PARCELS_STORE.find');
    const drawerOpenIdx = restoreHelper.indexOf('setDrawerOpen(true)');

    assert.notEqual(docLookupIdx, -1, 'restoreSavedMap must query doc(db, "erfs", id)');
    assert.notEqual(erfNumberLookupIdx, -1, 'restoreSavedMap must keep legacy erfNumber fallback');
    assert.notEqual(demoFallbackIdx, -1, 'restoreSavedMap must keep CADASTRE_PARCELS_STORE fallback');
    assert.notEqual(drawerOpenIdx, -1, 'restoreSavedMap must call setDrawerOpen(true) when parcel resolves');
    assert.ok(docLookupIdx < erfNumberLookupIdx, 'doc ID lookup must execute before erfNumber fallback');
    assert.ok(erfNumberLookupIdx < demoFallbackIdx, 'erfNumber fallback must precede demo store fallback');
  });

  it('keeps handleFocusBookmark scoped to viewport camera coordinates only', () => {
    const start = mapPageSrc.indexOf('const handleFocusBookmark = useCallback(');
    const end = mapPageSrc.indexOf('const handleRenameBookmark = useCallback(', start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);

    const handler = mapPageSrc.slice(start, end);
    assert.doesNotMatch(handler, /setActiveLayers/, 'handleFocusBookmark must not mutate active layers');
  });
});

describe('AddBookmarkDialog honest viewport-only messaging and Bookmark schema guardrails', () => {
  const dialogSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/map/AddBookmarkDialog.tsx'),
    'utf8',
  );
  const bookmarksHookSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/hooks/useBookmarks.ts'),
    'utf8',
  );

  it('removes misleading claims that active layers or dynamic layer states are preserved', () => {
    assert.doesNotMatch(
      dialogSrc,
      /Dynamic layer states will be preserved/i,
      'AddBookmarkDialog must not claim dynamic layer states are preserved',
    );
    assert.doesNotMatch(
      dialogSrc,
      /Saving the current viewport and active layers/i,
      'AddBookmarkDialog must not claim active layers are saved',
    );
  });

  it('states viewport-only scope and guides analysts with active layers to Save Map View', () => {
    assert.match(
      dialogSrc,
      /activeLayers\.length > 0/,
      'AddBookmarkDialog must inspect activeLayers.length > 0 to show the informational notice',
    );
    assert.match(
      dialogSrc,
      /Save Map View/,
      'AddBookmarkDialog must guide analysts with active layers to use Save Map View',
    );
    assert.match(
      dialogSrc,
      /without preserving active layers/i,
      'Default bookmark banner must clearly state active layers are not preserved',
    );
  });

  it('does not add activeLayers or visibleLayers fields to the Firestore Bookmark schema', () => {
    const ifaceStart = bookmarksHookSrc.indexOf('export interface Bookmark {');
    const ifaceEnd = bookmarksHookSrc.indexOf('}', ifaceStart);
    assert.notEqual(ifaceStart, -1);
    assert.notEqual(ifaceEnd, -1);

    const bookmarkInterface = bookmarksHookSrc.slice(ifaceStart, ifaceEnd);
    assert.doesNotMatch(bookmarkInterface, /activeLayers|visibleLayers/);
  });
});
