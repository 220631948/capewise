/**
 * ============================================================
 * FILE: src/server/routes/staticThumbnailRoute.test.ts
 * PURPOSE:
 *   Unit and regression tests for GET /api/map/static-thumbnail.
 *   Verifies byte-for-byte PNG equivalence, tEXt metadata isolation,
 *   EPSG:4326 bbox & dimension validation, bounded LRU eviction,
 *   in-flight miss coalescing, deflate error recovery, and non-blocking
 *   burst behavior without mounting server.ts.
 *
 * RESPONSIBILITIES:
 *   - Assert exact PNG bytes match the legacy synchronous implementation
 *   - Assert per-request tEXt chunk isolation across cached dimensions
 *   - Assert LRU cap eviction and recency refresh semantics
 *   - Assert concurrent cold-miss coalescing and rejection cleanup
 *   - Assert 20-request 1200x800 burst does not block the event loop
 *
 * ARCHITECTURE ROLE:
 *   Registered in package.json `test:unit` to guard static thumbnail
 *   correctness and non-blocking performance characteristics.
 *
 * KEY ELEMENTS:
 *   - referenceBuildStaticThumbnailPngSync: golden byte reference
 *   - extractPngTextDescription: PNG chunk parser for tEXt verification
 *   - unit and Express HTTP handler tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib, node:util, node:perf_hooks
 *   - ./staticThumbnailRoute.ts
 *
 * DATA FLOW:
 *   Input: synthetic bbox/dimension/label queries and mock deflate functions
 *   Output: assertions over PNG buffers, headers, status codes, and timings
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial test suite for async deflate and LRU dimension cache.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and independent of external network or server.ts.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  buildStaticThumbnailPng,
  createStaticThumbnailCache,
  createStaticThumbnailHandler,
  DEFAULT_STATIC_THUMB_CACHE_MAX_ENTRIES,
  parseStaticThumbnailBbox,
} from './staticThumbnailRoute.ts';

const deflateAsync = promisify(zlib.deflate);

/**
 * Exact copy of the original synchronous PNG generator from server.ts
 * used as a byte-for-byte golden reference.
 */
function referenceBuildStaticThumbnailPngSync(
  width: number,
  height: number,
  bboxLabel: string
): Buffer {
  const crcTable: number[] = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const BG = [241, 245, 249];
  const GRID = [203, 213, 225];
  const FRAME = [15, 23, 42];
  const ACCENT = [14, 152, 217];
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 3] = BG[0];
    pixels[i * 3 + 1] = BG[1];
    pixels[i * 3 + 2] = BG[2];
  }
  const setPx = (x: number, y: number, c: number[]): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 3;
    pixels[o] = c[0];
    pixels[o + 1] = c[1];
    pixels[o + 2] = c[2];
  };
  for (let x = 0; x < width; x += 40) {
    for (let y = 0; y < height; y++) setPx(x, y, GRID);
  }
  for (let y = 0; y < height; y += 40) {
    for (let x = 0; x < width; x++) setPx(x, y, GRID);
  }
  for (let x = 0; x < width; x++) {
    for (let t = 0; t < 3; t++) {
      setPx(x, t, FRAME);
      setPx(x, height - 1 - t, FRAME);
    }
  }
  for (let y = 0; y < height; y++) {
    for (let t = 0; t < 3; t++) {
      setPx(t, y, FRAME);
      setPx(width - 1 - t, y, FRAME);
    }
  }
  const mx = Math.floor(width * 0.1);
  const my = Math.floor(height * 0.12);
  const x0 = mx;
  const x1 = width - 1 - mx;
  const y0 = my;
  const y1 = height - 1 - my;
  for (let x = x0; x <= x1; x++) {
    for (let t = 0; t < 2; t++) {
      setPx(x, y0 + t, ACCENT);
      setPx(x, y1 - t, ACCENT);
    }
  }
  for (let y = y0; y <= y1; y++) {
    for (let t = 0; t < 2; t++) {
      setPx(x0 + t, y, ACCENT);
      setPx(x1 - t, y, ACCENT);
    }
  }
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  for (let x = cx - 12; x <= cx + 12; x++) setPx(x, cy, ACCENT);
  for (let y = cy - 12; y <= cy + 12; y++) setPx(cx, y, ACCENT);
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    pixels.copy(raw, y * stride + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const textData = Buffer.concat([
    Buffer.from('Description\0', 'latin1'),
    Buffer.from(bboxLabel.slice(0, 200), 'latin1'),
  ]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('tEXt', textData),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function extractPngTextDescription(png: Buffer): string | null {
  let offset = 8; // skip PNG signature
  while (offset + 8 <= png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + len);
    if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul !== -1) {
        const key = data.subarray(0, nul).toString('latin1');
        if (key === 'Description') {
          return data.subarray(nul + 1).toString('latin1');
        }
      }
    }
    offset += 12 + len;
  }
  return null;
}

