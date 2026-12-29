/**
 * ============================================================
 * FILE: src/server/ogc/ssrfGuard.test.ts
 * PURPOSE:
 *   Security unit tests for src/server/ogc/ssrfGuard.ts verifying
 *   blocking of private IPv4/IPv6 ranges, DNS rebinding, non-HTTP
 *   schemes, embedded credentials, redirects to private hosts, and
 *   response byte caps.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  isBlockedIpAddress,
  validateOgcTargetUrl,
  resolveAndValidateOgcHost,
  safeFetchWithSsrfGuard,
  pinnedHttpRequest,
} from './ssrfGuard.ts';

describe('ssrfGuard — IP classification', () => {
  it('blocks loopback, private, link-local, CGNAT, and reserved IPv4 addresses', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '240.0.0.1',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIpAddress(ip), true, `Expected IPv4 ${ip} to be blocked`);
    }
  });

  it('allows public IPv4 addresses', () => {
    const allowed = ['8.8.8.8', '1.1.1.1', '196.25.1.1', '172.32.0.1', '100.128.0.1'];
    for (const ip of allowed) {
      assert.equal(isBlockedIpAddress(ip), false, `Expected public IPv4 ${ip} to be allowed`);
    }
  });

  it('blocks loopback, ULA, link-local, multicast, and IPv4-mapped private IPv6 addresses', () => {
    const blocked = [
      '::1',
      '::',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
      '::ffff:169.254.169.254',
      '::ffff:192.168.1.1',
      '2002:7f00:0001::1', // 6to4 embedding 127.0.0.1
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIpAddress(ip), true, `Expected IPv6 ${ip} to be blocked`);
    }
  });

  it('allows public IPv6 addresses', () => {
    assert.equal(isBlockedIpAddress('2606:4700:4700::1111'), false);
    assert.equal(isBlockedIpAddress('2001:4860:4860::8888'), false);
  });
});

describe('ssrfGuard — URL validation & DNS rebinding', () => {
  it('rejects non-HTTP schemes, credentials, and private hostnames', () => {
    assert.equal(validateOgcTargetUrl('file:///etc/passwd').ok, false);
    assert.equal(validateOgcTargetUrl('ftp://gis.example.org/wms').ok, false);
    assert.equal(validateOgcTargetUrl('javascript:alert(1)').ok, false);
    assert.equal(validateOgcTargetUrl('https://user:secret@gis.example.org/wms').ok, false);
    assert.equal(validateOgcTargetUrl('http://localhost:8080/wms').ok, false);
    assert.equal(validateOgcTargetUrl('http://service.internal/wms').ok, false);
    assert.equal(validateOgcTargetUrl('http://169.254.169.254/latest/meta-data/').ok, false);
    assert.equal(validateOgcTargetUrl('http://[::1]:3000/wms').ok, false);
  });

  it('rejects DNS rebinding when any resolved record is private', async () => {
    const lookupAll = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.42', family: 4 },
    ];
    const result = await resolveAndValidateOgcHost('rebind.example.org', lookupAll);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 403);
      assert.equal(result.code, 'PRIVATE_IP_BLOCKED');
    }
  });

  it('blocks redirects to private or metadata hosts', async () => {
    const lookupAll = async () => [{ address: '93.184.216.34', family: 4 }];
    const fetchImpl = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      });

    const result = await safeFetchWithSsrfGuard('https://public-gis.example.org/wms', {
      lookupAll,
      fetchImpl,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 403);
    }
  });

  it('enforces response byte cap with HTTP 413', async () => {
    const lookupAll = async () => [{ address: '93.184.216.34', family: 4 }];
    const oversized = Buffer.alloc(2048, 0x41);
    const fetchImpl = async () =>
      new Response(oversized, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });

    const result = await safeFetchWithSsrfGuard('https://public-gis.example.org/tile.png', {
      lookupAll,
      fetchImpl,
      maxBytes: 1024,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 413);
      assert.equal(result.code, 'RESPONSE_TOO_LARGE');
    }
  });

  it('canonicalizes validated public IPv4 and IPv6 addresses from DNS resolution', async () => {
    const lookupAll = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    const result = await resolveAndValidateOgcHost('public-gis.example.org', lookupAll);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.addresses, [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:4700:4700:0:0:0:0:1111', family: 6 },
      ]);
    }
  });

  it('pinnedHttpRequest connects to the pinned IP with original Host header and enforces maxBytes', async () => {
    let seenHostHeader = '';
    const server = http.createServer((req, res) => {
      seenHostHeader = req.headers.host || '';
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: 'https://other.example.org/next' });
        res.end();
        return;
      }
      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.alloc(2048, 0x42));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const { port } = server.address() as AddressInfo;
      const pinned = { address: '127.0.0.1', family: 4 };

      const okRes = await pinnedHttpRequest(
        new URL(`http://public-gis.example.org:${port}/ok`),
        pinned,
        { method: 'GET', headers: {}, maxBytes: 1024, signal: new AbortController().signal },
      );
      assert.equal(okRes.ok, true);
      if (okRes.ok) {
        assert.equal(okRes.status, 200);
        assert.equal(seenHostHeader, `public-gis.example.org:${port}`);
        assert.equal(okRes.body.toString('utf8'), '{"ok":true}');
      }

      const redirRes = await pinnedHttpRequest(
        new URL(`http://public-gis.example.org:${port}/redirect`),
        pinned,
        { method: 'GET', headers: {}, maxBytes: 1024, signal: new AbortController().signal },
      );
      assert.equal(redirRes.ok, true);
      if (redirRes.ok) {
        assert.equal(redirRes.status, 302);
        assert.equal(redirRes.headers.location, 'https://other.example.org/next');
      }

      const largeRes = await pinnedHttpRequest(
        new URL(`http://public-gis.example.org:${port}/large`),
        pinned,
        { method: 'GET', headers: {}, maxBytes: 512, signal: new AbortController().signal },
      );
      assert.equal(largeRes.ok, false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
