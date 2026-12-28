/**
 * ============================================================
 * FILE: e2e-verification/helpers/criticalJourneyStubs.ts
 * PURPOSE:
 *   Shared deterministic Playwright network stubbing and typed fixture
 *   helpers for the CI critical-journey E2E suite. Intercepts `/api/*`
 *   requests via `page.route()` so commercial checkout, recovery,
 *   rates erf lookup, cryptographic seal verification, and `/join`
 *   invite previews run with zero live PayFast, Firebase, or ArcGIS calls.
 *
 * RESPONSIBILITIES:
 *   - Provide synthetic, non-production fixture builders for commercial
 *     lookup, checkout sessions, order status polling, sealed PDF
 *     downloads, report recovery, suburb benchmarks, seal verification,
 *     and organization invite previews
 *   - Provide `createMinimalPdfBuffer()` for deterministic WebCrypto
 *     SHA-256 hashing and PDF download assertions
 *   - Provide `attachErrorCollectors()` to assert zero uncaught page
 *     errors during E2E journeys
 *
 * ARCHITECTURE ROLE:
 *   Test-only helper imported by the five deterministic CI specs under
 *   `e2e-verification/`.
 *
 * KEY ELEMENTS:
 *   - stubCommercialLookup, stubCommercialCheckout, stubOrderStatusSequence
 *   - stubArtifactDownload, stubRecoveryRequest, stubSuburbsSearch
 *   - stubVerifySeal, stubVerifyArtifact, stubInvitePreview
 *   - createMinimalPdfBuffer, sha256Hex, attachErrorCollectors
 *
 * DEPENDENCIES:
 *   - @playwright/test (Page, Route)
 *   - node:crypto
 *
 * DATA FLOW:
 *   Input: Playwright Page + typed fixture options
 *   Output: Deterministic intercepted JSON / PDF responses
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for deterministic stubbed Playwright CI E2E suite.
 *
 * AI AGENT NOTES:
 *   - Never place real credentials, production tokens, or real user emails
 *     in fixtures; use RFC 2606 `.test` domains and synthetic IDs only.
 * ============================================================
 */
import crypto from 'node:crypto';
import type { Page, Route } from '@playwright/test';

export interface ErfLookupSuccessFixture {
  erfNumber: string;
  suburb: string;
  sg26Code: string;
  zoning: string;
  extentM2: number;
  address: string;
}

export interface CheckoutSessionFixture {
  sessionId: string;
  checkoutUrl: string;
  amountZar: number;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
}

export interface OrderStatusFixture {
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
  sealId?: string;
  shortCode?: string;
  entitlementToken?: string;
  downloadUrl?: string;
  erfNumber?: string;
  suburb?: string;
  error?: string;
}

export interface SuburbBenchmarkFixture {
  suburb: string;
  medianValueZar: number;
  propertyCount: number;
}

export interface SealVerificationFixture {
  status: 'verified' | 'tampered' | 'unregistered';
  sealId: string;
  shortCode?: string;
  erfNumber?: string;
  allotmentArea?: string;
  valuationZar?: number;
  monthlyRatesZar?: number;
  zoningCode?: string;
  generatedAt?: string;
  verifiedAt: string;
  attestationText: string;
  profileType: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  artifactVerified?: boolean;
  claims: {
    integrityClaim: string;
    issuerAuthenticityClaim: string;
    sourceTruthClaim: string;
    professionalApprovalClaim: string;
  };
  statutoryCurrency: {
    schemeCurrent: boolean;
    statutoryEffectiveDate: string;
    advisoryNotice?: string;
  };
}

export interface InvitePreviewFixture {
  valid: boolean;
  status: 'valid' | 'missing' | 'invalid' | 'expired' | 'revoked' | 'exhausted';
  code?: string;
  tenantName?: string;
  role?: string;
  emailHint?: string | null;
  expiresAt?: string;
  error?: string;
}

export const SYNTHETIC_BUYER_EMAIL = 'buyer.fixture@example.test';
export const SYNTHETIC_SEAL_ID =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';
export const SYNTHETIC_SHORT_CODE = 'CW-1A2B3C4D';
export const SYNTHETIC_ENTITLEMENT_TOKEN = 'tok-fixture-entitlement-24h';

