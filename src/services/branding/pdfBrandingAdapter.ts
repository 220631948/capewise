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
 *   - Safely load and validate PNG logos (<=200KB, PNG magic bytes) from managed
 *     storage or byte-capped data:image/png;base64 payloads with zero outbound HTTP
 *   - Safely embed PNG logos into pdf-lib documents without throwing
 *
 * ARCHITECTURE ROLE:
 *   Pure shared domain module usable in both browser and Node/Express runtimes.
 *   Uses type-only pdf-lib imports to preserve client lazy-chunk boundaries.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_CAPEWISE_BRANDING, THEME_ACCENT_HEX_MAP, MAX_BRANDING_LOGO_BYTES
 *   - MAX_BRANDING_LOGO_BASE64_LENGTH, MAX_BRANDING_LOGO_DATA_URL_LENGTH
 *   - isManagedBrandingLogoPath, isValidBrandingLogoUrl
 *   - resolveAccentColorHex, hexToRgbRatio, darkenRgb, resolvePdfBranding
 *   - computeRelativeLuminance, computeContrastRatio, resolveContrastForegroundRgb, resolveContrastTextPalette
 *   - tryFetchLogoPngBytes, embedBrandingLogoInPdf, buildBrandedFilename
 *
 * DEPENDENCIES:
 *   - ./types.js (BrandingResolutionInput, BrandingResolvedColors, ResolvedPdfBranding)
 *   - pdf-lib (type-only: PDFDocument, PDFImage)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added WCAG 2.1 relative-luminance contrast resolution
 *     (computeRelativeLuminance, computeContrastRatio, resolveContrastForegroundRgb,
 *     resolveContrastTextPalette) and populated contrast-safe banner foreground
 *     tokens on ResolvedPdfBranding.
 *   - 2026-12-26: Created unified branding resolver & PDF adapter across all six
 *     client and server report surfaces.
 *   - 2026-12-28: Removed outbound HTTP fetching from tryFetchLogoPngBytes, capped
 *     base64 data URI lengths, and restricted logo references to managed storage
 *     asset paths or byte-capped PNG data URIs.
 * ============================================================
 */

import type { PDFDocument, PDFImage } from 'pdf-lib';
import type {
  BrandingResolutionInput,
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from './types.js';

export const MAX_BRANDING_LOGO_BYTES = 200 * 1024;
export const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
export const MAX_BRANDING_LOGO_BASE64_LENGTH = Math.ceil(MAX_BRANDING_LOGO_BYTES / 3) * 4;
export const MAX_BRANDING_LOGO_DATA_URL_LENGTH =
  PNG_DATA_URL_PREFIX.length + MAX_BRANDING_LOGO_BASE64_LENGTH;

const MANAGED_BRANDING_LOGO_PATH_RE =
  /^branding-logos\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_-]{1,128}\.png$/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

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

export function isManagedBrandingLogoPath(value?: string | null): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return MANAGED_BRANDING_LOGO_PATH_RE.test(trimmed);
}

const WHITE_RGB: BrandingResolvedColors = { r: 1, g: 1, b: 1 };
const LIGHT_MUTED_RGB: BrandingResolvedColors = { r: 0.92, g: 0.97, b: 1 };
const DARK_SLATE_RGB: BrandingResolvedColors = { r: 0.06, g: 0.09, b: 0.16 };
const DARK_MUTED_RGB: BrandingResolvedColors = { r: 0.15, g: 0.2, b: 0.28 };
const PURE_BLACK_RGB: BrandingResolvedColors = { r: 0, g: 0, b: 0 };
const WCAG_AA_NORMAL_CONTRAST = 4.5;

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
 * Computes WCAG 2.1 relative luminance L in [0, 1] for normalized sRGB ratios.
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

export interface ResolvedContrastForeground {
  primary: BrandingResolvedColors;
  muted: BrandingResolvedColors;
  contrastRatio: number;
}

/**
 * Resolves WCAG 2.1 AA (>= 4.5:1) primary and muted foreground ink for an arbitrary
 * banner background color. Because max(CR(bg, white), CR(bg, black)) >= sqrt(21) (~4.58),
 * this always returns a foreground with at least 4.5:1 contrast.
 */
