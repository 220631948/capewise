/**
 * ============================================================
 * FILE: src/services/branding/pdfBrandingAdapter.ts
 * PURPOSE:
 *   Shared white-label branding resolver and PDF adapter used across all
 *   client and server PDF and printable report generators.
 *
 * RESPONSIBILITIES:
 *   - Map tenant accent presets and custom hex colors into normalized RGB ratios
 *   - Enforce Enterprise tier eligibility for white-label branding removal
 *   - Resolve canonical CapeWise defaults for non-Enterprise or unbranded tenants
 *   - Build sanitized agency-branded or canonical CapeWise export filenames
 *   - Safely fetch and validate PNG logos (<=200KB, PNG magic bytes, HTTPS-only,
 *     private/metadata IP blocking, redirect blocking, streaming byte limit) with non-fatal fallback
 *   - Safely embed PNG logos into pdf-lib documents without throwing
 *
 * ARCHITECTURE ROLE:
 *   Pure shared domain module usable in both browser and Node/Express runtimes.
 *   Uses type-only pdf-lib imports to preserve client lazy-chunk boundaries.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_CAPEWISE_BRANDING, THEME_ACCENT_HEX_MAP, MAX_BRANDING_LOGO_BYTES
 *   - resolveAccentColorHex, hexToRgbRatio, darkenRgb, resolvePdfBranding
 *   - computeRelativeLuminance, computeContrastRatio, resolveContrastTextPalette
 *   - tryFetchLogoPngBytes, embedBrandingLogoInPdf, buildBrandedFilename
 *
 * DEPENDENCIES:
 *   - ./types.js (BrandingResolutionInput, BrandingResolvedColors, ResolvedPdfBranding)
 *   - pdf-lib (type-only: PDFDocument, PDFImage)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added WCAG 2.1 relative-luminance contrast helpers and
 *     contrast-safe header ink resolution for primaryRgb and primaryDarkRgb.
 *   - 2026-12-26: Created unified branding resolver & PDF adapter across all six
 *     client and server report surfaces.
 * ============================================================
 */

import type { PDFDocument, PDFImage } from 'pdf-lib';
import type {
  BrandingResolutionInput,
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from './types.js';

export const MAX_BRANDING_LOGO_BYTES = 200 * 1024;
export const MAX_BRANDING_LOGO_BASE64_CHARS = Math.ceil(MAX_BRANDING_LOGO_BYTES / 3) * 4;

export interface DnsLookupEntry {
  address: string;
  family?: number;
}

export type DnsLookupAllFn = (hostname: string) => Promise<DnsLookupEntry[]>;

export const CANONICAL_CAPEWISE_BRANDING = {
  agencyName: 'CapeWise Urban Property Intelligence',
  badgeText: 'CW',
  primaryColorHex: '#0284c7',
  secondaryColorHex: '#0f172a',
  filenamePrefix: 'CapeWise',
} as const;

export const THEME_ACCENT_HEX_MAP: Readonly<Record<string, string>> = {
  indigo: '#0284c7',
  teal: '#0d9488',
  emerald: '#059669',
  slate: '#334155',
};

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function normalizeHexColor(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) return null;
  const raw = match[1].toLowerCase();
  const expanded = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  return `#${expanded}`;
}

export function resolveAccentColorHex(
  themeAccent?: string | null,
  explicitPrimaryHex?: string | null
): string {
  const normalizedExplicit = normalizeHexColor(explicitPrimaryHex);
  if (normalizedExplicit) {
    return normalizedExplicit;
  }
  const key = typeof themeAccent === 'string' ? themeAccent.trim().toLowerCase() : '';
  return THEME_ACCENT_HEX_MAP[key] ?? CANONICAL_CAPEWISE_BRANDING.primaryColorHex;
}