export function createMinimalPdfBuffer(label = 'CapeWise Synthetic Dossier Fixture'): Buffer {
  const safeLabel = label.replace(/[()\\]/g, '');
  const content = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${safeLabel.length + 20} >> stream\nBT (${safeLabel}) Tj ET\nendstream endobj`,
    'xref',
    '0 5',
    '0000000000 65535 f ',
    'trailer << /Size 5 /Root 1 0 R >>',
    'startxref',
    '0',
    '%%EOF',
  ].join('\n');
  return Buffer.from(content, 'utf8');
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function buildVerifiedSealFixture(
  overrides: Partial<SealVerificationFixture> = {},
): SealVerificationFixture {
  return {
    status: 'verified',
    sealId: SYNTHETIC_SEAL_ID,
    shortCode: SYNTHETIC_SHORT_CODE,
    erfNumber: '1029',
    allotmentArea: 'Claremont',
    valuationZar: 3620000,
    monthlyRatesZar: 1753,
    zoningCode: 'SR1',
    generatedAt: '2026-06-15T10:00:00.000Z',
    verifiedAt: '2026-06-15T10:05:00.000Z',
    attestationText: 'Seal registered in CapeWise cryptographic trust ledger.',
    profileType: 'TIER_2_FEASIBILITY',
    artifactVerified: false,
    claims: {
      integrityClaim: 'SHA-256 seal digest matches the registered dossier metadata.',
      issuerAuthenticityClaim: 'Issued by CapeWise spatial intelligence service.',
      sourceTruthClaim: 'Derived from City of Cape Town open cadastre and GV2025 roll.',
      professionalApprovalClaim:
        'Advisory pre-feasibility screening only; confirm with a registered town planner.',
    },
    statutoryCurrency: {
      schemeCurrent: true,
      statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

export async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body),
  });
}

export async function stubCommercialLookup(
  page: Page,
  handler: (url: URL) => { status: number; body: unknown },
): Promise<void> {
  await page.route('**/api/commercial/lookup/erf**', async (route) => {
    const url = new URL(route.request().url());
    const result = handler(url);
    await fulfillJson(route, result.status, result.body);
  });
}

export async function stubCommercialCheckout(
  page: Page,
  handler: (payload: Record<string, unknown>) => { status: number; body: CheckoutSessionFixture | Record<string, unknown> },
): Promise<Array<Record<string, unknown>>> {
  const captured: Array<Record<string, unknown>> = [];
  await page.route('**/api/commercial/checkout/snapshot', async (route) => {
    const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    captured.push(payload);
    const result = handler(payload);
    await fulfillJson(route, result.status, result.body);
  });
  return captured;
}

export async function stubOrderStatusSequence(
  page: Page,
  responses: Array<{ status: number; body: OrderStatusFixture | Record<string, unknown> }>,
): Promise<{ getCallCount: () => number }> {
  let index = 0;
  await page.route('**/api/commercial/orders/*/status', async (route) => {
    const current = responses[Math.min(index, responses.length - 1)];
    index += 1;
    await fulfillJson(route, current.status, current.body);
  });
  return { getCallCount: () => index };
}

export async function stubArtifactDownload(
  page: Page,
  handler: (url: URL) => { status: number; pdfBuffer?: Buffer; jsonBody?: unknown },
): Promise<void> {
  await page.route('**/api/commercial/artifacts/*/download**', async (route) => {
    const url = new URL(route.request().url());
    const result = handler(url);
    if (result.pdfBuffer) {
      await route.fulfill({
        status: result.status,
        contentType: 'application/pdf',
        headers: {
          'Content-Disposition': 'attachment; filename="capewise-dossier-fixture.pdf"',
        },
        body: result.pdfBuffer,
      });
      return;
    }
    await fulfillJson(route, result.status, result.jsonBody ?? {});
  });
}

export async function stubRecoveryRequest(
  page: Page,
  handler: (payload: Record<string, unknown>) => { status: number; body: Record<string, unknown> },
): Promise<Array<Record<string, unknown>>> {
  const captured: Array<Record<string, unknown>> = [];
  await page.route('**/api/commercial/recovery/request', async (route) => {
    const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    captured.push(payload);
    const result = handler(payload);
    await fulfillJson(route, result.status, result.body);
  });
  return captured;
}

export async function stubSuburbsSearch(
  page: Page,
  suburbs: SuburbBenchmarkFixture[],
): Promise<void> {
  await page.route('**/api/suburbs**', async (route) => {
    await fulfillJson(route, 200, { suburbs, total: suburbs.length });
  });
}

export async function stubVerifySeal(
  page: Page,
  handler: (sealId: string, url: URL) => { status: number; body: unknown },
): Promise<void> {
  await page.route('**/api/reports/verify/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname.endsWith('/artifact')) {
      await route.fallback();
      return;
    }
    const parts = reqUrl.pathname.split('/');
    const sealId = decodeURIComponent(parts[parts.length - 1] ?? '');
    const result = handler(sealId, reqUrl);
    await fulfillJson(route, result.status, result.body);
  });
}

export async function stubVerifyArtifact(
  page: Page,
  handler: (sealId: string, payload: { artifactSha256?: string }) => { status: number; body: unknown },
): Promise<Array<{ sealId: string; artifactSha256?: string }>> {
  const captured: Array<{ sealId: string; artifactSha256?: string }> = [];
  await page.route('**/api/reports/verify/*/artifact', async (route) => {
    const reqUrl = new URL(route.request().url());
    const parts = reqUrl.pathname.split('/');
    const sealId = decodeURIComponent(parts[parts.length - 2] ?? '');
    const payload = (route.request().postDataJSON() ?? {}) as { artifactSha256?: string };
    captured.push({ sealId, artifactSha256: payload.artifactSha256 });
    const result = handler(sealId, payload);
    await fulfillJson(route, result.status, result.body);
  });
  return captured;
}

export async function stubInvitePreview(
  page: Page,
  handler: (code: string) => { status: number; body: InvitePreviewFixture | Record<string, unknown> },
): Promise<void> {
  await page.route('**/api/invite/preview**', async (route) => {
    const reqUrl = new URL(route.request().url());
    const code = reqUrl.searchParams.get('code') ?? '';
    const result = handler(code);
    await fulfillJson(route, result.status, result.body);
  });
}

export function attachErrorCollectors(page: Page): { pageErrors: string[] } {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    const msg = err.message || String(err);
    if (msg.includes('Firestore') && msg.includes('offline')) return;
    pageErrors.push(msg);
  });
  return { pageErrors };
}
