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
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/services/SpatialComputationService
 *   - @/components/property/coctUtilityTariffs
 *   - @/config/complianceFlags
 *
 * DATA FLOW:
 *   Input: optional initialValuationZar, initialCategory, variant, uiFlagsOverride
 *   Output: 0ms post-SAPOA rates schedule, statutory rebates/VAT disclosures
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Created for Slice 1A post-SAPOA CoCT FY2026/27 rates launch.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 out of this component (reserved for .public-editorial pages).
 *   - Spell out statutory sections; never render governance markers or §N tokens.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  UserPlus,
} from 'lucide-react';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  checkValuationSanityZar,
  computeCoctRates,
  type CoctRatesCategory,
} from '@/services/SpatialComputationService';
import type { CoctWaterMeterSizeMm } from '@/components/property/coctUtilityTariffs';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  exportRatesCsv,
  exportRatesPdf,
  type RatesSnapshotRecord,
} from '@/services/proformaExportService';
import { useToast } from '@/components/ui/useToast';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { formatZar } from '@/utils/formatters';
import { persistReturnDestination } from '@/utils/returnPath';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;
const MAX_SAVED_SNAPSHOTS = 5;
export const RATES_CALCULATOR_DRAFT_KEY = 'capewise:rates-calculator:draft';

export interface RatesCalculatorDraft {
  marketValueZar: number;
  category: CoctRatesCategory;
  meterSizeMm: CoctWaterMeterSizeMm;
  includeFixedUtilities: boolean;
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
  zoning?: string;
  uiFlagsOverride?: Partial<RatesUiFlags>;
  onClose?: () => void;
}

const METER_SIZES_MM: CoctWaterMeterSizeMm[] = [15, 20, 25, 40, 50, 80, 100, 150];

export function readRatesCalculatorDraft(): RatesCalculatorDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage?.getItem(RATES_CALCULATOR_DRAFT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const marketValueZar = Number(obj.marketValueZar);
    if (!Number.isFinite(marketValueZar) || marketValueZar < 0) return null;
    const category: CoctRatesCategory = isValidCategory(obj.category)
      ? obj.category
      : 'residential';
    const meterCandidate = Number(obj.meterSizeMm);
    const meterSizeMm = (
      METER_SIZES_MM.includes(meterCandidate as CoctWaterMeterSizeMm) ? meterCandidate : 15
    ) as CoctWaterMeterSizeMm;
    const includeFixedUtilities =
      typeof obj.includeFixedUtilities === 'boolean' ? obj.includeFixedUtilities : true;
    return {
      marketValueZar,
      category,
      meterSizeMm,
      includeFixedUtilities,
    };
  } catch {
    return null;
  }
}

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
    label: 'Commercial / Business & Industrial',
    factorLabel: `Rate-in-Rand ${COCT_POST_SAPOA_2026_27_FACTORS.commercial}`,
  },
];

function inferCategoryFromZoning(zoning?: string): CoctRatesCategory {
  if (!zoning) return 'residential';
  const upper = zoning.toUpperCase();
  if (
    /(?:^|[\s\-_/])(GB|MU|GI|LB|CI|BUS|COM|IND)(?:[\d\s\-_/]|$)|\bINDUSTRIAL\b|\bCOMMERCIAL\b|\bBUSINESS\b/.test(
      upper
    ) &&
    !/\bSINGLE RESIDENTIAL\b/.test(upper)
  ) {
    return 'commercial';
  }
  return 'residential';
}

