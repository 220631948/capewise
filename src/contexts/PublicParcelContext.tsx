/**
 * ============================================================
 * FILE: src/contexts/PublicParcelContext.tsx
 * PURPOSE:
 *   Shared public parcel session context mounted inside PublicLayout so
 *   guests exploring /second-dwelling, /str-screener, and /rates retain
 *   their active Cape Town parcel identity (erf, suburb, sg26, zoning,
 *   extentM2, valuationZar) across routes without re-searching.
 *
 * RESPONSIBILITIES:
 *   - Store non-PII parcel identifiers in memory with SSR-safe sessionStorage backup
 *   - Enforce strict URL-over-storage precedence via resolveInitialPublicParcel()
 *   - Provide setParcel, replaceParcel, and clearParcel actions
 *   - Provide context-aware link builders for /rates, /str-screener,
 *     /second-dwelling, /micro-developer, /hospitality-screener,
 *     /water-resilience, /semigration-screener, /cad-preview, /sell-ready,
 *     /liquor-screener, /grid-capacity, /inclusionary-housing, and /app/map
 *     backed by canonical URL utilities, plus resolveToolHref()
 *
 * ARCHITECTURE ROLE:
 *   Context provider mounted in PublicLayout and AppRouteShell and consumed by
 *   public acquisition tools, PublicLayout navigation, and CollapsibleSidebar.
 *
 * KEY ELEMENTS:
 *   - PublicParcelState (exported interface)
 *   - PublicParcelContextValue (exported interface)
 *   - PUBLIC_PARCEL_STORAGE_KEY (exported constant)
 *   - EMPTY_PUBLIC_PARCEL (exported constant)
 *   - resolveInitialPublicParcel (exported pure helper)
 *   - PublicParcelProvider (exported React component)
 *   - usePublicParcel (exported hook)
 *   - useOptionalPublicParcel (exported SSR/standalone-safe hook)
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useMemo, useState)
 *   - @/utils/ratesCalculatorUrl (buildMapParcelPath, buildRatesCalculatorPath)
 *   - @/utils/strScreenerUrl (buildStrScreenerPath)
 *   - @/utils/secondDwellingScreenerUrl (buildSecondDwellingPath)
 *
 * DATA FLOW:
 *   Input: Resolved parcel lookups, explicit URL query params, live valuation updates
 *   Output: Persistent session parcel state and context-aware cross-tool links
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to unify guest parcel session persistence and
 *     cross-route handoffs across /second-dwelling, /str-screener, /rates,
 *     and /app/map.
 *
 * AI AGENT NOTES:
 *   - POPIA guardrail: store ONLY non-PII parcel identifiers (erf, suburb,
 *     sg26, zoning, extentM2, valuationZar). Never persist email, phone, or
 *     owner identity in sessionStorage.
 *   - Keep fully SSR-safe when window or sessionStorage is unavailable.
 * ============================================================
 */

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  buildMapParcelPath,
  buildRatesCalculatorPath,
  type MapParcelPathOptions,
  type RatesCalculatorQueryInput,
} from '@/utils/ratesCalculatorUrl';
import {
  buildStrScreenerPath,
  type StrScreenerQueryInput,
} from '@/utils/strScreenerUrl';
import {
  buildSecondDwellingPath,
  type SecondDwellingQueryInput,
} from '@/utils/secondDwellingScreenerUrl';
import {
  buildMicroDeveloperPath,
  type MicroDeveloperQueryInput,
} from '@/utils/microDeveloperScreenerUrl';
import {
  buildHospitalityScreenerPath,
  type HospitalityScreenerQueryInput,
} from '@/utils/hospitalityScreenerUrl';
import {
  buildWaterResiliencePath,
  type WaterResilienceQueryInput,
} from '@/utils/waterResilienceUrl';
import {
  buildSemigrationScreenerPath,
  type SemigrationScreenerQueryInput,
} from '@/utils/semigrationScreenerUrl';
import {
  buildCadPreviewPath,
  type CadPreviewUrlState,
} from '@/utils/cadPreviewUrl';
import {
  buildSellReadyPath,
  type SellReadyQueryInput,
} from '@/utils/sellReadyUrl';
import {
  buildLiquorScreenerPath,
  type LiquorScreenerUrlParams,
} from '@/utils/liquorScreenerUrl';
import {
  buildGridCapacityScreenerPath,
  type GridCapacityScreenerQueryInput,
} from '@/utils/gridCapacityScreenerUrl';
import {
  buildInclusionaryScreenerPath,
  type InclusionaryScreenerQueryInput,
} from '@/utils/inclusionaryScreenerUrl';

