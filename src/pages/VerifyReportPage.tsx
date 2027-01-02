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
 *   - 2027-01-01: Bound verification claim cards, metadata accents, and computed SHA-256 digest styling to verification status, artifactVerified, and fileVerificationStatus.
 *   - 2026-12-31: Reset PDF verification state atomically across lookups/invalid shortcodes/route clears, guarded async lookups with a monotonic request sequence counter, moved PDF dropzone outside verification card for initial /verify load, reset file input ref for same-file re-selection, and enabled direct PDF digest lookup via POST /api/reports/verify/artifact.
 *   - 2026-12-28: Added short-code submission guardrail with URL encoding, safe HTTP status branching for artifact verification, categorized inline alert titles/guidance, Verification Unavailable badge, and N/A fallback for missing valuations.
 *   - 2026-12-21: Removed ThemeToggle from dark-locked public verification page.
 *   - 2026-12-11: Guard verifiedAt formatting against Invalid Date, prevent failed inflight cache responses from populating verification state, and strip internal ADR-0022 / PBI-042 markers from UI copy.
 *   - 2026-11-07: Added id/name attributes to seal query and file upload inputs to satisfy accessibility standards.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router';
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
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import type { SanitizedPublicVerification } from '@/services/reports/ReportVerificationService';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';

type ErrorCategory =
  | 'not_found'
  | 'artifact_not_found'
  | 'invalid_input'
  | 'invalid_file'
  | 'rate_limited'
  | 'service_error';

