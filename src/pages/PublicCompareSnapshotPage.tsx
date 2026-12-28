/**
 * ============================================================
 * FILE: src/pages/PublicCompareSnapshotPage.tsx
 * PURPOSE:
 *   Public read-only comparison snapshot page mounted at /share/compare/:token
 *   under PublicLayout. Renders frozen comparison columns, scenario weights,
 *   and deterministic rankings for unauthenticated clients without RequireAuth.
 *
 * RESPONSIBILITIES:
 *   - Fetch immutable redacted snapshot from GET /api/public/compare/:token
 *   - Render Loading, Success, NotFound, Error, and Retry states cleanly
 *   - Display frozen scenario weights, ranked leader summary, accessible
 *     comparison table, and POPIA/commercial-clearance redaction notice
 *   - Provide 1-click conversion into R199/R450 dossier checkout (lazy modal),
 *     /pilot lead capture, and /sign-up workspace onboarding
 *
 * ARCHITECTURE ROLE:
 *   Public route page mounted in src/App.tsx under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - PublicCompareSnapshotPage
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - lucide-react
 *   - @/components/ui/Button
 *   - @/hooks/useRouteMeta
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - Lazy @/components/commercial/CommercialSnapshotCheckoutModal
 *
 * DATA FLOW:
 *   Input: :token route param
 *   Output: Read-only comparison matrix UI and checkout/signup CTAs
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  FileText,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

interface PublicCompareItem {
  id: string;
  type: 'parcel' | 'area';
  label: string;
  suburb: string;
  erfNumber: string | null;
  sg26Code: string | null;
  extentM2: number | null;
  zoning: string | null;
  zoningCategory: string | null;
  maxFloorFactor: number | null;
  maxCoveragePct: number | null;
  maxHeightM: number | null;
  sourceName: string;
  verificationStatus: string;
}

interface PublicCompareScore {
  id: string;
  label: string;
  extent: number | null;
  affordability: number | null;
  evidence: number | null;
  total: number | null;
  rank: number;
  missing: string[];
}

interface PublicCompareSnapshotData {
  token: string;
  title: string;
  createdAt: string;
  expiresAt: string;
  weights: {
    extent: number;
    affordability: number;
    evidence: number;
  };
  items: PublicCompareItem[];
  scores: PublicCompareScore[];
  compliance: {
    commercialClearanceApproved: boolean;
    popiaRedacted: boolean;
    noPiCleared: boolean;
    valuationFieldsRedacted: boolean;
    notice: string;
  };
}

type LoadState = 'loading' | 'success' | 'not_found' | 'error';

export const PublicCompareSnapshotPage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [snapshot, setSnapshot] = useState<PublicCompareSnapshotData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [retryCount, setRetryCount] = useState<number>(0);

  const [checkoutTarget, setCheckoutTarget] = useState<{
    erfNumber: string;
    suburb: string;
    profile: DossierProfile;
  } | null>(null);

  useRouteMeta({
    title: snapshot
      ? `${snapshot.title} — CapeWise Comparison Snapshot`
      : 'Shared Property Comparison — CapeWise GIS',
    description:
      'Read-only Cape Town property comparison snapshot with frozen scenario weights, zoning rules, and verified public cadastral context.',
  });

  const fetchSnapshot = useCallback(async (signal?: AbortSignal) => {
    const cleaned = token.trim();
    if (!cleaned) {
      setLoadState('not_found');
      setSnapshot(null);
      return;
    }
    setLoadState('loading');
    setErrorMessage('');
    try {
      const response = await fetch(
        resolveApiUrl(`/api/public/compare/${encodeURIComponent(cleaned)}`),
        { signal },
      );
      if (response.status === 404 || response.status === 400) {
        setSnapshot(null);
        setLoadState('not_found');
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || 'Could not load shared comparison snapshot.');
      }
      const data = (await response.json()) as PublicCompareSnapshotData;
      setSnapshot(data);
      setLoadState('success');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setSnapshot(null);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load comparison snapshot right now.',
      );
      setLoadState('error');
    }
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchSnapshot(controller.signal);
    return () => controller.abort();
  }, [fetchSnapshot, retryCount]);

  const scoreById = new Map((snapshot?.scores ?? []).map((s) => [s.id, s]));
  const leader = snapshot?.scores?.[0] ?? null;
  const firstParcel = snapshot?.items.find((item) => item.type === 'parcel') ?? null;

  return (
    <div className="bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {loadState === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-4"
          >
            <div className="h-4 w-48 rounded bg-muted" />
            <div className="h-8 w-80 rounded bg-muted" />
            <div className="h-48 rounded-xl bg-muted" />
            <p className="text-sm text-fg-secondary">Loading shared comparison snapshot…</p>
          </div>
        )}

        {loadState === 'not_found' && (
          <section className="rounded-2xl border border-border-default bg-elevated p-8 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-state-warning-bg text-state-warning flex items-center justify-center">
              <Layers className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-fg-primary">Comparison snapshot not found</h1>
            <p className="text-sm text-fg-secondary max-w-lg mx-auto">
              This shared comparison link may have expired or the snapshot token is invalid. Ask the sender for a fresh snapshot link or explore properties directly on CapeWise.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button asChild className="min-h-[44px]">
                <Link to="/app/map">Open Live Map</Link>
              </Button>
              <Button asChild variant="outline" className="min-h-[44px]">
                <Link to="/pilot?source=shared_compare_missing">Request a Dossier</Link>
              </Button>
            </div>
          </section>
        )}

        {loadState === 'error' && (
          <section
            role="alert"
            className="rounded-2xl border border-state-error-border bg-state-error-bg p-6 sm:p-8 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-fg-primary">
                  Unable to load comparison snapshot
                </h1>
                <p className="text-sm text-fg-secondary">{errorMessage}</p>
              </div>
            </div>
            <Button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
              Retry
            </Button>
          </section>
        )}

        {loadState === 'success' && snapshot && (
          <>
            <section className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-state-success-border bg-state-success-bg px-3 py-1 text-xs font-semibold text-state-success">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Frozen Read-Only Comparison Snapshot
                </span>
                <span className="text-xs text-fg-secondary">
                  Captured {new Date(snapshot.createdAt).toLocaleDateString('en-ZA')}
                </span>
              </div>

              <div className="space-y-1">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-fg-primary">
                  {snapshot.title}
                </h1>
                <p className="text-sm text-fg-secondary">{snapshot.compliance.notice}</p>
              </div>

              {/* Frozen Scenario Weights */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                  Scenario Weights:
                </span>
                <span className="rounded-lg border border-border-default bg-muted px-3 py-1 text-xs font-medium text-fg-primary">
                  Extent: {snapshot.weights.extent}/5
                </span>
                <span className="rounded-lg border border-border-default bg-muted px-3 py-1 text-xs font-medium text-fg-primary">
                  Affordability: {snapshot.weights.affordability}/5
                </span>
                <span className="rounded-lg border border-border-default bg-muted px-3 py-1 text-xs font-medium text-fg-primary">
                  Evidence: {snapshot.weights.evidence}/5
                </span>
              </div>

              {leader && (
                <div className="rounded-xl border border-primary-500/30 bg-muted p-4 flex items-center gap-3">
                  <Award className="w-5 h-5 text-primary-500 shrink-0" aria-hidden="true" />
                  <p className="text-sm text-fg-primary">
                    <span className="font-semibold">Top-ranked site:</span> {leader.label}
                    {leader.total !== null ? ` (Score ${leader.total.toFixed(1)}/100)` : ''}
                  </p>
                </div>
              )}
            </section>

            {/* Accessible Comparison Table */}
            <section className="rounded-2xl border border-border-default bg-elevated overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <caption className="sr-only">
                    Frozen side-by-side comparison of candidate Cape Town sites and scenario scores
                  </caption>
                  <thead className="bg-muted border-b border-border-default">
                    <tr>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Site
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Suburb
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Extent (m²)
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Zoning
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Envelope
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Score / Rank
                      </th>
                      <th scope="col" className="py-3.5 px-4 font-semibold text-fg-primary">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default">
                    {snapshot.items.map((item) => {
                      const score = scoreById.get(item.id);
                      const parcelRef = item.sg26Code || item.erfNumber || item.id;
                      return (
                        <tr key={item.id} className="hover:bg-muted/60 transition-colors">
                          <td className="py-4 px-4 font-semibold text-fg-primary">
                            <div>{item.label}</div>
                            {item.sg26Code && (
                              <div className="text-xs font-mono text-fg-secondary mt-0.5">
                                {item.sg26Code}
                              </div>
                            )}
                          </td>
                          <td className="py-4 px-4 text-fg-secondary">{item.suburb}</td>
                          <td className="py-4 px-4 text-fg-primary">
                            {item.extentM2 !== null
                              ? `${item.extentM2.toLocaleString('en-ZA')} m²`
                              : 'Not published'}
                          </td>
                          <td className="py-4 px-4 text-fg-primary">
                            <div>{item.zoning || 'Not published'}</div>
                            {item.zoningCategory && (
                              <div className="text-xs text-fg-secondary">{item.zoningCategory}</div>
                            )}
                          </td>
                          <td className="py-4 px-4 text-xs text-fg-secondary">
                            {[
                              item.maxHeightM !== null ? `H: ${item.maxHeightM}m` : null,
                              item.maxCoveragePct !== null ? `Cov: ${item.maxCoveragePct}%` : null,
                              item.maxFloorFactor !== null ? `FF: ${item.maxFloorFactor}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Per scheme'}
                          </td>
                          <td className="py-4 px-4 text-fg-primary">
                            {score ? (
                              <div>
                                <span className="font-semibold">
                                  #{score.rank}
                                  {score.total !== null ? ` · ${score.total.toFixed(1)}` : ' · Insufficient data'}
                                </span>
                                {score.missing.length > 0 && (
                                  <div className="text-xs text-fg-secondary mt-0.5">
                                    {score.missing.join(', ')}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-fg-secondary">Unscored</span>
                            )}
                          </td>
                          <td className="py-4 px-4">
                            {item.type === 'parcel' ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <Link
                                  to={`/p/${encodeURIComponent(parcelRef)}`}
                                  className="inline-flex min-h-[44px] items-center text-xs font-semibold text-primary-500 hover:underline focus-ring rounded px-1"
                                >
                                  Scorecard
                                </Link>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="min-h-[36px]"
                                  onClick={() =>
                                    setCheckoutTarget({
                                      erfNumber: item.erfNumber || parcelRef,
                                      suburb: item.suburb,
                                      profile: 'TIER_1_FACTUAL',
                                    })
                                  }
                                >
                                  <FileText className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                                  Dossier
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-fg-secondary">Suburb benchmark</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Bottom Conversion Banner */}
            <section className="rounded-2xl border border-border-default bg-elevated p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-fg-primary">
                  Need a full sealed dossier or live workspace?
                </h2>
                <p className="text-sm text-fg-secondary">
                  Order an R199 Factual Snapshot or R450 Feasibility Dossier, or create a CapeWise workspace to run custom scenario weights.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {firstParcel && (
                  <Button
                    type="button"
                    className="min-h-[44px]"
                    onClick={() =>
                      setCheckoutTarget({
                        erfNumber: firstParcel.erfNumber || firstParcel.sg26Code || firstParcel.id,
                        suburb: firstParcel.suburb,
                        profile: 'TIER_2_FEASIBILITY',
                      })
                    }
                  >
                    Order R450 Feasibility Dossier
                  </Button>
                )}
                <Button asChild variant="outline" className="min-h-[44px]">
                  <Link to="/sign-up">
                    Create Workspace
                    <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="ghost" className="min-h-[44px]">
                  <Link to="/pilot?source=shared_compare">Request Dossier</Link>
                </Button>
              </div>
            </section>

            {checkoutTarget && (
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={Boolean(checkoutTarget)}
                  onClose={() => setCheckoutTarget(null)}
                  erfNumber={checkoutTarget.erfNumber}
                  suburb={checkoutTarget.suburb}
                  initialProfile={checkoutTarget.profile}
                />
              </Suspense>
            )}
          </>
        )}
      </div>
    </div>
  );
};
