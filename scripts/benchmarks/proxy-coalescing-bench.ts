/**
 * ============================================================
 * FILE: scripts/benchmarks/proxy-coalescing-bench.ts
 * PURPOSE:
 *   Before-and-after benchmark measuring:
 *     1. 5 MB JSON cache miss latency & event-loop CPU time (res.json vs raw Buffer res.send)
 *     2. 20 concurrent GET cache misses for the same URL (uncoalesced vs single-flight)
 *     3. Byte-bounded LRU memory enforcement under hot/cold churn
 *
 * USAGE:
 *   npx tsx scripts/benchmarks/proxy-coalescing-bench.ts
 * ============================================================
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import express from 'express';
import { ProxyLruCache, createProxyHandlers } from '../../src/server/http/proxyCoordinator.ts';

const ALLOWED_DOMAINS = new Set(['services6.arcgis.com']);

function buildLargeGeoJson(targetBytes: number): string {
  const features: Array<{
    type: 'Feature';
    id: number;
    properties: { erf: string; suburb: string; zoning: string; area_sqm: number };
    geometry: { type: 'Point'; coordinates: [number, number] };
  }> = [];
  let i = 0;
  let approxBytes = 64;
  while (approxBytes < targetBytes) {
    const feature = {
      type: 'Feature' as const,
      id: i,
      properties: {
        erf: `ERF-${100000 + i}`,
        suburb: 'Sea Point',
        zoning: 'GR4',
        area_sqm: 450 + (i % 500),
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [18.38 + (i % 100) * 0.0001, -33.91 - (i % 100) * 0.0001] as [number, number],
      },
    };
    features.push(feature);
    approxBytes += 170;
    i += 1;
  }
  return JSON.stringify({ type: 'FeatureCollection', features });
}

async function withServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

async function benchmark5MbJsonMiss(payload: string): Promise<void> {
  const iterations = 5;
  const targetUrl = 'https://services6.arcgis.com/bench/5mb-layer';

  // Baseline: parses JSON and re-serializes via res.json(parsed)
  let baselineWallMs = 0;
  let baselineEventLoopMs = 0;
  await withServer(
    (app) => {
      app.get('/api/proxy', async (_req, res) => {
        const elStart = performance.eventLoopUtilization();
        const parsed = JSON.parse(payload);
        res.setHeader('x-capewise-cache', 'MISS');
        res.json(parsed);
        const elDelta = performance.eventLoopUtilization(elStart);
        baselineEventLoopMs += elDelta.active;
      });
    },
    async (baseUrl) => {
      for (let i = 0; i < iterations; i++) {
        const t0 = performance.now();
        const r = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(targetUrl)}`);
        await r.text();
        baselineWallMs += performance.now() - t0;
      }
    }
  );

  // Optimized: validates JSON and sends raw UTF-8 Buffer via res.send
  let optimizedWallMs = 0;
  let optimizedEventLoopMs = 0;
  const cache = new ProxyLruCache({ maxEntries: 300, maxTotalBytes: 64 * 1024 * 1024 });
  const handlers = createProxyHandlers({
    allowedDomains: ALLOWED_DOMAINS,
    cache,
    lookup: async () => ({ address: '93.184.216.34', family: 4 }),
    fetchImpl: async () =>
      new Response(payload, {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      }),
  });

  await withServer(
    (app) => {
      app.all(
        '/api/proxy',
        (req, res, next) => {
          const elStart = performance.eventLoopUtilization();
          res.once('finish', () => {
            optimizedEventLoopMs += performance.eventLoopUtilization(elStart).active;
          });
          next();
        },
        handlers.preLimiterMiddleware,
        handlers.proxyHandler
      );
    },
    async (baseUrl) => {
      for (let i = 0; i < iterations; i++) {
        cache.clear(); // force a cache miss each iteration
        const t0 = performance.now();
        const r = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(targetUrl)}`);
        await r.text();
        optimizedWallMs += performance.now() - t0;
      }
    }
  );

  const avgBaseWall = baselineWallMs / iterations;
  const avgOptWall = optimizedWallMs / iterations;
  const avgBaseEl = baselineEventLoopMs / iterations;
  const avgOptEl = optimizedEventLoopMs / iterations;

  console.log('\n=== Benchmark 1: 5 MB JSON Cache Miss (avg over 5 runs) ===');
  console.log(
    `Payload size:        ${(Buffer.byteLength(payload, 'utf8') / (1024 * 1024)).toFixed(2)} MiB`
  );
  console.log(
    `Baseline wall:       ${avgBaseWall.toFixed(2)} ms | event-loop active: ${avgBaseEl.toFixed(2)} ms`
  );
  console.log(
    `Optimized wall:      ${avgOptWall.toFixed(2)} ms | event-loop active: ${avgOptEl.toFixed(2)} ms`
  );
  console.log(
    `Reduction:           wall ${(((avgBaseWall - avgOptWall) / avgBaseWall) * 100).toFixed(1)}% | event-loop ${(((avgBaseEl - avgOptEl) / avgBaseEl) * 100).toFixed(1)}%`
  );
}

async function benchmark20ConcurrentMisses(payload: string): Promise<void> {
  const concurrency = 20;
  const targetUrl = 'https://services6.arcgis.com/bench/concurrent-20';
  const simulatedDnsMs = 8;
  const simulatedFetchMs = 40;

  // Baseline: uncoalesced (20 DNS lookups, 20 fetches, 20 JSON.parse + res.json)
  let baseDns = 0;
  let baseFetch = 0;
  let baseWallMs = 0;
  let baseElMs = 0;
  await withServer(
    (app) => {
      app.get('/api/proxy', async (_req, res) => {
        baseDns += 1;
        await new Promise((r) => setTimeout(r, simulatedDnsMs));
        baseFetch += 1;
        await new Promise((r) => setTimeout(r, simulatedFetchMs));
        const parsed = JSON.parse(payload);
        res.setHeader('x-capewise-cache', 'MISS');
        res.json(parsed);
      });
    },
    async (baseUrl) => {
      const elStart = performance.eventLoopUtilization();
      const t0 = performance.now();
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          const r = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(targetUrl)}`);
          await r.text();
        })
      );
      baseWallMs = performance.now() - t0;
      baseElMs = performance.eventLoopUtilization(elStart).active;
    }
  );

  // Optimized: single-flight coalesced (1 DNS lookup, 1 fetch, 1 JSON.parse + raw Buffer res.send)
  let optDns = 0;
  let optFetch = 0;
  let optLimiter = 0;
  let optWallMs = 0;
  let optElMs = 0;
  const handlers = createProxyHandlers({
    allowedDomains: ALLOWED_DOMAINS,
    lookup: async () => {
      optDns += 1;
      await new Promise((r) => setTimeout(r, simulatedDnsMs));
      return { address: '93.184.216.34', family: 4 };
    },
    fetchImpl: async () => {
      optFetch += 1;
      await new Promise((r) => setTimeout(r, simulatedFetchMs));
      return new Response(payload, {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    },
  });

  await withServer(
    (app) => {
      app.all(
        '/api/proxy',
        handlers.preLimiterMiddleware,
        (_req, _res, next) => {
          optLimiter += 1;
          next();
        },
        handlers.proxyHandler
      );
    },
    async (baseUrl) => {
      const elStart = performance.eventLoopUtilization();
      const t0 = performance.now();
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          const r = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(targetUrl)}`);
          await r.text();
        })
      );
      optWallMs = performance.now() - t0;
      optElMs = performance.eventLoopUtilization(elStart).active;
    }
  );

  console.log('\n=== Benchmark 2: 20 Concurrent GET Cache Misses (1 MB JSON) ===');
  console.log(
    `Baseline:   wall ${baseWallMs.toFixed(2)} ms | event-loop ${baseElMs.toFixed(2)} ms | DNS=${baseDns} | fetch=${baseFetch}`
  );
  console.log(
    `Optimized:  wall ${optWallMs.toFixed(2)} ms | event-loop ${optElMs.toFixed(2)} ms | DNS=${optDns} | fetch=${optFetch} | limiter=${optLimiter}`
  );
  console.log(
    `Reduction:  wall ${(((baseWallMs - optWallMs) / baseWallMs) * 100).toFixed(1)}% | event-loop ${(((baseElMs - optElMs) / baseElMs) * 100).toFixed(1)}%`
  );
}

function benchmarkByteBoundedLru(): void {
  const capBytes = 16 * 1024 * 1024; // 16 MiB
  const cache = new ProxyLruCache({
    maxEntries: 300,
    maxTotalBytes: capBytes,
    maxEntryBytes: 5 * 1024 * 1024,
  });
  const chunk = Buffer.alloc(1024 * 1024, 0x61); // 1 MiB
  cache.set('hot-key', { contentType: 'application/json', body: chunk });

  for (let i = 0; i < 40; i++) {
    cache.get('hot-key'); // refresh recency
    cache.set(`cold-${i}`, { contentType: 'application/json', body: chunk });
  }

  console.log('\n=== Benchmark 3: Byte-Bounded LRU Cap Verification ===');
  console.log(
    `Cap: ${(capBytes / (1024 * 1024)).toFixed(0)} MiB | Final bytes: ${(cache.bytes / (1024 * 1024)).toFixed(2)} MiB | Entries: ${cache.size} | hot-key retained: ${Boolean(cache.get('hot-key'))}`
  );
}

async function main(): Promise<void> {
  const fiveMbJson = buildLargeGeoJson(5 * 1024 * 1024);
  const oneMbJson = buildLargeGeoJson(1 * 1024 * 1024);

  await benchmark5MbJsonMiss(fiveMbJson);
  await benchmark20ConcurrentMisses(oneMbJson);
  benchmarkByteBoundedLru();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