function makeMockRes() {
  const result: {
    statusCode: number;
    headers: Record<string, string>;
    body?: unknown;
  } = {
    statusCode: 200,
    headers: {},
  };
  return {
    result,
    res: {
      setHeader(name: string, value: string) {
        result.headers[name] = value;
      },
      status(code: number) {
        result.statusCode = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
      send(body: unknown) {
        result.body = body;
        return this;
      },
    },
  };
}

test('buildStaticThumbnailPng produces byte-for-byte identical PNGs across dimensions', async () => {
  const cache = createStaticThumbnailCache();
  const cases: Array<[number, number, string]> = [
    [300, 200, 'CapeWise static overview bbox=18.42,-33.93,18.43,-33.92'],
    [600, 300, 'CapeWise static overview bbox=18.41,-33.92,18.44,-33.90 label=ERF 12345'],
    [600, 400, 'CapeWise static overview bbox=18.35,-34.05,18.55,-33.85 label=Sea Point'],
    [1200, 800, 'CapeWise static overview bbox=18.3,-34.1,18.6,-33.8 label=Large Canvas'],
  ];

  for (const [w, h, label] of cases) {
    const expected = referenceBuildStaticThumbnailPngSync(w, h, label);
    const actualCold = await buildStaticThumbnailPng(w, h, label, { cache });
    const actualWarm = await buildStaticThumbnailPng(w, h, label, { cache });
    assert.deepEqual(actualCold, expected, `cold PNG mismatch for ${w}x${h}`);
    assert.deepEqual(actualWarm, expected, `warm PNG mismatch for ${w}x${h}`);
  }
});

test('tEXt metadata is isolated per request when dimensions are served from cache', async () => {
  let deflateCalls = 0;
  const handler = createStaticThumbnailHandler({
    deflate: async (buf) => {
      deflateCalls += 1;
      return deflateAsync(buf);
    },
  });

  const first = makeMockRes();
  await handler(
    {
      query: {
        bbox: '18.42,-33.93,18.43,-33.92',
        width: '600',
        height: '300',
        label: 'ERF 1001',
      },
    } as never,
    first.res as never,
    (() => {}) as never
  );

  const second = makeMockRes();
  await handler(
    {
      query: {
        bbox: '18.50,-33.95,18.51,-33.94',
        width: '600',
        height: '300',
        label: 'ERF 2002\n\x00CTRL',
      },
    } as never,
    second.res as never,
    (() => {}) as never
  );

  assert.equal(deflateCalls, 1, 'second request with same dimensions should reuse cached IDAT');
  assert.equal(first.result.statusCode, 200);
  assert.equal(second.result.statusCode, 200);
  assert.equal(first.result.headers['Content-Type'], 'image/png');
  assert.equal(first.result.headers['Cache-Control'], 'public, max-age=3600');
  assert.equal(first.result.headers['X-BBox'], '18.42,-33.93,18.43,-33.92');
  assert.equal(second.result.headers['X-BBox'], '18.5,-33.95,18.51,-33.94');

  const firstPng = first.result.body as Buffer;
  const secondPng = second.result.body as Buffer;
  assert.ok(Buffer.isBuffer(firstPng));
  assert.ok(Buffer.isBuffer(secondPng));

  assert.equal(
    extractPngTextDescription(firstPng),
    'CapeWise static overview bbox=18.42,-33.93,18.43,-33.92 label=ERF 1001'
  );
  assert.equal(
    extractPngTextDescription(secondPng),
    'CapeWise static overview bbox=18.5,-33.95,18.51,-33.94 label=ERF 2002CTRL'
  );
  assert.notDeepEqual(firstPng, secondPng);
});

test('parseStaticThumbnailBbox enforces EPSG:4326 bounds and Null-Island rejection', () => {
  assert.equal(parseStaticThumbnailBbox(undefined).ok, false);
  assert.equal(parseStaticThumbnailBbox('not,a,bbox').ok, false);
  assert.equal(parseStaticThumbnailBbox('18.5,-33.9,18.4,-33.8').ok, false);

  const oob = parseStaticThumbnailBbox('-181,-33.9,18.4,-33.8');
  assert.equal(oob.ok, false);
  if (!oob.ok) assert.equal(oob.code, 'spatial_boundary_failure');

  const nullIsland = parseStaticThumbnailBbox('-0.00001,-0.00001,0.00001,0.00001');
  assert.equal(nullIsland.ok, false);
  if (!nullIsland.ok) assert.equal(nullIsland.code, 'spatial_threshold_failure');

  const valid = parseStaticThumbnailBbox('18.42,-33.93,18.43,-33.92');
  assert.deepEqual(valid, { ok: true, bbox: [18.42, -33.93, 18.43, -33.92] });
});

test('createStaticThumbnailHandler returns 400 JSON payloads for invalid bbox or dimensions', async () => {
  const handler = createStaticThumbnailHandler();

  const missingBbox = makeMockRes();
  await handler({ query: {} } as never, missingBbox.res as never, (() => {}) as never);
  assert.equal(missingBbox.result.statusCode, 400);
  assert.deepEqual(missingBbox.result.body, {
    error: 'Missing bbox. Expected bbox=minLng,minLat,maxLng,maxLat in EPSG:4326.',
    code: 'missing_bbox',
    statusCode: 400,
  });

  const badDims = makeMockRes();
  await handler(
    { query: { bbox: '18.42,-33.93,18.43,-33.92', width: '1201', height: '400' } } as never,
    badDims.res as never,
    (() => {}) as never
  );
  assert.equal(badDims.result.statusCode, 400);
  assert.deepEqual(badDims.result.body, {
    error: 'Invalid dimensions. width must be 300-1200 and height 200-800.',
    code: 'invalid_dimensions',
    statusCode: 400,
  });
});

test('LRU cache bounds size, refreshes recency on hit, and evicts least-recently-used dimensions', async () => {
  assert.equal(DEFAULT_STATIC_THUMB_CACHE_MAX_ENTRIES, 64);

  let deflateCalls = 0;
  const cache = createStaticThumbnailCache({
    maxEntries: 2,
    deflate: async (buf) => {
      deflateCalls += 1;
      return deflateAsync(buf);
    },
  });

  await cache.getOrBuild(300, 200);
  await cache.getOrBuild(301, 200);
  assert.equal(cache.size, 2);
  assert.equal(deflateCalls, 2);

  // Touch 300x200 so 301x200 becomes least-recently-used.
  await cache.getOrBuild(300, 200);
  assert.equal(deflateCalls, 2);

  // Insert 302x200 -> evicts 301x200, keeps 300x200 and 302x200.
  await cache.getOrBuild(302, 200);
  assert.equal(cache.size, 2);
  assert.equal(deflateCalls, 3);
  assert.equal(cache.has(300, 200), true);
  assert.equal(cache.has(301, 200), false);
  assert.equal(cache.has(302, 200), true);

  // Requesting evicted 301x200 triggers a fresh deflate.
  await cache.getOrBuild(301, 200);
  assert.equal(deflateCalls, 4);
  assert.equal(cache.has(300, 200), false);
  assert.equal(cache.has(302, 200), true);
  assert.equal(cache.has(301, 200), true);
});

test('concurrent cold misses for the same dimensions coalesce into a single deflate call', async () => {
  let deflateCalls = 0;
  let releaseDeflate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseDeflate = resolve;
  });

  const cache = createStaticThumbnailCache({
    deflate: async (buf) => {
      deflateCalls += 1;
      await gate;
      return deflateAsync(buf);
    },
  });

  const promises = Array.from({ length: 10 }, (_, idx) =>
    buildStaticThumbnailPng(600, 300, `parcel-${idx}`, { cache })
  );

  assert.equal(cache.inFlightSize, 1);
  assert.equal(deflateCalls, 1);

  releaseDeflate();
  const buffers = await Promise.all(promises);

  assert.equal(cache.inFlightSize, 0);
  assert.equal(cache.size, 1);
  assert.equal(deflateCalls, 1);

  buffers.forEach((png, idx) => {
    assert.equal(extractPngTextDescription(png), `parcel-${idx}`);
  });
});

