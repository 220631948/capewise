/**
 * ============================================================
 * FILE: src/utils/displayCopy.ts
 * PURPOSE:
 *   Centralized user-facing display formatters and shared product copy for
 *   CapeWise. Translates internal role enums, workspace identifiers, auth
 *   labels, and export summaries into consistent, plain property-domain copy.
 *
 * RESPONSIBILITIES:
 *   - formatRoleLabel: Map internal role enums (super_admin, tenant_admin, standard_user)
 *     to human-readable role titles
 *   - formatWorkspaceLabel: Resolve a clean workspace display name with safe fallbacks
 *     so raw database IDs do not leak into primary chrome
 *   - formatExportToastSummary: Generate plain-language export confirmation messages
 *   - formatBookmarkTypeLabel: Map internal bookmark.type enums (feature, map-state)
 *     to human-readable badge labels
 *   - AUTH_COPY, EXPORT_FORMAT_COPY, BILLING_COPY & IMPORT_COPY: Shared copy
 *     dictionaries for auth, export, billing, and import surfaces
 *
 * ARCHITECTURE ROLE:
 *   Companion module to src/utils/formatters.ts; consumed by authenticated shell,
 *   account settings, team management, auth pages, billing, import, bookmarks,
 *   and export dialogs.
 *
 * KEY ELEMENTS:
 *   - formatRoleLabel
 *   - formatWorkspaceLabel
 *   - formatExportToastSummary
 *   - formatBookmarkTypeLabel
 *   - AUTH_COPY
 *   - EXPORT_FORMAT_COPY
 *   - BILLING_COPY
 *   - IMPORT_COPY
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript utilities)
 *
 * DATA FLOW:
 *   Input:
 *     Internal role strings, tenant metadata, export counts/formats
 *   Output:
 *     Plain-language display strings for React UI components
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to eliminate internal engineering jargon across UI surfaces.
 *
 * AI AGENT NOTES:
 *   - Do not expose internal role enum strings, database vendor names, or raw IDs in
 *     default return values.
 * ============================================================
 */

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Platform Administrator',
  tenant_admin: 'Workspace Administrator',
  standard_user: 'Property Analyst',
  admin: 'Workspace Administrator',
  owner: 'Workspace Owner',
  analyst: 'Property Analyst',
  viewer: 'Viewer',
  user: 'Property Analyst',
};

/**
 * Formats an internal role enum or role string into a consistent human-readable title.
 *
 * @param role Internal role identifier (e.g. 'super_admin', 'tenant_admin', 'standard_user')
 * @param fallback Default label when role is empty or nullish
 */
