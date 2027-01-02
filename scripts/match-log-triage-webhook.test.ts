/**
 * ============================================================
 * FILE: scripts/match-log-triage-webhook.test.ts
 * PURPOSE:
 *   Unit tests for `functions/src/matchLogTriageAndWebhook.ts`:
 *   - Async Gemini alert triage parsing, risk classification, and PII scrubbing
 *   - Fallback triage behavior on Gemini errors or timeouts (preserving changeSummary)
 *   - SSRF protection for webhook URLs (HTTPS-only, private/link-local IPv4/IPv6,
 *     localhost/internal hosts, DNS-resolved private IPs, and redirect rejection)
 *   - Slack and generic JSON webhook payload formatting and risk-threshold gating
 *   - Fail-closed owner verification and idempotent re-delivery handling
 *
 * RESPONSIBILITIES:
 *   - Verify every acceptance criterion and security guardrail of
 *     `onMatchLogCreated` / `processMatchLogCreated` without network calls
 *
 * ARCHITECTURE ROLE:
 *   Offline automated test suite executed by `tsx --test` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Tests for `validateWebhookUrl`, `isPrivateOrReservedIp`, `meetsRiskThreshold`,
 *     `parseGeminiTriageResponse`, `buildWebhookPayload`, `scrubTriageText`,
 *     and `processMatchLogCreated`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../functions/src/matchLogTriageAndWebhook.js
 *
 * DATA FLOW:
 *   Input: Mock match_logs docs, watchlist docs, Gemini responses, DNS/fetch stubs
 *   Output: Assertions on Firestore update payloads and outbound webhook POST calls
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial unit test suite for async AI alert triage and webhooks.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWebhookPayload,
  isPrivateOrReservedIp,
  meetsRiskThreshold,
  parseGeminiTriageResponse,
  processMatchLogCreated,
  scrubTriageText,
  validateWebhookUrl,
  type MatchLogTriageDeps,
} from '../functions/src/matchLogTriageAndWebhook.js';

function createBaseDeps(overrides: Partial<MatchLogTriageDeps> = {}) {
  const updates: Array<{ logId: string; update: Record<string, unknown> }> = [];
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

  const deps: MatchLogTriageDeps = {
    generateTriageContent: async () =>
      JSON.stringify({
        riskTier: 'HIGH',
        impactSummary: 'Zoning changed from SR1 to GR4, significantly expanding permissible bulk.',
        suggestedPrompt: 'Analyze GR4 rezoning impact and bulk rights for ERF 4821 in Sea Point.',
      }),
    getWatchlistDoc: async () => ({
      exists: true,
      data: () => ({
        ownerUid: 'owner-1',
        name: 'Sea Point Rezoning Watch',
        alertsEnabled: true,
        webhookConfig: {
          enabled: true,
          url: 'https://hooks.slack.com/services/T000/B000/XXXX',
          format: 'slack',
          minRiskTier: 'MEDIUM',
        },
      }),
    }),
    updateMatchLog: async (logId, update) => {
      updates.push({ logId, update });
    },
    resolveHostAddresses: async () => [{ address: '54.192.10.25', family: 4 }],
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return new Response('ok', { status: 200 });
    }) as typeof fetch,
    nowIso: () => '2027-01-01T12:00:00.000Z',
    geminiTimeoutMs: 500,
    webhookTimeoutMs: 500,
    ...overrides,
  };

  return { deps, updates, fetchCalls };
}

describe('matchLogTriageAndWebhook helpers', () => {
  it('validates HTTPS public webhook URLs and blocks SSRF targets', () => {
    assert.equal(validateWebhookUrl('https://hooks.slack.com/services/T1/B2/C3').valid, true);
    assert.equal(validateWebhookUrl('https://alerts.example.org/webhook').valid, true);

    const blockedUrls = [
      'http://hooks.slack.com/services/T1/B2/C3',
      'https://localhost/webhook',
      'https://sub.localhost/webhook',
      'https://printer.local/webhook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://172.16.10.2/hook',
      'https://192.168.1.50/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/hook',
      'https://[::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fe80::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://user:pass@alerts.example.org/hook',
      'https://intranet/hook',
      'not-a-url',
      '',
    ];

    for (const badUrl of blockedUrls) {
      const check = validateWebhookUrl(badUrl);
      assert.equal(check.valid, false, `Expected URL to be blocked: ${badUrl}`);
    }

    assert.equal(isPrivateOrReservedIp('54.192.10.25'), false);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
  });

  it('evaluates risk tier thresholds accurately', () => {
    assert.equal(meetsRiskThreshold('HIGH', 'HIGH'), true);
    assert.equal(meetsRiskThreshold('HIGH', 'MEDIUM'), true);
    assert.equal(meetsRiskThreshold('MEDIUM', 'HIGH'), false);
    assert.equal(meetsRiskThreshold('LOW', 'MEDIUM'), false);
    assert.equal(meetsRiskThreshold('INFO', 'INFO'), true);
  });

  it('parses fenced Gemini JSON responses and rejects invalid schemas', () => {
    const fenced = '```json\n{"riskTier":"medium","impactSummary":"Plan approved.","suggestedPrompt":"Check ERF 12"}\n```';
    const parsed = parseGeminiTriageResponse(fenced);
    assert.ok(parsed);
    assert.equal(parsed.riskTier, 'MEDIUM');
    assert.equal(parsed.triageStatus, 'completed');
    assert.equal(parseGeminiTriageResponse('{"riskTier":"CRITICAL"}'), null);
    assert.equal(parseGeminiTriageResponse('not json'), null);
  });

  it('scrubs potential PII before sending alert text to Gemini', () => {
    const scrubbed = scrubTriageText('Owner john.doe@example.com phone +27 82 555 1234 ID 9001015009087');
    assert.equal(scrubbed.includes('john.doe@example.com'), false);
    assert.equal(scrubbed.includes('9001015009087'), false);
    assert.match(scrubbed, /\[REDACTED_EMAIL\]/);
    assert.match(scrubbed, /\[REDACTED_ID\]/);
  });

  it('formats Slack and generic JSON webhook payloads', () => {
    const ctx = {
      matchLogId: 'log-1',
      watchlistId: 'wl-1',
      watchlistName: 'Camps Bay Watch',
      erfNumber: '4821',
      allotmentArea: 'CAMPS BAY',
      sourceRegister: 'coct_property_zoning',
      changeSummary: 'zoning: SR1 -> GR4',
      matchedAt: '2027-01-01T11:59:00.000Z',
      triage: {
        riskTier: 'HIGH' as const,
        aiImpactSummary: 'Upzoning detected.',
        suggestedPrompt: 'Analyze ERF 4821 rezoning.',
        triageStatus: 'completed' as const,
      },
    };

    const slackPayload = buildWebhookPayload('slack', ctx);
    assert.equal(typeof slackPayload.text, 'string');
    assert.ok(Array.isArray(slackPayload.blocks));

    const jsonPayload = buildWebhookPayload('json', ctx);
    assert.equal(jsonPayload.event, 'capewise.watchlist.alert');
    assert.equal(jsonPayload.riskTier, 'HIGH');
    assert.equal(jsonPayload.erfNumber, '4821');
  });
});

describe('processMatchLogCreated', () => {
  const sampleMatchLog = {
    watchlistId: 'wl-1',
    ownerUid: 'owner-1',
    erfNumber: '4821',
    allotmentArea: 'SEA POINT',
    sourceRegister: 'coct_property_zoning',
    changeSummary: 'zoning: SR1 -> GR4',
    matchedAt: '2027-01-01T11:59:00.000Z',
    read: false,
  };

  it('triages with Gemini, dispatches one Slack webhook POST, and preserves changeSummary', async () => {
    const { deps, updates, fetchCalls } = createBaseDeps();
    const result = await processMatchLogCreated('log-1', sampleMatchLog, deps);

    assert.ok(result);
    assert.equal(result.riskTier, 'HIGH');
    assert.equal(result.triageStatus, 'completed');
    assert.equal(result.webhookDeliveryStatus, 'sent');
    assert.equal(result.webhookHttpStatus, 200);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].init?.method, 'POST');
    assert.equal(fetchCalls[0].init?.redirect, 'manual');

    assert.equal(updates.length, 1);
    assert.equal(updates[0].logId, 'log-1');
    // Must never overwrite changeSummary
    assert.equal('changeSummary' in updates[0].update, false);
  });

  it('records fallback triage on Gemini error or timeout without blocking alert persistence', async () => {
    const { deps, updates, fetchCalls } = createBaseDeps({
      generateTriageContent: async () => {
        throw new Error('Gemini 503 unavailable');
      },
      getWatchlistDoc: async () => ({
        exists: true,
        data: () => ({
          ownerUid: 'owner-1',
          name: 'Sea Point Watch',
          alertsEnabled: true,
        }),
      }),
    });

    const result = await processMatchLogCreated('log-2', sampleMatchLog, deps);
    assert.ok(result);
    assert.equal(result.triageStatus, 'fallback');
    assert.equal(result.riskTier, 'MEDIUM');
    assert.match(result.triageError || '', /503/);
    assert.equal(fetchCalls.length, 0);
    assert.equal(updates.length, 1);
    assert.equal('changeSummary' in updates[0].update, false);
  });

  it('skips webhook delivery when alert risk tier is below configured minRiskTier', async () => {
    const { deps, fetchCalls } = createBaseDeps({
      generateTriageContent: async () =>
        JSON.stringify({
          riskTier: 'LOW',
          impactSummary: 'Minor street name formatting update.',
          suggestedPrompt: 'Review ERF 4821 address record.',
        }),
      getWatchlistDoc: async () => ({
        exists: true,
        data: () => ({
          ownerUid: 'owner-1',
          name: 'High Risk Only Watch',
          alertsEnabled: true,
          webhookConfig: {
            enabled: true,
            url: 'https://api.example.com/alerts',
            format: 'json',
            minRiskTier: 'HIGH',
          },
        }),
      }),
    });

    const result = await processMatchLogCreated('log-3', sampleMatchLog, deps);
    assert.ok(result);
    assert.equal(result.riskTier, 'LOW');
    assert.equal(result.webhookDeliveryStatus, 'skipped');
    assert.equal(fetchCalls.length, 0);
  });

  it('blocks webhook delivery when DNS resolves to a private or link-local IP (SSRF)', async () => {
    const { deps, fetchCalls } = createBaseDeps({
      resolveHostAddresses: async () => [{ address: '169.254.169.254', family: 4 }],
    });

    const result = await processMatchLogCreated('log-4', sampleMatchLog, deps);
    assert.ok(result);
    assert.equal(result.webhookDeliveryStatus, 'failed');
    assert.match(result.webhookDeliveryError || '', /private or link-local/i);
    assert.equal(fetchCalls.length, 0);
  });

  it('rejects 3xx redirect responses from webhook endpoints', async () => {
    const { deps, fetchCalls } = createBaseDeps({
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init });
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
      }) as typeof fetch,
    });

    const result = await processMatchLogCreated('log-5', sampleMatchLog, deps);
    assert.ok(result);
    assert.equal(result.webhookDeliveryStatus, 'failed');
    assert.equal(result.webhookHttpStatus, 302);
    assert.match(result.webhookDeliveryError || '', /redirect/i);
  });

  it('fails closed and skips webhook when watchlist ownerUid does not match alert ownerUid', async () => {
    const { deps, fetchCalls } = createBaseDeps({
      getWatchlistDoc: async () => ({
        exists: true,
        data: () => ({
          ownerUid: 'other-owner',
          name: 'Someone Else Watchlist',
          alertsEnabled: true,
          webhookConfig: {
            enabled: true,
            url: 'https://hooks.slack.com/services/T1/B2/C3',
            format: 'slack',
            minRiskTier: 'INFO',
          },
        }),
      }),
    });

    const result = await processMatchLogCreated('log-6', sampleMatchLog, deps);
    assert.ok(result);
    assert.equal(fetchCalls.length, 0);
    assert.equal(result.webhookDeliveryStatus, undefined);
  });

  it('is idempotent when match_logs document already has triageStatus', async () => {
    const { deps, updates, fetchCalls } = createBaseDeps();
    const result = await processMatchLogCreated(
      'log-7',
      { ...sampleMatchLog, triageStatus: 'completed' },
      deps
    );
    assert.equal(result, null);
    assert.equal(updates.length, 0);
    assert.equal(fetchCalls.length, 0);
  });
});
