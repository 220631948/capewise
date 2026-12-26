/**
 * ============================================================
 * FILE: src/services/valuation/valuationEvidenceProvider.ts
 * PURPOSE:
 *   Provider adapter interface and server-only implementations for licensed
 *   South African Deeds Office and municipal valuation roll data feeds
 *   (Lightstone Property API, Windeed Deeds Office).
 *
 * RESPONSIBILITIES:
 *   - Define ValuationEvidenceProvider port interface and normalized raw payload types
 *   - Implement LightstonePropertyAdapter and WindeedDeedsAdapter using server-only env vars
 *   - Enforce upstream request timeouts and license cache TTL bounds
 *   - Degrade cleanly via UnconfiguredValuationEvidenceProvider without fabricating records
 *
 * ARCHITECTURE ROLE:
 *   Server-side outbound integration layer consumed exclusively by
 *   src/services/valuation/valuationEvidenceService.ts. Credentials never cross to browser bundles.
 *
 * KEY ELEMENTS:
 *   - ValuationEvidenceProvider interface
 *   - LightstonePropertyAdapter
 *   - WindeedDeedsAdapter
 *   - UnconfiguredValuationEvidenceProvider
 *   - createValuationEvidenceProviderFromEnv
 *
 * DEPENDENCIES:
 *   - Global fetch (injectable for deterministic tests)
 *
 * DATA FLOW:
 *   Input: Parcel lookup query (erfNumber, suburb, sg21Code, coordinates, radiusMeters, maxAgeDays)
 *   Output: ProviderEvidenceRawResult with verified roll history and Deeds Office comparable transfers
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Deeds Office & Lightstone valuation feed integration.
 *
 * AI AGENT NOTES:
 *   - Keep all vendor API tokens strictly server-side (never VITE_*).
 *   - Never synthesize fallback GV2022 values or comparable sales when a provider fails or lacks coverage.
 * ============================================================
 */

export interface ValuationEvidenceLookupQuery {
  erfNumber: string;
  suburb?: string;
  sg21Code?: string;
  zoningCode?: string;
  extentM2?: number;
  coordinates?: [number, number]; // [lng, lat] EPSG:4326
  radiusMeters?: number;
  maxAgeDays?: number;
}

export interface ProviderRawRollEntry {
  rollCycle: 'GV2022' | 'GV2025';
  marketValueZar: number;
  valuationDate?: string;
  effectiveDate?: string;
  extentM2?: number;
  zoningCode?: string;
  ratingCategory?: string;
  sourceReference?: string;
}

export interface ProviderRawComparableSale {
  id?: string;
  erfNumber: string;
  address: string;
  suburb?: string;
  saleDate: string;
  salePriceZar: number;
  extentM2: number;
  distanceMeters?: number;
  transferReference: string;
  deedNumber?: string;
}

export interface ProviderEvidenceRawResult {
  providerId: string;
  providerName: string;
  configured: boolean;
  retrievedAt: string;
  licenseNotice?: string;
  gv2022?: ProviderRawRollEntry | null;
  gv2025?: ProviderRawRollEntry | null;
  comparables: ProviderRawComparableSale[];
  errorMessage?: string;
}

export interface ValuationEvidenceProvider {
  readonly id: string;
  readonly displayName: string;
  readonly cacheTtlSeconds: number;
  readonly licenseNotice: string;
  isConfigured(): boolean;
  lookupParcelEvidence(query: ValuationEvidenceLookupQuery): Promise<ProviderEvidenceRawResult>;
}

const DEFAULT_CACHE_TTL_SECONDS = 86400; // 24 hours per commercial feed TTL guardrail
const MAX_CACHE_TTL_SECONDS = 86400 * 7; // 7 days hard ceiling
const DEFAULT_TIMEOUT_MS = 10_000;

