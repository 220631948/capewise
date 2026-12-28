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
 *   - 2026-12-28: Surfaced WebCrypto PDF dropzone at top level with standalone binary hash lookup (POST /api/reports/verify/artifact), separated HTTP/network verification errors from tamper alerts with Retry, added inline short-code validation, and replaced falsy R 0 valuation fallback with Not recorded.
 *   - 2026-12-21: Removed ThemeToggle from dark-locked public verification page.
 *   - 2026-12-11: Guard verifiedAt formatting against Invalid Date, prevent failed inflight cache responses from populating verification state, and strip internal ADR-0022 / PBI-042 markers from UI copy.
 *   - 2026-11-07: Added id/name attributes to seal query and file upload inputs to satisfy accessibility standards.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router';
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
  const [searchValidationError, setSearchValidationError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verification, setVerification] = useState<SanitizedPublicVerification | null>(null);

  // File verification state
  const [fileComputing, setFileComputing] = useState(false);
  const [computedFileSha, setComputedFileSha] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileVerificationStatus, setFileVerificationStatus] = useState<'idle' | 'match' | 'tampered' | 'error'>('idle');
  const [fileVerificationError, setFileVerificationError] = useState<string | null>(null);
  const [unregisteredFileNotice, setUnregisteredFileNotice] = useState<{ message: string; guidance: string } | null>(null);

  const inflightFetchCache = useRef<Map<string, Promise<SanitizedPublicVerification | null>>>(new Map());
  const skipNextRouteFetchRef = useRef<string | null>(null);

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
    setUnregisteredFileNotice(null);
    setFileVerificationError(null);
    setFileVerificationStatus('idle');

    const promise = (async (): Promise<SanitizedPublicVerification | null> => {
      try {
        const url = artifactSha
          ? `/api/reports/verify/${encodeURIComponent(identifier.trim())}?artifactSha256=${encodeURIComponent(artifactSha)}`
          : `/api/reports/verify/${encodeURIComponent(identifier.trim())}`;

        const res = await fetch(url);
        const data = await res.json();

        if (!res.ok) {
          if (res.status === 404) {
            setError(data.attestationText || 'Digest or shortcode not registered in CapeWise cryptographic registry.');
            setVerification(null);
            return null;
          } else {
            setError(data.error || 'Verification request failed. Please check the identifier.');
            setVerification(null);
            return null;
          }
        }

        setVerification(data);
        return data;
      } catch (err: any) {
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
      setSearchValidationError(null);
      if (skipNextRouteFetchRef.current === routeSealId) {
        skipNextRouteFetchRef.current = null;
        return;
      }
      fetchVerification(routeSealId);
    }
  }, [routeSealId, fetchVerification]);

  const handleSearchSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) {
      setSearchValidationError('Please enter an 8-character shortcode (e.g. CW-A1B2C3D4) or 64-character SHA-256 hash.');
      return;
    }
    if (clean.length < 6) {
      setSearchValidationError('Seal identifier must be at least 6 characters (e.g. CW-A1B2C3D4 or a 64-character SHA-256 hash).');
      return;
    }
    setSearchValidationError(null);
    navigate(`/verify/${clean}`);
    fetchVerification(clean);
  };

  const verifyArtifactDigest = useCallback(async (hashHex: string) => {
    setFileComputing(true);
    setFileVerificationError(null);
    setUnregisteredFileNotice(null);

    const targetId = verification?.shortCode || verification?.sealId;

    try {
      if (targetId) {
        const postRes = await fetch(`/api/reports/verify/${encodeURIComponent(targetId)}/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ artifactSha256: hashHex }),
        });
        const postData = await postRes.json().catch(() => ({} as Record<string, any>));

        if (postRes.ok) {
          if (postData.status === 'verified') {
            setFileVerificationStatus('match');
            setVerification(postData);
          } else if (postData.status === 'tampered') {
            setFileVerificationStatus('tampered');
            setVerification(postData);
          } else {
            setFileVerificationStatus('error');
            setFileVerificationError('Unexpected response from the verification service. Please click Retry.');
          }
        } else {
          setFileVerificationStatus('error');
          if (postRes.status === 429) {
            setFileVerificationError('Verification rate limit reached. Please wait a moment and click Retry.');
          } else if (postRes.status >= 500) {
            setFileVerificationError('Verification service is temporarily unavailable. Your file digest is preserved — please click Retry.');
          } else {
            setFileVerificationError(
              postData.error || `Verification service returned HTTP ${postRes.status}. Please click Retry.`
            );
          }
        }
        return;
      }

      // Standalone PDF-first lookup by binary SHA-256 hash
      const postRes = await fetch('/api/reports/verify/artifact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ artifactSha256: hashHex }),
      });
      const postData = await postRes.json().catch(() => ({} as Record<string, any>));

      if (postRes.ok && postData.status === 'verified') {
        setFileVerificationStatus('match');
        setError(null);
        setVerification(postData);
        if (postData.shortCode) {
          skipNextRouteFetchRef.current = postData.shortCode;
          setSearchQuery(postData.shortCode);
          setSearchValidationError(null);
          navigate(`/verify/${postData.shortCode}`, { replace: true });
        }
      } else if (postRes.status === 404) {
        setFileVerificationStatus('idle');
        setVerification(null);
        setUnregisteredFileNotice({
          message: postData.attestationText || 'No registered seal matches this PDF file digest.',
          guidance:
            postData.guidance ||
            'This PDF may have been altered, unregistered, or sealed before binary artifact binding. Enter the 8-character shortcode from the document footer above to compare against the registered seal.',
        });
      } else {
        setFileVerificationStatus('error');
        if (postRes.status === 429) {
          setFileVerificationError('Verification rate limit reached. Please wait a moment and click Retry.');
        } else if (postRes.status >= 500) {
          setFileVerificationError('Verification service is temporarily unavailable. Your file digest is preserved — please click Retry.');
        } else {
          setFileVerificationError(
            postData.error || `Verification service returned HTTP ${postRes.status}. Please click Retry.`
          );
        }
      }
    } catch (err: any) {
      setFileVerificationStatus('error');
      setFileVerificationError(
        err?.message || 'Unable to connect to the verification service. Your file digest is preserved — please click Retry.'
      );
    } finally {
      setFileComputing(false);
    }
  }, [verification, navigate]);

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
      setError('Please upload a valid PDF dossier document.');
      return;
    }

    setError(null);
    setUnregisteredFileNotice(null);
    setFileVerificationError(null);
    setFileName(file.name);
    setFileComputing(true);
    setFileVerificationStatus('idle');

    let hashHex: string;
    try {
      const arrayBuffer = await file.arrayBuffer();
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', arrayBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
      setComputedFileSha(hashHex);
    } catch (err: any) {
      setFileComputing(false);
      setFileVerificationStatus('error');
      setFileVerificationError(`Failed to compute file digest: ${err?.message || String(err)}`);
      return;
    }

    await verifyArtifactDigest(hashHex);
  };

  const handleRetryArtifactVerification = async () => {
    if (!computedFileSha || fileComputing) return;
    await verifyArtifactDigest(computedFileSha);
  };

  const verifiedTimestampLabel = formatVerificationTimestamp(verification?.verifiedAt);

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
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (searchValidationError) setSearchValidationError(null);
                }}
                placeholder="Enter 8-digit shortcode (e.g. CW-A1B2C3D4) or 64-char SHA-256 hash"
                aria-label="Seal identifier"
                aria-invalid={searchValidationError ? 'true' : undefined}
                aria-describedby={searchValidationError ? 'seal-identifier-error' : undefined}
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
          {searchValidationError && (
            <p
              id="seal-identifier-error"
              role="alert"
              className="mt-2 text-xs text-state-error flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{searchValidationError}</span>
            </p>
          )}
        </div>

        {/* Top-Level Artifact Byte Verification Dropzone */}
        <HeadingSection>
          <div className="bg-surface-900 border border-surface-800 rounded-2xl p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <SectionHeading className="text-sm font-semibold text-surface-100">
                  Verify Physical PDF Document
                </SectionHeading>
                <p className="text-xs text-surface-400">
                  Drop any CapeWise PDF dossier to compute its SHA-256 fingerprint privately in your browser and verify authenticity without entering a seal code.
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
              {fileVerificationStatus === 'error' && (
                <Badge variant="warning" emphasis="solid" className="gap-1 px-3 py-1 font-semibold self-start sm:self-auto">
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
                  Files are hashed privately in your browser — raw PDF bytes are never uploaded to the server.
                </span>
              </label>
            </div>

            {computedFileSha && (
              <div className="bg-surface-950 p-3 rounded-lg border border-surface-800 text-xs font-mono space-y-1">
                <span className="text-surface-400 block">Client Computed SHA-256 Digest:</span>
                <span className="text-state-success break-all">{computedFileSha}</span>
              </div>
            )}

            {fileVerificationStatus === 'error' && fileVerificationError && (
              <InlineAlert
                variant="warning"
                title="Verification Unavailable"
                titleAsHeading
                titleClassName="font-semibold text-state-warning"
                icon={<AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />}
                className="rounded-xl p-4 gap-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-surface-200">{fileVerificationError}</p>
                  {computedFileSha && (
                    <button
                      type="button"
                      onClick={handleRetryArtifactVerification}
                      disabled={fileComputing}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60 text-state-success-on-solid text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${fileComputing ? 'animate-spin' : ''}`} aria-hidden="true" />
                      Retry
                    </button>
                  )}
                </div>
              </InlineAlert>
            )}

            {unregisteredFileNotice && (
              <InlineAlert
                variant="warning"
                title="PDF Digest Not Registered"
                titleAsHeading
                titleClassName="font-semibold text-state-warning"
                icon={<AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />}
                className="rounded-xl p-4 gap-3"
              >
                <p className="text-xs text-surface-200">{unregisteredFileNotice.message}</p>
                <p className="text-xs text-surface-300 pt-1">{unregisteredFileNotice.guidance}</p>
              </InlineAlert>
            )}
          </div>
        </HeadingSection>

        {/* Error Alert */}
        {error && (
          <HeadingSection>
            <InlineAlert
              variant="error"
              title="Seal Not Registered"
              titleAsHeading
              titleClassName="font-semibold text-state-error"
              icon={<ShieldAlert className="w-6 h-6 text-state-error shrink-0 mt-0.5" aria-hidden="true" />}
              className="rounded-xl p-5 gap-4"
            >
              <p className="text-sm">{error}</p>
              <p className="text-xs text-state-error pt-1">
                Please double-check the 8-character code printed in your PDF footer or scan the QR code again.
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
                    : 'Not recorded'}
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

            {/* Technical Identifiers Footer */}
            <div className="pt-4 border-t border-surface-800 text-xs text-surface-500 flex flex-col sm:flex-row justify-between gap-2 font-mono">
              <span>Shortcode: {verification.shortCode || 'N/A'}</span>
              <span className="truncate max-w-sm">Full Digest: {verification.sealId}</span>
            </div>

          </div>
          </HeadingSection>
        )}

      </div>
    </div>
  );
};