export const PUBLIC_PARCEL_STORAGE_KEY = 'capewise:public-parcel-context:v1';

export interface PublicParcelState {
  erf: string | null;
  suburb: string | null;
  sg26: string | null;
  zoning: string | null;
  extentM2: number | null;
  valuationZar: number | null;
}

export const EMPTY_PUBLIC_PARCEL: PublicParcelState = {
  erf: null,
  suburb: null,
  sg26: null,
  zoning: null,
  extentM2: null,
  valuationZar: null,
};

export interface PublicParcelMapLinkInput extends MapParcelPathOptions {
  erf?: string | null;
}

export interface PublicParcelContextValue {
  parcel: PublicParcelState;
  hasActiveParcel: boolean;
  setParcel: (patch: Partial<PublicParcelState>) => void;
  replaceParcel: (next: Partial<PublicParcelState>) => void;
  clearParcel: () => void;
  buildRatesLink: (overrides?: Partial<RatesCalculatorQueryInput>) => string;
  buildStrScreenerLink: (overrides?: Partial<StrScreenerQueryInput>) => string;
  buildSecondDwellingLink: (overrides?: Partial<SecondDwellingQueryInput>) => string;
  buildMicroDeveloperLink: (overrides?: Partial<MicroDeveloperQueryInput>) => string;
  buildHospitalityScreenerLink: (overrides?: Partial<HospitalityScreenerQueryInput>) => string;
  buildWaterResilienceLink: (overrides?: Partial<WaterResilienceQueryInput>) => string;
  buildSemigrationScreenerLink: (overrides?: Partial<SemigrationScreenerQueryInput>) => string;
  buildCadPreviewLink: (overrides?: Partial<CadPreviewUrlState>) => string;
  buildSellReadyLink: (overrides?: Partial<SellReadyQueryInput>) => string;
  buildLiquorScreenerLink: (overrides?: Partial<LiquorScreenerUrlParams>) => string;
  buildGridCapacityLink: (overrides?: Partial<GridCapacityScreenerQueryInput>) => string;
  buildInclusionaryLink: (overrides?: Partial<InclusionaryScreenerQueryInput>) => string;
  buildMapLink: (overrides?: PublicParcelMapLinkInput) => string;
  resolveToolHref: (canonicalTarget: string) => string;
}

function cleanString(value: unknown, uppercase = false): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return uppercase ? trimmed.toUpperCase() : trimmed;
}

function cleanPositiveNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

function cleanNonNegativeNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

function sanitizeParcelState(input: Partial<PublicParcelState> | null | undefined): PublicParcelState {
  if (!input || typeof input !== 'object') {
    return { ...EMPTY_PUBLIC_PARCEL };
  }
  return {
    erf: cleanString(input.erf),
    suburb: cleanString(input.suburb),
    sg26: cleanString(input.sg26, true),
    zoning: cleanString(input.zoning, true),
    extentM2: cleanPositiveNumber(input.extentM2),
    valuationZar: cleanNonNegativeNumber(input.valuationZar),
  };
}

export function isParcelStateEqual(a: PublicParcelState, b: PublicParcelState): boolean {
  return (
    a.erf === b.erf &&
    a.suburb === b.suburb &&
    a.sg26 === b.sg26 &&
    a.zoning === b.zoning &&
    a.extentM2 === b.extentM2 &&
    a.valuationZar === b.valuationZar
  );
}

export function hasParcelIdentity(parcel: PublicParcelState | null | undefined): boolean {
  if (!parcel) return false;
  return Boolean(parcel.erf || parcel.suburb || parcel.sg26);
}

export function readStoredPublicParcel(): PublicParcelState {
  if (typeof window === 'undefined') {
    return { ...EMPTY_PUBLIC_PARCEL };
  }
  try {
    const raw = window.sessionStorage?.getItem(PUBLIC_PARCEL_STORAGE_KEY);
    if (!raw) return { ...EMPTY_PUBLIC_PARCEL };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...EMPTY_PUBLIC_PARCEL };
    }
    const record = parsed as Record<string, unknown>;
    return sanitizeParcelState({
      erf: typeof record.erf === 'string' ? record.erf : null,
      suburb: typeof record.suburb === 'string' ? record.suburb : null,
      sg26: typeof record.sg26 === 'string' ? record.sg26 : null,
      zoning: typeof record.zoning === 'string' ? record.zoning : null,
      extentM2: typeof record.extentM2 === 'number' ? record.extentM2 : null,
      valuationZar: typeof record.valuationZar === 'number' ? record.valuationZar : null,
    });
  } catch {
    return { ...EMPTY_PUBLIC_PARCEL };
  }
}

