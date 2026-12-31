/**
 * ============================================================
 * FILE: src/hooks/usePurchasedDossiers.ts
 * PURPOSE:
 *   Authenticated data hook for fetching the signed-in user's purchased
 *   commercial dossiers from GET /api/commercial/orders/mine and minting
 *   fresh signed download tokens on demand via
 *   POST /api/commercial/orders/:sealId/refresh-download.
 *
 * RESPONSIBILITIES:
 *   - Fetch PAID commercial dossiers linked to the user's uid or verified email
 *   - Expose loading, error, refetch, and per-sealId download progress state
 *   - Refresh expired/active 24h tokens on demand and trigger PDF blob download
 *
 * ARCHITECTURE ROLE:
 *   Consumed by LibraryPage (/app/library?tab=dossiers) and PurchasedDossiersTab.
 *
 * KEY ELEMENTS:
 *   - PurchasedDossierItem
 *   - usePurchasedDossiers()
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useState)
 *   - @/utils/apiConfig (resolveApiUrl, isAbortError)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/components/commercial/DossierTierComparisonTable (DossierProfile)
 *
 * DATA FLOW:
 *   Input: Authenticated session (Bearer token attached by apiConfig fetch interceptor)
 *   Output: Sorted PurchasedDossierItem[] and on-demand PDF download action
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for persistent purchased dossiers library and on-demand
 *     download token refresh without /support/report-recovery redirects.
 *
 * AI AGENT NOTES:
 *   - Do not log buyer email, entitlement tokens, or seal IDs to console.
 * ============================================================
 */

import { useCallback, useEffect, useState } from 'react';
import { isAbortError, resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import type { DossierProfile } from '@/components/commercial/DossierTierComparisonTable';

export interface PurchasedDossierItem {
  orderId: string;
  sealId: string;
  shortCode: string;
  erfNumber: string;
  suburb: string;
  sg26: string | null;
  profile: DossierProfile;
  amountZar: number;
  paidAt: string;
  expiresAt: string | null;
  canUpgradeToTier2: boolean;
  upgradePriceZar: number | null;
  priorPaidAmountZar: number;
}

export interface UsePurchasedDossiersResult {
  dossiers: PurchasedDossierItem[];
  isLoading: boolean;
  error: string | null;
  downloadError: string | null;
  downloadingSealId: string | null;
  fetchDossiers: () => Promise<void>;
  downloadDossier: (dossier: PurchasedDossierItem) => Promise<void>;
  clearDownloadError: () => void;
}

export function usePurchasedDossiers(): UsePurchasedDossiersResult {
  const [dossiers, setDossiers] = useState<PurchasedDossierItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingSealId, setDownloadingSealId] = useState<string | null>(null);

  const fetchDossiers = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch(resolveApiUrl('/api/commercial/orders/mine'), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });

      if (response.status === 401) {
        setDossiers([]);
        setError('Sign in to view your purchased dossiers.');
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to load purchased dossiers (${response.status})`);
      }

      const data = await response.json();
      const orders = Array.isArray(data?.orders) ? (data.orders as PurchasedDossierItem[]) : [];
      setDossiers(orders);
    } catch (err: unknown) {
      if (isAbortError(err)) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load purchased dossiers right now.';
      setError(message);
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchDossiers(controller.signal);
    return () => controller.abort();
  }, [fetchDossiers]);

  const downloadDossier = useCallback(async (dossier: PurchasedDossierItem) => {
    setDownloadingSealId(dossier.sealId);
    setDownloadError(null);
    try {
      const refreshRes = await fetch(
        resolveApiUrl(`/api/commercial/orders/${encodeURIComponent(dossier.sealId)}/refresh-download`),
        {
          method: 'POST',
          headers: { Accept: 'application/json' },
        }
      );

      if (!refreshRes.ok) {
        const body = await refreshRes.json().catch(() => ({}));
        throw new Error(body?.error || `Could not refresh download link (${refreshRes.status})`);
      }

      const refreshData = await refreshRes.json();
      const downloadUrl =
        typeof refreshData?.downloadUrl === 'string' && refreshData.downloadUrl
          ? refreshData.downloadUrl
          : '';
      if (!downloadUrl) {
        throw new Error('Server did not return a valid download link.');
      }

      const pdfRes = await fetch(resolveApiUrl(downloadUrl), {
        headers: { Accept: 'application/pdf, application/json' },
      });

      if (!pdfRes.ok) {
        const body = await pdfRes.json().catch(() => ({}));
        throw new Error(body?.error || `PDF download failed (${pdfRes.status})`);
      }

      const blob = await pdfRes.blob();
      const shortCode =
        typeof refreshData?.shortCode === 'string' && refreshData.shortCode
          ? refreshData.shortCode
          : dossier.shortCode;
      downloadBlob(blob, `capewise-dossier-${shortCode}.pdf`);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to download your PDF dossier. Please try again.';
      setDownloadError(message);
    } finally {
      setDownloadingSealId(null);
    }
  }, []);

  const clearDownloadError = useCallback(() => {
    setDownloadError(null);
  }, []);

  return {
    dossiers,
    isLoading,
    error,
    downloadError,
    downloadingSealId,
    fetchDossiers: () => fetchDossiers(),
    downloadDossier,
    clearDownloadError,
  };
}