export function resolveEvidenceCacheTtlSeconds(envValue?: string): number {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CACHE_TTL_SECONDS;
  }
  return Math.min(MAX_CACHE_TTL_SECONDS, Math.max(60, Math.floor(parsed)));
}

function asPositiveNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseRawRollEntry(
  raw: Record<string, unknown> | null | undefined,
  rollCycle: 'GV2022' | 'GV2025'
): ProviderRawRollEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const marketValueZar = asPositiveNumber(
    raw.marketValueZar ?? raw.marketValue ?? raw.valuationZar ?? raw.value
  );
  if (!marketValueZar) return null;

  return {
    rollCycle,
    marketValueZar: Math.round(marketValueZar),
    valuationDate: asNonEmptyString(raw.valuationDate) ?? undefined,
    effectiveDate: asNonEmptyString(raw.effectiveDate) ?? undefined,
    extentM2: asPositiveNumber(raw.extentM2 ?? raw.extent ?? raw.areaSqm) ?? undefined,
    zoningCode: asNonEmptyString(raw.zoningCode ?? raw.zoning) ?? undefined,
    ratingCategory: asNonEmptyString(raw.ratingCategory ?? raw.category) ?? undefined,
    sourceReference: asNonEmptyString(raw.sourceReference ?? raw.rollReference) ?? undefined,
  };
}

function parseRawComparables(rawList: unknown): ProviderRawComparableSale[] {
  if (!Array.isArray(rawList)) return [];
  const results: ProviderRawComparableSale[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const erfNumber = asNonEmptyString(rec.erfNumber ?? rec.erf ?? rec.propertyNumber);
    const address = asNonEmptyString(rec.address ?? rec.streetAddress);
    const saleDate = asNonEmptyString(rec.saleDate ?? rec.registrationDate ?? rec.transferDate);
    const salePriceZar = asPositiveNumber(rec.salePriceZar ?? rec.salePrice ?? rec.purchasePrice);
    const extentM2 = asPositiveNumber(rec.extentM2 ?? rec.extent ?? rec.erfSizeSqm);
    const transferReference = asNonEmptyString(
      rec.transferReference ?? rec.deedNumber ?? rec.titleDeedNumber ?? rec.transferNumber
    );

    if (!erfNumber || !address || !saleDate || !salePriceZar || !extentM2 || !transferReference) {
      continue;
    }

    results.push({
      id: asNonEmptyString(rec.id) ?? undefined,
      erfNumber,
      address,
      suburb: asNonEmptyString(rec.suburb) ?? undefined,
      saleDate,
      salePriceZar: Math.round(salePriceZar),
      extentM2: Math.round(extentM2),
      distanceMeters: asPositiveNumber(rec.distanceMeters ?? rec.distance) ?? 0,
      transferReference,
      deedNumber: asNonEmptyString(rec.deedNumber ?? rec.titleDeedNumber) ?? transferReference,
    });
  }

  return results;
}

export interface HttpAdapterConfig {
  baseUrl?: string;
  apiKey?: string;
  cacheTtlSeconds?: number;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}

export class LightstonePropertyAdapter implements ValuationEvidenceProvider {
  public readonly id = 'lightstone';
  public readonly displayName = 'Lightstone Property API';
  public readonly cacheTtlSeconds: number;
  public readonly licenseNotice =
    'Data sourced under commercial license from Lightstone Property (Deeds Office transfers & municipal valuation roll history). Redistribution restricted to licensed objection dossier use.';

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;

