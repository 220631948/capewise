/**
 * ============================================================
 * FILE: src/config/subprocessorRegister.ts
 * PURPOSE:
 *   Single machine-readable source of truth for CapeWise's third-party
 *   sub-processors under POPIA Section 18 and Section 72. Consumed by
 *   public legal pages (/privacy, /paia) and CI sub-processor drift gates.
 *
 * RESPONSIBILITIES:
 *   - Enumerate every active third-party processor receiving personal
 *     information, user queries, OAuth tokens, or payment metadata
 *   - Record processor name, category, hosting region, outbound hostnames,
 *     data scope, POPIA Section 72 safeguard, and trigger condition
 *   - Provide pure helper functions for hostname matching and PAIA summary
 *     aggregations
 *
 * ARCHITECTURE ROLE:
 *   Shared static configuration module imported by client React pages,
 *   Node.js services, and QA verification scripts.
 *
 * KEY ELEMENTS:
 *   - SubprocessorCategory, SubprocessorEntry
 *   - SUBPROCESSOR_REGISTER (13 active processors)
 *   - getAllRegisteredOutboundHosts, isRegisteredOutboundHost, getSubprocessorSummary
 *
 * DEPENDENCIES: none (pure TypeScript constants; zero import.meta.* or DOM APIs)
 *
 * DATA FLOW:
 *   Input: none (static registry). Output: typed sub-processor metadata and host matchers.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to centralize all 13 active processors and eliminate
 *     disclosure drift between production egress and /privacy + /paia notices.
 * ============================================================
 */

export type SubprocessorCategory =
  | 'infrastructure'
  | 'authentication'
  | 'database'
  | 'ai'
  | 'search'
  | 'analytics'
  | 'email'
  | 'payments'
  | 'geocoding'
  | 'collaboration'
  | 'maps';

export interface SubprocessorEntry {
  readonly id: string;
  readonly name: string;
  readonly category: SubprocessorCategory;
  readonly categoryLabel: string;
  readonly hostingRegion: string;
  readonly crossBorder: boolean;
  readonly outboundHosts: readonly string[];
  readonly dataScope: string;
  readonly section72Safeguard: string;
  readonly triggerCondition: string;
}

