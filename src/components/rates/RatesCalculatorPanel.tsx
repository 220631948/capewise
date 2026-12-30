/**
 * ============================================================
 * FILE: src/components/rates/RatesCalculatorPanel.tsx
 * PURPOSE:
 *   Interactive City of Cape Town FY2026/27 post-SAPOA Municipal Rates
 *   Calculator panel supporting both public editorial (/rates) and
 *   authenticated workspace modal contexts.
 *
 * RESPONSIBILITIES:
 *   - Compute CoCT FY2026/27 rates at 0ms using canonical computeCoctRates()
 *   - Validate valuation onBlur without interrupting typing with premature role="alert"
 *   - Surface checkValuationSanityZar() millions shorthand quick-fix ("Did you mean R 2,500,000?")
 *   - Gate fixed water/sanitation/refuse availability charges behind ANNEXURE6_FIXED_UTILITIES_VERIFIED
 *   - Model all 10 core UI states deterministically via deriveRatesUiState()
 *   - Debounce URL/local persistence at >= 2000ms without delaying calculation
 *
 * ARCHITECTURE ROLE:
 *   Shared calculator engine UI consumed by RatesCalculatorPage (/rates) and
 *   RatesCalculatorModal (in-app workspace / ValuationTab).
 *
 * KEY ELEMENTS:
 *   - deriveRatesUiState()
 *   - RatesCalculatorPanel
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useLocation)
 *   - lucide-react
 *   - @/contexts/AuthContext (useOptionalAuth, ensureAuthInitialized)
 *   - @/services/municipalRatesService
 *   - @/components/property/coctUtilityTariffs
 *   - @/config/complianceFlags
 *
 * DATA FLOW:
 *   Input: optional initialValuationZar, initialCategory, variant, uiFlagsOverride
 *   Output: 0ms post-SAPOA rates schedule, statutory rebates/VAT disclosures
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added toggleable Short-Term Rental (STR) Commercial Reclassification
 *     Delta panel using canonical computeStrRatesReclassificationDelta() with side-by-side
 *     Residential vs Commercial cards, SAPOA/budget notices, and parcel zoning handoff.
 *   - 2026-12-28: Decoupled save authorization from visual variant via useOptionalAuth,
 *     added on-demand ensureAuthInitialized() hydration, immediate draft flush, and
 *     single-use atomic post-sign-in snapshot auto-save.
 *   - 2026-12-28: Added CoctAddressAutocompleteInput to the editorial live lookup card so
 *     guests can search by Cape Town street address and immediately trigger handleErfLookup.
 *   - 2026-12-28: Preserved active/resolved erf in /app/map handoff link and added
 *     editorial dossier checkout CTA backed by DOSSIER_TIERS pricing.
 *   - 2026-12-28: Switched tariff imports to Turf-free @/services/municipalRatesService
 *     to remove vendor-turf from the public /rates route bundle.
 *   - 2026-11-11: Created for Slice 1A post-SAPOA CoCT FY2026/27 rates launch.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 out of this component (reserved for .public-editorial pages).
 *   - Spell out statutory sections; never render governance markers or §N tokens.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import {
  Calculator,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  WifiOff,
  Lock,
  Clock,
  Info,
  Droplets,
  Trash2,
  Download,
  FileText,
  Link2,
  Search,
  MapPin,
  Building2,
  ShieldCheck,
} from 'lucide-react';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  checkValuationSanityZar,
  computeCoctRates,
  computeStrRatesReclassificationDelta,
  type CoctRatesCategory,
} from '@/services/municipalRatesService';
import type { CoctWaterMeterSizeMm } from '@/components/property/coctUtilityTariffs';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  exportRatesCsv,
  exportRatesPdf,
  type RatesSnapshotRecord,
} from '@/services/proformaExportService';
import { useToast } from '@/components/ui/useToast';
import { ensureAuthInitialized, useOptionalAuth } from '@/contexts/AuthContext';
import { formatZar } from '@/utils/formatters';
import { CoctAddressAutocompleteInput } from '@/components/commercial/CoctAddressAutocompleteInput';
import {
  VALID_RATES_METER_SIZES_MM,
  buildMapParcelPath,
  buildRatesCalculatorPath,
  buildRatesCalculatorSearchParams,
  inferRatesCategoryFromZoning,
  parseRatesCategory,
  parseRatesMeterSize,
  parseRatesValuation,
} from '@/utils/ratesCalculatorUrl';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import type { SuburbListItem } from '@/types/suburb';

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const MAX_SAVED_SNAPSHOTS = 5;
export const RATES_DRAFT_STORAGE_KEY = 'capewise:rates-calculator:draft';
export const RATES_PENDING_SAVE_STORAGE_KEY = 'capewise:rates-calculator:pending-save';

export interface RatesCalculatorStateSnapshot {
  marketValueZar: number;
  category: CoctRatesCategory;
  meterSizeMm: CoctWaterMeterSizeMm;
  erfNumber?: string;
  suburb?: string;
}

interface RatesDraftRecord {
  marketValueZar?: number;
  category?: CoctRatesCategory;
  meterSizeMm?: CoctWaterMeterSizeMm;
  includeFixedUtilities?: boolean;
  erfNumber?: string;
  suburb?: string;
}

interface LiveErfParcelContext {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

interface SuburbMedianPrefill {
  suburb: string;
  medianValueZar: number;
  propertyCount: number;
}

function readRatesDraft(): RatesDraftRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage?.getItem(RATES_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const draft: RatesDraftRecord = {};
    const val = parseRatesValuation(
      obj.marketValueZar != null ? String(obj.marketValueZar) : null
    );
    if (val !== undefined) draft.marketValueZar = val;
    const cat = parseRatesCategory(typeof obj.category === 'string' ? obj.category : null);
    if (cat !== undefined) draft.category = cat;
    const meter = parseRatesMeterSize(
      obj.meterSizeMm != null ? String(obj.meterSizeMm) : null
    );
    if (meter !== undefined) draft.meterSizeMm = meter;
    if (typeof obj.includeFixedUtilities === 'boolean') {
      draft.includeFixedUtilities = obj.includeFixedUtilities;
    }
    if (typeof obj.erfNumber === 'string' && obj.erfNumber.trim()) {
      draft.erfNumber = obj.erfNumber.trim();
    }
    if (typeof obj.suburb === 'string' && obj.suburb.trim()) {
      draft.suburb = obj.suburb.trim();
    }
    return draft;
  } catch {
    return null;
  }
}

function hasPendingRatesSave(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.sessionStorage?.getItem(RATES_PENDING_SAVE_STORAGE_KEY));
  } catch {
    return false;
  }
}

function markPendingRatesSave(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(RATES_PENDING_SAVE_STORAGE_KEY, '1');
  } catch {
    // Ignore restricted storage environments cleanly
  }
}

function consumePendingRatesSave(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const pending = window.sessionStorage?.getItem(RATES_PENDING_SAVE_STORAGE_KEY);
    if (!pending) return false;
    window.sessionStorage?.removeItem(RATES_PENDING_SAVE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function getRatesSnapshotStorageKey(erfNumber?: string): string {
  return `capewise:rates-snapshot:${erfNumber || 'custom'}`;
}

function isValidCategory(value: unknown): value is CoctRatesCategory {
  return value === 'residential' || value === 'commercial' || value === 'industrial';
}

function normalizeSnapshotItem(
  raw: unknown,
  fallbackErf: string | null,
  index: number
): RatesSnapshotRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const marketValueZar = Number(obj.marketValueZar);
  const monthlyRatesZar = Number(obj.monthlyRatesZar);
  if (!Number.isFinite(marketValueZar) || !Number.isFinite(monthlyRatesZar)) {
    return null;
  }
  const category: CoctRatesCategory = isValidCategory(obj.category) ? obj.category : 'residential';
  const meterCandidate = Number(obj.meterSizeMm);
  const meterSizeMm = (
    [15, 20, 25, 40, 50, 80, 100, 150].includes(meterCandidate) ? meterCandidate : 15
  ) as CoctWaterMeterSizeMm;
  const annualRatesZar = Number.isFinite(Number(obj.annualRatesZar))
    ? Number(obj.annualRatesZar)
    : Math.round(monthlyRatesZar * 12);
  const rateFactor = Number.isFinite(Number(obj.rateFactor))
    ? Number(obj.rateFactor)
    : category === 'residential'
      ? COCT_POST_SAPOA_2026_27_FACTORS.residential
      : COCT_POST_SAPOA_2026_27_FACTORS.commercial;
  const savedAt =
    typeof obj.savedAt === 'string' && obj.savedAt.trim()
      ? obj.savedAt
      : new Date().toISOString();
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id
      : `snap-${savedAt}-${index}`;

  return {
    id,
    erfNumber: typeof obj.erfNumber === 'string' ? obj.erfNumber : fallbackErf,
    marketValueZar,
    category,
    meterSizeMm,
    monthlyRatesZar,
    annualRatesZar,
    rateFactor,
    savedAt,
  };
}

export function readRatesSnapshots(erfNumber?: string): RatesSnapshotRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage?.getItem(getRatesSnapshotStorageKey(erfNumber));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const fallbackErf = erfNumber ?? null;
    if (Array.isArray(parsed)) {
      return parsed
        .map((item, idx) => normalizeSnapshotItem(item, fallbackErf, idx))
        .filter((item): item is RatesSnapshotRecord => item !== null)
        .slice(0, MAX_SAVED_SNAPSHOTS);
    }
    const migrated = normalizeSnapshotItem(parsed, fallbackErf, 0);
    return migrated ? [migrated] : [];
  } catch {
    return [];
  }
}

export type RatesUiState =
  | 'loading'
  | 'success'
  | 'empty'
  | 'error'
  | 'unauthorized'
  | 'forbidden'
  | 'offline'
  | 'slow'
  | 'retry'
  | 'partial';

export interface RatesUiFlags {
  isLoading: boolean;
  isOffline: boolean;
  isSlow: boolean;
  isRetrying: boolean;
  hasError: boolean;
  isForbidden: boolean;
  isEmpty: boolean;
  isUnauthorizedSave: boolean;
  isPartialUtilities: boolean;
}

/**
 * Deterministic 10-state UI state resolver for RatesCalculatorPanel.
 */
