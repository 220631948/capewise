/**
 * ============================================================
 * FILE: src/components/planning/permitwise/DossierReassessmentPanel.tsx
 * PURPOSE:
 *   Authenticated workspace panel for inspecting zoning scheme amendments
 *   and triggering automated discounted dossier reassessments.
 *
 * RESPONSIBILITIES:
 *   - Load zoning-specific currency deltas from GET /api/permitwise/parcels/:sg26/scheme-currency
 *   - Resolve SG26 cadastral keys from /api/reports/verify/:sealId when only sealId is supplied
 *   - Trigger POST /api/permitwise/dossiers/:sealId/reassess using the caller's Firebase ID token
 *   - Poll PermitwiseJobService status via pollUrl until completion or terminal failure
 *   - Link directly to /verify/:supersededBySealId when a dossier is already superseded
 *   - Render fail-closed inline alerts for 403 FORBIDDEN and 403 TENANT_REQUIRED without leaking tenant metadata
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside the authenticated /app/library workspace shell (LibraryPage "Dossier Refresh" tab)
 *   and targeted by post-sign-in return navigation from /verify/:sealId.
 *
 * KEY ELEMENTS:
 *   - DossierReassessmentPanel (named export)
 *   - formatAmendmentDate (helper)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - @/components/ui/Button, Badge, InlineAlert, InlineLink, Skeleton
 *   - @/services/permitwise/dossierReassessmentClient
 *   - @/services/permitwise/sg26
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: initialSealId, initialSg26, initialZoning (typically from URL search params)
 *   Output: Currency delta display, reassessment job progress, and superseding seal links
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to expose authenticated dossier reassessment inside /app/library.
 *
 * AI AGENT NOTES:
 *   - Use only surface-50..900, primary-*, state-*, and focus-ring tokens (never surface-950 or raw hex).
 *   - Never hardcode reassessment pricing; always display discountedPriceZar returned by the server.
 *   - Never place internal governance markers or engineering jargon in user-facing copy.
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileCheck2,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { InlineLink } from '@/components/ui/InlineLink';
import { Skeleton } from '@/components/ui/Skeleton';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isValidSg26 } from '@/services/permitwise/sg26';
import type { RegulatoryCurrencyReport } from '@/services/permitwise/StatutoryCurrencyService';
import {
  fetchParcelSchemeCurrency,
  formatAffectedFieldLabel,
  formatJobStageLabel,
  pollReassessmentJob,
  triggerDossierReassessment,
  type ReassessmentClientDeps,
  type ReassessmentJobSnapshot,
} from '@/services/permitwise/dossierReassessmentClient';

export interface DossierReassessmentPanelProps {
  initialSealId?: string;
  initialSg26?: string;
  initialZoning?: string;
  clientDeps?: ReassessmentClientDeps;
  pollIntervalMs?: number;
}

type ReassessmentAlertState =
  | { kind: 'forbidden'; message: string }
  | { kind: 'tenant_required'; message: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'not_found'; message: string }
  | { kind: 'offline'; message: string }
  | { kind: 'error'; message: string }
  | null;

export function formatAmendmentDate(iso?: string | null): string | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) {
    return null;
  }
  return new Date(iso).toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const DEFAULT_POLL_INTERVAL_MS = 2000;

export const DossierReassessmentPanel: React.FC<DossierReassessmentPanelProps> = ({
  initialSealId = '',
  initialSg26 = '',
  initialZoning = '',
  clientDeps,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) => {
  const [sealIdInput, setSealIdInput] = useState(initialSealId);
  const [sg26Input, setSg26Input] = useState(initialSg26);
  const [zoningHint, setZoningHint] = useState(initialZoning);

  const [currencyLoading, setCurrencyLoading] = useState(false);
  const [currencyError, setCurrencyError] = useState<string | null>(null);
  const [currencyReport, setCurrencyReport] = useState<RegulatoryCurrencyReport | null>(null);

  const [reassessing, setReassessing] = useState(false);
  const [reassessmentAlert, setReassessmentAlert] = useState<ReassessmentAlertState>(null);
  const [supersededBySealId, setSupersededBySealId] = useState<string | null>(null);
  const [supersededMessage, setSupersededMessage] = useState<string | null>(null);
  const [activePollUrl, setActivePollUrl] = useState<string | null>(null);
  const [jobSnapshot, setJobSnapshot] = useState<ReassessmentJobSnapshot | null>(null);
  const [jobPollError, setJobPollError] = useState<string | null>(null);
  const [acceptedPriceZar, setAcceptedPriceZar] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadSchemeCurrency = useCallback(
    async (params: { sealId?: string; sg26?: string; zoning?: string }) => {
      const cleanSeal = params.sealId?.trim() || '';
      let resolvedSg26 = params.sg26?.trim().toUpperCase() || '';
      let resolvedZoning = params.zoning?.trim().toUpperCase() || '';

      setCurrencyLoading(true);
      setCurrencyError(null);
      setReassessmentAlert(null);

      try {
        // Resolve parcel SG26 from public verification metadata when only sealId is supplied
        if (!isValidSg26(resolvedSg26) && cleanSeal) {
          const fetchImpl = clientDeps?.fetchImpl ?? fetch;
          const verifyRes = await fetchImpl(
            resolveApiUrl(`/api/reports/verify/${encodeURIComponent(cleanSeal)}`),
            { headers: { Accept: 'application/json' } },
          );
          if (verifyRes.ok) {
            const verifyData = await verifyRes.json();
            if (typeof verifyData?.parcelId === 'string' && isValidSg26(verifyData.parcelId)) {
              resolvedSg26 = verifyData.parcelId.trim().toUpperCase();
              if (mountedRef.current) setSg26Input(resolvedSg26);
            }
            if (!resolvedZoning && typeof verifyData?.zoningCode === 'string') {
              resolvedZoning = verifyData.zoningCode.trim().toUpperCase();
              if (mountedRef.current) setZoningHint(resolvedZoning);
            }
            if (typeof verifyData?.statutoryCurrency?.supersededBySealId === 'string') {
              if (mountedRef.current) {
                setSupersededBySealId(verifyData.statutoryCurrency.supersededBySealId);
              }
            }
          }
        }

        if (!isValidSg26(resolvedSg26)) {
          if (mountedRef.current) {
            setCurrencyReport(null);
            setCurrencyError(
              'Enter a valid 18–26 character SG26 cadastral key to inspect zoning scheme amendments.',
            );
          }
          return;
        }

        const outcome = await fetchParcelSchemeCurrency(
          resolvedSg26,
          {
            sealId: cleanSeal || undefined,
            zoning: resolvedZoning || undefined,
          },
          clientDeps,
        );

        if (!mountedRef.current) return;

        if (outcome.kind === 'ok') {
          setCurrencyReport(outcome.report);
          setSupersededBySealId(outcome.report.supersededBySealId || null);
          setCurrencyError(null);
        } else if (outcome.kind === 'invalid_sg26') {
          setCurrencyReport(null);
          setCurrencyError('Enter a valid 18–26 character SG26 cadastral key.');
        } else if (outcome.kind === 'offline') {
          setCurrencyReport(null);
          setCurrencyError('You appear to be offline. Reconnect to inspect zoning scheme currency.');
        } else {
          setCurrencyReport(null);
          setCurrencyError(outcome.message);
        }
      } catch {
        if (mountedRef.current) {
          setCurrencyReport(null);
          setCurrencyError('Unable to inspect zoning scheme currency right now. Please retry.');
        }
      } finally {
        if (mountedRef.current) {
          setCurrencyLoading(false);
        }
      }
    },
    [clientDeps],
  );

  // Sync URL-supplied params and auto-load on mount/navigation
  useEffect(() => {
    setSealIdInput(initialSealId);
    setSg26Input(initialSg26);
    setZoningHint(initialZoning);

    if (initialSg26.trim() || initialSealId.trim()) {
      void loadSchemeCurrency({
        sealId: initialSealId,
        sg26: initialSg26,
        zoning: initialZoning,
      });
    }
  }, [initialSealId, initialSg26, initialZoning, loadSchemeCurrency]);

  // Poll reassessment job progress while activePollUrl is set
  useEffect(() => {
    if (!activePollUrl) return;

    let cancelled = false;

    const runPoll = async () => {
      const outcome = await pollReassessmentJob(activePollUrl, clientDeps);
      if (cancelled || !mountedRef.current) return;

      if (outcome.kind === 'ok') {
        setJobSnapshot(outcome.job);
        setJobPollError(null);

        if (outcome.job.status === 'QUEUED' || outcome.job.status === 'RUNNING') {
          const delayMs =
            typeof outcome.job.retryAfterSeconds === 'number' && outcome.job.retryAfterSeconds > 0
              ? Math.min(pollIntervalMs, outcome.job.retryAfterSeconds * 1000)
              : pollIntervalMs;
          pollTimerRef.current = setTimeout(() => {
            void runPoll();
          }, delayMs);
        } else {
          setActivePollUrl(null);
        }
      } else if (outcome.kind === 'unauthorized' || outcome.kind === 'not_found') {
        setJobPollError(outcome.message);
        setActivePollUrl(null);
      } else {
        setJobPollError(
          outcome.kind === 'offline'
            ? 'Connection paused while tracking reassessment progress.'
            : outcome.message,
        );
        pollTimerRef.current = setTimeout(() => {
          void runPoll();
        }, pollIntervalMs);
      }
    };

    void runPoll();

    return () => {
      cancelled = true;
      clearPollTimer();
    };
  }, [activePollUrl, clientDeps, pollIntervalMs, clearPollTimer]);

  const handleCheckCurrencySubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void loadSchemeCurrency({
      sealId: sealIdInput,
      sg26: sg26Input,
      zoning: zoningHint,
    });
  };

  const handleRunReassessment = async () => {
    const cleanSeal = sealIdInput.trim();
    if (!cleanSeal) {
      setReassessmentAlert({
        kind: 'error',
        message: 'Enter a dossier seal code before running a reassessment.',
      });
      return;
    }

    clearPollTimer();
    setReassessing(true);
    setReassessmentAlert(null);
    setSupersededMessage(null);
    setJobPollError(null);
    setJobSnapshot(null);
    setActivePollUrl(null);

    try {
      const outcome = await triggerDossierReassessment(cleanSeal, clientDeps);
      if (!mountedRef.current) return;

      switch (outcome.kind) {
        case 'accepted': {
          const { result } = outcome;
          if (typeof result.discountedPriceZar === 'number') {
            setAcceptedPriceZar(result.discountedPriceZar);
          }
          setJobSnapshot({
            jobId: result.jobId || 'pending',
            status: 'QUEUED',
            currentStage: 'QUEUED',
            stageProgressPercent: 0,
            sg26: sg26Input.trim().toUpperCase() || currencyReport?.sg26,
          });
          if (result.pollUrl) {
            setActivePollUrl(result.pollUrl);
          }
          break;
        }
        case 'already_superseded': {
          setSupersededBySealId(outcome.result.supersededBySealId || null);
          setSupersededMessage(
            outcome.result.message ||
              'This dossier has already been superseded by a newer reassessment.',
          );
          break;
        }
        case 'forbidden':
          setReassessmentAlert({ kind: 'forbidden', message: outcome.message });
          break;
        case 'tenant_required':
          setReassessmentAlert({ kind: 'tenant_required', message: outcome.message });
          break;
        case 'unauthorized':
          setReassessmentAlert({ kind: 'unauthorized', message: outcome.message });
          break;
        case 'not_found':
          setReassessmentAlert({ kind: 'not_found', message: outcome.message });
          break;
        case 'offline':
          setReassessmentAlert({
            kind: 'offline',
            message: 'You appear to be offline. Reconnect to start a dossier reassessment.',
          });
          break;
        case 'error':
          setReassessmentAlert({ kind: 'error', message: outcome.message });
          break;
      }
    } finally {
      if (mountedRef.current) {
        setReassessing(false);
      }
    }
  };

  const effectiveSupersededBy = supersededBySealId || currencyReport?.supersededBySealId || null;
  const displayedPriceZar =
    typeof currencyReport?.discountedPriceZar === 'number' &&
    Number.isFinite(currencyReport.discountedPriceZar)
      ? currencyReport.discountedPriceZar
      : acceptedPriceZar;
  const formattedAmendmentDate = formatAmendmentDate(currencyReport?.amendmentDate);
  const isJobActive =
    jobSnapshot !== null && (jobSnapshot.status === 'QUEUED' || jobSnapshot.status === 'RUNNING');

  return (
    <section
      aria-labelledby="reassessment-panel-heading"
      className="rounded-2xl border border-surface-200 bg-surface-50 p-6 shadow-sm space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-surface-200 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-primary-600" aria-hidden="true" />
            <h2
              id="reassessment-panel-heading"
              className="text-lg font-bold text-surface-900 font-display"
            >
              Dossier Statutory Reassessment
            </h2>
          </div>
          <p className="text-sm text-surface-600">
            Inspect City of Cape Town zoning scheme amendments for a sealed dossier and queue an
            automated reassessment for your workspace.
          </p>
        </div>

        {currencyReport && (
          <Badge
            variant={
              effectiveSupersededBy
                ? 'warning'
                : currencyReport.isCurrent
                  ? 'success'
                  : 'warning'
            }
            className="self-start shrink-0 font-semibold"
          >
            {effectiveSupersededBy
              ? 'Superseded'
              : currencyReport.isCurrent
                ? 'Scheme Current'
                : 'Amendment Detected'}
          </Badge>
        )}
      </div>

      {/* Lookup form */}
      <form
        onSubmit={handleCheckCurrencySubmit}
        className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-end"
      >
        <div className="sm:col-span-5 space-y-1.5">
          <label
            htmlFor="reassessment-seal-id"
            className="block text-xs font-semibold uppercase tracking-wider text-surface-700"
          >
            Dossier Seal Code
          </label>
          <input
            id="reassessment-seal-id"
            name="sealId"
            type="text"
            value={sealIdInput}
            onChange={(e) => setSealIdInput(e.target.value)}
            placeholder="e.g. CW-A1B2C3D4"
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3.5 py-2 text-sm font-mono text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />
        </div>

        <div className="sm:col-span-5 space-y-1.5">
          <label
            htmlFor="reassessment-sg26"
            className="block text-xs font-semibold uppercase tracking-wider text-surface-700"
          >
            Parcel SG26 Cadastral Key
          </label>
          <input
            id="reassessment-sg26"
            name="sg26"
            type="text"
            value={sg26Input}
            onChange={(e) => setSg26Input(e.target.value)}
            placeholder="e.g. C01600010000100100000"
            className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3.5 py-2 text-sm font-mono text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />
        </div>

        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="outline"
            disabled={currencyLoading || (!sg26Input.trim() && !sealIdInput.trim())}
            className="w-full min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            {currencyLoading ? 'Checking…' : 'Inspect'}
          </Button>
        </div>
      </form>

      {/* Currency loading state */}
      {currencyLoading && (
        <div className="space-y-3" role="status" aria-label="Loading scheme currency">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      )}

      {/* Currency fetch error */}
      {!currencyLoading && currencyError && (
        <InlineAlert variant="warning" title="Scheme currency check unavailable">
          <p className="text-xs">{currencyError}</p>
        </InlineAlert>
      )}

      {/* Scheme currency delta summary */}
      {!currencyLoading && currencyReport && (
        <div className="rounded-xl border border-surface-200 bg-surface-100/60 p-5 space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <span className="block text-xs text-surface-500">Zoning Code</span>
              <span className="mt-0.5 block text-sm font-bold text-surface-900 font-mono">
                {currencyReport.zoningCode}
              </span>
            </div>
            <div>
              <span className="block text-xs text-surface-500">Assessed Scheme</span>
              <span className="mt-0.5 block text-sm font-semibold text-surface-800 font-mono">
                {currencyReport.assessedSchemeVersion}
              </span>
            </div>
            <div>
              <span className="block text-xs text-surface-500">Current Scheme</span>
              <span className="mt-0.5 block text-sm font-semibold text-primary-700 font-mono">
                {currencyReport.currentSchemeVersion}
              </span>
            </div>
            <div>
              <span className="block text-xs text-surface-500">Amendment Date</span>
              <span className="mt-0.5 flex items-center gap-1 text-sm font-semibold text-surface-800">
                <Calendar className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                {formattedAmendmentDate || 'No amendment'}
              </span>
            </div>
          </div>

          {(currencyReport.amendmentTitle || currencyReport.summaryOfChanges) && (
            <div className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3.5 space-y-1">
              {currencyReport.amendmentTitle && (
                <p className="text-xs font-semibold text-state-warning">
                  {currencyReport.amendmentTitle}
                </p>
              )}
              {currencyReport.summaryOfChanges && (
                <p className="text-xs text-surface-800">{currencyReport.summaryOfChanges}</p>
              )}
            </div>
          )}

          {currencyReport.affectedFields && currencyReport.affectedFields.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-600">
                Affected Zoning Fields
              </h3>
              <ul className="flex flex-wrap gap-2">
                {currencyReport.affectedFields.map((field) => (
                  <li
                    key={field}
                    className="rounded-md border border-surface-300 bg-surface-50 px-2.5 py-1 text-xs font-medium text-surface-800"
                  >
                    {formatAffectedFieldLabel(field)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Superseded seal notice & direct link */}
      {effectiveSupersededBy && (
        <InlineAlert
          variant="info"
          title="Dossier already superseded"
          className="items-center"
        >
          <p className="text-xs text-surface-800">
            {supersededMessage ||
              `A newer reassessment (${effectiveSupersededBy}) already supersedes this dossier.`}
          </p>
          <div className="pt-2">
            <Link
              to={`/verify/${encodeURIComponent(effectiveSupersededBy)}`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 px-4 py-2 text-xs font-semibold text-surface-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              View superseding dossier ({effectiveSupersededBy})
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </InlineAlert>
      )}

      {/* Fail-closed access & error alerts */}
      {reassessmentAlert && (
        <InlineAlert
          variant="error"
          title={
            reassessmentAlert.kind === 'forbidden'
              ? 'Reassessment restricted to issuing workspace'
              : reassessmentAlert.kind === 'tenant_required'
                ? 'Workspace context required'
                : reassessmentAlert.kind === 'unauthorized'
                  ? 'Sign-in required'
                  : 'Unable to start reassessment'
          }
          icon={
            reassessmentAlert.kind === 'forbidden' ? (
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-state-error" aria-hidden="true" />
            ) : undefined
          }
        >
          <p className="text-xs">{reassessmentAlert.message}</p>
          {reassessmentAlert.kind === 'forbidden' && (
            <div className="flex flex-wrap items-center gap-4 pt-2 text-xs">
              <InlineLink to="/support" className="min-h-[44px] inline-flex items-center font-semibold">
                Contact support
              </InlineLink>
              <InlineLink to="/app/map" className="min-h-[44px] inline-flex items-center font-semibold">
                Generate a new dossier
              </InlineLink>
            </div>
          )}
          {reassessmentAlert.kind === 'tenant_required' && (
            <div className="flex flex-wrap items-center gap-4 pt-2 text-xs">
              <InlineLink to="/register-tenant" className="min-h-[44px] inline-flex items-center font-semibold">
                Set up workspace
              </InlineLink>
              <InlineLink to="/support" className="min-h-[44px] inline-flex items-center font-semibold">
                Contact support
              </InlineLink>
            </div>
          )}
          {reassessmentAlert.kind === 'unauthorized' && (
            <div className="pt-2 text-xs">
              <InlineLink to="/sign-in" className="min-h-[44px] inline-flex items-center font-semibold">
                Sign in again
              </InlineLink>
            </div>
          )}
        </InlineAlert>
      )}

      {/* Active / completed job progress */}
      {jobSnapshot && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-surface-200 bg-surface-50 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {jobSnapshot.status === 'COMPLETED' ? (
                <CheckCircle2 className="h-4 w-4 text-state-success" aria-hidden="true" />
              ) : jobSnapshot.status === 'FAILED' ? (
                <AlertTriangle className="h-4 w-4 text-state-error" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4 text-primary-600 animate-spin" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-surface-900">
                {formatJobStageLabel(jobSnapshot.currentStage)}
              </span>
            </div>
            <span className="text-xs font-mono text-surface-600">
              {jobSnapshot.stageProgressPercent}% · {jobSnapshot.jobId}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Reassessment job progress"
            aria-valuenow={jobSnapshot.stageProgressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-200"
          >
            <div
              className="h-full rounded-full bg-primary-600 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, jobSnapshot.stageProgressPercent))}%` }}
            />
          </div>

          {jobPollError && (
            <p className="text-xs text-state-warning">{jobPollError}</p>
          )}

          {jobSnapshot.status === 'COMPLETED' && (
            <InlineAlert variant="success" title="Reassessment complete">
              <p className="text-xs">
                The refreshed feasibility assessment finished under the current municipal planning
                scheme.
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1.5 text-xs">
                {sealIdInput.trim() && (
                  <InlineLink
                    to={`/verify/${encodeURIComponent(sealIdInput.trim())}`}
                    className="min-h-[44px] inline-flex items-center font-semibold"
                  >
                    Open verification record
                  </InlineLink>
                )}
                <InlineLink
                  to="/app/map"
                  className="min-h-[44px] inline-flex items-center font-semibold"
                >
                  Open Map Workspace
                </InlineLink>
              </div>
            </InlineAlert>
          )}

          {jobSnapshot.status === 'FAILED' && (
            <InlineAlert variant="error" title="Reassessment job failed">
              <p className="text-xs">
                {jobSnapshot.error?.message ||
                  'The reassessment could not be completed. Please retry.'}
              </p>
            </InlineAlert>
          )}
        </div>
      )}

      {/* Action footer */}
      <div className="flex flex-col gap-3 border-t border-surface-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-surface-600">
          {displayedPriceZar !== null && displayedPriceZar > 0 ? (
            <span>
              Discounted reassessment tariff for existing workspace dossiers:{' '}
              <strong className="font-mono text-surface-900">R{displayedPriceZar}</strong>
            </span>
          ) : (
            <span>
              Automated reassessment is available to the workspace that issued the original dossier.
            </span>
          )}
        </div>

        <Button
          type="button"
          onClick={() => {
            void handleRunReassessment();
          }}
          disabled={reassessing || isJobActive || !sealIdInput.trim() || Boolean(effectiveSupersededBy)}
          className="min-h-[44px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <RefreshCw
            className={`h-4 w-4 ${reassessing || isJobActive ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {reassessing
            ? 'Starting reassessment…'
            : isJobActive
              ? 'Reassessment running…'
              : 'Run reassessment'}
        </Button>
      </div>
    </section>
  );
};