export function resolveContrastForegroundRgb(
  background: BrandingResolvedColors
): ResolvedContrastForeground {
  const whiteContrast = computeContrastRatio(background, WHITE_RGB);
  const darkSlateContrast = computeContrastRatio(background, DARK_SLATE_RGB);

  if (whiteContrast >= WCAG_AA_NORMAL_CONTRAST && whiteContrast >= darkSlateContrast) {
    const lightMutedContrast = computeContrastRatio(background, LIGHT_MUTED_RGB);
    return {
      primary: { ...WHITE_RGB },
      muted: lightMutedContrast >= WCAG_AA_NORMAL_CONTRAST ? { ...LIGHT_MUTED_RGB } : { ...WHITE_RGB },
      contrastRatio: whiteContrast,
    };
  }

  if (darkSlateContrast >= WCAG_AA_NORMAL_CONTRAST) {
    const darkMutedContrast = computeContrastRatio(background, DARK_MUTED_RGB);
    return {
      primary: { ...DARK_SLATE_RGB },
      muted: darkMutedContrast >= WCAG_AA_NORMAL_CONTRAST ? { ...DARK_MUTED_RGB } : { ...DARK_SLATE_RGB },
      contrastRatio: darkSlateContrast,
    };
  }

  const pureBlackContrast = computeContrastRatio(background, PURE_BLACK_RGB);
  if (pureBlackContrast >= whiteContrast) {
    return {
      primary: { ...PURE_BLACK_RGB },
      muted: { ...PURE_BLACK_RGB },
      contrastRatio: pureBlackContrast,
    };
  }

  return {
    primary: { ...WHITE_RGB },
    muted: { ...WHITE_RGB },
    contrastRatio: whiteContrast,
  };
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

export function isValidBrandingLogoUrl(value?: string | null): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (MANAGED_BRANDING_LOGO_PATH_RE.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    if (trimmed.length > MAX_BRANDING_LOGO_DATA_URL_LENGTH) {
      return false;
    }
    const base64 = trimmed.slice(PNG_DATA_URL_PREFIX.length);
    if (!base64 || base64.length > MAX_BRANDING_LOGO_BASE64_LENGTH) {
      return false;
    }
    return STRICT_BASE64_RE.test(base64);
  }
  return false;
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
      input.primaryOnColorRgb &&
      input.primaryOnColorMutedRgb &&
      input.primaryDarkOnColorRgb &&
      input.primaryDarkOnColorMutedRgb &&
      input.headerTextRgb &&
      input.headerSubtextRgb &&
      input.darkHeaderTextRgb &&
      input.darkHeaderSubtextRgb
    ) {
      return input;
    }
    const primaryContrast = resolveContrastForegroundRgb(input.primaryRgb);
    const primaryDarkContrast = resolveContrastForegroundRgb(input.primaryDarkRgb);
    const primaryPalette = resolveContrastTextPalette(input.primaryRgb);
    const darkPalette = resolveContrastTextPalette(input.primaryDarkRgb);
    return {
      ...input,
      primaryOnColorRgb: input.primaryOnColorRgb ?? primaryContrast.primary,
      primaryOnColorMutedRgb: input.primaryOnColorMutedRgb ?? primaryContrast.muted,
      primaryDarkOnColorRgb: input.primaryDarkOnColorRgb ?? primaryDarkContrast.primary,
      primaryDarkOnColorMutedRgb: input.primaryDarkOnColorMutedRgb ?? primaryDarkContrast.muted,
      headerTextRgb: input.headerTextRgb ?? primaryPalette.textRgb,
      headerSubtextRgb: input.headerSubtextRgb ?? primaryPalette.subtextRgb,
      darkHeaderTextRgb: input.darkHeaderTextRgb ?? darkPalette.textRgb,
      darkHeaderSubtextRgb: input.darkHeaderSubtextRgb ?? darkPalette.subtextRgb,
    };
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
    const primaryContrast = resolveContrastForegroundRgb(primaryRgb);
    const primaryDarkContrast = resolveContrastForegroundRgb(primaryDarkRgb);
    const primaryPalette = resolveContrastTextPalette(primaryRgb);
    const darkPalette = resolveContrastTextPalette(primaryDarkRgb);
    return {
      isWhiteLabeled: false,
      displayName: CANONICAL_CAPEWISE_BRANDING.agencyName,
      displayNameUpper: CANONICAL_CAPEWISE_BRANDING.agencyName.toUpperCase(),
      badgeText: CANONICAL_CAPEWISE_BRANDING.badgeText,
      primaryColorHex: CANONICAL_CAPEWISE_BRANDING.primaryColorHex,
      primaryRgb,
      primaryDarkRgb,
      primaryOnColorRgb: primaryContrast.primary,
      primaryOnColorMutedRgb: primaryContrast.muted,
      primaryDarkOnColorRgb: primaryDarkContrast.primary,
      primaryDarkOnColorMutedRgb: primaryDarkContrast.muted,
      headerTextRgb: primaryPalette.textRgb,
      headerSubtextRgb: primaryPalette.subtextRgb,
      darkHeaderTextRgb: darkPalette.textRgb,
      darkHeaderSubtextRgb: darkPalette.subtextRgb,
      secondaryColorHex: CANONICAL_CAPEWISE_BRANDING.secondaryColorHex,
      logoPngBytes: null,
      filenamePrefix: CANONICAL_CAPEWISE_BRANDING.filenamePrefix,
    };
  }

  const primaryColorHex = resolveAccentColorHex(input?.themeAccent, input?.primaryColorHex);
  const primaryRgb = hexToRgbRatio(primaryColorHex);
  const primaryDarkRgb = darkenRgb(primaryRgb, 0.7);
  const primaryContrast = resolveContrastForegroundRgb(primaryRgb);
  const primaryDarkContrast = resolveContrastForegroundRgb(primaryDarkRgb);
  const primaryPalette = resolveContrastTextPalette(primaryRgb);
  const darkPalette = resolveContrastTextPalette(primaryDarkRgb);
  const secondaryColorHex =
    normalizeHexColor(input?.secondaryColorHex) ?? CANONICAL_CAPEWISE_BRANDING.secondaryColorHex;
  const rawLogoAssetPath = isManagedBrandingLogoPath(input?.logoAssetPath)
    ? input.logoAssetPath.trim()
    : isManagedBrandingLogoPath(input?.logoUrl)
      ? input.logoUrl.trim()
      : undefined;
  const logoUrl = isValidBrandingLogoUrl(input?.logoUrl)
    ? input.logoUrl.trim()
    : rawLogoAssetPath;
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
    primaryOnColorRgb: primaryContrast.primary,
    primaryOnColorMutedRgb: primaryContrast.muted,
    primaryDarkOnColorRgb: primaryDarkContrast.primary,
    primaryDarkOnColorMutedRgb: primaryDarkContrast.muted,
    headerTextRgb: primaryPalette.textRgb,
    headerSubtextRgb: primaryPalette.subtextRgb,
    darkHeaderTextRgb: darkPalette.textRgb,
    darkHeaderSubtextRgb: darkPalette.subtextRgb,
    secondaryColorHex,
    logoUrl,
    ...(rawLogoAssetPath ? { logoAssetPath: rawLogoAssetPath } : {}),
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