export const SUBPROCESSOR_REGISTER: readonly SubprocessorEntry[] = [
  {
    id: 'azure-app-service-blob',
    name: 'Azure App Service & Blob Storage',
    category: 'infrastructure',
    categoryLabel: 'Cloud Hosting & File Storage',
    hostingRegion: 'Azure East US',
    crossBorder: true,
    outboundHosts: ['capewise-fd-dev-api.azurewebsites.net', '*.blob.core.windows.net'],
    dataScope: 'API runtime logs & user-uploaded spatial files',
    section72Safeguard: 'Microsoft DPA / Standard Contractual Clauses & TLS encryption',
    triggerCondition: 'Active on all API requests and user file uploads',
  },
  {
    id: 'firebase-authentication',
    name: 'Firebase Authentication',
    category: 'authentication',
    categoryLabel: 'Identity & Access Management',
    hostingRegion: 'us-west2 (Google Cloud)',
    crossBorder: true,
    outboundHosts: ['identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'accounts.google.com'],
    dataScope: 'Sign-in identity, email address & verified role claims',
    section72Safeguard: 'Google Cloud Data Processing Addendum & adequate protection',
    triggerCondition: 'When a user registers, signs in, or refreshes a session',
  },
  {
    id: 'cloud-firestore',
    name: 'Cloud Firestore',
    category: 'database',
    categoryLabel: 'Workspace Data Persistence',
    hostingRegion: 'asia-southeast1 (Google Cloud)',
    crossBorder: true,
    outboundHosts: ['firestore.googleapis.com'],
    dataScope: 'User preferences, saved dossiers, invites & workspace memberships',
    section72Safeguard: 'Tenant-scoped security rules & Google Cloud DPA',
    triggerCondition: 'When authenticated users save preferences, dossiers, or workspace records',
  },
  {
    id: 'google-gemini-api',
    name: 'Google Gemini API',
    category: 'ai',
    categoryLabel: 'AI Property Analysis',
    hostingRegion: 'Google Cloud global endpoints',
    crossBorder: true,
    outboundHosts: ['generativelanguage.googleapis.com'],
    dataScope: 'Scrubbed parcel attributes only (owner/contact PII stripped via scrubParcelData)',
    section72Safeguard: 'Owner/contact PII stripped server-side before inference & Google Cloud DPA',
    triggerCondition: 'When a user runs AI property insights or planning queries',
  },
  {
    id: 'algolia-search',
    name: 'Algolia Search',
    category: 'search',
    categoryLabel: 'Parcel Search Indexing',
    hostingRegion: 'Managed search cluster (US / EU)',
    crossBorder: true,
    outboundHosts: ['*.algolia.net', '*.algolianet.com'],
    dataScope: 'Parcel, suburb, and erf search index queries',
    section72Safeguard: 'Contractual DPA; search queries excluded from personal profiles',
    triggerCondition: 'When a user searches parcels or suburbs via the search bar',
  },
  {
    id: 'google-analytics-ga4',
    name: 'Google Analytics (GA4)',
    category: 'analytics',
    categoryLabel: 'Opt-in Product Telemetry',
    hostingRegion: 'Google Cloud (opt-in only)',
    crossBorder: true,
    outboundHosts: ['www.googletagmanager.com', 'www.google-analytics.com'],
    dataScope: 'Aggregated product telemetry only after explicit consent',
    section72Safeguard: 'Denied by default under POPIA consent controls until granted in settings',
    triggerCondition: 'Only when a visitor explicitly grants analytics consent',
  },
  {
    id: 'resend',
    name: 'Resend',
    category: 'email',
    categoryLabel: 'Transactional Email Delivery',
    hostingRegion: 'United States (AWS us-east-1)',
    crossBorder: true,
    outboundHosts: ['api.resend.com'],
    dataScope: 'Invitee/inviter emails, workspace invite codes, buyer emails & signed dossier recovery links',
    section72Safeguard: 'TLS in transit, contractual DPA & single-use / short-lived tokenised links',
    triggerCondition: 'When sending workspace invitations or commercial dossier recovery emails',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'payments',
    categoryLabel: 'Payment Processing',
    hostingRegion: 'United States / Global (Stripe Cloud)',
    crossBorder: true,
    outboundHosts: ['api.stripe.com'],
    dataScope: 'Buyer email address, payment reference, order amount & parcel snapshot metadata',
    section72Safeguard: 'Stripe DPA / Standard Contractual Clauses, PCI-DSS Level 1 & TLS encryption',
    triggerCondition: 'When a buyer initiates a card checkout session via Stripe',
  },
  {
    id: 'payfast',
    name: 'PayFast',
    category: 'payments',
    categoryLabel: 'Payment Processing',
    hostingRegion: 'South Africa (local processor)',
    crossBorder: false,
    outboundHosts: ['www.payfast.co.za', 'api.payfast.co.za', 'sandbox.payfast.co.za'],
    dataScope: 'Buyer email address, payment reference, order amount & parcel metadata (erf, suburb, SG26)',
    section72Safeguard: 'Local South African POPIA-governed processor, signed ITN verification & TLS encryption',
    triggerCondition: 'When a buyer initiates a South African checkout session via PayFast',
  },
  {
    id: 'opencage',
    name: 'OpenCage',
    category: 'geocoding',
    categoryLabel: 'Address Geocoding',
    hostingRegion: 'European Union (Germany)',
    crossBorder: true,
    outboundHosts: ['api.opencagedata.com'],
    dataScope: 'User-entered addresses, parcel coordinates & uploaded CSV address rows',
    section72Safeguard: 'EU GDPR-adequate jurisdiction, no-query-storage policy & TLS encryption',
    triggerCondition: 'When forward/reverse geocoding addresses or enriching uploaded CSV datasets',
  },
  {
    id: 'openstreetmap-nominatim',
    name: 'OpenStreetMap Nominatim',
    category: 'geocoding',
    categoryLabel: 'Address Geocoding',
    hostingRegion: 'European Union / Global (OSM Foundation)',
    crossBorder: true,
    outboundHosts: ['nominatim.openstreetmap.org'],
    dataScope: 'Free-text address queries, coordinates & fallback CSV address lookups',
    section72Safeguard: 'Data minimisation (address/coordinate strings only, no account PII) & TLS encryption',
    triggerCondition: 'When geocoding falls back from OpenCage or agent tools resolve addresses',
  },
  {
    id: 'google-meet',
    name: 'Google Meet',
    category: 'collaboration',
    categoryLabel: 'Workspace Collaboration',
    hostingRegion: 'Google Cloud global endpoints',
    crossBorder: true,
    outboundHosts: ['meet.googleapis.com', 'meet.google.com'],
    dataScope: 'Caller Google Workspace OAuth bearer token & meeting space creation metadata',
    section72Safeguard: 'Google Workspace DPA, user-initiated OAuth consent & TLS encryption',
    triggerCondition: 'Only when an authenticated user explicitly creates a Google Meet space',
  },
  {
    id: 'google-maps-platform',
    name: 'Google Maps Platform (Places, Address Validation & Routes)',
    category: 'maps',
    categoryLabel: 'Mapping, Places & Routing',
    hostingRegion: 'Google Cloud global endpoints',
    crossBorder: true,
    outboundHosts: [
      'places.googleapis.com',
      'addressvalidation.googleapis.com',
      'routes.googleapis.com',
      'maps.googleapis.com',
      'tile.googleapis.com',
      'solar.googleapis.com',
    ],
    dataScope: 'Address autocomplete inputs, street address validation payloads, parcel coordinates & route origin/destination coordinates',
    section72Safeguard: 'Google Cloud / Maps Platform DPA, server-side key isolation & TLS encryption',
    triggerCondition: 'When using address autocomplete, address validation, nearby places, routing, or solar/tile lookups',
  },
] as const;

/**
 * Returns every normalized outbound hostname pattern registered in SUBPROCESSOR_REGISTER.
 */
export function getAllRegisteredOutboundHosts(): string[] {
  const hosts = new Set<string>();
  for (const entry of SUBPROCESSOR_REGISTER) {
    for (const host of entry.outboundHosts) {
      hosts.add(host.toLowerCase());
    }
  }
  return [...hosts].sort();
}

/**
 * Checks whether a concrete hostname matches an exact or wildcard (`*.example.com`)
 * entry in SUBPROCESSOR_REGISTER.
 */
export function isRegisteredOutboundHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return false;

  for (const entry of SUBPROCESSOR_REGISTER) {
    for (const pattern of entry.outboundHosts) {
      const p = pattern.toLowerCase();
      if (p === normalized) {
        return true;
      }
      if (p.startsWith('*.')) {
        const suffix = p.slice(1); // ".example.com"
        if (normalized.endsWith(suffix) && normalized.length > suffix.length) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface SubprocessorCategorySummary {
  readonly category: SubprocessorCategory;
  readonly categoryLabel: string;
  readonly processorNames: readonly string[];
}

export interface SubprocessorSummary {
  readonly totalCount: number;
  readonly crossBorderCount: number;
  readonly localSouthAfricaCount: number;
  readonly categories: readonly SubprocessorCategorySummary[];
}

/**
 * Computes deterministic counts and category groupings for PAIA Section 51
 * and Privacy disclosures directly from SUBPROCESSOR_REGISTER.
 */
export function getSubprocessorSummary(): SubprocessorSummary {
  const byCategory = new Map<SubprocessorCategory, { label: string; names: string[] }>();
  let crossBorderCount = 0;
  let localSouthAfricaCount = 0;

  for (const entry of SUBPROCESSOR_REGISTER) {
    if (entry.crossBorder) {
      crossBorderCount += 1;
    } else {
      localSouthAfricaCount += 1;
    }

    const existing = byCategory.get(entry.category);
    if (existing) {
      existing.names.push(entry.name);
    } else {
      byCategory.set(entry.category, {
        label: entry.categoryLabel,
        names: [entry.name],
      });
    }
  }

  const categories: SubprocessorCategorySummary[] = [...byCategory.entries()].map(
    ([category, group]) => ({
      category,
      categoryLabel: group.label,
      processorNames: group.names,
    })
  );

  return {
    totalCount: SUBPROCESSOR_REGISTER.length,
    crossBorderCount,
    localSouthAfricaCount,
    categories,
  };
}