const ERROR_COPY: Record<ErrorCategory, { title: string; guidance: string }> = {
  not_found: {
    title: 'Seal Not Registered',
    guidance: 'Please double-check the 8-character code printed in your PDF footer or scan the QR code again.',
  },
  artifact_not_found: {
    title: 'PDF Digest Not Registered',
    guidance:
      'Enter the 8-character shortcode printed in your PDF footer above to confirm whether the PDF was altered or issued prior to binary artifact binding.',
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

export type VerificationStatusTone = 'success' | 'error' | 'warning';
export type FileVerificationStatus = 'idle' | 'match' | 'tampered' | 'not_found' | 'error';

export function getVerificationStatusTone(
  verification: Pick<SanitizedPublicVerification, 'status' | 'artifactVerified'>
): {
  tone: VerificationStatusTone;
  textClass: string;
  Icon: typeof CheckCircle2;
} {
  if (verification.status === 'verified' && verification.artifactVerified === true) {
    return {
      tone: 'success',
      textClass: 'text-state-success',
      Icon: CheckCircle2,
    };
  }
  if (verification.status === 'tampered') {
    return {
      tone: 'error',
      textClass: 'text-state-error',
      Icon: ShieldX,
    };
  }
  return {
    tone: 'warning',
    textClass: 'text-state-warning',
    Icon: AlertTriangle,
  };
}

export function getComputedDigestToneClass(status: FileVerificationStatus): string {
  switch (status) {
    case 'match':
      return 'text-state-success';
    case 'tampered':
      return 'text-state-error';
    case 'not_found':
    case 'error':
      return 'text-state-warning';
    case 'idle':
    default:
      return 'text-fg-secondary';
  }
}

export const VerifyReportPage: React.FC = () => {
  const { sealId: routeSealId } = useParams<{ sealId?: string }>();
  const [searchParams] = useSearchParams();
  const queryCode = searchParams.get('code')?.trim() || undefined;
  const resolvedSealId = routeSealId || queryCode;
  const navigate = useNavigate();

  useRouteMeta({
    title: resolvedSealId ? `Verify report ${resolvedSealId} — CapeWise GIS` : 'Verify report — CapeWise GIS',
    description:
      'Publicly verify a CapeWise feasibility dossier or due diligence report by seal ID or file digest. Client-side SHA-256 PDF verification with POPIA-safe disclosure.',
  });

  const [searchQuery, setSearchQuery] = useState(resolvedSealId || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCategory, setErrorCategory] = useState<ErrorCategory>('not_found');
  const [verification, setVerification] = useState<SanitizedPublicVerification | null>(null);

  // File verification state
  const [fileComputing, setFileComputing] = useState(false);
  const [computedFileSha, setComputedFileSha] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileVerificationStatus, setFileVerificationStatus] = useState<FileVerificationStatus>('idle');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const skipNextRouteSealLookupRef = useRef<string | null>(null);
  const inflightFetchCache = useRef<
    Map<string, { seq: number; promise: Promise<SanitizedPublicVerification | null> }>
  >(new Map());

  const resetFileVerificationState = useCallback(() => {
    setFileComputing(false);
    setComputedFileSha(null);
    setFileName(null);
    setFileVerificationStatus('idle');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const fetchVerification = useCallback(async (identifier: string, artifactSha?: string) => {
    const trimmed = identifier ? identifier.trim() : '';
    if (!trimmed || trimmed.length < 6) return;

    const key = artifactSha ? `${trimmed}:${artifactSha}` : trimmed;

    // Dedupe concurrent identical requests that belong to the active sequence
    const existing = inflightFetchCache.current.get(key);
    if (existing && existing.seq === requestSeqRef.current) {
      try {
        return await existing.promise;
      } catch {
        // error already handled by the original caller
        return;
      }
    }

    const seq = ++requestSeqRef.current;
    resetFileVerificationState();
    setVerification(null);
    setLoading(true);
    setError(null);

    const promise = (async (): Promise<SanitizedPublicVerification | null> => {
      try {
        const url = artifactSha
          ? `/api/reports/verify/${encodeURIComponent(trimmed)}?artifactSha256=${encodeURIComponent(artifactSha)}`
          : `/api/reports/verify/${encodeURIComponent(trimmed)}`;

        const res = await fetch(url);
        let data: (Partial<SanitizedPublicVerification> & { error?: string }) | null = null;
        try {
          data = (await res.json()) as Partial<SanitizedPublicVerification> & { error?: string };
        } catch {
          data = null;
        }

        if (seq !== requestSeqRef.current) {
          return null;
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
        if (seq === requestSeqRef.current) {
          setErrorCategory('service_error');
          setError(err?.message || 'Failed to connect to CapeWise verification service.');
          setVerification(null);
        }
        throw err;
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
        const currentEntry = inflightFetchCache.current.get(key);
        if (currentEntry?.seq === seq) {
          inflightFetchCache.current.delete(key);
        }
      }
    })();

    inflightFetchCache.current.set(key, { seq, promise });

    try {
      return await promise;
    } catch {
      // error already set above
    }
  }, [resetFileVerificationState]);

  useEffect(() => {
    if (resolvedSealId) {
      if (skipNextRouteSealLookupRef.current === resolvedSealId) {
        skipNextRouteSealLookupRef.current = null;
        setSearchQuery(resolvedSealId);
        return;
      }
      skipNextRouteSealLookupRef.current = null;
      resetFileVerificationState();
      setSearchQuery(resolvedSealId);
      fetchVerification(resolvedSealId);
    } else {
      skipNextRouteSealLookupRef.current = null;
      requestSeqRef.current += 1;
      setLoading(false);
      setSearchQuery('');
      setError(null);
      setVerification(null);
      resetFileVerificationState();
    }
  }, [resolvedSealId, fetchVerification, resetFileVerificationState]);

  const handleSearchSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) return;
    if (clean.length < 6) {
      requestSeqRef.current += 1;
      setLoading(false);
      setVerification(null);
      resetFileVerificationState();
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
    const file = e.target.files && e.target.files.length > 0 ? e.target.files[0] : null;
    e.target.value = '';
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (file) {
      await processUploadedFile(file);
    }
  };

  const processUploadedFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setErrorCategory('invalid_file');
      setError('Please upload a valid PDF dossier document.');
      return;
    }

    const seq = ++requestSeqRef.current;
    setError(null);
    setFileName(file.name);
    setComputedFileSha(null);
    setFileComputing(true);
    setFileVerificationStatus('idle');

    try {
      const arrayBuffer = await file.arrayBuffer();
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', arrayBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

      if (seq !== requestSeqRef.current) {
        return;
      }

      setComputedFileSha(hashHex);

      // If a seal is already loaded, verify against that seal so mismatches report tampered.
      // Otherwise perform direct PDF binary digest lookup without requiring a shortcode.
      const activeSealId = verification?.shortCode || verification?.sealId || null;
      const endpoint = activeSealId
        ? `/api/reports/verify/${encodeURIComponent(activeSealId)}/artifact`
        : '/api/reports/verify/artifact';

      const postRes = await fetch(endpoint, {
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

      if (seq !== requestSeqRef.current) {
        return;
      }

      if (postRes.ok && postData?.status === 'verified') {
        const verified = postData as SanitizedPublicVerification;
        setFileVerificationStatus('match');
        setVerification(verified);
        setError(null);

        if (!activeSealId) {
          const resolvedRouteId = verified.shortCode || verified.sealId;
          if (resolvedRouteId) {
            skipNextRouteSealLookupRef.current = resolvedRouteId;
            setSearchQuery(resolvedRouteId);
            navigate(`/verify/${encodeURIComponent(resolvedRouteId)}`);
          }
        }
      } else if (postRes.ok && postData?.status === 'tampered') {
        setFileVerificationStatus('tampered');
        setVerification(postData as SanitizedPublicVerification);
        setError(null);
      } else if (!activeSealId && postRes.status === 404) {
        setFileVerificationStatus('not_found');
        setVerification(null);
        setErrorCategory('artifact_not_found');
        setError(
          postData?.attestationText ||
            postData?.error ||
            'This PDF digest was not found in the CapeWise cryptographic registry. Enter the printed shortcode above to check whether the document was altered.'
        );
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
    } catch (err: any) {
      if (seq === requestSeqRef.current) {
        setFileVerificationStatus('error');
        setErrorCategory('service_error');
        setError(`Failed to compute file digest: ${err?.message || String(err)}`);
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setFileComputing(false);
      }
    }
  };

  const verifiedTimestampLabel = formatVerificationTimestamp(verification?.verifiedAt);

  return (
    <div className="min-h-screen bg-canvas text-fg-primary py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        
        {/* Header */}
        <div className="text-center space-y-3">
          <Badge variant="success" className="gap-2 px-3 py-1.5 text-xs font-semibold tracking-wide uppercase">
            <ShieldCheck className="w-4 h-4" />
            Official Trust Verification Portal
          </Badge>
          <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-fg-primary">
            Cryptographic Dossier Verification
          </h1>
          <p className="max-w-2xl mx-auto text-sm sm:text-base text-fg-secondary">
            Verify the mathematical integrity, statutory date currency, and municipal source provenance
            of any CapeWise feasibility dossier or due diligence report.
          </p>
        </div>

        {/* Search Bar */}
        <div className="bg-elevated border border-border-default rounded-xl p-4 shadow-sm">
          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-fg-muted">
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
                className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-canvas border border-border-control rounded-lg text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 text-sm focus:outline-none focus:ring-2 focus:ring-state-success focus:border-transparent"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !searchQuery.trim()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid disabled:bg-muted disabled:text-fg-secondary disabled:border disabled:border-border-default disabled:shadow-none font-medium text-sm transition-colors shadow-sm"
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
        {verification && (() => {
          const statusTone = getVerificationStatusTone(verification);
          const ClaimStatusIcon = statusTone.Icon;

          return (
          <HeadingSection>
          <div className="bg-elevated border border-border-default rounded-2xl p-6 sm:p-8 shadow-md space-y-6">
            
            {/* Top Status Banner */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6 border-b border-border-default">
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
                    <SectionHeading className="text-xl font-bold text-fg-primary">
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
                  <p className="text-xs text-fg-muted pt-0.5">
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
              <div className="self-stretch sm:self-auto flex sm:flex-col items-center sm:items-end justify-between gap-1 bg-muted/60 px-3 py-2 rounded-lg border border-border-default">
                <span className="text-xs text-fg-muted">Dossier Classification</span>
                <span
                  data-testid="verification-profile-classification"
                  className={`text-xs font-bold ${statusTone.textClass}`}
                >
                  {verification.profileType === 'TIER_1_FACTUAL' ? 'Tier 1 · Factual Snapshot' : 'Tier 2 · Feasibility Dossier'}
                </span>
              </div>
            </div>

            {/* Regulatory Scheme Currency Warning */}
            {verification.statutoryCurrency && !verification.statutoryCurrency.schemeCurrent && (
              <div className="bg-state-warning-bg border border-state-warning-border rounded-xl p-4 flex items-start gap-3 text-state-warning">
                <AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <span className="font-semibold text-state-warning">Statutory Scheme Amendment Notice</span>
                  <p>{verification.statutoryCurrency.advisoryNotice}</p>
                </div>
              </div>
            )}

            {/* Factual Property Summary Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-muted/60 p-4 rounded-xl border border-border-default">
              <div>
                <span className="text-xs text-fg-muted block">Erf Number</span>
                <span className="text-sm font-semibold text-fg-primary flex items-center gap-1.5 pt-0.5">
                  <Building
                    data-testid="verification-erf-icon"
                    className={`w-4 h-4 ${statusTone.textClass}`}
                    aria-hidden="true"
                  />
                  {verification.erfNumber || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-xs text-fg-muted block">Allotment Area</span>
                <span className="text-sm font-semibold text-fg-primary block pt-0.5">
                  {verification.allotmentArea || 'Cape Town Metro'}
                </span>
              </div>
              <div>
                <span className="text-xs text-fg-muted block">Zoning Base Code</span>
                <span
                  data-testid="verification-zoning-code"
                  className={`text-sm font-semibold ${statusTone.textClass} block pt-0.5`}
                >
                  {verification.zoningCode || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-xs text-fg-muted block">Municipal Valuation</span>
                <span className="text-sm font-semibold text-fg-primary block pt-0.5">
                  {typeof verification.valuationZar === 'number' && Number.isFinite(verification.valuationZar)
                    ? `R ${verification.valuationZar.toLocaleString()}`
                    : 'N/A'}
                </span>
              </div>
            </div>

            {/* Decoupled Statutory Claims */}
            <HeadingSection>
            <div className="space-y-3">
              <SectionHeading className="text-sm font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-2">
                <Scale
                  data-testid="verification-claims-icon"
                  className={`w-4 h-4 ${statusTone.textClass}`}
                  aria-hidden="true"
                />
                Decoupled Statutory & Authenticity Claims
              </SectionHeading>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1">
                  <span
                    data-testid="verification-claim-integrity"
                    data-verification-tone={statusTone.tone}
                    className={`text-xs font-medium ${statusTone.textClass} flex items-center gap-1.5`}
                  >
                    <ClaimStatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    1. Mathematical Byte Integrity
                  </span>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {verification.claims?.integrityClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1">
                  <span
                    data-testid="verification-claim-issuer"
                    data-verification-tone={statusTone.tone}
                    className={`text-xs font-medium ${statusTone.textClass} flex items-center gap-1.5`}
                  >
                    <ClaimStatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    2. Issuer Authenticity
                  </span>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {verification.claims?.issuerAuthenticityClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1">
                  <span
                    data-testid="verification-claim-source"
                    data-verification-tone={statusTone.tone}
                    className={`text-xs font-medium ${statusTone.textClass} flex items-center gap-1.5`}
                  >
                    <ClaimStatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    3. Source Data Truth
                  </span>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {verification.claims?.sourceTruthClaim}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-canvas border border-border-default space-y-1">
                  <span className="text-xs font-medium text-state-warning flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    4. Professional Statutory Scope
                  </span>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {verification.claims?.professionalApprovalClaim}
                  </p>
                </div>
              </div>
            </div>
            </HeadingSection>

            {/* Technical Identifiers Footer */}
            <div className="pt-4 border-t border-border-default text-xs text-fg-muted flex flex-col sm:flex-row justify-between gap-2 font-mono">
              <span>Shortcode: {verification.shortCode || 'N/A'}</span>
              <span className="truncate max-w-sm">Full Digest: {verification.sealId}</span>
            </div>

          </div>
          </HeadingSection>
          );
        })()}

        {/* Artifact Byte Verification Dropzone — always visible on /verify and /verify/:sealId */}
        <HeadingSection>
          <div className="bg-elevated border border-border-default rounded-2xl p-6 sm:p-8 shadow-md space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <SectionHeading className="text-sm font-semibold text-fg-primary">
                  Verify Physical PDF Document
                </SectionHeading>
                <p className="text-xs text-fg-muted">
                  {verification
                    ? 'Drag and drop your PDF to compute its SHA-256 fingerprint client-side via WebCrypto.'
                    : 'Drag and drop a CapeWise PDF to verify its SHA-256 fingerprint directly without typing a shortcode.'}
                </p>
              </div>
              {fileVerificationStatus === 'match' && (
                <Badge variant="success" emphasis="solid" className="gap-1 px-3 py-1 font-semibold self-start sm:self-auto">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> PDF Verified Intact
                </Badge>
              )}
              {fileVerificationStatus === 'tampered' && (
                <Badge variant="destructive" emphasis="solid" className="gap-1 px-3 py-1 font-semibold self-start sm:self-auto">
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" /> Byte Mismatch
                </Badge>
              )}
              {fileVerificationStatus === 'not_found' && (
                <Badge variant="warning" emphasis="subtle" className="gap-1 px-3 py-1 font-semibold self-start sm:self-auto">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Digest Not Found
                </Badge>
              )}
              {fileVerificationStatus === 'error' && (
                <Badge variant="warning" emphasis="subtle" className="gap-1 px-3 py-1 font-semibold self-start sm:self-auto">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Verification Unavailable
                </Badge>
              )}
            </div>

            <div
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onDrop={handleFileDrop}
              className="relative border-2 border-dashed border-border-control hover:border-state-success focus-within:border-state-success focus-within:ring-2 focus-within:ring-focus-ring rounded-xl transition-colors bg-muted/40"
            >
              <input
                ref={fileInputRef}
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
                <UploadCloud className="w-8 h-8 text-fg-secondary mx-auto mb-2" aria-hidden="true" />
                <span className="text-xs font-medium text-fg-primary block">
                  {fileComputing ? 'Computing cryptographic SHA-256...' : fileName ? fileName : 'Click to select or drag PDF file here'}
                </span>
                <span className="text-xs text-fg-secondary block pt-1">
                  Files are hashed privately in your browser and never transmitted unencrypted.
                </span>
              </label>
            </div>

            {computedFileSha && (
              <div className="bg-canvas p-3 rounded-lg border border-border-default text-xs font-mono space-y-1">
                <span className="text-fg-muted block">Client Computed SHA-256 Digest:</span>
                <span
                  data-testid="computed-file-sha"
                  className={`${getComputedDigestToneClass(fileVerificationStatus)} break-all`}
                >
                  {computedFileSha}
                </span>
              </div>
            )}
          </div>
        </HeadingSection>

      </div>
    </div>
  );
};