export function writeStoredPublicParcel(state: PublicParcelState): void {
  if (typeof window === 'undefined') return;
  try {
    const hasAnyValue =
      state.erf !== null ||
      state.suburb !== null ||
      state.sg26 !== null ||
      state.zoning !== null ||
      state.extentM2 !== null ||
      state.valuationZar !== null;

    if (!hasAnyValue) {
      window.sessionStorage?.removeItem(PUBLIC_PARCEL_STORAGE_KEY);
      return;
    }

    // Strictly serialize only non-PII parcel identifiers (POPIA guardrail).
    window.sessionStorage?.setItem(
      PUBLIC_PARCEL_STORAGE_KEY,
      JSON.stringify({
        erf: state.erf,
        suburb: state.suburb,
        sg26: state.sg26,
        zoning: state.zoning,
        extentM2: state.extentM2,
        valuationZar: state.valuationZar,
      })
    );
  } catch {
    // Ignore storage quota or private-mode restrictions cleanly
  }
}

export interface UrlParcelParamsInput {
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
  zoning?: string | null;
  extentM2?: number | null;
  valuationZar?: number | null;
}

export interface ResolvedInitialPublicParcel {
  parcel: PublicParcelState;
  usedUrlOverride: boolean;
  hasExplicitParcelIdentityInUrl: boolean;
}

/**
 * Pure URL-over-storage precedence resolver for public acquisition routes.
 *
 * Rules:
 * - If any explicit parcel identity parameter (erf, suburb, sg26) is present
 *   in the URL, URL parcel identity wins completely and stale stored parcel
 *   fields (erf, suburb, sg26, zoning, extentM2) are NOT leaked from storage.
 * - If valuationZar is explicitly provided in the URL, it overrides stored
 *   valuationZar; otherwise, when parcel identity also changed via URL,
 *   valuationZar is not leaked from a different property.
 * - When no explicit parcel identity is in the URL, stored context hydrates
 *   missing fields while any explicit URL field (such as val, zone, or area)
 *   still takes precedence over stored values.
 */
export function resolveInitialPublicParcel(
  urlInput: UrlParcelParamsInput,
  storedParcel: PublicParcelState | null | undefined
): ResolvedInitialPublicParcel {
  const stored = sanitizeParcelState(storedParcel);
  const urlErf = cleanString(urlInput.erf);
  const urlSuburb = cleanString(urlInput.suburb);
  const urlSg26 = cleanString(urlInput.sg26, true);
  const urlZoning = cleanString(urlInput.zoning, true);
  const urlExtent = cleanPositiveNumber(urlInput.extentM2);
  const urlVal = cleanNonNegativeNumber(urlInput.valuationZar);

  const hasExplicitParcelIdentityInUrl = Boolean(urlErf || urlSuburb || urlSg26);
  const hasAnyExplicitUrlField =
    hasExplicitParcelIdentityInUrl ||
    urlZoning !== null ||
    urlExtent !== null ||
    urlVal !== null;

  if (hasExplicitParcelIdentityInUrl) {
    return {
      parcel: {
        erf: urlErf,
        suburb: urlSuburb,
        sg26: urlSg26,
        zoning: urlZoning,
        extentM2: urlExtent,
        valuationZar: urlVal,
      },
      usedUrlOverride: true,
      hasExplicitParcelIdentityInUrl: true,
    };
  }

  return {
    parcel: {
      erf: stored.erf,
      suburb: stored.suburb,
      sg26: stored.sg26,
      zoning: urlZoning ?? stored.zoning,
      extentM2: urlExtent ?? stored.extentM2,
      valuationZar: urlVal ?? stored.valuationZar,
    },
    usedUrlOverride: hasAnyExplicitUrlField,
    hasExplicitParcelIdentityInUrl: false,
  };
}