test('failed deflate clears in-flight entry, returns HTTP 500 thumbnail_render_failure, and recovers on retry', async () => {
  let attempt = 0;
  const cache = createStaticThumbnailCache({
    deflate: async (buf) => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('simulated deflate failure');
      }
      return deflateAsync(buf);
    },
  });
  const handler = createStaticThumbnailHandler({ cache });

  const failed = makeMockRes();
  await handler(
    { query: { bbox: '18.42,-33.93,18.43,-33.92', width: '400', height: '300' } } as never,
    failed.res as never,
    (() => {}) as never
  );

  assert.equal(failed.result.statusCode, 500);
  assert.deepEqual(failed.result.body, {
    error: 'simulated deflate failure',
    code: 'thumbnail_render_failure',
    statusCode: 500,
  });
  assert.equal(cache.inFlightSize, 0, 'in-flight entry must be removed on rejection');
  assert.equal(cache.size, 0, 'failed build must not populate cache');

  const recovered = makeMockRes();
  await handler(
    { query: { bbox: '18.42,-33.93,18.43,-33.92', width: '400', height: '300' } } as never,
    recovered.res as never,
    (() => {}) as never
  );

  assert.equal(recovered.result.statusCode, 200);
  assert.ok(Buffer.isBuffer(recovered.result.body));
  assert.equal(cache.size, 1);
});