export interface LoadBrandingLogoOptions {
  /**
   * Optional managed storage loader for internal `branding-logos/{tenantId}/{id}.png`
   * asset paths. Outbound HTTP fetching is intentionally unsupported.
   */
  loadManagedLogo?: (assetPath: string) => Promise<Uint8Array | null>;
}

export async function tryFetchLogoPngBytes(
  logoUrl?: string | null,
  options?: LoadBrandingLogoOptions
): Promise<Uint8Array | null> {
  if (!isValidBrandingLogoUrl(logoUrl)) {
    return null;
  }

  const trimmed = logoUrl.trim();
  if (trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    if (trimmed.length > MAX_BRANDING_LOGO_DATA_URL_LENGTH) {
      return null;
    }
    try {
      const base64 = trimmed.slice(PNG_DATA_URL_PREFIX.length);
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
      if (
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_BRANDING_LOGO_BYTES ||
        !isPngBytes(bytes)
      ) {
        return null;
      }
      return bytes;
    } catch {
      return null;
    }
  }

  if (isManagedBrandingLogoPath(trimmed) && typeof options?.loadManagedLogo === 'function') {
    try {
      const bytes = await options.loadManagedLogo(trimmed);
      if (
        !bytes ||
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_BRANDING_LOGO_BYTES ||
        !isPngBytes(bytes)
      ) {
        return null;
      }
      return bytes;
    } catch {
      return null;
    }
  }

  return null;
}

export async function embedBrandingLogoInPdf(
  pdfDoc: PDFDocument,
  branding: ResolvedPdfBranding,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    loadManagedLogo?: (assetPath: string) => Promise<Uint8Array | null>;
  }
): Promise<{ image: PDFImage; width: number; height: number } | null> {
  if (!branding.isWhiteLabeled) {
    return null;
  }

  const hasValidInlineBytes =
    branding.logoPngBytes &&
    branding.logoPngBytes.byteLength > 0 &&
    branding.logoPngBytes.byteLength <= MAX_BRANDING_LOGO_BYTES &&
    isPngBytes(branding.logoPngBytes);

  const bytes = hasValidInlineBytes
    ? branding.logoPngBytes!
    : await tryFetchLogoPngBytes(branding.logoAssetPath ?? branding.logoUrl, {
        loadManagedLogo: options?.loadManagedLogo,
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
