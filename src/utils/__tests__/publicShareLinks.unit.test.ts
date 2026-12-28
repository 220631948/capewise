/**
 * ============================================================
 * FILE: src/utils/__tests__/publicShareLinks.unit.test.ts
 * PURPOSE:
 *   Unit tests for public scorecard URLs, shared compare snapshot URLs,
 *   and estate agency iframe/script embed snippet builders.
 *
 * RESPONSIBILITIES:
 *   - Verify SG26 and token sanitization strips unsafe characters
 *   - Verify canonical /p/:sg26, /share/compare/:token, and /embed/parcel/:sg26 URLs
 *   - Verify iframe and script embed snippets include safe attributes and target URLs
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - buildPublicParcelScorecardUrl tests
 *   - buildPublicCompareSnapshotUrl tests
 *   - buildEmbedIframeSnippet & buildEmbedScriptSnippet tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../publicShareLinks
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmbedIframeSnippet,
  buildEmbedParcelBadgeUrl,
  buildEmbedScriptSnippet,
  buildPublicCompareSnapshotUrl,
  buildPublicParcelScorecardUrl,
  sanitizePublicParcelId,
} from '../publicShareLinks.js';

describe('publicShareLinks utilities', () => {
  it('sanitizes SG26 identifiers and builds canonical public URLs', () => {
    assert.equal(sanitizePublicParcelId(' C0160007/00012345<script> '), 'C016000700012345script');
    assert.equal(
      buildPublicParcelScorecardUrl('https://capewise.co.za/', 'C01600070001234500000'),
      'https://capewise.co.za/p/C01600070001234500000',
    );
    assert.equal(
      buildPublicCompareSnapshotUrl('https://capewise.co.za', 'snap-abc123XYZ789'),
      'https://capewise.co.za/share/compare/snap-abc123XYZ789',
    );
    assert.equal(
      buildEmbedParcelBadgeUrl('https://capewise.co.za', 'C01600070001234500000'),
      'https://capewise.co.za/embed/parcel/C01600070001234500000',
    );
  });

  it('rejects non-http(s) origins and falls back to relative paths', () => {
    assert.equal(
      buildPublicParcelScorecardUrl('javascript:alert(1)', 'C01600070001234500000'),
      '/p/C01600070001234500000',
    );
  });

  it('generates safe iframe and script embed snippets', () => {
    const iframe = buildEmbedIframeSnippet('https://capewise.co.za', 'C01600070001234500000', {
      title: 'Erf 12345 "Sea Point"',
    });
    assert.match(iframe, /^<iframe /);
    assert.match(iframe, /src="https:\/\/capewise\.co\.za\/embed\/parcel\/C01600070001234500000"/);
    assert.match(iframe, /title="Erf 12345 &quot;Sea Point&quot;"/);
    assert.match(iframe, /loading="lazy"/);

    const script = buildEmbedScriptSnippet('https://capewise.co.za', 'C01600070001234500000');
    assert.match(script, /data-capewise-parcel="C01600070001234500000"/);
    assert.match(script, /data-capewise-src="https:\/\/capewise\.co\.za\/embed\/parcel\/C01600070001234500000"/);
    assert.ok(script.includes('<script>'));
    assert.ok(script.includes('</script>'));

    const hardenedScript = buildEmbedScriptSnippet(
      'https://capewise.co.za/</script><img src=x>',
      'C0160007</script><script>alert(1)',
    );
    assert.equal(hardenedScript.split('</script>').length, 2);
  });
});