  constructor(config: HttpAdapterConfig = {}) {
    this.baseUrl = (config.baseUrl ?? process.env.LIGHTSTONE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
    this.apiKey = (config.apiKey ?? process.env.LIGHTSTONE_API_KEY ?? '').trim();
    this.cacheTtlSeconds =
      config.cacheTtlSeconds ??
      resolveEvidenceCacheTtlSeconds(process.env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS);
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetcher = config.fetcher ?? fetch;
  }

  public isConfigured(): boolean {
    return this.baseUrl.length > 0 && this.apiKey.length > 0;
  }

  public async lookupParcelEvidence(
    query: ValuationEvidenceLookupQuery
  ): Promise<ProviderEvidenceRawResult> {
    const retrievedAt = new Date().toISOString();
    if (!this.isConfigured()) {
      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: false,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022: null,
        gv2025: null,
        comparables: [],
        errorMessage: 'Lightstone Property API credentials are not configured on the server.',
      };
    }

    try {
      const response = await this.fetcher(`${this.baseUrl}/v1/property/valuation-evidence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          erfNumber: query.erfNumber,
          suburb: query.suburb,
          sg21Code: query.sg21Code,
          coordinates: query.coordinates,
          radiusMeters: query.radiusMeters ?? 1000,
          maxAgeDays: query.maxAgeDays ?? 365,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return {
          providerId: this.id,
          providerName: this.displayName,
          configured: true,
          retrievedAt,
          licenseNotice: this.licenseNotice,
          gv2022: null,
          gv2025: null,
          comparables: [],
          errorMessage: `Lightstone upstream returned HTTP ${response.status}`,
        };
      }

      const data = (await response.json()) as Record<string, unknown>;
      const municipalRoll = (data.municipalValuationHistory ?? data.rolls ?? data) as Record<
        string,
        unknown
      >;
      const gv2022 = parseRawRollEntry(
        (municipalRoll.gv2022 ?? municipalRoll.GV2022 ?? data.gv2022) as Record<string, unknown>,
        'GV2022'
      );
      const gv2025 = parseRawRollEntry(
        (municipalRoll.gv2025 ?? municipalRoll.GV2025 ?? data.gv2025) as Record<string, unknown>,
        'GV2025'
      );
      const comparables = parseRawComparables(
        data.comparableSales ?? data.comparables ?? data.deedsTransfers
      );

      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: true,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022,
        gv2025,
        comparables,
      };
    } catch (err: unknown) {
      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: true,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022: null,
        gv2025: null,
        comparables: [],
        errorMessage:
          err instanceof Error ? err.message : 'Lightstone Property API request failed',
      };
    }
  }
}

export class WindeedDeedsAdapter implements ValuationEvidenceProvider {
  public readonly id = 'windeed';
  public readonly displayName = 'Windeed Deeds Office';
  public readonly cacheTtlSeconds: number;
  public readonly licenseNotice =
    'Deeds Office transfer extracts sourced under commercial license via Windeed. Redistribution restricted to licensed MPRA objection documentation.';

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;

  constructor(config: HttpAdapterConfig = {}) {
    this.baseUrl = (config.baseUrl ?? process.env.WINDEED_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
    this.apiKey = (config.apiKey ?? process.env.WINDEED_API_KEY ?? '').trim();
    this.cacheTtlSeconds =
      config.cacheTtlSeconds ??
      resolveEvidenceCacheTtlSeconds(process.env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS);
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetcher = config.fetcher ?? fetch;
  }

  public isConfigured(): boolean {
    return this.baseUrl.length > 0 && this.apiKey.length > 0;
  }

  public async lookupParcelEvidence(
    query: ValuationEvidenceLookupQuery
  ): Promise<ProviderEvidenceRawResult> {
    const retrievedAt = new Date().toISOString();
    if (!this.isConfigured()) {
      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: false,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022: null,
        gv2025: null,
        comparables: [],
        errorMessage: 'Windeed Deeds Office API credentials are not configured on the server.',
      };
    }

    try {
      const response = await this.fetcher(`${this.baseUrl}/v1/deeds/parcel-evidence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-key': this.apiKey,
        },
        body: JSON.stringify({
          erfNumber: query.erfNumber,
          suburb: query.suburb,
          sg21Code: query.sg21Code,
          radiusMeters: query.radiusMeters ?? 1000,
          maxAgeDays: query.maxAgeDays ?? 365,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return {
          providerId: this.id,
          providerName: this.displayName,
          configured: true,
          retrievedAt,
          licenseNotice: this.licenseNotice,
          gv2022: null,
          gv2025: null,
          comparables: [],
          errorMessage: `Windeed upstream returned HTTP ${response.status}`,
        };
      }

      const data = (await response.json()) as Record<string, unknown>;
      const gv2022 = parseRawRollEntry(data.gv2022 as Record<string, unknown>, 'GV2022');
      const gv2025 = parseRawRollEntry(data.gv2025 as Record<string, unknown>, 'GV2025');
      const comparables = parseRawComparables(
        data.transfers ?? data.comparableSales ?? data.comparables
      );

      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: true,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022,
        gv2025,
        comparables,
      };
    } catch (err: unknown) {
      return {
        providerId: this.id,
        providerName: this.displayName,
        configured: true,
        retrievedAt,
        licenseNotice: this.licenseNotice,
        gv2022: null,
        gv2025: null,
        comparables: [],
        errorMessage:
          err instanceof Error ? err.message : 'Windeed Deeds Office API request failed',
      };
    }
  }
}