export const RatesCalculatorPanel: React.FC<RatesCalculatorPanelProps> = ({
  variant = 'workspace',
  initialValuationZar,
  initialCategory,
  initialMeterSizeMm = 15,
  erfNumber,
  zoning,
  uiFlagsOverride,
  onClose,
}) => {
  const isEditorial = variant === 'editorial';
  const location = useLocation();
  const authContext = useOptionalAuth();
  const authUser = authContext?.user ?? null;

  const initialDraft = useMemo(() => {
    const searchParams = new URLSearchParams(location.search);
    const hasUrlPrefill = searchParams.has('val') || searchParams.has('cat');
    if (hasUrlPrefill || erfNumber || initialValuationZar !== undefined) {
      return null;
    }
    return readRatesCalculatorDraft();
    // Hydrate once on mount from sessionStorage draft when URL query params are absent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const defaultValuationZar = initialValuationZar ?? 2_500_000;

  const [rawInput, setRawInput] = useState<string>(() => {
    if (initialDraft) return String(initialDraft.marketValueZar);
    return Number.isFinite(defaultValuationZar) && defaultValuationZar >= 0
      ? String(defaultValuationZar)
      : '';
  });
  const [category, setCategory] = useState<CoctRatesCategory>(
    () => initialDraft?.category ?? initialCategory ?? inferCategoryFromZoning(zoning)
  );
  const [meterSizeMm, setMeterSizeMm] = useState<CoctWaterMeterSizeMm>(
    () => initialDraft?.meterSizeMm ?? initialMeterSizeMm
  );
  const [includeFixedUtilities, setIncludeFixedUtilities] = useState<boolean>(
    () => initialDraft?.includeFixedUtilities ?? true
  );
  const [touched, setTouched] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [saveNotice, setSaveNotice] = useState<'idle' | 'unauthorized' | 'saved'>('idle');
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [retryCount, setRetryCount] = useState<number>(0);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [savedSnapshots, setSavedSnapshots] = useState<RatesSnapshotRecord[]>(() =>
    readRatesSnapshots(erfNumber)
  );
  const { toast } = useToast();

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSavedSnapshots(readRatesSnapshots(erfNumber));
  }, [erfNumber]);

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

  const persistDraftNow = useCallback(() => {
    if (typeof window === 'undefined' || !calculation) return;
    try {
      window.sessionStorage?.setItem(
        RATES_CALCULATOR_DRAFT_KEY,
        JSON.stringify({
          marketValueZar: calculation.marketValueZar,
          category,
          meterSizeMm,
          includeFixedUtilities,
        })
      );
    } catch {
      // Ignore restricted storage environments cleanly
    }
  }, [calculation, category, meterSizeMm, includeFixedUtilities]);

  // URL / local persistence strictly debounced >= 2000ms (never blocks 0ms math)
  useEffect(() => {
    if (typeof window === 'undefined' || !calculation) return;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(() => {
      persistDraftNow();
    }, 2000);

    return () => {
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
      }
    };
  }, [calculation, persistDraftNow]);

  useEffect(() => {
    if (authUser && saveNotice === 'unauthorized') {
      setSaveNotice('idle');
    }
  }, [authUser, saveNotice]);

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

  const handleSaveSnapshot = () => {
    if (variant === 'editorial' && !authUser) {
      persistDraftNow();
      setSaveNotice('unauthorized');
      return;
    }
    if (!calculation) return;
    try {
      const existing = readRatesSnapshots(erfNumber);
      const nextRecord: RatesSnapshotRecord = {
        id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        erfNumber: erfNumber ?? null,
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
        getRatesSnapshotStorageKey(erfNumber),
        JSON.stringify(updated)
      );
      setSavedSnapshots(updated);
      setSaveNotice('saved');
    } catch {
      setSaveNotice('unauthorized');
    }
  };

  const handleRemoveSnapshot = (snapshotId: string) => {
    const updated = savedSnapshots.filter((item) => item.id !== snapshotId);
    setSavedSnapshots(updated);
    try {
      const key = getRatesSnapshotStorageKey(erfNumber);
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
        erfNumber: erfNumber ?? null,
        zoning: zoning ?? null,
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
        erfNumber: erfNumber ?? null,
        zoning: zoning ?? null,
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
                {erfNumber ? ` Parcel context: Erf ${erfNumber}` : ''}
                {zoning ? ` (${zoning})` : ''}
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
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Property Rating Category">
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

          {/* Save / Export / Workspace CTA & Unauthorized State */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-surface-700/20">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveSnapshot}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Save Estimate Snapshot</span>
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

              {isEditorial && (
                <Link
                  to="/app/map"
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
                className={`w-full rounded-lg border p-3.5 text-xs space-y-3 ${
                  isEditorial
                    ? 'border-state-warning/40 bg-state-warning/10 text-surface-100'
                    : 'border-state-warning/40 bg-state-warning/10 text-surface-900'
                }`}
              >
                <p className="text-state-warning font-medium">
                  Sign up or sign in to save estimate snapshots to your workspace — your calculator draft is preserved. Or order a sealed parcel dossier without signing up.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/sign-up"
                    state={{ from: location }}
                    onClick={() => {
                      persistDraftNow();
                      persistReturnDestination(location);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    <span>Sign Up to Save Snapshot</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      persistDraftNow();
                      setCheckoutOpen(true);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      isEditorial
                        ? 'border-primary-500/50 bg-primary-500/15 text-primary-300 hover:bg-primary-500/25'
                        : 'border-primary-500/40 bg-primary-50 text-primary-700 hover:bg-primary-100'
                    }`}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <span>Order Parcel Dossier</span>
                  </button>
                </div>
              </div>
            )}
            {saveNotice === 'saved' && (
              <p role="status" className="text-xs font-medium text-state-success">
                Snapshot saved to local workspace drafts.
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

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={authUser}
            erfNumber={erfNumber ?? ''}
            suburb=""
            initialProfile="TIER_1_FACTUAL"
          />
        </Suspense>
      )}
    </section>
  );
};