export function formatRoleLabel(
  role: string | null | undefined,
  fallback: string = 'Property Analyst',
): string {
  if (!role || !role.trim()) {
    return fallback;
  }

  const normalized = role.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (ROLE_LABELS[normalized]) {
    return ROLE_LABELS[normalized];
  }

  return normalized
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export interface WorkspaceLabelInput {
  tenantName?: string | null;
  tenantId?: string | null;
  fallback?: string;
}

const TECHNICAL_ID_PATTERNS = [
  /^tenant[_-]/i,
  /^org[_-]/i,
  /^ws[_-]/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^[A-Za-z0-9]{18,}$/,
];

function looksLikeTechnicalId(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (TECHNICAL_ID_PATTERNS.some((re) => re.test(trimmed))) return true;
  if (!trimmed.includes(' ') && /[_-]/.test(trimmed) && trimmed === trimmed.toLowerCase()) {
    return true;
  }
  return false;
}

/**
 * Formats a workspace label for primary UI display, preferring the human-readable
 * organization name and falling back cleanly rather than surfacing raw database IDs.
 */
export function formatWorkspaceLabel(input: WorkspaceLabelInput = {}): string {
  const { tenantName, tenantId, fallback = 'Organization Workspace' } = input;

  const cleanName = tenantName?.trim();
  if (cleanName && !looksLikeTechnicalId(cleanName)) {
    return cleanName;
  }

  const cleanId = tenantId?.trim();
  if (cleanId && !looksLikeTechnicalId(cleanId)) {
    return cleanId;
  }

  return fallback;
}

export type ExportToastFormat = 'csv' | 'geojson' | 'json' | 'pdf';

/**
 * Builds a plain-language toast summary after an export download completes.
 */
export function formatExportToastSummary(
  format: ExportToastFormat,
  recordCount: number,
  filename?: string,
): string {
  const unit = recordCount === 1 ? 'record' : 'records';
  const featureUnit = recordCount === 1 ? 'map feature' : 'map features';
  const countLabel = recordCount.toLocaleString('en-ZA');
  const prefix = filename ? `${filename} — ` : '';

  switch (format) {
    case 'csv':
      return `${prefix}${countLabel} ${unit} exported for spreadsheets.`;
    case 'geojson':
      return `${prefix}${countLabel} ${featureUnit} exported for GIS mapping.`;
    case 'pdf':
      return `${prefix}${countLabel} ${unit} compiled into a printable PDF dossier.`;
    case 'json':
    default:
      return `${prefix}${countLabel} ${unit} exported as structured JSON.`;
  }
}

/**
 * Shared plain-language copy for Sign In, Sign Up, and Organization Registration flows.
 */
export const AUTH_COPY = {
  signInTitle: 'Sign in to CapeWise',
  signInSubtitle: 'Sign in to open your Cape Town property intelligence workspace.',
  signUpTitle: 'Create your account',
  signUpSubtitle: 'Join CapeWise for Cape Town property intelligence and zoning analysis.',
  emailLabel: 'Email address',
  passwordLabel: 'Password',
  confirmPasswordLabel: 'Confirm password',
  signInAction: 'Sign in',
  signInBusy: 'Signing in...',
  signUpAction: 'Create account',
  signUpBusy: 'Creating account...',
  forgotPasswordLink: 'Forgot password?',
  forgotPasswordTitle: 'Reset your password',
  forgotPasswordDescription:
    "Enter your email address and we'll send you a link to reset your password.",
  forgotPasswordSubmitting: 'Sending reset link...',
  forgotPasswordSubmit: 'Send reset link',
  forgotPasswordLoadingBanner: 'Sending password reset link...',
  forgotPasswordSuccessTitle: 'Reset link sent',
  forgotPasswordSuccessBody: 'Check your inbox for password reset instructions.',
  forgotPasswordError: 'Could not send reset email. Check your connection or email spelling.',
  wrongPasswordError: 'Incorrect password. Check your spelling and try again.',
  credentialAlertTitle: 'Unable to sign in',
  credentialAlertBody:
    "We couldn't find a matching account for those details. Please check:",
  credentialAlertResetLink: 'Reset password',
  orContinueWith: 'Or continue with',
  secureConnectionBadge: 'Encrypted connection',
  verifiedAccountBadge: 'Secure account setup',
  existingAccountLink: 'Already have an account? Sign in',
} as const;

/**
 * Shared plain-language summaries for export dialogs, paired with specialist
 * technical specs intended for collapsible disclosures.
 */
export const EXPORT_FORMAT_COPY = {
  dialogSubtitle:
    'Choose the scope first, then pick your export format. Files use predictable names and standard geographic coordinates.',
  columnPreviewSubtitle:
    'These column names match what your spreadsheet will receive. GIS exports include the same fields plus your current selection state.',
  csvPlainSummary:
    'Spreadsheet-ready table with South African Rand values, land area, and coordinates.',
  geoJsonPlainSummary:
    'Standard geographic layer ready for QGIS, ArcGIS, or web mapping tools.',
  pdfPlainSummary:
    'A4 landscape planner dossier with parcel summary table (up to 180 parcels), valuation rollup, and legend.',
  technicalDetailsSummary: 'Technical & GIS format specifications',
  workspaceScopeFallback: 'Workspace-scoped',
  provenanceNote:
    'Exports include only records visible in your current workspace. Data sources: City of Cape Town General Valuation (GV2025) & Western Cape Surveyor-General.',
} as const;

const BOOKMARK_TYPE_LABELS: Record<string, string> = {
  feature: 'Saved Property',
  'map-state': 'Saved Map View',
  map_state: 'Saved Map View',
};

/**
 * Formats an internal bookmark type enum (e.g. 'feature', 'map-state') into a
 * plain-language badge label.
 */
export function formatBookmarkTypeLabel(
  type: string | null | undefined,
  fallback: string = 'Saved Item',
): string {
  if (!type || !type.trim()) {
    return fallback;
  }

  const normalized = type.trim().toLowerCase();
  if (BOOKMARK_TYPE_LABELS[normalized]) {
    return BOOKMARK_TYPE_LABELS[normalized];
  }

  return normalized
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Shared plain-language copy for workspace Billing & Subscription Plans screens.
 */
export const BILLING_COPY = {
  restrictedAccessMessage:
    'Only workspace owners and workspace administrators with billing permissions can view invoices, change plans, or cancel subscriptions.',
  loadingStatus: 'Loading workspace subscription and payment history...',
  paymentSubmittedNotice:
    'Payment submitted via PayFast. Your subscription tier, seat limit, and monthly export quota update automatically once payment confirmation settles.',
  checkoutUnavailableNotice:
    'PayFast checkout is currently unavailable because merchant credentials are not configured on this server. Plan upgrades require active PayFast credentials.',
} as const;

/**
 * Shared plain-language copy for the Bulk CSV Parcel Import workflow.
 */
export const IMPORT_COPY = {
  pageSubtitle:
    'Upload Cape Town street addresses, erf + suburb lists, coordinates, or WKT/GeoJSON files. Matched parcels are enriched with live CoCT cadastre polygons and zoning, saved to your workspace layer, and exported as CSV.',
  erfSuburbLookupSuffix: 'for direct City of Cape Town property and zoning register lookup.',
  coordinatesPlainSuffix: 'in standard GPS decimal degrees (WGS84).',
  coordinateSpecsSummary: 'Coordinate reference & validation details',
} as const;
