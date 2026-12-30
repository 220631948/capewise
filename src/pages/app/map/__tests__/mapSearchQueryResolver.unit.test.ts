/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapSearchQueryResolver.unit.test.ts
 * PURPOSE:
 *   Unit tests for /app/map?q= query resolution (resolveMapSearchQuery) and
 *   URL filter isolation (parseFiltersFromSearchParams ignoring ?q= while
 *   preserving ?location=).
 *
 * RESPONSIBILITIES:
 *   - Verify single street-address matches resolve to single_parcel (?erf=...)
 *   - Verify multiple street-address matches resolve to candidates list
 *   - Verify fast suburb submissions (e.g. "Claremont") resolve to suburb_match
 *   - Verify HTTP 503 and zero-match responses return graceful notices
 *   - Verify AbortSignal cancellation propagates cleanly
 *   - Verify useMapFilters.parseFiltersFromSearchParams ignores ?q= and keeps
 *     ?location= working for municipality/suburb filters
 *
 * HARNESS: node:test + node:assert/strict (pure Node, no DOM required).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMapSearchQuery } from '../mapSearchQueryResolver';
import { parseFiltersFromSearchParams } from '@/hooks/useMapFilters';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('resolveMapSearchQuery', () => {
  it('returns empty for blank queries', async () => {
    const res = await resolveMapSearchQuery('   ');
    assert.deepStrictEqual(res, { status: 'empty' });
  });

  it('resolves direct ERF queries without network fetches', async () => {
    let called = false;
    const mockFetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('ERF 104958', { fetchFn: mockFetch });
    assert.strictEqual(called, false);
    assert.strictEqual(res.status, 'single_parcel');
    if (res.status === 'single_parcel') {
      assert.strictEqual(res.erfNumber, '104958');
    }
  });

  it('resolves a single street-address match to single_parcel (?erf=...)', async () => {
    const fetchedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      if (url.startsWith('/api/commercial/lookup/address')) {
        return jsonResponse({
          results: [
            {
              sg26Code: 'C016000700010495800000',
              erfNumber: '104958',
              suburb: 'GARDENS',
              address: '12 KLOOF STREET, GARDENS',
            },
          ],
        });
      }
      return jsonResponse({ suburbs: [] });
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('12 Kloof Street, Gardens', {
      fetchFn: mockFetch,
    });

    assert.strictEqual(res.status, 'single_parcel');
    if (res.status === 'single_parcel') {
      assert.strictEqual(res.erfNumber, '104958');
      assert.strictEqual(res.match?.suburb, 'GARDENS');
    }
    assert.ok(
      fetchedUrls.some((u) =>
        u.includes('/api/commercial/lookup/address?q=12%20Kloof%20Street%2C%20Gardens'),
      ),
    );
  });

  it('returns candidates list when multiple street addresses match', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/commercial/lookup/address')) {
        return jsonResponse({
          results: [
            {
              sg26Code: 'SG-1',
              erfNumber: '1001',
              suburb: 'GARDENS',
              address: '12 KLOOF STREET, GARDENS',
            },
            {
              sg26Code: 'SG-2',
              erfNumber: '1002',
              suburb: 'TAMBOERSKLOOF',
              address: '12 KLOOF NEK ROAD, TAMBOERSKLOOF',
            },
          ],
        });
      }
      return jsonResponse({ suburbs: [] });
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('12 Kloof', { fetchFn: mockFetch });

    assert.strictEqual(res.status, 'candidates');
    if (res.status === 'candidates') {
      assert.strictEqual(res.addresses.length, 2);
      assert.strictEqual(res.addresses[0].erfNumber, '1001');
      assert.strictEqual(res.addresses[1].erfNumber, '1002');
    }
  });

  it('resolves a fast suburb submission ("Claremont") via /api/suburbs fallback', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/commercial/lookup/address')) {
        return jsonResponse({
          results: [
            {
              sg26Code: 'SG-99',
              erfNumber: '5510',
              suburb: 'CLAREMONT',
              address: '1 CLAREMONT AVENUE, CLAREMONT',
            },
            {
              sg26Code: 'SG-100',
              erfNumber: '5511',
              suburb: 'CLAREMONT',
              address: '2 CLAREMONT AVENUE, CLAREMONT',
            },
          ],
        });
      }
      if (url.startsWith('/api/suburbs')) {
        return jsonResponse({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('Claremont', { fetchFn: mockFetch });

    assert.strictEqual(res.status, 'suburb_match');
    if (res.status === 'suburb_match') {
      assert.strictEqual(res.suburb, 'CLAREMONT');
      assert.strictEqual(res.areaPath, '/app/areas/claremont');
    }
  });

  it('returns unavailable notice when cadastre returns HTTP 503 and no suburb matches', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/commercial/lookup/address')) {
        return jsonResponse(
          { error: 'Cadastre temporarily unavailable' },
          503,
        );
      }
      if (url.startsWith('/api/suburbs')) {
        return jsonResponse({ suburbs: [] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('12 Kloof Street', {
      fetchFn: mockFetch,
    });

    assert.strictEqual(res.status, 'unavailable');
    if (res.status === 'unavailable') {
      assert.match(res.message, /temporarily unavailable/i);
    }
  });

  it('returns not_found notice when both endpoints return zero results', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/commercial/lookup/address')) {
        return jsonResponse({ results: [] });
      }
      return jsonResponse({ suburbs: [] });
    }) as typeof fetch;

    const res = await resolveMapSearchQuery('999 Nonexistent Lane', {
      fetchFn: mockFetch,
    });

    assert.strictEqual(res.status, 'not_found');
    if (res.status === 'not_found') {
      assert.match(res.message, /No matching Cape Town parcel or suburb/i);
    }
  });

  it('propagates AbortError when cancelled via AbortController', async () => {
    const controller = new AbortController();
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      assert.strictEqual(init?.signal, controller.signal);
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }) as typeof fetch;

    controller.abort();
    await assert.rejects(
      () =>
        resolveMapSearchQuery('12 Kloof Street', {
          signal: controller.signal,
          fetchFn: mockFetch,
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
  });
});

describe('useMapFilters ?q= isolation', () => {
  it('ignores ?q= so street queries never populate mapFilters.locations', () => {
    const filters = parseFiltersFromSearchParams(
      new URLSearchParams('q=12%20Kloof%20Street%2C%20Gardens'),
    );
    assert.deepStrictEqual(filters.locations, []);
  });

  it('continues to parse ?location= for municipality and suburb filters', () => {
    const filters = parseFiltersFromSearchParams(
      new URLSearchParams('location=City%20of%20Cape%20Town&location=Claremont'),
    );
    assert.deepStrictEqual(filters.locations, ['City of Cape Town', 'Claremont']);
  });
});
