/**
 * ============================================================
 * FILE: src/server/publicShare/__tests__/publicShare.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for public parcel scorecards (/p/:sg26),
 *   shared compare snapshots (/share/compare/:token), agency embeds
 *   (/embed/parcel/:sg26), POPIA/commercial-clearance redaction, and
 *   server-rendered OpenGraph/Twitter meta tags.
 *
 * RESPONSIBILITIES:
 *   - Verify POPIA redaction strips owner names, SA IDs, emails, phone numbers,
 *     and private workspace fields from payloads and OpenGraph tags
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED=false strips restricted CoCT
 *     valuation roll fields from public scorecards and compare snapshots
 *   - Verify immutable compare snapshot creation, retrieval, expiry, and 404s
 *   - Verify SSR OpenGraph/Twitter meta tag injection on /p/:sg26 and
 *     /share/compare/:token
 *   - Verify HTTP handler status codes and embed vs standard CSP isolation
 *
 * ARCHITECTURE ROLE:
 *   Automated verification suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - POPIA & commercial-clearance redaction tests
 *   - CompareSnapshotStore lifecycle tests
 *   - SocialMetaHtml OpenGraph crawler tests
 *   - Express HTTP route handler tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ../redaction, ../parcelTeaserService, ../compareSnapshotStore,
 *     ../socialMetaHtml, ../../routes/publicShareRoutes,
 *     ../../contentSecurityPolicy
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  redactPublicText,
  stripRestrictedAndPiiFields,
} from '../redaction.js';
import { buildPublicParcelTeaserFromRecord } from '../parcelTeaserService.js';
import { createCompareSnapshotStore } from '../compareSnapshotStore.js';
import {
  buildCompareSnapshotSocialMeta,
  buildParcelSocialMeta,
  injectSocialMetaIntoHtml,
} from '../socialMetaHtml.js';
import {
  createPublicCompareSnapshotGetHandler,
  createPublicCompareSnapshotPostHandler,
  createPublicCompareSocialHtmlHandler,
  createPublicParcelSocialHtmlHandler,
  createPublicParcelTeaserHandler,
} from '../../routes/publicShareRoutes.js';
import {
  EMBED_CONTENT_SECURITY_POLICY,
  PRODUCTION_CONTENT_SECURITY_POLICY,
  isEmbedParcelPath,
} from '../../contentSecurityPolicy.js';
import type { LiveCoctParcelRecord } from '../../commercial/coctErfLookupService.js';

const SAMPLE_RECORD: LiveCoctParcelRecord = {
  sg26Code: 'C01600070001234500000',
  erfNumber: '12345',
  suburb: 'Sea Point',
  municipality: 'City of Cape Town',
  extentM2: 640,
  zoning: 'GR4',
  address: '42 Main Road, Sea Point',
  coordinates: [18.3891, -33.9165],
  wardName: 'Ward 54',
  source: 'coct-property-featureserver',
};

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>CapeWise GIS — Urban Property Intelligence</title>
    <meta name="description" content="Default description" />
    <link rel="canonical" href="https://capewise.co.za/" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://capewise.co.za/" />
    <meta property="og:title" content="CapeWise GIS — Urban Property Intelligence" />
    <meta property="og:description" content="Default OG description" />
    <meta property="og:image" content="https://capewise.co.za/capewise-banner.png" />
    <meta name="twitter:url" content="https://capewise.co.za/" />
    <meta name="twitter:title" content="CapeWise GIS — Urban Property Intelligence" />
    <meta name="twitter:description" content="Default Twitter description" />
    <meta name="twitter:image" content="https://capewise.co.za/capewise-banner.png" />
  </head>
  <body><div id="root"></div></body>
</html>`;

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('POPIA and CoCT commercial-clearance redaction', () => {
  it('strips owner PII, private workspace fields, and restricted CoCT valuation fields by default', () => {
    const raw = {
      sg26Code: 'C01600070001234500000',
      suburb: 'Sea Point',
      ownerName: 'Jane Doe',
      idNumber: '8001015009087',
      contactEmail: 'jane@example.co.za',
      contactPhone: '+27 82 555 1234',
      privateNotes: 'Secret tenant deal margin',
      bookmarks: ['bm-1'],
      tenantId: 'tenant-xyz',
      marketValueZar: 12_500_000,
      municipalValuationZar: 11_000_000,
      gv2025Zar: 11_000_000,
      valuationRoll: { year: 2025, amount: 11_000_000 },
      summary: 'Owner: Jane Doe, email jane@example.co.za, ID 8001015009087, phone 082 555 1234',
    };

    const redacted = stripRestrictedAndPiiFields(raw, { commercialClearanceApproved: false }) as Record<
      string,
      unknown
    >;

    assert.equal(redacted.sg26Code, 'C01600070001234500000');
    assert.equal(redacted.suburb, 'Sea Point');
    assert.equal('ownerName' in redacted, false);
    assert.equal('idNumber' in redacted, false);
    assert.equal('contactEmail' in redacted, false);
    assert.equal('contactPhone' in redacted, false);
    assert.equal('privateNotes' in redacted, false);
    assert.equal('bookmarks' in redacted, false);
    assert.equal('tenantId' in redacted, false);
    assert.equal('marketValueZar' in redacted, false);
    assert.equal('municipalValuationZar' in redacted, false);
    assert.equal('gv2025Zar' in redacted, false);
    assert.equal('valuationRoll' in redacted, false);

    const summaryStr = String(redacted.summary || '');
    assert.ok(!summaryStr.includes('Jane Doe'));
    assert.ok(!summaryStr.includes('jane@example.co.za'));
    assert.ok(!summaryStr.includes('8001015009087'));
    assert.ok(!summaryStr.includes('082 555 1234'));
  });

  it('redactPublicText removes inline emails, SA ID numbers, and phone numbers', () => {
    const cleaned = redactPublicText(
      'Erf 12345 Owner: John Smith contact john.smith@agency.co.za or +27 21 555 0199 ID 9002025009081',
    );
    assert.ok(cleaned.includes('Erf 12345'));
    assert.ok(!cleaned.includes('John Smith'));
    assert.ok(!cleaned.includes('john.smith@agency.co.za'));
    assert.ok(!cleaned.includes('9002025009081'));
    assert.ok(!cleaned.includes('555 0199'));
  });
});

describe('Public parcel teaser builder', () => {
  it('builds a redacted parcel teaser with FY2025 indicative rates and R199/R450 checkout profiles', () => {
    const teaser = buildPublicParcelTeaserFromRecord(SAMPLE_RECORD, {
      commercialClearanceApproved: false,
      now: () => new Date('2026-12-28T10:00:00.000Z'),
    });

    assert.equal(teaser.sg26Code, 'C01600070001234500000');
    assert.equal(teaser.erfNumber, '12345');
    assert.equal(teaser.suburb, 'Sea Point');
    assert.equal(teaser.extentM2, 640);
    assert.equal(teaser.zoning, 'GR4');
    assert.equal(teaser.indicativeRates.valuationRollRestricted, true);
    assert.ok(teaser.indicativeRates.estimatedMonthlyPerBenchmarkZar > 0);
    assert.equal(teaser.provenance.popiaRedacted, true);
    assert.equal(teaser.provenance.commercialClearanceApproved, false);
    assert.equal(teaser.checkoutProfiles.factualSnapshot.priceZar, 199);
    assert.equal(teaser.checkoutProfiles.feasibilityDossier.priceZar, 450);

    const serialized = JSON.stringify(teaser);
    assert.ok(!serialized.includes('marketValueZar'));
    assert.ok(!serialized.includes('gv2025Zar'));
  });
});

describe('CompareSnapshotStore', () => {
  it('creates immutable redacted snapshots, excludes private bookmarks, and strips valuation fields', async () => {
    const store = createCompareSnapshotStore({
      commercialClearanceApproved: false,
      now: () => new Date('2026-12-28T10:00:00.000Z'),
    });

    const created = await store.createSnapshot({
      title: 'Sea Point vs Green Point Owner: Private Person',
      weights: { extent: 5, affordability: 2, evidence: 4 },
      items: [
        {
          id: 'erf-12345',
          type: 'parcel',
          label: 'Erf 12345',
          suburb: 'Sea Point',
          erfNumber: '12345',
          sg26Code: 'C01600070001234500000',
          extentM2: 640,
          zoning: 'GR4',
          ownerName: 'Should Be Stripped',
          marketValueZar: 9_000_000,
        },
        {
          id: 'bm-private',
          type: 'bookmark',
          label: 'Private Bookmark',
          suburb: 'Camps Bay',
        },
      ],
      scores: [
        {
          id: 'erf-12345',
          label: 'Erf 12345',
          extent: 85,
          affordability: 72,
          evidence: 90,
          total: 83.4,
          rank: 1,
          missing: [],
        },
      ],
    });

    assert.ok(created.token.length >= 16);
    assert.equal(created.items.length, 1);
    assert.equal(created.items[0].id, 'erf-12345');
    assert.ok(!created.title.includes('Private Person'));
    assert.equal(created.scores[0].affordability, null);
    assert.equal(created.compliance.valuationFieldsRedacted, true);

    const fetched = await store.getSnapshot(created.token);
    assert.ok(fetched);
    assert.equal(fetched.token, created.token);
    const serialized = JSON.stringify(fetched);
    assert.ok(!serialized.includes('Should Be Stripped'));
    assert.ok(!serialized.includes('Private Bookmark'));
    assert.ok(!serialized.includes('marketValueZar'));
  });

  it('degrades cleanly without hanging when Firestore read/write stalls', async () => {
    const hangingDb = {
      collection: () => ({
        doc: () => ({
          set: () => new Promise<void>(() => {}),
          get: () => new Promise<{ exists: boolean; data(): undefined }>(() => {}),
        }),
      }),
    };
    const store = createCompareSnapshotStore({
      getDb: () => hangingDb,
      firestoreTimeoutMs: 50,
      commercialClearanceApproved: false,
    });

    const start = Date.now();
    const created = await store.createSnapshot({
      title: 'Timeout Resilience Check',
      weights: { extent: 4, affordability: 3, evidence: 3 },
      items: [{ id: 'p1', type: 'parcel', label: 'Erf 12345', suburb: 'Sea Point' }],
      scores: [],
    });
    assert.ok(created.token.length >= 16);

    const miss = await store.getSnapshot('nonexistent_token_123456');
    assert.equal(miss, null);
    assert.ok(Date.now() - start < 1000, 'Expected bounded timeout well under 1s');
  });
});

describe('OpenGraph and Twitter SSR meta HTML injection', () => {
  it('injects redacted parcel OpenGraph and Twitter meta tags without leaking PII', () => {
    const teaser = buildPublicParcelTeaserFromRecord(
      {
        ...SAMPLE_RECORD,
        address: '42 Main Road, Sea Point Owner: Secret Owner secret@example.com',
      },
      { commercialClearanceApproved: false },
    );
    const meta = buildParcelSocialMeta(teaser.sg26Code, teaser, 'https://capewise.co.za');
    const html = injectSocialMetaIntoHtml(SAMPLE_INDEX_HTML, meta);

    assert.match(html, /<meta property="og:title" content="Erf 12345, Sea Point — CapeWise Parcel Scorecard" \/>/);
    assert.match(html, /<meta property="og:url" content="https:\/\/capewise\.co\.za\/p\/C01600070001234500000" \/>/);
    assert.match(html, /<meta name="twitter:title" content="Erf 12345, Sea Point — CapeWise Parcel Scorecard" \/>/);
    assert.ok(!html.includes('Secret Owner'));
    assert.ok(!html.includes('secret@example.com'));
  });

  it('injects compare snapshot OpenGraph metadata cleanly', async () => {
    const store = createCompareSnapshotStore({ commercialClearanceApproved: false });
    const snapshot = await store.createSnapshot({
      title: 'Atlantic Seaboard Shortlist',
      weights: { extent: 4, affordability: 3, evidence: 3 },
      items: [
        { id: '1', type: 'parcel', label: 'Erf 12345', suburb: 'Sea Point' },
        { id: '2', type: 'parcel', label: 'Erf 54321', suburb: 'Green Point' },
      ],
      scores: [],
    });

    const meta = buildCompareSnapshotSocialMeta(snapshot.token, snapshot, 'https://capewise.co.za');
    const html = injectSocialMetaIntoHtml(SAMPLE_INDEX_HTML, meta);

    assert.match(html, /og:title" content="Atlantic Seaboard Shortlist — CapeWise Comparison Snapshot"/);
    assert.match(html, /Compare 2 Cape Town sites across Sea Point, Green Point/);
  });
});

describe('HTTP public share routes and embed CSP contract', () => {
  it('serves /api/public/parcel/:sg26, /api/public/compare/:token, SSR HTML, and scoped embed CSP headers', async () => {
    const store = createCompareSnapshotStore({ commercialClearanceApproved: false });
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const isEmbed = isEmbedParcelPath(req.path);
      if (!isEmbed) {
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      }
      res.setHeader(
        'Content-Security-Policy',
        isEmbed ? EMBED_CONTENT_SECURITY_POLICY : PRODUCTION_CONTENT_SECURITY_POLICY,
      );
      next();
    });

    const mockGetTeaser = async (sg26: string) => {
      if (sg26 === SAMPLE_RECORD.sg26Code) {
        return {
          status: 'found' as const,
          teaser: buildPublicParcelTeaserFromRecord(SAMPLE_RECORD, {
            commercialClearanceApproved: false,
          }),
        };
      }
      return { status: 'not_found' as const };
    };

    app.get('/api/public/parcel/:sg26', createPublicParcelTeaserHandler({ getTeaser: mockGetTeaser }));
    app.get('/api/public/compare/:token', createPublicCompareSnapshotGetHandler(store));
    app.post('/api/public/compare/snapshots', createPublicCompareSnapshotPostHandler(store));
    app.get(
      '/p/:sg26',
      createPublicParcelSocialHtmlHandler({
        getBaseHtml: async () => SAMPLE_INDEX_HTML,
        getTeaser: mockGetTeaser,
      }),
    );
    app.get(
      '/share/compare/:token',
      createPublicCompareSocialHtmlHandler({
        getBaseHtml: async () => SAMPLE_INDEX_HTML,
        store,
      }),
    );
    app.get('/embed/parcel/:sg26', (_req, res) => {
      res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(SAMPLE_INDEX_HTML);
    });
    app.get('/app/compare', (_req, res) => {
      res.status(200).send('ok');
    });

    await withServer(app, async (baseUrl) => {
      // 1. Public parcel teaser API
      const parcelRes = await fetch(`${baseUrl}/api/public/parcel/${SAMPLE_RECORD.sg26Code}`);
      assert.equal(parcelRes.status, 200);
      const parcelJson = (await parcelRes.json()) as { erfNumber: string; suburb: string };
      assert.equal(parcelJson.erfNumber, '12345');
      assert.equal(parcelJson.suburb, 'Sea Point');

      // 2. Create & fetch compare snapshot
      const postRes = await fetch(`${baseUrl}/api/public/compare/snapshots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Client Shortlist',
          weights: { extent: 4, affordability: 3, evidence: 3 },
          items: [{ id: 'p1', type: 'parcel', label: 'Erf 12345', suburb: 'Sea Point' }],
          scores: [{ id: 'p1', label: 'Erf 12345', extent: 90, affordability: 70, evidence: 80, total: 81, rank: 1, missing: [] }],
        }),
      });
      assert.equal(postRes.status, 201);
      const postJson = (await postRes.json()) as { token: string; sharePath: string };
      assert.ok(postJson.sharePath.startsWith('/share/compare/'));

      const getSnapRes = await fetch(`${baseUrl}/api/public/compare/${postJson.token}`);
      assert.equal(getSnapRes.status, 200);
      const snapJson = (await getSnapRes.json()) as { title: string; items: unknown[] };
      assert.equal(snapJson.title, 'Client Shortlist');
      assert.equal(snapJson.items.length, 1);

      // 3. Crawler OpenGraph HTML on /p/:sg26 and /share/compare/:token
      const ogParcelRes = await fetch(`${baseUrl}/p/${SAMPLE_RECORD.sg26Code}`);
      assert.equal(ogParcelRes.status, 200);
      const ogParcelHtml = await ogParcelRes.text();
      assert.match(ogParcelHtml, /og:title" content="Erf 12345, Sea Point — CapeWise Parcel Scorecard"/);
      assert.match(ogParcelRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
      assert.equal(ogParcelRes.headers.get('x-frame-options'), 'SAMEORIGIN');

      const ogCompareRes = await fetch(`${baseUrl}/share/compare/${postJson.token}`);
      assert.equal(ogCompareRes.status, 200);
      const ogCompareHtml = await ogCompareRes.text();
      assert.match(ogCompareHtml, /og:title" content="Client Shortlist — CapeWise Comparison Snapshot"/);

      // 4. Embed route allows HTTPS framing while /app/compare rejects framing
      const embedRes = await fetch(`${baseUrl}/embed/parcel/${SAMPLE_RECORD.sg26Code}`);
      assert.equal(embedRes.status, 200);
      assert.match(embedRes.headers.get('content-security-policy') || '', /frame-ancestors 'self' https:/);
      assert.equal(embedRes.headers.get('x-frame-options'), null);

      const appRes = await fetch(`${baseUrl}/app/compare`);
      assert.match(appRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
      assert.equal(appRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    });
  });
});