export function deriveRatesUiState(flags: RatesUiFlags): RatesUiState {
  if (flags.isLoading) return 'loading';
  if (flags.isOffline) return 'offline';
  if (flags.isRetrying) return 'retry';
  if (flags.isForbidden) return 'forbidden';
  if (flags.hasError) return 'error';
  if (flags.isEmpty) return 'empty';
  if (flags.isUnauthorizedSave) return 'unauthorized';
  if (flags.isSlow) return 'slow';
  if (flags.isPartialUtilities) return 'partial';
  return 'success';
}

export interface RatesCalculatorPanelProps {
  variant?: 'editorial' | 'workspace';
  initialValuationZar?: number;
  initialCategory?: CoctRatesCategory;
  initialMeterSizeMm?: CoctWaterMeterSizeMm;
  erfNumber?: string;
  initialSuburb?: string;
  zoning?: string;
  hasExplicitUrlParams?: boolean;
  onStateChange?: (state: RatesCalculatorStateSnapshot) => void;
  onRequestDossier?: (context: { erfNumber: string; suburb: string }) => void;
  uiFlagsOverride?: Partial<RatesUiFlags>;
  onEnsureAuthInitialized?: () => Promise<void>;
  onClose?: () => void;
}

const METER_SIZES_MM: readonly CoctWaterMeterSizeMm[] = VALID_RATES_METER_SIZES_MM;

const CATEGORY_OPTIONS: Array<{
  id: CoctRatesCategory;
  label: string;
  factorLabel: string;
}> = [
  {
    id: 'residential',
    label: 'Residential',
    factorLabel: `Rate-in-Rand ${COCT_POST_SAPOA_2026_27_FACTORS.residential}`,
  },
  {
    id: 'commercial',
    label: 'Commercial / Business',
    factorLabel: `Rate-in-Rand ${COCT_POST_SAPOA_2026_27_FACTORS.commercial}`,
  },
  {
    id: 'industrial',
    label: 'Industrial',
    factorLabel: `Rate-in-Rand ${COCT_POST_SAPOA_2026_27_FACTORS.commercial}`,
  },
];