export class UnconfiguredValuationEvidenceProvider implements ValuationEvidenceProvider {
  public readonly id = 'unconfigured';
  public readonly displayName = 'No Licensed Data Provider Configured';
  public readonly cacheTtlSeconds = DEFAULT_CACHE_TTL_SECONDS;
  public readonly licenseNotice =
    'Configure LIGHTSTONE_API_BASE_URL + LIGHTSTONE_API_KEY or WINDEED_API_BASE_URL + WINDEED_API_KEY on the server to enable automated Deeds Office and valuation roll lookups.';

  public isConfigured(): boolean {
    return false;
  }

  public async lookupParcelEvidence(): Promise<ProviderEvidenceRawResult> {
    return {
      providerId: this.id,
      providerName: this.displayName,
      configured: false,
      retrievedAt: new Date().toISOString(),
      licenseNotice: this.licenseNotice,
      gv2022: null,
      gv2025: null,
      comparables: [],
      errorMessage:
        'No licensed Deeds Office or municipal roll data provider is configured. Enter verified figures manually from your rates statement or title deed extract.',
    };
  }
}

export function createValuationEvidenceProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env
): ValuationEvidenceProvider {
  const preferred = (env.VALUATION_EVIDENCE_PROVIDER ?? '').trim().toLowerCase();

  if (preferred === 'lightstone') {
    return new LightstonePropertyAdapter({
      baseUrl: env.LIGHTSTONE_API_BASE_URL,
      apiKey: env.LIGHTSTONE_API_KEY,
      cacheTtlSeconds: resolveEvidenceCacheTtlSeconds(env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS),
    });
  }

  if (preferred === 'windeed') {
    return new WindeedDeedsAdapter({
      baseUrl: env.WINDEED_API_BASE_URL,
      apiKey: env.WINDEED_API_KEY,
      cacheTtlSeconds: resolveEvidenceCacheTtlSeconds(env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS),
    });
  }

  const lightstone = new LightstonePropertyAdapter({
    baseUrl: env.LIGHTSTONE_API_BASE_URL,
    apiKey: env.LIGHTSTONE_API_KEY,
    cacheTtlSeconds: resolveEvidenceCacheTtlSeconds(env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS),
  });
  if (lightstone.isConfigured()) {
    return lightstone;
  }

  const windeed = new WindeedDeedsAdapter({
    baseUrl: env.WINDEED_API_BASE_URL,
    apiKey: env.WINDEED_API_KEY,
    cacheTtlSeconds: resolveEvidenceCacheTtlSeconds(env.VALUATION_EVIDENCE_CACHE_TTL_SECONDS),
  });
  if (windeed.isConfigured()) {
    return windeed;
  }

  return new UnconfiguredValuationEvidenceProvider();
}
