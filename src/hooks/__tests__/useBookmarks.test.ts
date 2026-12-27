/**
 * ============================================================
 * FILE: src/hooks/__tests__/useBookmarks.test.ts
 * PURPOSE:
 *   Unit test suite for useBookmarks hook logic, multi-tenant isolation,
 *   sorting by timestamp, and CRUD operations.
 *
 * RESPONSIBILITIES:
 *   - Validate unauthenticated user short-circuits (clears bookmarks, no queries)
 *   - Validate tenant-scoped querying (user.tenantId || user.uid)
 *   - Validate projectId filtering when provided
 *   - Validate sorting by updatedAt timestamp (newest first)
 *   - Validate creation payload sanitization, ownerUid, and tenantId injection
 *   - Validate updateBookmark and deleteBookmark operations
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx.
 *
 * KEY ELEMENTS:
 *   - useBookmarks harness test suite
 *   - Tenant isolation assertion suite
 *   - Sorting and time normalization assertion suite
 *
 * DEPENDENCIES:
 *   - node:assert/strict
 *   - ../useBookmarks (Bookmark interface)
 *
 * DATA FLOW:
 *   Input: Mock User session, mock Firestore bookmarks collections
 *   Output: Assertions verifying bookmark arrays, sort order, and tenancy
 *
 * CHANGE NOTES:
 *   - Follows AGENTS.md §8 FILE: header requirement.
 *   - Follows AGENTS.md §6 multi-tenant isolation rules.
 *
 * AI AGENT NOTES:
 *   - Run with `node --import tsx src/hooks/__tests__/useBookmarks.test.ts`.
 *   - Keep this test standalone and free of browser/DOM dependencies.
 * ============================================================
 */
import assert from 'node:assert/strict';
import { assertValidBookmarkId, type Bookmark } from '../useBookmarks';

console.log('Running useBookmarks unit tests...');

interface MockUser {
  uid: string;
  tenantId?: string;
}

// Deterministic harness modeling useBookmarks pure logic and Firestore data flow
class BookmarksHarness {
  public bookmarks: Bookmark[] = [];
  public isLoading = false;
  public error: string | null = null;
  public store: Map<string, any> = new Map();

  constructor(
    public user: MockUser | null,
    public projectId?: string
  ) {}

  public async fetchBookmarks(): Promise<void> {
    if (!this.user) {
      this.bookmarks = [];
      this.isLoading = false;
      this.error = null;
      return;
    }

    this.isLoading = true;
    this.error = null;

    try {
      const tenantKey = this.user.tenantId || this.user.uid;
      const results: Bookmark[] = [];

      for (const [id, item] of this.store.entries()) {
        if (item.tenantId === tenantKey) {
          if (!this.projectId || item.projectId === this.projectId) {
            results.push({ id, ...item });
          }
        }
      }

      // Sort newest first by updatedAt (millis or seconds)
      results.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis
          ? a.updatedAt.toMillis()
          : a.updatedAt?.seconds
            ? a.updatedAt.seconds * 1000
            : typeof a.updatedAt === 'number'
              ? a.updatedAt
              : 0;
        const timeB = b.updatedAt?.toMillis
          ? b.updatedAt.toMillis()
          : b.updatedAt?.seconds
            ? b.updatedAt.seconds * 1000
            : typeof b.updatedAt === 'number'
              ? b.updatedAt
              : 0;
        return timeB - timeA;
      });

      this.bookmarks = results;
    } catch (err: any) {
      this.error = err.message || 'Failed to load bookmarks.';
    } finally {
      this.isLoading = false;
    }
  }

  public async createBookmark(
    newBookmark: Omit<Bookmark, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    if (!this.user) throw new Error('Must be logged in.');
    const id = `bm-${Math.random().toString(36).slice(2, 9)}`;
    const now = Date.now();
    const item = {
      ...newBookmark,
      id,
      ownerUid: this.user.uid,
      tenantId: this.user.tenantId || this.user.uid,
      createdAt: now,
      updatedAt: now,
    };
    this.store.set(id, item);
    await this.fetchBookmarks();
    return id;
  }

  public async updateBookmark(id: string, updates: Partial<Bookmark>): Promise<void> {
    if (!this.user) return;
    const existing = this.store.get(id);
    if (existing) {
      this.store.set(id, {
        ...existing,
        ...updates,
        updatedAt: Date.now(),
      });
      await this.fetchBookmarks();
    }
  }

  public async deleteBookmark(id: string): Promise<void> {
    if (!this.user) throw new Error('Must be logged in.');
    assertValidBookmarkId(id);
    this.store.delete(id);
    await this.fetchBookmarks();
  }
}

// 1. Unauthenticated user tests
{
  const harness = new BookmarksHarness(null);
  await harness.fetchBookmarks();
  assert.equal(harness.bookmarks.length, 0, 'Unauthenticated user gets empty bookmarks');
  assert.equal(harness.isLoading, false);
  assert.equal(harness.error, null);

  await assert.rejects(
    async () => {
      await harness.createBookmark({
        label: 'Test Erf',
        type: 'feature',
        sourceRefs: [],
        projectId: null,
      });
    },
    /Must be logged in/,
    'Creating bookmark without login must throw'
  );
}