test('20-request 1200x800 burst coalesces compression and keeps event-loop timer latency low', async () => {
  let deflateCalls = 0;
  const cache = createStaticThumbnailCache({
    deflate: async (buf) => {
      deflateCalls += 1;
      return deflateAsync(buf);
    },
  });
  const handler = createStaticThumbnailHandler({ cache });

  const timerStart = performance.now();
  const timerPromise = new Promise<number>((resolve) => {
    setTimeout(() => {
      resolve(performance.now() - timerStart);
    }, 10);
  });

  const burstPromises = Array.from({ length: 20 }, (_, i) => {
    const { res, result } = makeMockRes();
    return Promise.resolve(
      handler(
        {
          query: {
            bbox: `18.${40 + i},-33.93,18.${41 + i},-33.92`,
            width: '1200',
            height: '800',
            label: `ERF ${i}`,
          },
        } as never,
        res as never,
        (() => {}) as never
      )
    ).then(() => result);
  });

  const [timerElapsedMs, responses] = await Promise.all([
    timerPromise,
    Promise.all(burstPromises),
  ]);

  assert.equal(deflateCalls, 1, '20-request burst at 1200x800 should deflate only once');
  for (const r of responses) {
    assert.equal(r.statusCode, 200);
    assert.ok(Buffer.isBuffer(r.body));
  }
  assert.ok(
    timerElapsedMs < 200,
    `expected 10ms timer not to stall under 20-request 1200x800 burst, got ${timerElapsedMs.toFixed(1)}ms`
  );
});