export function createPublicParcelLinkBuilders(parcel: PublicParcelState) {
  const buildRatesLink = (overrides: Partial<RatesCalculatorQueryInput> = {}): string => {
    const val = overrides.val !== undefined ? overrides.val : parcel.valuationZar;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildRatesCalculatorPath({
      val,
      cat: overrides.cat,
      meter: overrides.meter,
      erf,
      suburb,
      sg26,
    });
  };

  const buildStrScreenerLink = (overrides: Partial<StrScreenerQueryInput> = {}): string => {
    const val = overrides.val !== undefined ? overrides.val : parcel.valuationZar;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    return buildStrScreenerPath({
      val,
      rooms: overrides.rooms,
      resident: overrides.resident,
      zone,
      erf,
      suburb,
      sg26,
    });
  };

  const buildSecondDwellingLink = (
    overrides: Partial<SecondDwellingQueryInput> = {}
  ): string => {
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    const area = overrides.area !== undefined ? overrides.area : parcel.extentM2;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildSecondDwellingPath({
      zone,
      area,
      gfa: overrides.gfa,
      parking: overrides.parking,
      sg26,
      erf,
      suburb,
    });
  };

  const buildMicroDeveloperLink = (
    overrides: Partial<MicroDeveloperQueryInput> = {}
  ): string => {
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    const area = overrides.area !== undefined ? overrides.area : parcel.extentM2;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildMicroDeveloperPath({
      zone,
      area,
      gfa: overrides.gfa,
      parking: overrides.parking,
      unitSize: overrides.unitSize,
      sg26,
      erf,
      suburb,
    });
  };

  const buildHospitalityScreenerLink = (
    overrides: Partial<HospitalityScreenerQueryInput> = {}
  ): string => {
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    return buildHospitalityScreenerPath({
      use: overrides.use,
      zone,
      gfa: overrides.gfa,
      parking: overrides.parking,
      erf,
      suburb,
    });
  };

  const buildWaterResilienceLink = (
    overrides: Partial<WaterResilienceQueryInput> = {}
  ): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    return buildWaterResiliencePath({
      suburb,
      kl: overrides.kl,
      water: overrides.water,
      capex: overrides.capex,
      meter: overrides.meter,
      erf,
      scope: overrides.scope,
    });
  };

  const buildSemigrationScreenerLink = (
    overrides: Partial<SemigrationScreenerQueryInput> = {}
  ): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    return buildSemigrationScreenerPath({
      erf,
      suburb,
    });
  };

  const buildCadPreviewLink = (overrides: Partial<CadPreviewUrlState> = {}): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildCadPreviewPath({
      erf,
      suburb,
      zone,
      mode: overrides.mode,
      sg26,
    });
  };

  const buildSellReadyLink = (overrides: Partial<SellReadyQueryInput> = {}): string => {
    const val = overrides.val !== undefined ? overrides.val : parcel.valuationZar;
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    return buildSellReadyPath({
      val,
      cat: overrides.cat,
      months: overrides.months,
      gas: overrides.gas,
      fence: overrides.fence,
      water: overrides.water,
      beetle: overrides.beetle,
      erf,
      suburb,
    });
  };

  const buildLiquorScreenerLink = (
    overrides: Partial<LiquorScreenerUrlParams> = {}
  ): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    return buildLiquorScreenerPath({
      erf,
      suburb,
      zone,
      licence: overrides.licence,
      subtype: overrides.subtype,
      close: overrides.close,
      sunday: overrides.sunday,
    });
  };

  const buildGridCapacityLink = (
    overrides: Partial<GridCapacityScreenerQueryInput> = {}
  ): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildGridCapacityScreenerPath({
      lng: overrides.lng,
      lat: overrides.lat,
      erf,
      suburb,
      sg26,
    });
  };

  const buildInclusionaryLink = (
    overrides: Partial<InclusionaryScreenerQueryInput> = {}
  ): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const zone = overrides.zone !== undefined ? overrides.zone : parcel.zoning;
    const area = overrides.area !== undefined ? overrides.area : parcel.extentM2;
    return buildInclusionaryScreenerPath({
      erf,
      suburb,
      zone,
      area,
      setAside: overrides.setAside,
      bonus: overrides.bonus,
      parking: overrides.parking,
      corridor: overrides.corridor,
    });
  };

  const buildMapLink = (overrides: PublicParcelMapLinkInput = {}): string => {
    const erf = overrides.erf !== undefined ? overrides.erf : parcel.erf;
    const suburb = overrides.suburb !== undefined ? overrides.suburb : parcel.suburb;
    const sg26 = overrides.sg26 !== undefined ? overrides.sg26 : parcel.sg26;
    return buildMapParcelPath(erf, {
      suburb,
      sg26,
      tab: overrides.tab,
    });
  };

  const resolveToolHref = (canonicalTarget: string): string => {
    switch (canonicalTarget) {
      case '/rates':
        return buildRatesLink();
      case '/second-dwelling':
        return buildSecondDwellingLink();
      case '/micro-developer':
        return buildMicroDeveloperLink();
      case '/str-screener':
        return buildStrScreenerLink();
      case '/hospitality-screener':
        return buildHospitalityScreenerLink();
      case '/liquor-screener':
        return buildLiquorScreenerLink();
      case '/water-resilience':
        return buildWaterResilienceLink();
      case '/semigration-screener':
        return buildSemigrationScreenerLink();
      case '/inclusionary-housing':
        return buildInclusionaryLink();
      case '/cad-preview':
        return buildCadPreviewLink();
      case '/sell-ready':
        return buildSellReadyLink();
      case '/grid-capacity':
        return buildGridCapacityLink();
      case '/app/map':
        return buildMapLink();
      default:
        return canonicalTarget;
    }
  };

  return {
    buildRatesLink,
    buildStrScreenerLink,
    buildSecondDwellingLink,
    buildMicroDeveloperLink,
    buildHospitalityScreenerLink,
    buildWaterResilienceLink,
    buildSemigrationScreenerLink,
    buildCadPreviewLink,
    buildSellReadyLink,
    buildLiquorScreenerLink,
    buildGridCapacityLink,
    buildInclusionaryLink,
    buildMapLink,
    resolveToolHref,
  };
}

