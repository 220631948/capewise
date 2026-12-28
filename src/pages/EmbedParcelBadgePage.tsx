/**
 * ============================================================
 * FILE: src/pages/EmbedParcelBadgePage.tsx
 * PURPOSE:
 *   Compact, standalone embeddable estate agency badge widget mounted at
 *   /embed/parcel/:sg26. Designed to render inside third-party HTTPS listing
 *   pages via <iframe> with dedicated embed CSP framing permissions.
 *
 * RESPONSIBILITIES:
 *   - Fetch POPIA-redacted, commercial-clearance-compliant parcel facts from
 *     GET /api/public/parcel/:sg26
 *   - Render the compact "CapeWise Erf & Rates Badge" showing erf number,
 *     suburb, extent, zoning summary, indicative FY2025 rates estimate, and
 *     "Powered by CapeWise" attribution
 *   - Provide 1-click CTAs to R199 Factual Snapshot, R450 Feasibility Dossier,
 *     and /pilot lead capture opening in a top-level browser tab
 *
 * ARCHITECTURE ROLE:
 *   Standalone public embed route mounted outside PublicLayout in src/App.tsx
 *   so third-party listing iframes never inherit full site header/footer chrome.
 *
 * KEY ELEMENTS:
 *   - EmbedParcelBadgePage
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - lucide-react
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/publicShareLinks (buildPublicParcelScorecardUrl)
 *
 * DATA FLOW:
 *   Input: :sg26 route param
 *   Output: Compact read-only badge UI with top-level attribution & checkout links
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import {
  AlertTriangle,
  Building2,
  Calculator,
  ExternalLink,
  MapPin,
  RefreshCw,
  Ruler,
  ShieldCheck,
} from 'lucide-react';
import { resolveApiUrl } from '@/utils/apiConfig';
import { buildPublicParcelScorecardUrl } from '@/utils/publicShareLinks';
import { useRouteMeta } from '@/hooks/useRouteMeta';

interface EmbedParcelData {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  extentM2: number | null;
  zoning: string;
  zoningSummary: {
    code: string;
    name: string;
  } | null;
  indicativeRates: {
    fiscalYear: string;
    benchmarkValuationZar: number;
    estimatedMonthlyPerBenchmarkZar: number;
    summaryLine: string;
  };
}

type LoadState = 'loading' | 'success' | 'not_found' | 'error';

export const EmbedParcelBadgePage: React.FC = () => {
  const { sg26 = '' } = useParams<{ sg26: string }>();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [parcel, setParcel] = useState<EmbedParcelData | null>(null);
  const [retryCount, setRetryCount] = useState<number>(0);

  useRouteMeta({
    title: parcel
      ? `Erf ${parcel.erfNumber}, ${parcel.suburb} — CapeWise Erf & Rates Badge`
      : 'CapeWise Erf & Rates Badge',
    description:
      'Compact POPIA-safe Cape Town erf, zoning, and indicative FY2025 rates badge powered by CapeWise.',
  });

  const loadParcel = useCallback(async (signal?: AbortSignal) => {
    const cleaned = sg26.trim();
    if (!cleaned) {
      setLoadState('not_found');
      return;
    }
    setLoadState('loading');
    try {
      const response = await fetch(
        resolveApiUrl(`/api/public/parcel/${encodeURIComponent(cleaned)}`),
        { signal },
      );
      if (response.status === 404 || response.status === 400) {
        setParcel(null);
        setLoadState('not_found');
        return;
      }
      if (!response.ok) {
        throw new Error('Parcel badge unavailable');
      }
      const data = (await response.json()) as EmbedParcelData;
      setParcel(data);
      setLoadState('success');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setParcel(null);
      setLoadState('error');
    }
  }, [sg26]);

  useEffect(() => {
    const controller = new AbortController();
    void loadParcel(controller.signal);
    return () => controller.abort();
  }, [loadParcel, retryCount]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const scorecardUrl = buildPublicParcelScorecardUrl(origin, parcel?.sg26Code || sg26);
  const factualUrl = `${scorecardUrl}?checkout=TIER_1_FACTUAL`;
  const feasibilityUrl = `${scorecardUrl}?checkout=TIER_2_FEASIBILITY`;
  const leadUrl = `${origin}/pilot?intent=single_dossier&erf=${encodeURIComponent(
    parcel?.erfNumber || sg26,
  )}&source=agency_embed`;

  return (
    <section
      aria-label="CapeWise Erf & Rates Badge"
      className="min-h-screen bg-canvas text-fg-primary p-3 flex items-center justify-center"
    >
      <article className="w-full max-w-[440px] rounded-xl border border-border-default bg-elevated p-4 space-y-3 shadow-sm">
        <header className="flex items-center justify-between gap-2 border-b border-border-default pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-primary-600 text-fg-on-primary flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-fg-primary truncate">
                CapeWise Erf &amp; Rates Badge
              </h1>
              <p className="text-[11px] text-fg-secondary truncate">
                Verified public cadastre &amp; FY2025 rates context
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-state-success-bg border border-state-success-border px-2 py-0.5 text-[10px] font-semibold text-state-success shrink-0">
            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
            POPIA Safe
          </span>
        </header>

        {loadState === 'loading' && (
          <div role="status" aria-live="polite" className="py-5 space-y-2">
            <div className="h-4 w-40 rounded bg-muted" />
            <div className="grid grid-cols-3 gap-2">
              <div className="h-14 rounded-lg bg-muted" />
              <div className="h-14 rounded-lg bg-muted" />
              <div className="h-14 rounded-lg bg-muted" />
            </div>
            <p className="text-xs text-fg-secondary">Loading erf facts…</p>
          </div>
        )}

        {loadState === 'not_found' && (
          <div className="py-4 text-center space-y-2">
            <p className="text-xs font-semibold text-fg-primary">
              Parcel record not found ({sg26 || 'unknown'})
            </p>
            <a
              href={leadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[36px] items-center justify-center rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-fg-on-primary hover:bg-primary-700 focus-ring"
            >
              Request Manual Verification
            </a>
          </div>
        )}

        {loadState === 'error' && (
          <div role="alert" className="rounded-lg border border-state-error-border bg-state-error-bg p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
              <AlertTriangle className="w-4 h-4 text-state-error shrink-0" aria-hidden="true" />
              Unable to load live erf facts right now
            </div>
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border-default bg-elevated px-3 py-1.5 text-xs font-semibold text-fg-primary hover:bg-muted focus-ring"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {loadState === 'success' && parcel && (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-bold text-fg-primary truncate">
                {parcel.erfNumber ? `Erf ${parcel.erfNumber}` : parcel.sg26Code} · {parcel.suburb}
              </p>
              <span className="font-mono text-[10px] text-fg-secondary shrink-0">
                {parcel.sg26Code}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-border-default bg-muted p-2">
                <div className="flex items-center gap-1 text-[10px] text-fg-secondary">
                  <Ruler className="w-3 h-3 text-primary-500" aria-hidden="true" />
                  Extent
                </div>
                <p className="text-xs font-bold text-fg-primary mt-0.5">
                  {parcel.extentM2 !== null
                    ? `${parcel.extentM2.toLocaleString('en-ZA')} m²`
                    : 'N/A'}
                </p>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-2">
                <div className="flex items-center gap-1 text-[10px] text-fg-secondary">
                  <Building2 className="w-3 h-3 text-primary-500" aria-hidden="true" />
                  Zoning
                </div>
                <p className="text-xs font-bold text-fg-primary mt-0.5 truncate" title={parcel.zoningSummary?.name || parcel.zoning}>
                  {parcel.zoning}
                </p>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-2">
                <div className="flex items-center gap-1 text-[10px] text-fg-secondary">
                  <Calculator className="w-3 h-3 text-primary-500" aria-hidden="true" />
                  Rates est.
                </div>
                <p className="text-xs font-bold text-fg-primary mt-0.5">
                  ~R{parcel.indicativeRates.estimatedMonthlyPerBenchmarkZar.toLocaleString('en-ZA')}/m
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={factualUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex min-h-[36px] items-center justify-center rounded-lg border border-border-default bg-muted px-2.5 py-1.5 text-xs font-semibold text-fg-primary hover:bg-canvas focus-ring"
              >
                R199 Snapshot
              </a>
              <a
                href={feasibilityUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex min-h-[36px] items-center justify-center rounded-lg bg-primary-600 px-2.5 py-1.5 text-xs font-semibold text-fg-on-primary hover:bg-primary-700 focus-ring"
              >
                R450 Dossier
              </a>
            </div>
          </>
        )}

        <footer className="flex items-center justify-between gap-2 border-t border-border-default pt-2 text-[11px] text-fg-secondary">
          <a
            href={scorecardUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[28px] items-center gap-1 font-semibold text-primary-500 hover:underline focus-ring rounded"
          >
            Powered by CapeWise
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
          <a
            href={leadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[28px] items-center text-fg-secondary hover:text-fg-primary hover:underline focus-ring rounded"
          >
            Request Dossier
          </a>
        </footer>
      </article>
    </section>
  );
};