export const RatesCalculatorPanel: React.FC<RatesCalculatorPanelProps> = ({
  variant = 'workspace',
  initialValuationZar,
  initialCategory,
  initialMeterSizeMm,
  erfNumber,
  initialSuburb,
  zoning,
  hasExplicitUrlParams = false,
  onStateChange,
  onRequestDossier,
  uiFlagsOverride,
  onEnsureAuthInitialized,
  onClose,
}) => {
  const isEditorial = variant === 'editorial';
  const location = useLocation();
  const auth = useOptionalAuth();
  const authUser = auth?.user ?? null;
  const isAuthReady = auth ? auth.isAuthReady : true;
  const canSaveSnapshot = !isEditorial || Boolean(authUser);
  const triggerAuthInit = onEnsureAuthInitialized ?? ensureAuthInitialized;

  const initialPendingSaveRef = useRef<boolean | undefined>(undefined);
  if (initialPendingSaveRef.current === undefined) {
    initialPendingSaveRef.current = isEditorial ? hasPendingRatesSave() : false;
  }

  const initialDraftRef = useRef<RatesDraftRecord | null | undefined>(undefined);
  if (initialDraftRef.current === undefined) {
    initialDraftRef.current =
      isEditorial && (!hasExplicitUrlParams || initialPendingSaveRef.current)
        ? readRatesDraft()
        : null;
  }
  const initialDraft = initialDraftRef.current;

  const resolvedInitialValuation =
    typeof initialValuationZar === 'number' &&
    Number.isFinite(initialValuationZar) &&
    initialValuationZar >= 0
      ? initialValuationZar
      : initialDraft?.marketValueZar ?? 2_500_000;

  const resolvedInitialCategory: CoctRatesCategory =
    initialCategory ??
    (zoning ? inferRatesCategoryFromZoning(zoning) : undefined) ??
    initialDraft?.category ??
    'residential';

  const resolvedInitialMeter: CoctWaterMeterSizeMm =
    initialMeterSizeMm ?? initialDraft?.meterSizeMm ?? 15;

  const resolvedInitialErf = (erfNumber ?? initialDraft?.erfNumber ?? '').trim();
  const resolvedInitialSuburb = (initialSuburb ?? initialDraft?.suburb ?? '').trim();

  const [rawInput, setRawInput] = useState<string>(
    Number.isFinite(resolvedInitialValuation) && resolvedInitialValuation >= 0
      ? String(resolvedInitialValuation)
      : ''
  );
  const [category, setCategory] = useState<CoctRatesCategory>(resolvedInitialCategory);
  const [meterSizeMm, setMeterSizeMm] = useState<CoctWaterMeterSizeMm>(resolvedInitialMeter);
  const [includeFixedUtilities, setIncludeFixedUtilities] = useState<boolean>(
    typeof initialDraft?.includeFixedUtilities === 'boolean'
      ? initialDraft.includeFixedUtilities
      : true
  );
  const [activeErfNumber, setActiveErfNumber] = useState<string>(resolvedInitialErf);
  const [activeSuburb, setActiveSuburb] = useState<string>(resolvedInitialSuburb);
  const [activeZoning, setActiveZoning] = useState<string>(zoning ?? '');
  const [erfInput, setErfInput] = useState<string>(resolvedInitialErf);
  const [suburbInput, setSuburbInput] = useState<string>(resolvedInitialSuburb);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [resolvedParcel, setResolvedParcel] = useState<LiveErfParcelContext | null>(null);
  const [suburbMedian, setSuburbMedian] = useState<SuburbMedianPrefill | null>(null);
  const [isLoadingSuburbMedian, setIsLoadingSuburbMedian] = useState<boolean>(false);
  const [touched, setTouched] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? !navigator.onLine
      : false
  );
  const [saveNotice, setSaveNotice] = useState<'idle' | 'unauthorized' | 'saved'>('idle');
  const [awaitingAuthForSave, setAwaitingAuthForSave] = useState<boolean>(false);
  const [retryCount, setRetryCount] = useState<number>(0);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [showStrReclassificationDelta, setShowStrReclassificationDelta] = useState<boolean>(false);
  const [savedSnapshots, setSavedSnapshots] = useState<RatesSnapshotRecord[]>(() =>
    readRatesSnapshots(resolvedInitialErf || undefined)
  );
  const { toast } = useToast();

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const lookupRequestIdRef = useRef<number>(0);

  useEffect(() => {
    setSavedSnapshots(readRatesSnapshots(activeErfNumber || undefined));
  }, [activeErfNumber]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOffline = () => setIsOffline(true);
    const onOnline = () => setIsOffline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const trimmed = rawInput.trim();
  const parsedNumber = trimmed === '' ? Number.NaN : Number(trimmed);
  const isInputEmpty = trimmed === '';
  const isInputInvalid = !isInputEmpty && (!Number.isFinite(parsedNumber) || parsedNumber < 0);

  // Instant 0ms sanity check when value is non-negative finite number
  const sanityCheck = useMemo(() => {
    if (isInputEmpty || isInputInvalid) return null;
    try {
      return checkValuationSanityZar(parsedNumber);
    } catch {
      return null;
    }
  }, [isInputEmpty, isInputInvalid, parsedNumber]);

  // Instant 0ms rates calculation
  const calculation = useMemo(() => {
    if (isInputEmpty || isInputInvalid) return null;
    try {
      return computeCoctRates({
        marketValueZar: parsedNumber,
        category,
        meterSizeMm,
        includeFixedUtilities,
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
      });
    } catch {
      return null;
    }
  }, [isInputEmpty, isInputInvalid, parsedNumber, category, meterSizeMm, includeFixedUtilities]);

  const flushDraftToSessionStorage = useCallback(() => {
    if (typeof window === 'undefined' || !calculation) return;
    try {
      window.sessionStorage?.setItem(
        RATES_DRAFT_STORAGE_KEY,
        JSON.stringify({
          marketValueZar: calculation.marketValueZar,
          category,
          meterSizeMm,
          includeFixedUtilities,
          erfNumber: activeErfNumber || null,
          suburb: activeSuburb || null,
        })
      );
    } catch {
      // Ignore restricted storage environments cleanly
    }
  }, [calculation, category, meterSizeMm, includeFixedUtilities, activeErfNumber, activeSuburb]);

  // Instant 0ms STR residential-to-commercial reclassification delta (delegates strictly to municipalRatesService)
  const strRatesDelta = useMemo(() => {
    if (!showStrReclassificationDelta || !calculation) return null;
    try {
      return computeStrRatesReclassificationDelta(calculation.marketValueZar);
    } catch {
      return null;
    }
  }, [showStrReclassificationDelta, calculation]);

  // URL / local persistence strictly debounced >= 2000ms (never blocks 0ms math)
  useEffect(() => {
    if (typeof window === 'undefined' || !calculation) return;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(() => {
      flushDraftToSessionStorage();
      const snapshot: RatesCalculatorStateSnapshot = {
        marketValueZar: calculation.marketValueZar,
        category,
        meterSizeMm,
      };
      if (activeErfNumber) snapshot.erfNumber = activeErfNumber;
      if (activeSuburb) snapshot.suburb = activeSuburb;
      onStateChangeRef.current?.(snapshot);
    }, 2000);

    return () => {
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
      }
    };
  }, [
    calculation,
    category,
    meterSizeMm,
    includeFixedUtilities,
    activeErfNumber,
    activeSuburb,
    flushDraftToSessionStorage,
  ]);

  const resolvedUiState = deriveRatesUiState({
    isLoading: uiFlagsOverride?.isLoading ?? false,
    isOffline: uiFlagsOverride?.isOffline ?? isOffline,
    isSlow: uiFlagsOverride?.isSlow ?? false,
    isRetrying: uiFlagsOverride?.isRetrying ?? false,
    hasError: uiFlagsOverride?.hasError ?? (touched && isInputInvalid),
    isForbidden: uiFlagsOverride?.isForbidden ?? false,
    isEmpty: uiFlagsOverride?.isEmpty ?? (touched && isInputEmpty),
    isUnauthorizedSave: uiFlagsOverride?.isUnauthorizedSave ?? saveNotice === 'unauthorized',
    isPartialUtilities:
      uiFlagsOverride?.isPartialUtilities ??
      (includeFixedUtilities && !ANNEXURE6_FIXED_UTILITIES_VERIFIED),
  });

  const handleApplySuggestedZar = (suggestedZar: number) => {
    setRawInput(String(suggestedZar));
    setTouched(false);
    setSaveNotice('idle');
  };

  const fetchSuburbMedian = useCallback(async (suburbName: string, requestId: number) => {
    const trimmedSuburb = suburbName.trim();
    if (!trimmedSuburb || typeof fetch !== 'function') return;
    setIsLoadingSuburbMedian(true);
    try {
      const response = await fetch(
        `/api/suburbs?search=${encodeURIComponent(trimmedSuburb)}&pageSize=10`
      );
      if (!response.ok || lookupRequestIdRef.current !== requestId) {
        return;
      }
      const data = (await response.json()) as { suburbs?: SuburbListItem[] };
      const rows = Array.isArray(data?.suburbs) ? data.suburbs : [];
      const needle = trimmedSuburb.toLowerCase();
      const exactMatch = rows.find(
        (r) =>
          typeof r.suburb === 'string' &&
          r.suburb.trim().toLowerCase() === needle &&
          typeof r.medianValueZar === 'number' &&
          Number.isFinite(r.medianValueZar) &&
          r.medianValueZar > 0
      );
      const fallbackMatch =
        exactMatch ??
        rows.find(
          (r) =>
            typeof r.medianValueZar === 'number' &&
            Number.isFinite(r.medianValueZar) &&
            r.medianValueZar > 0
        );
      if (fallbackMatch && fallbackMatch.medianValueZar && lookupRequestIdRef.current === requestId) {
        setSuburbMedian({
          suburb: fallbackMatch.suburb,
          medianValueZar: fallbackMatch.medianValueZar,
          propertyCount: fallbackMatch.propertyCount,
        });
      }
    } catch {
      // Suburb benchmark prefill is optional; keep manual ZAR entry fully functional
    } finally {
      if (lookupRequestIdRef.current === requestId) {
        setIsLoadingSuburbMedian(false);
      }
    }
  }, []);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();
      if (!erfQuery) {
        setErfLookupError('Enter an Erf number to look up City of Cape Town parcel details.');
        setAmbiguousSuburbs([]);
        return;
      }
      if (typeof fetch !== 'function') {
        setErfLookupError(
          'Live Erf lookup is unavailable in this environment. Enter a municipal valuation manually below.'
        );
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);
      setSuburbMedian(null);

      try {
        const params = new URLSearchParams({ erfNumber: erfQuery });
        if (suburbQuery) {
          params.set('suburb', suburbQuery);
        }
        const response = await fetch(`/api/commercial/lookup/erf?${params.toString()}`);
        if (lookupRequestIdRef.current !== requestId) return;

        let payload: Record<string, unknown> = {};
        try {
          payload = (await response.json()) as Record<string, unknown>;
        } catch {
          payload = {};
        }

        if (response.status === 409) {
          const suburbs = Array.isArray(payload.suburbs)
            ? payload.suburbs.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            : [];
          if (suburbs.length > 0) {
            setAmbiguousSuburbs(suburbs);
          } else {
            setErfLookupError(
              'Multiple suburbs match this Erf number. Specify a suburb and try again, or enter a valuation manually.'
            );
          }
          return;
        }

        if (response.status === 404) {
          setResolvedParcel(null);
          setErfLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. You can still enter a valuation manually below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or enter a valuation manually below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          setResolvedParcel(null);
          setErfLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. You can still enter a municipal valuation manually below.'
          );
          return;
        }

        const nextErf =
          typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
            ? payload.erfNumber.trim()
            : erfQuery;
        const nextSuburb =
          typeof payload.suburb === 'string' ? payload.suburb.trim() : suburbQuery;
        const nextZoning = typeof payload.zoning === 'string' ? payload.zoning.trim() : '';
        const nextExtent =
          typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
            ? payload.extentM2
            : null;
        const nextAddress = typeof payload.address === 'string' ? payload.address.trim() : '';

        setResolvedParcel({
          erfNumber: nextErf,
          suburb: nextSuburb,
          zoning: nextZoning,
          extentM2: nextExtent,
          address: nextAddress,
        });
        setActiveErfNumber(nextErf);
        setActiveSuburb(nextSuburb);
        setActiveZoning(nextZoning);
        setErfInput(nextErf);
        setSuburbInput(nextSuburb);
        if (nextZoning) {
          setCategory(inferRatesCategoryFromZoning(nextZoning));
        }

        if (nextSuburb) {
          void fetchSuburbMedian(nextSuburb, requestId);
        }
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        setResolvedParcel(null);
        setErfLookupError(
          'Unable to reach City of Cape Town cadastre lookup. You can still enter a municipal valuation manually below.'
        );
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, fetchSuburbMedian]
  );

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const handleApplySuburbMedian = () => {
    if (!suburbMedian) return;
    setRawInput(String(Math.round(suburbMedian.medianValueZar)));
    setTouched(false);
    setSaveNotice('idle');
    toast({
      title: 'Suburb Median Applied',
      description: `Prefilled ${suburbMedian.suburb} GV2025 median (${formatZar(suburbMedian.medianValueZar, WHOLE_ZAR_OPTIONS)}).`,
      variant: 'default',
    });
  };

  const handleCopyShareableLink = async () => {
    if (!calculation) return;
    const sharePath = buildRatesCalculatorPath({
      val: calculation.marketValueZar,
      cat: category,
      meter: meterSizeMm,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Shareable Link Copied',
        description: 'Copied your /rates calculator link to the clipboard.',
        variant: 'default',
      });
    } catch {
      toast({
        title: 'Unable to Copy Link',
        description: 'Copy the link directly from your browser address bar to share this estimate.',
        variant: 'destructive',
      });
    }
  };

  const persistSnapshot = useCallback(() => {
    if (!calculation) return;
    try {
      const storageErf = activeErfNumber || undefined;
      const existing = readRatesSnapshots(storageErf);
      const nextRecord: RatesSnapshotRecord = {
        id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        erfNumber: activeErfNumber || null,
        marketValueZar: calculation.marketValueZar,
        category,
        meterSizeMm,
        monthlyRatesZar: calculation.monthlyRatesZar,
        annualRatesZar: calculation.annualRatesZar,
        rateFactor: calculation.rateFactor,
        savedAt: new Date().toISOString(),
      };
      const updated = [nextRecord, ...existing].slice(0, MAX_SAVED_SNAPSHOTS);
      window.localStorage?.setItem(
        getRatesSnapshotStorageKey(storageErf),
        JSON.stringify(updated)
      );
      setSavedSnapshots(updated);
      setSaveNotice('saved');
    } catch {
      setSaveNotice('idle');
      toast({
        title: 'Unable to Save Snapshot',
        description: 'Browser local storage is unavailable or full.',
        variant: 'destructive',
      });
    }
  }, [calculation, activeErfNumber, category, meterSizeMm, toast]);

  const handlePreparePendingSaveForSignIn = useCallback(() => {
    flushDraftToSessionStorage();
    markPendingRatesSave();
  }, [flushDraftToSessionStorage]);

  const signInReturnLocation = useMemo(() => {
    if (!isEditorial || !calculation) return location;
    const nextSearch = buildRatesCalculatorSearchParams({
      val: calculation.marketValueZar,
      cat: category,
      meter: meterSizeMm,
      erf: activeErfNumber || null,
      suburb: activeSuburb || null,
    }).toString();
    return {
      pathname: location.pathname,
      search: nextSearch ? `?${nextSearch}` : '',
      hash: location.hash,
    };
  }, [isEditorial, calculation, location, category, meterSizeMm, activeErfNumber, activeSuburb]);

  // If a returning user already has a pending post-sign-in save marker while
  // deferred public-route auth is still hydrating, trigger auth hydration promptly.
  useEffect(() => {
    if (!isEditorial || !auth || isAuthReady) return;
    if (hasPendingRatesSave()) {
      void triggerAuthInit();
    }
  }, [isEditorial, auth, isAuthReady, triggerAuthInit]);

  // Clear stale unauthorized notice once a session authenticates.
  useEffect(() => {
    if (canSaveSnapshot && saveNotice === 'unauthorized') {
      setSaveNotice('idle');
    }
  }, [canSaveSnapshot, saveNotice]);

  // Resolve deferred save clicks once on-demand auth hydration finishes.
  useEffect(() => {
    if (!awaitingAuthForSave || !isAuthReady) return;
    setAwaitingAuthForSave(false);
    if (!calculation) return;
    if (canSaveSnapshot) {
      persistSnapshot();
    } else {
      handlePreparePendingSaveForSignIn();
      setSaveNotice('unauthorized');
    }
  }, [
    awaitingAuthForSave,
    isAuthReady,
    calculation,
    canSaveSnapshot,
    persistSnapshot,
    handlePreparePendingSaveForSignIn,
  ]);

  // Atomically consume a single-use pending-save marker after returning from /sign-in.
  useEffect(() => {
    if (!isEditorial || !isAuthReady || !authUser || !calculation) return;
    if (consumePendingRatesSave()) {
      persistSnapshot();
    }
  }, [isEditorial, isAuthReady, authUser, calculation, persistSnapshot]);

  const handleSaveSnapshot = () => {
    if (!calculation) return;
    if (canSaveSnapshot) {
      persistSnapshot();
      return;
    }
    if (auth && !isAuthReady) {
      setAwaitingAuthForSave(true);
      setSaveNotice('idle');
      void triggerAuthInit();
      return;
    }
    handlePreparePendingSaveForSignIn();
    setSaveNotice('unauthorized');
  };

  const handleRemoveSnapshot = (snapshotId: string) => {
    const updated = savedSnapshots.filter((item) => item.id !== snapshotId);
    setSavedSnapshots(updated);
    try {
      const key = getRatesSnapshotStorageKey(activeErfNumber || undefined);
      if (updated.length === 0) {
        window.localStorage?.removeItem(key);
      } else {
        window.localStorage?.setItem(key, JSON.stringify(updated));
      }
    } catch {
      // Ignore restricted storage environments cleanly
    }
  };

  const handleLoadSnapshot = (snapshot: RatesSnapshotRecord) => {
    setRawInput(String(snapshot.marketValueZar));
    setCategory(snapshot.category);
    setMeterSizeMm(snapshot.meterSizeMm);
    setTouched(false);
    setSaveNotice('idle');
  };

  const handleExportCsv = () => {
    if (!calculation) return;
    try {
      const filename = exportRatesCsv({
        calculation,
        erfNumber: activeErfNumber || null,
        zoning: activeZoning || null,
        meterSizeMm,
        includeFixedUtilities,
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
        snapshots: savedSnapshots,
      });
      toast({
        title: 'Rates CSV Exported',
        description: `Downloaded ${filename}.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'CSV Export Failed',
        description: err instanceof Error ? err.message : 'Unable to export rates CSV.',
        variant: 'destructive',
      });
    }
  };

  const handleExportPdf = async () => {
    if (!calculation) return;
    setIsExportingPdf(true);
    try {
      const filename = await exportRatesPdf({
        calculation,
        erfNumber: activeErfNumber || null,
        zoning: activeZoning || null,
        meterSizeMm,
        includeFixedUtilities,
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
        snapshots: savedSnapshots,
      });
      toast({
        title: 'Rates PDF Downloaded',
        description: `Saved ${filename}.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description: err instanceof Error ? err.message : 'Unable to build rates PDF report.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const cardShellClass = isEditorial
    ? 'rounded-xl border border-surface-800 bg-surface-900 text-surface-100 p-5 sm:p-6'
    : 'rounded-xl border border-surface-200 bg-surface-100/70 text-surface-900 p-4 sm:p-5';

  const subtleTextClass = isEditorial ? 'text-surface-300' : 'text-surface-600';
  const headingTextClass = isEditorial ? 'text-surface-50' : 'text-surface-900';
  const inputSurfaceClass = isEditorial
    ? 'bg-surface-800 border-surface-700 text-surface-50 placeholder:text-surface-400'
    : 'bg-surface-50 border-surface-300 text-surface-900 placeholder:text-surface-500';

  const handoffErf = resolvedParcel?.erfNumber || activeErfNumber;
  const handoffSuburb = resolvedParcel?.suburb || activeSuburb;

  return (
    <section aria-label="City of Cape Town FY2026/27 Rates Calculator" className="space-y-5">
      {/* Header strip */}
      <div className={cardShellClass}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-500/15 text-primary-500">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <h2 className={`text-lg sm:text-xl font-bold ${headingTextClass}`}>
                City of Cape Town Municipal Rates Calculator (FY2026/27)
              </h2>
              <p className={`text-xs sm:text-sm ${subtleTextClass}`}>
                Post-SAPOA 2026/27 uniform factors (effective 1 July 2026). Rates are VAT-exempt (0%).
                {activeErfNumber ? ` Parcel context: Erf ${activeErfNumber}` : ''}
                {activeSuburb ? `, ${activeSuburb}` : ''}
                {activeZoning ? ` (${activeZoning})` : ''}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-2.5 py-1 text-xs font-mono text-primary-500">
            2026/27 Tariff Schedule
          </span>
        </div>

        {/* Status banners across the 10-state contract */}
        {resolvedUiState === 'loading' && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-lg border border-state-info/30 bg-state-info/10 px-3 py-2 text-xs text-state-info"
          >
            <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
            <span>Loading City of Cape Town FY2026/27 tariff schedule...</span>
          </div>
        )}

        {resolvedUiState === 'offline' && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          >
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>Offline mode active — rates calculations still run locally using the bundled FY2026/27 schedule.</span>
          </div>
        )}

        {resolvedUiState === 'slow' && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          >
            <Clock className="h-4 w-4 shrink-0" />
            <span>External persistence is responding slowly; local calculation remains instant.</span>
          </div>
        )}

        {resolvedUiState === 'forbidden' && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-state-error/40 bg-state-error/10 px-3 py-2 text-xs text-state-error"
          >
            <Lock className="h-4 w-4 shrink-0" />
            <span>Workspace saving is restricted for your current role permissions.</span>
          </div>
        )}

        {resolvedUiState === 'retry' && (
          <div
            role="status"
            className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          >
            <span>Reconnecting workspace snapshot storage (attempt {retryCount + 1})...</span>
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="min-h-[44px] rounded-md border border-state-warning/40 px-3 py-1 font-medium hover:bg-state-warning/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Live Erf Lookup (Editorial Mode) */}
        {isEditorial && (
          <div className="mt-5 rounded-lg border border-border-default bg-elevated p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                  Start with a Cape Town Street Address or Erf (Optional)
                </p>
                <p className={`text-xs ${subtleTextClass}`}>
                  Look up live City of Cape Town parcel zoning and suburb context to infer rating
                  category and preview the GV2025 suburb median valuation.
                </p>
              </div>
            </div>

            <CoctAddressAutocompleteInput
              id="rates-street-address-input"
              label="Search by Cape Town street address"
              variant="editorial"
              suburbHint={suburbInput}
              onSelectMatch={(match) => {
                setErfInput(match.erfNumber);
                setSuburbInput(match.suburb);
                void handleErfLookup(match.erfNumber, match.suburb);
              }}
            />

            <form
              onSubmit={(e: React.SyntheticEvent) => {
                e.preventDefault();
                void handleErfLookup();
              }}
              className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end"
            >
              <div className="space-y-1">
                <label
                  htmlFor="rates-erf-input"
                  className={`block text-xs font-semibold uppercase tracking-wider ${subtleTextClass}`}
                >
                  Erf Number
                </label>
                <input
                  id="rates-erf-input"
                  type="text"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  placeholder="e.g. 1234"
                  className={`w-full min-h-[44px] rounded-lg border px-3 py-2 font-mono text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${inputSurfaceClass}`}
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="rates-suburb-input"
                  className={`block text-xs font-semibold uppercase tracking-wider ${subtleTextClass}`}
                >
                  Suburb (Optional)
                </label>
                <input
                  id="rates-suburb-input"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  placeholder="e.g. Sea Point"
                  className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${inputSurfaceClass}`}
                />
              </div>

              <button
                type="submit"
                disabled={isLookingUpErf}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-800 disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {isLookingUpErf ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isLookingUpErf ? 'Looking up...' : 'Look up Erf'}</span>
              </button>
            </form>

            {ambiguousSuburbs.length > 0 && (
              <div
                role="region"
                aria-label="Select suburb to disambiguate Erf"
                className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 space-y-2"
              >
                <p className="text-xs font-semibold text-state-warning">
                  Multiple suburbs match Erf {erfInput.trim()}. Choose a suburb to continue:
                </p>
                <div className="flex flex-wrap gap-2">
                  {ambiguousSuburbs.map((suburbOption) => (
                    <button
                      key={suburbOption}
                      type="button"
                      onClick={() => handleSelectAmbiguousSuburb(suburbOption)}
                      className="inline-flex min-h-[44px] items-center rounded-lg border border-state-warning/50 bg-surface-900 px-3 py-1.5 text-xs font-semibold text-surface-100 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {suburbOption}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {erfLookupError && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-state-error/40 bg-state-error/10 px-3 py-2 text-xs text-state-error"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{erfLookupError}</span>
              </p>
            )}

            {resolvedParcel && (
              <div className="rounded-lg border border-primary-500/30 bg-muted/70 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="font-semibold text-fg-primary flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                      <span>
                        Erf {resolvedParcel.erfNumber}
                        {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
                      </span>
                    </p>
                    {resolvedParcel.address && (
                      <p className={subtleTextClass}>{resolvedParcel.address}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    {resolvedParcel.zoning && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-primary">
                        <Building2 className="h-3 w-3 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                        {resolvedParcel.zoning}
                      </span>
                    )}
                    {resolvedParcel.extentM2 != null && (
                      <span className="inline-flex items-center rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-primary">
                        {Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²
                      </span>
                    )}
                  </div>
                </div>

                {suburbMedian && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
                    <span className={subtleTextClass}>
                      GV2025 suburb benchmark for {suburbMedian.suburb}:{' '}
                      <strong className="font-mono text-fg-primary">
                        {formatZar(suburbMedian.medianValueZar, WHOLE_ZAR_OPTIONS)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleApplySuburbMedian}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-primary-500/50 bg-primary-500/15 px-3 py-1.5 text-xs font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-500/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Use {suburbMedian.suburb} median ({formatZar(suburbMedian.medianValueZar, WHOLE_ZAR_OPTIONS)})
                    </button>
                  </div>
                )}

                {isLoadingSuburbMedian && (
                  <p className={`text-[11px] ${subtleTextClass}`}>
                    Checking GV2025 suburb median valuation benchmark...
                  </p>
                )}

                <p className="flex items-start gap-1.5 text-[11px] text-fg-secondary border-t border-border-subtle pt-2">
                  <Info className="h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" aria-hidden="true" />
                  <span>
                    Advisory: Live City of Cape Town cadastre lookup returns parcel boundaries,
                    zoning, and suburb context without individual parcel GV2025 valuation roll
                    values. Confirm your certified municipal valuation notice figure below.
                  </span>
                </p>
              </div>
            )}
          </div>
        )}

        {/* Controls Grid */}
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {/* Market Value Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="rates-valuation-input"
              className={`block text-xs font-semibold uppercase tracking-wider ${subtleTextClass}`}
            >
              Municipal Market Valuation (ZAR)
            </label>
            <input
              id="rates-valuation-input"
              type="number"
              inputMode="decimal"
              min={0}
              step={10000}
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                setSaveNotice('idle');
              }}
              onBlur={() => setTouched(true)}
              placeholder="e.g. 2500000"
              aria-invalid={touched && (isInputInvalid || isInputEmpty)}
              className={`w-full min-h-[44px] rounded-lg border px-3 py-2 font-mono text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${inputSurfaceClass}`}
            />
            {touched && (isInputInvalid || isInputEmpty) && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs font-medium text-state-error pt-1"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isInputEmpty
                    ? 'Enter a property market valuation in ZAR to estimate municipal rates.'
                    : 'Market valuation must be a finite non-negative ZAR amount.'}
                </span>
              </p>
            )}
            {sanityCheck?.suspicious && sanityCheck.reason === 'MILLIONS_SHORTHAND' && sanityCheck.suggestedZar !== null && (
              <div className="pt-1.5">
                <button
                  type="button"
                  onClick={() => handleApplySuggestedZar(sanityCheck.suggestedZar!)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-state-warning/50 bg-state-warning/15 px-3 py-1.5 text-xs font-semibold text-state-warning hover:bg-state-warning/20 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Did you mean R {sanityCheck.suggestedZar.toLocaleString('en-US')}?
                  </span>
                </button>
              </div>
            )}
            {sanityCheck?.suspicious && sanityCheck.reason === 'UNUSUALLY_LOW_ZAR' && (
              <p className="flex items-center gap-1.5 text-xs text-state-warning pt-1">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Valuation is under R 50,000 — check whether a full Rand figure was intended.</span>
              </p>
            )}
          </div>

          {/* Water Meter Size Selector */}
          <div className="space-y-1.5">
            <label
              htmlFor="rates-meter-select"
              className={`block text-xs font-semibold uppercase tracking-wider ${subtleTextClass}`}
            >
              Water Meter Diameter (Annexure 6 Schedule)
            </label>
            <select
              id="rates-meter-select"
              value={meterSizeMm}
              onChange={(e) => setMeterSizeMm(Number(e.target.value) as CoctWaterMeterSizeMm)}
              className={`w-full min-h-[44px] rounded-lg border px-3 py-2 font-mono text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${inputSurfaceClass}`}
            >
              {METER_SIZES_MM.map((size) => (
                <option key={size} value={size}>
                  {size}mm Connection
                </option>
              ))}
            </select>

            <label className="mt-2 inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={includeFixedUtilities}
                onChange={(e) => setIncludeFixedUtilities(e.target.checked)}
                className="h-4 w-4 rounded border-surface-400 text-primary-500 focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
              />
              <span className={subtleTextClass}>
                Include water, sanitation &amp; refuse availability schedule status
              </span>
            </label>
          </div>
        </div>

        {/* Category Segmented Controls */}
        <div className="mt-4 space-y-1.5">
          <span className={`block text-xs font-semibold uppercase tracking-wider ${subtleTextClass}`}>
            Rating Category (FY2026/27 Post-SAPOA Uniform Factors)
          </span>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Property Rating Category">
            {CATEGORY_OPTIONS.map((opt) => {
              const selected = category === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setCategory(opt.id)}
                  className={`flex min-h-[44px] flex-col items-start justify-center rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    selected
                      ? 'border-primary-500 bg-primary-500/15 text-primary-500'
                      : isEditorial
                      ? 'border-surface-700 bg-surface-800/70 text-surface-200 hover:border-surface-600'
                      : 'border-surface-300 bg-surface-50 text-surface-800 hover:border-surface-400'
                  }`}
                >
                  <span className="text-xs font-semibold">{opt.label}</span>
                  <span className="text-[11px] font-mono opacity-85">{opt.factorLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results Panel */}
      {calculation ? (
        <div className={cardShellClass}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-surface-700/20">
            <div>
              <p className={`text-xs uppercase tracking-wider font-semibold ${subtleTextClass}`}>
                Estimated Monthly Property Rates (0% VAT)
              </p>
              <p className="text-2xl sm:text-3xl font-extrabold font-mono text-primary-500">
                {formatZar(calculation.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className={`text-xs uppercase tracking-wider font-semibold ${subtleTextClass}`}>
                Annual Property Rates
              </p>
              <p className={`text-lg font-bold font-mono ${headingTextClass}`}>
                {formatZar(calculation.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
              </p>
            </div>
          </div>

          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-lg border border-surface-700/20 p-3">
              <dt className={subtleTextClass}>Tax Year</dt>
              <dd className={`mt-0.5 font-mono font-semibold ${headingTextClass}`}>
                {calculation.taxYear}
              </dd>
            </div>
            <div className="rounded-lg border border-surface-700/20 p-3">
              <dt className={subtleTextClass}>Rate-in-Rand Factor</dt>
              <dd className={`mt-0.5 font-mono font-semibold ${headingTextClass}`}>
                {calculation.rateFactor}
              </dd>
            </div>
            <div className="rounded-lg border border-surface-700/20 p-3">
              <dt className={subtleTextClass}>Statutory Exemption Applied</dt>
              <dd className={`mt-0.5 font-mono font-semibold ${headingTextClass}`}>
                {formatZar(calculation.exemptValueZar, WHOLE_ZAR_OPTIONS)}
              </dd>
            </div>
            <div className="rounded-lg border border-surface-700/20 p-3">
              <dt className={subtleTextClass}>Rateable Valuation Base</dt>
              <dd className={`mt-0.5 font-mono font-semibold ${headingTextClass}`}>
                {formatZar(calculation.rateableValueZar, WHOLE_ZAR_OPTIONS)}
              </dd>
            </div>
          </dl>

          {calculation.rebateCapExceeded && (
            <div
              role="note"
              className="mt-3 flex items-start gap-2 rounded-lg border border-state-info/30 bg-state-info/10 p-3 text-xs text-state-info"
            >
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Residential exemption of R 620,000 applies only to properties valued at R 8,000,000 or
                below; properties above the statutory cap are rated on full market value.
              </span>
            </div>
          )}

          {/* Fixed Utilities Gate Status */}
          {includeFixedUtilities && (
            <div className="mt-4 rounded-lg border border-state-warning/35 bg-state-warning/10 p-3.5 text-xs">
              <div className="flex items-start gap-2.5">
                <Droplets className="h-4 w-4 shrink-0 text-state-warning mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-state-warning flex items-center gap-2">
                    <span>
                      Fixed Water, Sanitation &amp; Refuse ({meterSizeMm}mm):{' '}
                      {calculation.utilitiesStatus === 'VERIFIED'
                        ? 'Verified Schedule Included'
                        : 'Pending Primary Annexure 6 PDF'}
                    </span>
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  </p>
                  <p className={subtleTextClass}>
                    {calculation.utilitiesStatus === 'VERIFIED'
                      ? `Fixed utilities added: R ${(calculation.totalFixedUtilitiesInclVatZar ?? 0).toFixed(2)}/mo incl. 15% VAT.`
                      : 'Fixed water, sanitation, and refuse availability charges are excluded from numeric totals until verified against the primary City of Cape Town FY2026/27 Annexure 6 tariff PDF.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Toggleable STR Commercial Reclassification Delta Panel */}
          <div
            className={`mt-4 rounded-lg border p-3.5 ${
              isEditorial
                ? 'border-surface-700 bg-surface-800/50'
                : 'border-surface-200 bg-surface-100/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-primary-500" aria-hidden="true" />
                <div>
                  <p className={`text-xs font-bold ${headingTextClass}`}>
                    Short-Term Rental (STR) Commercial Rates Exposure
                  </p>
                  <p className={`text-[11px] ${subtleTextClass}`}>
                    Compare Residential vs Commercial FY2026/27 rates if reclassified for hospitality use
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-expanded={showStrReclassificationDelta}
                onClick={() => setShowStrReclassificationDelta((prev) => !prev)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  showStrReclassificationDelta
                    ? 'border-primary-500 bg-primary-500/15 text-primary-500'
                    : isEditorial
                    ? 'border-surface-600 bg-surface-800 text-surface-100 hover:bg-surface-700'
                    : 'border-surface-300 bg-surface-50 text-surface-800 hover:bg-surface-200/70'
                }`}
              >
                <span>{showStrReclassificationDelta ? 'Hide STR Reclassification Delta' : 'Compare STR Reclassification Delta'}</span>
              </button>
            </div>

            {showStrReclassificationDelta && strRatesDelta && (
              <div className="mt-4 space-y-3 border-t border-surface-700/20 pt-3.5">
                {/* Side-by-side Residential vs Commercial cards */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div
                    className={`rounded-lg border p-3.5 ${
                      isEditorial
                        ? 'border-surface-700 bg-surface-900/70'
                        : 'border-surface-200 bg-surface-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[11px] font-bold uppercase tracking-wider ${subtleTextClass}`}>
                        Residential Rating (FY2026/27)
                      </span>
                      <span className="rounded bg-state-success/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-state-success">
                        {strRatesDelta.fy2026_27.residential.rateFactor}
                      </span>
                    </div>
                    <p className={`mt-1.5 text-xl font-extrabold font-mono ${headingTextClass}`}>
                      {formatZar(strRatesDelta.fy2026_27.residential.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
                    </p>
                    <p className={`text-xs font-mono ${subtleTextClass}`}>
                      {formatZar(strRatesDelta.fy2026_27.residential.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo • Exempt:{' '}
                      {formatZar(strRatesDelta.fy2026_27.residential.exemptValueZar, WHOLE_ZAR_OPTIONS)}
                    </p>
                  </div>

                  <div
                    className={`rounded-lg border p-3.5 ${
                      isEditorial
                        ? 'border-state-warning/40 bg-state-warning/10'
                        : 'border-state-warning/40 bg-state-warning/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-state-warning">
                        Commercial Rating (FY2026/27)
                      </span>
                      <span className="rounded bg-state-warning/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-state-warning">
                        {strRatesDelta.fy2026_27.commercial.rateFactor}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xl font-extrabold font-mono text-state-warning">
                      {formatZar(strRatesDelta.fy2026_27.commercial.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
                    </p>
                    <p className={`text-xs font-mono ${subtleTextClass}`}>
                      {formatZar(strRatesDelta.fy2026_27.commercial.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo • No residential rebate
                    </p>
                  </div>
                </div>

                {/* Delta & Multiplier Summary Bar */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                    isEditorial
                      ? 'border-primary-500/35 bg-primary-500/10'
                      : 'border-primary-500/30 bg-primary-50'
                  }`}
                >
                  <div>
                    <span className={`block text-[11px] font-semibold uppercase tracking-wider ${subtleTextClass}`}>
                      Annual Commercial Reclassification Delta
                    </span>
                    <span className={`text-base font-extrabold font-mono ${headingTextClass}`}>
                      +{formatZar(strRatesDelta.fy2026_27.annualDeltaZar, WHOLE_ZAR_OPTIONS)}/yr
                    </span>
                    <span className={`ml-2 font-mono text-xs ${subtleTextClass}`}>
                      (+{formatZar(strRatesDelta.fy2026_27.monthlyDeltaZar, WHOLE_ZAR_OPTIONS)}/mo)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {strRatesDelta.fy2026_27.rateMultiplier !== null && (
                      <span className="rounded-full border border-state-warning/35 bg-state-warning/15 px-2.5 py-1 font-mono text-xs font-bold text-state-warning">
                        {strRatesDelta.fy2026_27.rateMultiplier.toFixed(2)}x Commercial Multiplier
                      </span>
                    )}
                  </div>
                </div>

                {/* FY2025 Baseline Comparison */}
                <p className={`text-[11px] font-mono ${subtleTextClass}`}>
                  FY2025/26 baseline comparison: Residential{' '}
                  {formatZar(strRatesDelta.fy2025Baseline.residentialAnnualZar, WHOLE_ZAR_OPTIONS)}/yr vs Commercial{' '}
                  {formatZar(strRatesDelta.fy2025Baseline.commercialAnnualZar, WHOLE_ZAR_OPTIONS)}/yr (Delta:{' '}
                  +{formatZar(strRatesDelta.fy2025Baseline.annualDeltaZar, WHOLE_ZAR_OPTIONS)}/yr
                  {strRatesDelta.fy2025Baseline.rateMultiplier !== null
                    ? `, ${strRatesDelta.fy2025Baseline.rateMultiplier.toFixed(2)}x`
                    : ''}
                  ).
                </p>

                {/* CoCT Budget & High Court SAPOA Notices */}
                <div className="space-y-1 rounded-lg border border-state-info/30 bg-state-info/10 p-3 text-[11px]">
                  {strRatesDelta.notices.map((note, idx) => (
                    <p key={idx} className={subtleTextClass}>
                      • {note}
                    </p>
                  ))}
                </div>

                {/* Parcel Zoning Inspection Handoff */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className={`text-[11px] ${subtleTextClass}`}>
                    Need base zoning, DMS Item 137 parking, and seasonal STR yield underwriting?
                  </span>
                  <Link
                    to="/app/map"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-primary-500/40 bg-primary-500/10 px-3 py-1.5 text-xs font-semibold text-primary-500 hover:bg-primary-500/20 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Inspect Full Parcel Zoning &amp; STR Workbench</span>
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Save / Export / Workspace CTA & Unauthorized State */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-surface-700/20">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveSnapshot}
                disabled={awaitingAuthForSave}
                aria-busy={awaitingAuthForSave || undefined}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-800 disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {awaitingAuthForSave ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{awaitingAuthForSave ? 'Checking session...' : 'Save Estimate Snapshot'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyShareableLink()}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  isEditorial
                    ? 'border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700'
                    : 'border-surface-300 bg-surface-50 text-surface-800 hover:bg-surface-200/70'
                }`}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>Copy shareable link</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={isExportingPdf}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] disabled:opacity-50 ${
                  isEditorial
                    ? 'border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700'
                    : 'border-surface-300 bg-surface-50 text-surface-800 hover:bg-surface-200/70'
                }`}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={isExportingPdf}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] disabled:opacity-50 ${
                  isEditorial
                    ? 'border-primary-500/50 bg-primary-500/15 text-primary-300 hover:bg-primary-500/25'
                    : 'border-primary-500/40 bg-primary-50 text-primary-700 hover:bg-primary-100'
                }`}
              >
                {isExportingPdf ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FileText className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isExportingPdf ? 'Building PDF...' : 'Export PDF'}</span>
              </button>

              {isEditorial && onRequestDossier && (
                <button
                  type="button"
                  onClick={() =>
                    onRequestDossier({
                      erfNumber: handoffErf,
                      suburb: handoffSuburb,
                    })
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary-500 bg-primary-600 px-4 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Order Property Dossier (from R{DOSSIER_TIERS.TIER_1_FACTUAL.priceZar})
                  </span>
                </button>
              )}

              {isEditorial && (
                <Link
                  to={buildMapParcelPath(handoffErf)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 px-4 py-2 text-xs font-medium text-surface-200 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Open Live Parcel Map
                </Link>
              )}

              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-300 px-4 py-2 text-xs font-medium hover:bg-surface-200/60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Close Calculator
                </button>
              )}
            </div>

            {resolvedUiState === 'unauthorized' && (
              <div
                role="status"
                className="flex flex-wrap items-center gap-2 text-xs text-state-warning"
              >
                <span>
                  Sign in to save your estimate snapshot to this browser&apos;s local storage. Your
                  inputs will be restored automatically when you return.
                </span>
                <Link
                  to="/sign-in"
                  state={{ from: signInReturnLocation }}
                  onClick={handlePreparePendingSaveForSignIn}
                  className="inline-flex min-h-[44px] items-center font-semibold text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Sign in
                </Link>
              </div>
            )}
            {saveNotice === 'saved' && (
              <p role="status" className="text-xs font-medium text-state-success">
                Snapshot saved to this browser&apos;s local workspace storage.
              </p>
            )}
          </div>

          {/* Saved Snapshots Comparison Strip */}
          {savedSnapshots.length > 0 && (
            <div
              aria-label="Saved rates snapshots comparison"
              className={`mt-4 rounded-lg border p-3.5 space-y-2.5 ${
                isEditorial
                  ? 'border-surface-700 bg-surface-800/60'
                  : 'border-surface-200 bg-surface-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-bold uppercase tracking-wider ${subtleTextClass}`}>
                  Saved Snapshots ({savedSnapshots.length}/{MAX_SAVED_SNAPSHOTS})
                </span>
                <span className={`text-[11px] ${subtleTextClass}`}>
                  Compare valuations &amp; categories
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {savedSnapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className={`rounded-lg border p-2.5 text-xs flex flex-col justify-between gap-2 ${
                      isEditorial
                        ? 'border-surface-700 bg-surface-900/70'
                        : 'border-surface-200 bg-surface-100/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleLoadSnapshot(snap)}
                        className="text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <p className={`font-mono font-bold ${headingTextClass}`}>
                          {formatZar(snap.marketValueZar, WHOLE_ZAR_OPTIONS)}
                        </p>
                        <p className={`text-[11px] capitalize ${subtleTextClass}`}>
                          {snap.category} • {snap.meterSizeMm}mm
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveSnapshot(snap.id)}
                        aria-label={`Remove saved snapshot ${formatZar(snap.marketValueZar, WHOLE_ZAR_OPTIONS)} ${snap.category}`}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                          isEditorial
                            ? 'text-surface-400 hover:bg-surface-800 hover:text-state-error'
                            : 'text-surface-500 hover:bg-surface-200 hover:text-state-error'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex items-baseline justify-between border-t border-surface-700/15 pt-1.5 font-mono">
                      <span className="font-bold text-primary-500">
                        {formatZar(snap.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo
                      </span>
                      <span className={`text-[11px] ${subtleTextClass}`}>
                        {formatZar(snap.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Disclaimers */}
          <ul className={`mt-4 space-y-1 text-[11px] leading-relaxed ${subtleTextClass}`}>
            {calculation.disclaimers.map((line, idx) => (
              <li key={idx}>• {line}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className={cardShellClass}>
          <p className={`text-sm font-medium ${headingTextClass}`}>
            No valid valuation entered yet
          </p>
          <p className={`mt-1 text-xs ${subtleTextClass}`}>
            Enter a non-negative market value in ZAR above to compute City of Cape Town FY2026/27
            municipal rates immediately.
          </p>
        </div>
      )}
    </section>
  );
};