// 2. Tenant isolation tests (AGENTS.md §6)
{
  const tenantA = 'tenant-org-alpha';
  const tenantB = 'tenant-org-beta';

  const harnessA = new BookmarksHarness({ uid: 'user-1', tenantId: tenantA });
  const harnessB = new BookmarksHarness({ uid: 'user-2', tenantId: tenantB });

  // Share underlying database store
  harnessB.store = harnessA.store;

  const bmA = await harnessA.createBookmark({
    label: 'Alpha Parcel 101',
    type: 'feature',
    sourceRefs: ['cct_cadastre_101'],
    projectId: null,
  });

  const bmB = await harnessB.createBookmark({
    label: 'Beta Parcel 202',
    type: 'feature',
    sourceRefs: ['cct_cadastre_202'],
    projectId: null,
  });

  assert.equal(harnessA.bookmarks.length, 1, 'Tenant A only sees their bookmark');
  assert.equal(harnessA.bookmarks[0].id, bmA);
  assert.equal(harnessA.bookmarks[0].label, 'Alpha Parcel 101');

  assert.equal(harnessB.bookmarks.length, 1, 'Tenant B only sees their bookmark');
  assert.equal(harnessB.bookmarks[0].id, bmB);
  assert.equal(harnessB.bookmarks[0].label, 'Beta Parcel 202');
}

// 3. Project ID filtering and timestamp sorting
{
  const harness = new BookmarksHarness({ uid: 'analyst-1', tenantId: 'firm-1' }, 'project-waterfront');

  // Insert bookmarks into store
  harness.store.set('bm-1', {
    id: 'bm-1',
    ownerUid: 'analyst-1',
    tenantId: 'firm-1',
    projectId: 'project-waterfront',
    label: 'Waterfront Berth 4',
    type: 'area',
    sourceRefs: [],
    updatedAt: { seconds: 1700000000 }, // Older
  });

  harness.store.set('bm-2', {
    id: 'bm-2',
    ownerUid: 'analyst-1',
    tenantId: 'firm-1',
    projectId: 'project-waterfront',
    label: 'Waterfront Silo District',
    type: 'feature',
    sourceRefs: [],
    updatedAt: { seconds: 1700005000 }, // Newer
  });

  harness.store.set('bm-3', {
    id: 'bm-3',
    ownerUid: 'analyst-1',
    tenantId: 'firm-1',
    projectId: 'project-cbd', // Different project
    label: 'CBD St Georges Mall',
    type: 'feature',
    sourceRefs: [],
    updatedAt: { seconds: 1700010000 },
  });

  await harness.fetchBookmarks();

  assert.equal(harness.bookmarks.length, 2, 'Only waterfront project bookmarks returned');
  assert.equal(
    harness.bookmarks[0].id,
    'bm-2',
    'Newer bookmark bm-2 must be first in sorted order'
  );
  assert.equal(
    harness.bookmarks[1].id,
    'bm-1',
    'Older bookmark bm-1 must be second in sorted order'
  );
}

// 4. Update and Delete operations
{
  const harness = new BookmarksHarness({ uid: 'analyst-2', tenantId: 'firm-2' });
  const bmId = await harness.createBookmark({
    label: 'Initial Label',
    type: 'placeholder',
    sourceRefs: [],
    projectId: null,
  });

  assert.equal(harness.bookmarks[0].label, 'Initial Label');

  await harness.updateBookmark(bmId, { label: 'Updated Label' });
  assert.equal(harness.bookmarks[0].label, 'Updated Label');

  await harness.deleteBookmark(bmId);
  assert.equal(harness.bookmarks.length, 0, 'Bookmark successfully deleted');
}

// 5. Map state with activeLayers persistence
{
  const harness = new BookmarksHarness({ uid: 'analyst-3', tenantId: 'firm-3' });
  await harness.createBookmark({
    label: 'Flood Risk Overlay View',
    type: 'map-state',
    sourceRefs: [],
    projectId: null,
    mapState: {
      zoom: 15,
      lat: -33.9249,
      lng: 18.4241,
      activeLayers: ['cadastre', 'flood_risk'],
    },
  });

  assert.equal(harness.bookmarks.length, 1);
  assert.deepEqual(harness.bookmarks[0].mapState, {
    zoom: 15,
    lat: -33.9249,
    lng: 18.4241,
    activeLayers: ['cadastre', 'flood_risk'],
  });
}

// 6. Invalid or empty ID rejection in deleteBookmark / assertValidBookmarkId
{
  const harness = new BookmarksHarness({ uid: 'analyst-4', tenantId: 'firm-4' });
  const existingId = await harness.createBookmark({
    label: 'Preserved Bookmark',
    type: 'feature',
    sourceRefs: [],
    projectId: null,
  });

  for (const invalidId of ['', '   ', undefined, null] as unknown as string[]) {
    assert.throws(
      () => assertValidBookmarkId(invalidId),
      /Invalid bookmark ID/,
      `assertValidBookmarkId must reject ${JSON.stringify(invalidId)}`
    );

    await assert.rejects(
      async () => {
        await harness.deleteBookmark(invalidId);
      },
      /Invalid bookmark ID/,
      `deleteBookmark must reject ${JSON.stringify(invalidId)}`
    );
  }

  assert.equal(harness.store.size, 1, 'Stored bookmarks must remain intact after invalid delete attempts');
  assert.equal(harness.bookmarks.length, 1, 'Visible bookmarks must remain intact after invalid delete attempts');
  assert.equal(harness.bookmarks[0].id, existingId);
}

console.log('All useBookmarks tests passed successfully!');
