/**
 * ============================================================
 * FILE: src/server/http/brandingLogoFetch.ts
 * PURPOSE:
 *   Server-only SSRF-safe validation and fetch helpers for tenant white-label
 *   branding logos used by PUT /api/tenants/branding and server-side PDF
 *   generators (planning dossier, valuation appeal packet, solar dossier).
 *
 * RESPONSIBILITIES:
 *   - Reject literal loopback, link-local, unspecified, or private IPv4/IPv6
 *     hostnames and localhost/.localhost/.internal hostnames at save and fetch time
 *   - Resolve all DNS records via node:dns/promises lookup(..., { all: true })
 *     and fail closed if any address is private/reserved or DNS resolution fails
 *   - Disable HTTP redirect following (redirect: 'manual' + reject 3xx responses)
 *   - Keep Node-only imports (node:dns/promises, node:net) strictly out of
 *     browser-shared pdfBrandingAdapter.ts
 *
 * ARCHITECTURE ROLE:
 *   Server HTTP security helper under src/server/http/ reusing hardened
 *   isPrivateIpAddress from proxyCoordinator.ts.
 *
 * KEY ELEMENTS:
 *   - isDisallowedBrandingHostname
 *   - isSafeServerBrandingLogoUrl
 *   - createSafeServerLogoFetch
 *
 * DEPENDENCIES:
 *   - node:dns/promises (lookup)
 *   - node:net (isIP)
 *   - ./proxyCoordinator.ts (isPrivateIpAddress)
 *   - ../../services/branding/pdfBrandingAdapter.ts (isValidBrandingLogoUrl)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to enforce HTTPS, DNS private-IP blocking, and
 *     no-redirect SSRF guardrails for server-side branding logo fetches.
 * ============================================================
 */

import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateIpAddress } from './proxyCoordinator.ts';
import { isValidBrandingLogoUrl } from '../../services/branding/pdfBrandingAdapter.ts';

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true }
) => Promise<DnsAddressRecord[]>;

export interface SafeServerLogoFetchOptions {
  lookupAll?: DnsLookupAllFn;
  fetchImpl?: typeof fetch;
}

function normalizeHostname(rawHostname: string): string {
  let host = rawHostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  // Strip trailing DNS root dot(s) so "localhost." cannot bypass checks
  host = host.replace(/\.+$/, '');
  return host;
}

/**
 * Returns true if the hostname is a disallowed local/internal name or a
 * literal private/reserved IPv4/IPv6 address.
 */
export function isDisallowedBrandingHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  if (!normalized) return true;

  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === 'internal' ||
    normalized.endsWith('.internal')
  ) {
    return true;
  }

  const ipFamily = isIP(normalized);
  if (ipFamily === 4 || ipFamily === 6) {
    return isPrivateIpAddress(normalized, ipFamily);
  }

  return false;
}

/**
 * Server-side validation for tenant branding logoUrl values:
 * accepts inline PNG data URLs or public HTTPS URLs (default port 443,
 * no credentials, no private/reserved IP literals, no .localhost/.internal).
 */
export function isSafeServerBrandingLogoUrl(value?: string | null): value is string {
  if (!isValidBrandingLogoUrl(value)) {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.startsWith('data:image/png;base64,')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return !isDisallowedBrandingHostname(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Creates a hardened server-side fetch implementation for branding logos:
 * - Enforces HTTPS-only, no credentials, default port 443, no disallowed hostnames
 * - Resolves all DNS records and blocks if ANY record is private/reserved or lookup fails/empty
 * - Disables redirects (redirect: 'manual') and rejects all 3xx / opaque-redirect responses
 */
export function createSafeServerLogoFetch(
  options?: SafeServerLogoFetchOptions
): typeof fetch {
  const lookupAll: DnsLookupAllFn =
    options?.lookupAll ??
    ((hostname, opts) => dnsLookup(hostname, opts) as Promise<DnsAddressRecord[]>);
  const underlyingFetch = options?.fetchImpl ?? fetch;

  const safeFetch = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (!isSafeServerBrandingLogoUrl(urlStr) || urlStr.trim().startsWith('data:')) {
      throw new Error('Blocked unsafe branding logo URL');
    }

    const parsed = new URL(urlStr.trim());
    const hostname = normalizeHostname(parsed.hostname);

    let records: DnsAddressRecord[];
    try {
      records = await lookupAll(hostname, { all: true });
    } catch {
      throw new Error(`DNS resolution failed for branding logo host: ${hostname}`);
    }

    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`DNS resolution returned no addresses for branding logo host: ${hostname}`);
    }

    for (const record of records) {
      if (!record?.address || isPrivateIpAddress(record.address, record.family)) {
        throw new Error(`Blocked private or reserved IP for branding logo host: ${hostname}`);
      }
    }

    const response = await underlyingFetch(parsed.toString(), {
      ...init,
      redirect: 'manual',
    });

    if (
      response.type === 'opaqueredirect' ||
      (response.status >= 300 && response.status < 400)
    ) {
      void response.body?.cancel?.().catch(() => {});
      throw new Error(`Blocked redirect response (${response.status}) for branding logo fetch`);
    }

    return response;
  };

  return safeFetch as typeof fetch;
}
