/**
 * ============================================================
 * FILE: src/pages/VerifyReportPage.tsx
 * PURPOSE:
 *   Public cryptographic verification page for CapeWise feasibility dossiers
 *   and due diligence reports (PBI-033 / FEAT-PERM-004).
 *
 * SPECIFICATION:
 *   - ADR-0018 / ADR-0021 / ADR-0022 / ADR-0027
 *   - QDR-094 through QDR-100 (Socratic Decisions)
 *
 * RESPONSIBILITIES:
 *   - Public route (/verify and /verify/:sealId) mounted under PublicLayout
 *   - Resolve shortcodes (CW-XXXXXXXX) and full 64-char SHA-256 digests
 *   - Render Trust Certificate with status, property metadata, and profile badge
 *   - Render 4 decoupled statutory claims (integrity, issuer, source truth, SACPLAN disclaimer)
 *   - Display ADR-0022 statutory scheme amendment currency warnings
 *   - Provide client-side WebCrypto drag-and-drop PDF hash verification
 *   - Strict POPIA zero-PII presentation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added short-code submission guardrail with URL encoding, safe HTTP status branching for artifact verification, categorized inline alert titles/guidance, Verification Unavailable badge, and N/A fallback for missing valuations.
 *   - 2026-12-21: Removed ThemeToggle from dark-locked public verification page.
 *   - 2026-12-11: Guard verifiedAt formatting against Invalid Date, prevent failed inflight cache responses from populating verification state, and strip internal ADR-0022 / PBI-042 markers from UI copy.
 *   - 2026-11-07: Added id/name attributes to seal query and file upload inputs to satisfy accessibility standards.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Search,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  Building,
  Scale,
  RefreshCw,
  ArrowRight,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import type { SanitizedPublicVerification } from '@/services/reports/ReportVerificationService';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';

const LazyReassessmentCheckoutModal = lazy(
  () => import('@/components/commercial/ReassessmentCheckoutModal')
);

const AFFECTED_RULE_LABELS: Record<string, string> = {
  secondDwellingParking: 'Second dwelling parking',
  wallHeightMeasuringPoints: 'Wall height measuring points',
  inclusionaryIncentives: 'Inclusionary housing incentives',
  microUnitDensity: 'Micro-unit density',
  activeFrontages: 'Active street frontages',
  parkingRatios: 'Parking ratios',
  generalProvisions: 'General scheme provisions',
};

function formatAffectedRuleLabel(field: string): string {
  return AFFECTED_RULE_LABELS[field] || field.replace(/([A-Z])/g, ' $1').trim();
}

export function formatAmendmentDate(dateIso?: string | null): string | null {
  if (!dateIso || !Number.isFinite(Date.parse(dateIso))) {
    return null;
  }
  return new Date(dateIso).toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

type ErrorCategory = 'not_found' | 'invalid_input' | 'invalid_file' | 'rate_limited' | 'service_error';

const ERROR_COPY: Record<ErrorCategory, { title: string; guidance: string }> = {
  not_found: {
    title: 'Seal Not Registered',
    guidance: 'Please double-check the 8-character code printed in your PDF footer or scan the QR code again.',
  },
  invalid_input: {
    title: 'Invalid Seal Identifier',
    guidance: 'Check the footer or QR code on your CapeWise PDF dossier for the full verification identifier.',
  },
  invalid_file: {
    title: 'Invalid File Type',
    guidance: 'Select or drag a PDF dossier (.pdf) to verify its cryptographic digest.',
  },
  rate_limited: {
    title: 'Too Many Verification Requests',
    guidance: 'Public verification requests are rate-limited to protect the registry. Wait briefly and try again.',
  },
  service_error: {
    title: 'Verification Service Unavailable',
    guidance: 'Please try again in a few moments. If the issue persists, check your network connection.',
  },
};
export function formatVerificationTimestamp(verifiedAt?: string | null): string | null {
  if (!verifiedAt || !Number.isFinite(Date.parse(verifiedAt))) {
    return null;
  }
  return new Date(verifiedAt).toLocaleString();
}

export const VerifyReportPage: React.FC = () => {
  const { sealId: routeSealId } = useParams<{ sealId?: string }>();
  const navigate = useNavigate();

  useRouteMeta({
    title: routeSealId ? `Verify report ${routeSealId} — CapeWise GIS` : 'Verify report — CapeWise GIS',
    description:
      'Publicly verify a CapeWise feasibility dossier or due diligence report by seal ID or file digest. Client-side SHA-256 PDF verification with POPIA-safe disclosure.',
  });

  const [searchQuery, setSearchQuery] = useState(routeSealId || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCategory, setErrorCategory] = useState<ErrorCategory>('not_found');
  const [verification, setVerification] = useState<SanitizedPublicVerification | null>(null);

  // File verification state
  const [fileComputing, setFileComputing] = useState(false);
  const [computedFileSha, setComputedFileSha] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileVerificationStatus, setFileVerificationStatus] = useState<'idle' | 'match' | 'tampered' | 'error'>('idle');
  const [reassessmentModalOpen, setReassessmentModalOpen] = useState(false);

  const inflightFetchCache = useRef<Map<string, Promise<SanitizedPublicVerification | null>>>(new Map());

  const fetchVerification = useCallback(async (identifier: string, artifactSha?: string) => {
    if (!identifier || identifier.trim().length < 6) return;

    const key = artifactSha ? `${identifier.trim()}:${artifactSha}` : identifier.trim();

    // Dedupe concurrent identical requests via in-flight promise cache
    const existing = inflightFetchCache.current.get(key);
    if (existing) {
      try {
        const cached = await existing;
        if (cached) {
          setVerification(cached);
        }
      } catch {
        // error already handled by the original caller
      }
      return;
    }

    setLoading(true);
    setError(null);

    const promise = (async (): Promise<SanitizedPublicVerification | null> => {
      try {
        const url = artifactSha
          ? `/api/reports/verify/${encodeURIComponent(identifier.trim())}?artifactSha256=${encodeURIComponent(artifactSha)}`
          : `/api/reports/verify/${encodeURIComponent(identifier.trim())}`;

        const res = await fetch(url);
        let data: (Partial<SanitizedPublicVerification> & { error?: string }) | null = null;
        try {
          data = (await res.json()) as Partial<SanitizedPublicVerification> & { error?: string };
        } catch {
          data = null;
        }

        if (!res.ok) {
          if (res.status === 429) {
            setErrorCategory('rate_limited');
            setError(data?.error || 'Too many verification requests. Please wait a moment and try again.');
          } else if (res.status >= 500) {
            setErrorCategory('service_error');
            setError(data?.error || 'Verification service is temporarily unavailable. Please try again shortly.');
          } else if (res.status === 404) {
            setErrorCategory('not_found');
            setError(data?.attestationText || 'Digest or shortcode not registered in CapeWise cryptographic registry.');
          } else {
            setErrorCategory('not_found');
            setError(data?.error || 'Verification request failed. Please check the identifier.');
          }
          setVerification(null);
          return null;
        }

        if (!data || !data.status) {
          setErrorCategory('service_error');
          setError('Received an unexpected response from the verification service.');
          setVerification(null);
          return null;
        }

        const verified = data as SanitizedPublicVerification;
        setVerification(verified);
        return verified;
      } catch (err: any) {
        setErrorCategory('service_error');
        setError(err?.message || 'Failed to connect to CapeWise verification service.');
        setVerification(null);
        throw err;
      } finally {
        setLoading(false);
        inflightFetchCache.current.delete(key);
      }
    })();

    inflightFetchCache.current.set(key, promise);

    try {
      return await promise;
    } catch {
      // error already set above
    }
  }, []);

  useEffect(() => {
    if (routeSealId) {
      setSearchQuery(routeSealId);
      fetchVerification(routeSealId);
    }
  }, [routeSealId, fetchVerification]);

  const handleSearchSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) return;
    if (clean.length < 6) {
      setErrorCategory('invalid_input');
      setError('Please enter a valid 8-character shortcode (e.g. CW-A1B2C3D4) or 64-character SHA-256 hash.');
      return;
    }
    navigate(`/verify/${encodeURIComponent(clean)}`);
    fetchVerification(clean);
  };

  const handleFileDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      await processUploadedFile(file);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      await processUploadedFile(file);
    }
  };

  const processUploadedFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorCategory('invalid_file');
      setError('Please upload a valid PDF dossier document.');
      return;
    }

    setError(null);
    setFileName(file.name);
    setFileComputing(true);
    setFileVerificationStatus('idle');

    try {
      const arrayBuffer = await file.arrayBuffer();
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', arrayBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

      setComputedFileSha(hashHex);

      // Verify against current report seal or search query
      const targetId = verification?.shortCode || verification?.sealId || searchQuery.trim();
      if (targetId) {
        const postRes = await fetch(`/api/reports/verify/${encodeURIComponent(targetId)}/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ artifactSha256: hashHex }),
        });
        let postData: (Partial<SanitizedPublicVerification> & { error?: string }) | null = null;
        try {
          postData = (await postRes.json()) as Partial<SanitizedPublicVerification> & { error?: string };
        } catch {
          postData = null;
        }

        if (postRes.ok && postData?.status === 'verified') {
          setFileVerificationStatus('match');
          setVerification(postData as SanitizedPublicVerification);
          setError(null);
        } else if (postRes.ok && postData?.status === 'tampered') {
          setFileVerificationStatus('tampered');
          setVerification(postData as SanitizedPublicVerification);
          setError(null);
        } else {
          setFileVerificationStatus('error');
          if (postRes.status === 429) {
            setErrorCategory('rate_limited');
            setError(postData?.error || 'Too many verification requests. Please wait a moment and try again.');
          } else if (postRes.status === 404) {
            setErrorCategory('not_found');
            setError(
              postData?.attestationText ||
                postData?.error ||
                'Seal identifier not found in CapeWise cryptographic registry.'
            );
          } else if (postRes.status === 400) {
            setErrorCategory('invalid_input');
            setError(
              postData?.error ||
                'The verification request could not be processed. Please check the seal identifier and PDF file.'
            );
          } else {
            setErrorCategory('service_error');
            setError(postData?.error || 'Unable to verify PDF artifact right now due to a service error.');
          }
        }
      }
    } catch (err: any) {
      setFileVerificationStatus('error');
      setErrorCategory('service_error');
      setError(`Failed to compute file digest: ${err?.message || String(err)}`);
    } finally {
      setFileComputing(false);
    }
  };

  const verifiedTimestampLabel = formatVerificationTimestamp(verification?.verifiedAt);
  const supersededBySealId =
    verification?.supersededBySealId || verification?.statutoryCurrency?.supersededBySealId;
  const amendmentDateLabel = formatAmendmentDate(verification?.statutoryCurrency?.amendmentDate);
  const reassessmentPriceZar = verification?.statutoryCurrency?.discountedPriceZar ?? 99;
  const canRefreshDossier = Boolean(
    verification &&
      verification.statutoryCurrency &&
      !verification.statutoryCurrency.schemeCurrent &&
      !supersededBySealId &&
      verification.statutoryCurrency.discountedReassessmentAvailable !== false
  );

  return (
    <div className="min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        
        {/* Header */}
        <div className="text-center space-y-3">
          <Badge variant="success" className="gap-2 px-3 py-1.5 text-xs font-semibold tracking-wide uppercase">
            <ShieldCheck className="w-4 h-4" />
            Official Trust Verification Portal
          </Badge>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-surface-50">
            Cryptographic Dossier Verification
          </h1>
          <p className="max-w-2xl mx-auto text-sm sm:text-base text-surface-300">
            Verify the mathematical integrity, statutory date currency, and municipal source provenance
            of any CapeWise feasibility dossier or due diligence report.
          </p>
        </div>

        {/* Search Bar */}
        <div className="bg-surface-900 border border-surface-800 rounded-xl p-4 shadow-xl">
          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-surface-400">
                <Search className="w-5 h-5" />
              </div>
              <input
                id="seal-identifier"
                name="sealId"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Enter 8-digit shortcode (e.g. CW-A1B2C3D4) or 64-char SHA-256 hash"
                aria-label="Seal identifier"
                className="w-full pl-10 pr-4 py-2.5 bg-surface-950 border border-border-control rounded-lg text-surface-100 placeholder:text-fg-placeholder placeholder:opacity-100 text-sm focus:outline-none focus:ring-2 focus:ring-state-success focus:border-transparent"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !searchQuery.trim()}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-state-success-solid hover:bg-state-success-solid/90 disabled:bg-surface-800 disabled:text-surface-400 text-state-success-on-solid font-medium text-sm transition-colors shadow-sm"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : 'Verify Certificate'}
            </button>
          </form>
        </div>

        {/* Error Alert */}
        {error && (
          <HeadingSection>
            <InlineAlert
              variant="error"
              title={ERROR_COPY[errorCategory].title}
              titleAsHeading
              titleClassName="font-semibold text-state-error"
              icon={<ShieldAlert className="w-6 h-6 text-state-error shrink-0 mt-0.5" aria-hidden="true" />}
              className="rounded-xl p-5 gap-4"
            >
              <p className="text-sm">{error}</p>
              <p className="text-xs text-state-error pt-1">
                {ERROR_COPY[errorCategory].guidance}
              </p>
            </InlineAlert>
          </HeadingSection>
        )}

        {/* Verification Result Card */}
        {verification && (
          <HeadingSection>
          <div className="bg-surface-900 border border-surface-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
            
            {/* Top Status Banner */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6 border-b border-surface-800">
              <div className="flex items-center gap-3">
                {verification.status === 'verified' && verification.artifactVerified === true && (
                  <div className="w-12 h-12 rounded-xl bg-state-success-bg border border-state-success-border flex items-center justify-center text-state-success">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                )}
                {verification.status === 'verified' && verification.artifactVerified !== true && (
                  <div className="w-12 h-12 rounded-xl bg-state-warning-bg border border-state-warning-border flex items-center justify-center text-state-warning">
                    <AlertTriangle className="w-7 h-7" />
                  </div>
                )}
                {verification.status === 'tampered' && (
                  <div className="w-12 h-12 rounded-xl bg-state-error-bg border border-state-error-border flex items-center justify-center text-state-error">
                    <ShieldX className="w-7 h-7" />
                  </div>
                )}
                {verification.status === 'unregistered' && (
                  <div className="w-12 h-12 rounded-xl bg-state-warning-bg border border-state-warning-border flex items-center justify-center text-state-warning">
                    <AlertTriangle className="w-7 h-7" />
                  </div>
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <SectionHeading className="text-xl font-bold text-surface-50">
                      {verification.status === 'verified' && verification.artifactVerified === true && 'Cryptographically Verified'}
                      {verification.status === 'verified' && verification.artifactVerified !== true && 'Registered — Artifact Bytes Not Checked'}
                      {verification.status === 'tampered' && 'Integrity Mismatch Detected'}
                      {verification.status === 'unregistered' && 'Unregistered Digest'}
                    </SectionHeading>
                    <Badge
                      variant={
                        verification.status === 'verified' && verification.artifactVerified === true
                          ? 'success'
                          : verification.status === 'tampered'
                          ? 'destructive'
                          : 'warning'
                      }
                      className="font-semibold uppercase tracking-wider"
                    >
                      {verification.status === 'verified' && verification.artifactVerified === true ? 'byte-verified' : verification.status === 'verified' ? 'registered-not-checked' : verification.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-surface-400 pt-0.5">
                    {verification.status === 'verified' && verification.artifactVerified === true
                      ? verifiedTimestampLabel
                        ? `PDF bytes matched the sealed record digest at ${verifiedTimestampLabel}`
                        : 'PDF bytes matched the sealed record digest'
                      : verification.status === 'verified'
                      ? 'Metadata registered in CapeWise trust ledger; PDF bytes were not compared.'
                      : verifiedTimestampLabel
                      ? `Evaluation against CapeWise immutable trust ledger at ${verifiedTimestampLabel}`
                      : 'Evaluation against CapeWise immutable trust ledger'}
                  </p>
                </div>
              </div>

              {/* Profile Type Badge */}
              <div className="self-stretch sm:self-auto flex sm:flex-col items-center sm:items-end justify-between gap-1 bg-surface-950/60 px-3 py-2 rounded-lg border border-surface-800">
                <span className="text-xs text-surface-400">Dossier Classification</span>
                <span className="text-xs font-bold text-state-success">
                  {verification.profileType === 'TIER_1_FACTUAL' ? 'Tier 1 · Factual Snapshot' : 'Tier 2 · Feasibility Dossier'}
                </span>
              </div>
            </div>

            {/* Supersession Notice OR Regulatory Scheme Currency Warning */}
            {supersededBySealId ? (
              <div className="bg-surface-950 border border-primary-500/40 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs space-y-1">
                    <span className="font-semibold text-surface-50 text-sm block">
                      Superseded by Newer Verified Dossier
                    </span>
                    <p className="text-surface-300 leading-relaxed">
                      A refreshed dossier has already been issued under the current municipal
                      planning scheme. View the latest verified seal{' '}
                      <span className="font-mono font-semibold text-primary-300">
                        {supersededBySealId}
                      </span>
                      .
                    </p>
                  </div>
                </div>
                <Link
                  to={`/verify/${encodeURIComponent(supersededBySealId)}`}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  View latest verified seal
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              verification.statutoryCurrency &&
              !verification.statutoryCurrency.schemeCurrent && (
                <div className="bg-state-warning-bg border border-state-warning-border rounded-xl p-4 sm:p-5 space-y-3 text-state-warning">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle
                        className="w-5 h-5 text-state-warning shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="text-xs space-y-1.5">
                        <span className="font-semibold text-state-warning text-sm block">
                          Statutory Scheme Amendment Notice
                        </span>
                        {verification.statutoryCurrency.amendmentTitle && (
                          <p className="font-medium text-surface-100">
                            {verification.statutoryCurrency.amendmentTitle}
                            {amendmentDateLabel ? ` (effective ${amendmentDateLabel})` : ''}
                          </p>
                        )}
                        <p className="leading-relaxed">
                          {verification.statutoryCurrency.summaryOfChanges ||
                            verification.statutoryCurrency.advisoryNotice}
                        </p>
                        {verification.statutoryCurrency.affectedFields &&
                          verification.statutoryCurrency.affectedFields.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {verification.statutoryCurrency.affectedFields.map((field) => (
                                <span
                                  key={field}
                                  className="inline-flex items-center rounded-md bg-surface-950/70 border border-state-warning-border px-2 py-0.5 text-[11px] font-medium text-surface-200"
                                >
                                  {formatAffectedRuleLabel(field)}
                                </span>
                              ))}
                            </div>
                          )}
                      </div>
                    </div>

                    {canRefreshDossier && (
                      <button
                        type="button"
                        onClick={() => setReassessmentModalOpen(true)}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        Refresh dossier for R{reassessmentPriceZar}
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              )
            )}

            {/* Factual Property Summary Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-surface-950/80 p-4 rounded-xl border border-surface-800/80">
              <div>
                <span className="text-xs text-surface-400 block">Erf Number</span>
                <span className="text-sm font-semibold text-surface-100 flex items-center gap-1.5 pt-0.5">
                  <Building className="w-4 h-4 text-state-success" />
                  {verification.erfNumber || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-xs text-surface-400 block">Allotment Area</span>
                <span className="text-sm font-semibold text-surface-100 block pt-0.5">
                  {verification.allotmentArea || 'Cape Town Metro'}
                </span>
              </div>
              <div>
                <span className="text-xs text-surface-400 block">Zoning Base Code</span>
                <span className="text-sm font-semibold text-state-success block pt-0.5">
                  {verification.zoningCode || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-xs text-surface-400 block">Municipal Valuation</span>
                <span className="text-sm font-semibold text-surface-100 block pt-0.5">
                  {typeof verification.valuationZar === 'number' && Number.isFinite(verification.valuationZar)
                    ? `R ${verification.valuationZar.toLocaleString()}`
                    : 'N/A'}
                </span>
              </div>
            </div>

            {/* Decoupled Statutory Claims */}
            <HeadingSection>
            <div className="space-y-3">
              <SectionHeading className="text-sm font-semibold text-surface-300 uppercase tracking-wider flex items-center gap-2">
                <Scale className="w-4 h-4 text-state-success" />
                Decoupled Statutory & Authenticity Claims
              </SectionHeading>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-surface-950 border border-surface-800 space-y-1">
                  <span className="text-xs font-medium text-state-success flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    1. Mathematical Byte Integrity
                  </span>
                  <p className="text-xs text-surface-300 leading-relaxed">
                    {verification.claims?.integrityClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-surface-950 border border-surface-800 space-y-1">
                  <span className="text-xs font-medium text-state-success flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    2. Issuer Authenticity
                  </span>
                  <p className="text-xs text-surface-300 leading-relaxed">
                    {verification.claims?.issuerAuthenticityClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-surface-950 border border-surface-800 space-y-1">
                  <span className="text-xs font-medium text-state-success flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    3. Source Data Truth
                  </span>
                  <p className="text-xs text-surface-300 leading-relaxed">
                    {verification.claims?.sourceTruthClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-surface-950 border border-surface-800 space-y-1">
                  <span className="text-xs font-medium text-state-warning flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    4. Professional Statutory Scope
                  </span>
                  <p className="text-xs text-surface-300 leading-relaxed">
                    {verification.claims?.professionalApprovalClaim}
                  </p>
                </div>
              </div>
            </div>
            </HeadingSection>

            {/* Artifact Byte Verification Dropzone */}
            <HeadingSection>
            <div className="pt-4 border-t border-surface-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <SectionHeading className="text-sm font-semibold text-surface-200">
                    Verify Physical PDF Document
                  </SectionHeading>
                  <p className="text-xs text-surface-400">
                    Drag and drop your PDF to compute its SHA-256 fingerprint client-side via WebCrypto.
                  </p>
                </div>
                {fileVerificationStatus === 'match' && (
                  <Badge variant="success" emphasis="solid" className="gap-1 px-3 py-1 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> PDF Verified Intact
                  </Badge>
                )}
                {fileVerificationStatus === 'tampered' && (
                  <Badge variant="destructive" emphasis="solid" className="gap-1 px-3 py-1 font-semibold">
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" /> Byte Mismatch
                  </Badge>
                )}
                {fileVerificationStatus === 'error' && (
                  <Badge variant="warning" emphasis="subtle" className="gap-1 px-3 py-1 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Verification Unavailable
                  </Badge>
                )}
              </div>

              <div
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onDrop={handleFileDrop}
                className="relative border-2 border-dashed border-surface-700 hover:border-state-success focus-within:border-state-success focus-within:ring-2 focus-within:ring-focus-ring rounded-xl transition-colors bg-surface-950/40"
              >
                <input
                  id="file-upload-input"
                  name="reportFile"
                  type="file"
                  accept="application/pdf"
                  onChange={handleFileSelect}
                  className="sr-only"
                />
                <label
                  htmlFor="file-upload-input"
                  className="block p-6 text-center cursor-pointer"
                >
                  <UploadCloud className="w-8 h-8 text-surface-300 mx-auto mb-2" aria-hidden="true" />
                  <span className="text-xs font-medium text-surface-200 block">
                    {fileComputing ? 'Computing cryptographic SHA-256...' : fileName ? fileName : 'Click to select or drag PDF file here'}
                  </span>
                  <span className="text-xs text-surface-300 block pt-1">
                    Files are hashed privately in your browser and never transmitted unencrypted.
                  </span>
                </label>
              </div>

              {computedFileSha && (
                <div className="bg-surface-950 p-3 rounded-lg border border-surface-800 text-xs font-mono space-y-1">
                  <span className="text-surface-400 block">Client Computed SHA-256 Digest:</span>
                  <span className="text-state-success break-all">{computedFileSha}</span>
                </div>
              )}
            </div>
            </HeadingSection>

            {/* Technical Identifiers Footer */}
            <div className="pt-4 border-t border-surface-800 text-xs text-surface-500 flex flex-col sm:flex-row justify-between gap-2 font-mono">
              <span>Shortcode: {verification.shortCode || 'N/A'}</span>
              <span className="truncate max-w-sm">Full Digest: {verification.sealId}</span>
            </div>

          </div>
          </HeadingSection>
        )}

      </div>

      {verification && reassessmentModalOpen && (
        <Suspense fallback={null}>
          <LazyReassessmentCheckoutModal
            isOpen={reassessmentModalOpen}
            onClose={() => setReassessmentModalOpen(false)}
            sealId={verification.sealId}
            shortCode={verification.shortCode}
            erfNumber={verification.erfNumber}
            allotmentArea={verification.allotmentArea}
            zoningCode={verification.zoningCode}
            priceZar={reassessmentPriceZar}
            amendmentTitle={verification.statutoryCurrency?.amendmentTitle}
          />
        </Suspense>
      )}
    </div>
  );
};