export function hexToRgbRatio(hex: string): BrandingResolvedColors {
  const normalized = normalizeHexColor(hex) ?? CANONICAL_CAPEWISE_BRANDING.primaryColorHex;
  const num = parseInt(normalized.slice(1), 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

export function darkenRgb(color: BrandingResolvedColors, factor = 0.7): BrandingResolvedColors {
  return {
    r: Math.max(0, Math.min(1, color.r * factor)),
    g: Math.max(0, Math.min(1, color.g * factor)),
    b: Math.max(0, Math.min(1, color.b * factor)),
  };
}

const HEADER_LIGHT_TEXT_RGB: BrandingResolvedColors = { r: 1, g: 1, b: 1 };
const HEADER_LIGHT_SUBTEXT_RGB: BrandingResolvedColors = { r: 0.92, g: 0.97, b: 1 };
// Very dark slate (#02050f, L ≈ 0.00156) guarantees >= 4.51:1 contrast at the white/dark crossover
// across all 24-bit sRGB background colors.
const HEADER_DARK_TEXT_RGB: BrandingResolvedColors = {
  r: 2 / 255,
  g: 5 / 255,
  b: 15 / 255,
};
const HEADER_DARK_SUBTEXT_RGB: BrandingResolvedColors = {
  r: 15 / 255,
  g: 23 / 255,
  b: 42 / 255,
};

function linearizeSrgbChannel(channel: number): number {
  const clamped = Math.max(0, Math.min(1, channel));
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.1 relative luminance in [0, 1] for normalized sRGB ratios.
 */
export function computeRelativeLuminance(color: BrandingResolvedColors): number {
  const r = linearizeSrgbChannel(color.r);
  const g = linearizeSrgbChannel(color.g);
  const b = linearizeSrgbChannel(color.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes WCAG 2.1 contrast ratio in [1, 21] between two normalized sRGB colors.
 */
export function computeContrastRatio(
  foreground: BrandingResolvedColors,
  background: BrandingResolvedColors
): number {
  const l1 = computeRelativeLuminance(foreground);
  const l2 = computeRelativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Selects contrast-safe header title and subtitle inks (dark slate on light
 * backgrounds, white on dark backgrounds) that maximize WCAG 2.1 contrast
 * ratio and guarantee >= 4.5:1 AA contrast for title text on any hex color.
 */
export function resolveContrastTextPalette(background: BrandingResolvedColors): {
  textRgb: BrandingResolvedColors;
  subtextRgb: BrandingResolvedColors;
} {
  const lightContrast = computeContrastRatio(HEADER_LIGHT_TEXT_RGB, background);
  const darkContrast = computeContrastRatio(HEADER_DARK_TEXT_RGB, background);
  if (darkContrast > lightContrast) {
    return {
      textRgb: { ...HEADER_DARK_TEXT_RGB },
      subtextRgb: { ...HEADER_DARK_SUBTEXT_RGB },
    };
  }
  return {
    textRgb: { ...HEADER_LIGHT_TEXT_RGB },
    subtextRgb: { ...HEADER_LIGHT_SUBTEXT_RGB },
  };
}

const DATA_PNG_BASE64_PREFIX = 'data:image/png;base64,';
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const IPV4_DOTTED_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const NUMERIC_OR_DOTTED_NUMERIC_HOST_RE = /^(\d+|0x[0-9a-f]+)(\.(\d+|0x[0-9a-f]+))*$/i;
const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata', 'metadata.google.internal']);

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const match = IPV4_DOTTED_RE.exec(address);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return null;
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isBlockedIpv4Octets(a: number, b: number, _c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 (unspecified / this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

/**
 * Returns true if an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, cloud metadata, CGNAT, ULA, multicast, reserved, or unparseable range.
 */
export function isBlockedBrandingIpAddress(rawAddress: string): boolean {
  if (typeof rawAddress !== 'string') return true;
  const trimmed = rawAddress.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!trimmed) return true;

  const ipv4 = parseIpv4Octets(trimmed);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }

  if (!trimmed.includes(':')) {
    return true; // Unparseable IP literal — fail closed
  }

  // IPv6 unspecified or loopback
  if (trimmed === '::' || trimmed === '::1' || /^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(trimmed)) {
    return true;
  }

  // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
  const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(trimmed);
  if (v4MappedDotted) {
    const mapped = parseIpv4Octets(v4MappedDotted[1]);
    return mapped ? isBlockedIpv4Octets(mapped[0], mapped[1], mapped[2], mapped[3]) : true;
  }

  // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
  const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(trimmed);
  if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    return isBlockedIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
  }

  // IPv4-compatible IPv6 (::a.b.c.d)
  const v4Compat = /^::(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(trimmed);
  if (v4Compat) {
    const mapped = parseIpv4Octets(v4Compat[1]);
    return mapped ? isBlockedIpv4Octets(mapped[0], mapped[1], mapped[2], mapped[3]) : true;
  }

  // Extract first hextet for prefix checks (fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast)
  const firstSegment = trimmed.split(':')[0];
  if (firstSegment) {
    const firstHextet = parseInt(firstSegment, 16);
    if (Number.isNaN(firstHextet)) return true;
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
  }

  return false;
}

function isIpLiteralOrDisallowedHostname(rawHostname: string): boolean {
  const normalized = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return true;

  // Reject IPv6 literals (bracketed or colon-containing)
  if (normalized.startsWith('[') || normalized.endsWith(']') || normalized.includes(':')) {
    return true;
  }

  // Reject IPv4 / numeric / hex IP literals
  if (NUMERIC_OR_DOTTED_NUMERIC_HOST_RE.test(normalized)) {
    return true;
  }

  // Reject localhost, local, internal, and single-label hostnames
  if (
    BLOCKED_HOSTNAMES.has(normalized) ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    !normalized.includes('.')
  ) {
    return true;
  }

  return false;
}

export function isValidBrandingLogoUrl(value?: string | null): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith(DATA_PNG_BASE64_PREFIX)) {
    const compact = trimmed.slice(DATA_PNG_BASE64_PREFIX.length).replace(/\s+/g, '');
    if (!compact || compact.length > MAX_BRANDING_LOGO_BASE64_CHARS || compact.length % 4 === 1) {
      return false;
    }
    if (!BASE64_BODY_RE.test(compact)) {
      return false;
    }
    const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0;
    const estimatedBytes = Math.floor((compact.length * 3) / 4) - padding;
    return estimatedBytes > 0 && estimatedBytes <= MAX_BRANDING_LOGO_BYTES;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (isIpLiteralOrDisallowedHostname(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function resolveNodeDnsLookupAll(hostname: string): Promise<DnsLookupEntry[]> {
  const dnsModuleSpecifier = 'node:dns/promises';
  const dns = (await import(/* @vite-ignore */ dnsModuleSpecifier)) as {
    lookup: (
      host: string,
      opts: { all: true; verbatim: true }
    ) => Promise<DnsLookupEntry[]>;
  };
  return dns.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Validates that a branding logo URL passes syntax rules and, for remote HTTPS
 * URLs in a Node runtime (or when a custom `dnsLookup` is supplied), resolves
 * exclusively to public IP addresses (blocking loopback, RFC1918, link-local,
 * and cloud metadata ranges).
 */
export async function validateBrandingLogoUrlDns(
  logoUrl?: string | null,
  options?: { dnsLookup?: DnsLookupAllFn }
): Promise<boolean> {
  if (!isValidBrandingLogoUrl(logoUrl)) {
    return false;
  }

  const trimmed = logoUrl.trim();
  if (trimmed.startsWith(DATA_PNG_BASE64_PREFIX)) {
    return true;
  }

  const isNodeRuntime =
    typeof process !== 'undefined' && Boolean(process.versions?.node);
  const lookupFn = options?.dnsLookup ?? (isNodeRuntime ? resolveNodeDnsLookupAll : null);
  if (!lookupFn) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    const records = await lookupFn(parsed.hostname);
    if (!Array.isArray(records) || records.length === 0) {
      return false;
    }
    for (const entry of records) {
      if (!entry || isBlockedBrandingIpAddress(entry.address)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function deriveBadgeInitials(displayName: string): string {
  const words = displayName
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return CANONICAL_CAPEWISE_BRANDING.badgeText;
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function sanitizeFilenameSegment(value: string, fallback = 'CapeWise'): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function isResolvedPdfBranding(
  value: ResolvedPdfBranding | BrandingResolutionInput | null | undefined
): value is ResolvedPdfBranding {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'isWhiteLabeled' in value &&
      'displayNameUpper' in value &&
      'primaryRgb' in value
  );
}

export interface ResolveBrandingOptions {
  /**
   * Whether the tenant is eligible for Enterprise white-label branding removal.
   * When explicitly false, white-labeling is forced off and canonical CapeWise
   * branding is returned.
   */
  enterpriseEligible?: boolean;
}

export function resolvePdfBranding(
  input?: ResolvedPdfBranding | BrandingResolutionInput | null,
  options?: ResolveBrandingOptions
): ResolvedPdfBranding {
  if (isResolvedPdfBranding(input)) {
    if (options?.enterpriseEligible === false && input.isWhiteLabeled) {
      return resolvePdfBranding(null);
    }
    if (
      !input.headerTextRgb ||
      !input.headerSubtextRgb ||
      !input.darkHeaderTextRgb ||
      !input.darkHeaderSubtextRgb
    ) {
      const primaryContrast = resolveContrastTextPalette(input.primaryRgb);
      const darkContrast = resolveContrastTextPalette(input.primaryDarkRgb);
      return {
        ...input,
        headerTextRgb: input.headerTextRgb ?? primaryContrast.textRgb,
        headerSubtextRgb: input.headerSubtextRgb ?? primaryContrast.subtextRgb,
        darkHeaderTextRgb: input.darkHeaderTextRgb ?? darkContrast.textRgb,
        darkHeaderSubtextRgb: input.darkHeaderSubtextRgb ?? darkContrast.subtextRgb,
      };
    }
    return input;
  }

  const enterpriseEligible = options?.enterpriseEligible !== false;
  const rawAgencyName = typeof input?.agencyName === 'string' ? input.agencyName.trim() : '';
  const isWhiteLabeled =
    enterpriseEligible &&
    input?.whiteLabeling === true &&
    rawAgencyName.length > 0;

  if (!isWhiteLabeled) {
    const primaryRgb = hexToRgbRatio(CANONICAL_CAPEWISE_BRANDING.primaryColorHex);
    const primaryDarkRgb = darkenRgb(primaryRgb, 0.7);
    const primaryContrast = resolveContrastTextPalette(primaryRgb);
    const darkContrast = resolveContrastTextPalette(primaryDarkRgb);
    return {
      isWhiteLabeled: false,
      displayName: CANONICAL_CAPEWISE_BRANDING.agencyName,
      displayNameUpper: CANONICAL_CAPEWISE_BRANDING.agencyName.toUpperCase(),
      badgeText: CANONICAL_CAPEWISE_BRANDING.badgeText,
      primaryColorHex: CANONICAL_CAPEWISE_BRANDING.primaryColorHex,
      primaryRgb,
      primaryDarkRgb,
      headerTextRgb: primaryContrast.textRgb,
      headerSubtextRgb: primaryContrast.subtextRgb,
      darkHeaderTextRgb: darkContrast.textRgb,
      darkHeaderSubtextRgb: darkContrast.subtextRgb,
      secondaryColorHex: CANONICAL_CAPEWISE_BRANDING.secondaryColorHex,
      logoPngBytes: null,
      filenamePrefix: CANONICAL_CAPEWISE_BRANDING.filenamePrefix,
    };
  }

  const primaryColorHex = resolveAccentColorHex(input?.themeAccent, input?.primaryColorHex);
  const primaryRgb = hexToRgbRatio(primaryColorHex);
  const primaryDarkRgb = darkenRgb(primaryRgb, 0.7);
  const primaryContrast = resolveContrastTextPalette(primaryRgb);
  const darkContrast = resolveContrastTextPalette(primaryDarkRgb);
  const secondaryColorHex =
    normalizeHexColor(input?.secondaryColorHex) ?? CANONICAL_CAPEWISE_BRANDING.secondaryColorHex;
  const logoUrl = isValidBrandingLogoUrl(input?.logoUrl) ? input.logoUrl.trim() : undefined;
  const customDisclaimer =
    typeof input?.customDisclaimer === 'string' && input.customDisclaimer.trim().length > 0
      ? input.customDisclaimer.trim()
      : undefined;

  return {
    isWhiteLabeled: true,
    displayName: rawAgencyName,
    displayNameUpper: rawAgencyName.toUpperCase(),
    badgeText: deriveBadgeInitials(rawAgencyName),
    primaryColorHex,
    primaryRgb,
    primaryDarkRgb,
    headerTextRgb: primaryContrast.textRgb,
    headerSubtextRgb: primaryContrast.subtextRgb,
    darkHeaderTextRgb: darkContrast.textRgb,
    darkHeaderSubtextRgb: darkContrast.subtextRgb,
    secondaryColorHex,
    logoUrl,
    logoPngBytes: input?.logoPngBytes ?? null,
    customDisclaimer,
    filenamePrefix: sanitizeFilenameSegment(rawAgencyName, CANONICAL_CAPEWISE_BRANDING.filenamePrefix),
  };
}

export function buildBrandedFilename(
  branding: ResolvedPdfBranding,
  suffix: string,
  options?: { defaultFilename?: string; lowercase?: boolean }
): string {
  if (!branding.isWhiteLabeled && options?.defaultFilename) {
    return options.defaultFilename;
  }
  const prefix = options?.lowercase
    ? branding.filenamePrefix.toLowerCase()
    : branding.filenamePrefix;
  const cleanSuffix = suffix.replace(/^[_-]+/, '');
  return `${prefix}_${cleanSuffix}`;
}

export function isPngBytes(bytes: Uint8Array | null | undefined): bytes is Uint8Array {
  if (!bytes || bytes.byteLength < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

export async function tryFetchLogoPngBytes(
  logoUrl?: string | null,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number; dnsLookup?: DnsLookupAllFn }
): Promise<Uint8Array | null> {
  if (!isValidBrandingLogoUrl(logoUrl)) {
    return null;
  }

  const trimmed = logoUrl.trim();
  if (trimmed.startsWith(DATA_PNG_BASE64_PREFIX)) {
    try {
      const base64 = trimmed.slice(DATA_PNG_BASE64_PREFIX.length).replace(/\s+/g, '');
      let bytes: Uint8Array;
      if (typeof Buffer !== 'undefined') {
        bytes = new Uint8Array(Buffer.from(base64, 'base64'));
      } else {
        const binary = atob(base64);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
      }
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_BRANDING_LOGO_BYTES || !isPngBytes(bytes)) {
        return null;
      }
      return bytes;
    } catch {
      return null;
    }
  }

  const dnsSafe = await validateBrandingLogoUrlDns(trimmed, {
    dnsLookup: options?.dnsLookup,
  });
  if (!dnsSafe) {
    return null;
  }

  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return null;
  }

  const timeoutMs = options?.timeoutMs ?? 4000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchFn(trimmed, {
      method: 'GET',
      redirect: 'error',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if ((res.status >= 300 && res.status < 400) || !res.ok) {
      await res.body?.cancel?.().catch(() => {});
      return null;
    }

    const contentLengthHeader = res.headers?.get?.('content-length');
    if (contentLengthHeader !== null && contentLengthHeader !== undefined && contentLengthHeader !== '') {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_BRANDING_LOGO_BYTES) {
        controller?.abort();
        await res.body?.cancel?.().catch(() => {});
        return null;
      }
    }

    if (!res.body || typeof res.body.getReader !== 'function') {
      return null;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalBytes += value.byteLength;
        if (totalBytes > MAX_BRANDING_LOGO_BYTES) {
          controller?.abort();
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore if reader is already cancelled/released
      }
    }

    if (totalBytes === 0 || totalBytes > MAX_BRANDING_LOGO_BYTES) {
      return null;
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (!isPngBytes(bytes)) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function embedBrandingLogoInPdf(
  pdfDoc: PDFDocument,
  branding: ResolvedPdfBranding,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    dnsLookup?: DnsLookupAllFn;
  }
): Promise<{ image: PDFImage; width: number; height: number } | null> {
  if (!branding.isWhiteLabeled) {
    return null;
  }

  const bytes =
    branding.logoPngBytes && isPngBytes(branding.logoPngBytes)
      ? branding.logoPngBytes
      : await tryFetchLogoPngBytes(branding.logoUrl, {
          fetchImpl: options?.fetchImpl,
          timeoutMs: options?.timeoutMs,
          dnsLookup: options?.dnsLookup,
        });

  if (!bytes) {
    return null;
  }

  try {
    const image = await pdfDoc.embedPng(bytes);
    const maxWidth = options?.maxWidth ?? 36;
    const maxHeight = options?.maxHeight ?? 36;
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
    return {
      image,
      width: image.width * scale,
      height: image.height * scale,
    };
  } catch {
    return null;
  }
}