const PublicParcelContext = createContext<PublicParcelContextValue | null>(null);

export interface PublicParcelProviderProps {
  children: React.ReactNode;
  initialParcel?: Partial<PublicParcelState>;
}

export const PublicParcelProvider: React.FC<PublicParcelProviderProps> = ({
  children,
  initialParcel,
}) => {
  const [parcel, setParcelState] = useState<PublicParcelState>(() =>
    initialParcel ? sanitizeParcelState(initialParcel) : readStoredPublicParcel()
  );

  const setParcel = useCallback((patch: Partial<PublicParcelState>) => {
    setParcelState((prev) => {
      const merged: PublicParcelState = sanitizeParcelState({
        erf: patch.erf !== undefined ? patch.erf : prev.erf,
        suburb: patch.suburb !== undefined ? patch.suburb : prev.suburb,
        sg26: patch.sg26 !== undefined ? patch.sg26 : prev.sg26,
        zoning: patch.zoning !== undefined ? patch.zoning : prev.zoning,
        extentM2: patch.extentM2 !== undefined ? patch.extentM2 : prev.extentM2,
        valuationZar:
          patch.valuationZar !== undefined ? patch.valuationZar : prev.valuationZar,
      });
      if (isParcelStateEqual(prev, merged)) {
        return prev;
      }
      writeStoredPublicParcel(merged);
      return merged;
    });
  }, []);

  const replaceParcel = useCallback((next: Partial<PublicParcelState>) => {
    const sanitized = sanitizeParcelState(next);
    setParcelState((prev) => {
      if (isParcelStateEqual(prev, sanitized)) {
        writeStoredPublicParcel(sanitized);
        return prev;
      }
      writeStoredPublicParcel(sanitized);
      return sanitized;
    });
  }, []);

  const clearParcel = useCallback(() => {
    setParcelState((prev) => {
      writeStoredPublicParcel(EMPTY_PUBLIC_PARCEL);
      if (isParcelStateEqual(prev, EMPTY_PUBLIC_PARCEL)) {
        return prev;
      }
      return { ...EMPTY_PUBLIC_PARCEL };
    });
  }, []);

  const linkBuilders = useMemo(() => createPublicParcelLinkBuilders(parcel), [parcel]);

  const value = useMemo<PublicParcelContextValue>(
    () => ({
      parcel,
      hasActiveParcel: hasParcelIdentity(parcel),
      setParcel,
      replaceParcel,
      clearParcel,
      ...linkBuilders,
    }),
    [parcel, setParcel, replaceParcel, clearParcel, linkBuilders]
  );

  return (
    <PublicParcelContext.Provider value={value}>{children}</PublicParcelContext.Provider>
  );
};

export function useOptionalPublicParcel(): PublicParcelContextValue | null {
  return useContext(PublicParcelContext);
}

export function usePublicParcel(): PublicParcelContextValue {
  const ctx = useContext(PublicParcelContext);
  if (!ctx) {
    throw new Error('usePublicParcel must be used within a PublicParcelProvider');
  }
  return ctx;
}
