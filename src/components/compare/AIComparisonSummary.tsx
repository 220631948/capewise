/**
 * ============================================================
 * FILE: src/components/compare/AIComparisonSummary.tsx
 * PURPOSE:
 *   Generates an AI-authored comparison summary of two or more selected
 *   compare items driven by the canonical `ComparisonDossier` snapshot.
 *   Scrubs parcel payloads before sending them to the Gemini service.
 *
 * RESPONSIBILITIES:
 *   - Read normalized parcel attributes, DMS 2015 rules, rates, and scenario
 *     scores from `dossier` (with graceful fallback to `items`)
 *   - Run `geminiService.scrubParcelData` before composing the LLM prompt
 *   - Render loading, error, and final insight states using semantic tokens
 *
 * ARCHITECTURE ROLE:
 *   Optional AI enhancement panel in `/app/compare`.
 *
 * KEY ELEMENTS:
 *   - AIComparisonSummaryProps
 *   - AIComparisonSummary (exported React.FC)
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (CompareItem)
 *   - @/services/comparisonDossierService (ComparisonDossier, normalizeParcelToDossierEntry)
 *   - @/services/geminiService (geminiService)
 *   - lucide-react, ../ui/Button, ../ui/InlineAlert
 *
 * DATA FLOW:
 *   Input:
 *     items and optional canonical ComparisonDossier snapshot
 *   Output:
 *     Rendered AI comparison insight card; hidden when fewer than 2 items
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Driven from canonical `ComparisonDossier` snapshot; removed
 *     duplicate `getLiveErfRecordById` fetches, added `scrubParcelData`, and
 *     removed non-token `prose-indigo` class.
 *   - 2026-12-26: Added deterministic dossier fingerprint staleness detection,
 *     persistent Regenerate action, and AbortController + request sequence guard.
 *
 * AI AGENT NOTES:
 *   - Always pass parcel data through `geminiService.scrubParcelData` before
 *     including it in a prompt.
 * ============================================================
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Loader2, RefreshCw } from 'lucide-react';
import type { CompareItem } from '@/contexts/CompareContext';
import {
  normalizeParcelToDossierEntry,
  type ComparisonDossier,
  type ComparisonDossierEntry,
  type ScenarioWeights,
} from '@/services/comparisonDossierService';
import type { ParcelRecord } from '@/types/domain';
import { Button } from '../ui/Button';
import { InlineAlert } from '../ui/InlineAlert';
import { geminiService, type GroundingCitation } from '@/services/geminiService';
import { GroundingCitationsBar } from '../ai/GroundingCitationsBar';

export interface AIComparisonSummaryProps {
  items: CompareItem[];
  dossier?: ComparisonDossier;
}

/**
 * Computes a deterministic fingerprint over parcel IDs, hydration statuses,
 * key observed parcel attributes, and scenario weights so stale AI summaries
 * are detected immediately when comparison inputs change.
 */
export function buildDossierFingerprint(
  entries: ComparisonDossierEntry[],
  weights?: ScenarioWeights
): string {
  return JSON.stringify({
    weights: weights
      ? {
          extent: weights.extent,
          affordability: weights.affordability,
          evidence: weights.evidence,
        }
      : null,
    entries: entries.map((entry) => ({
      id: entry.id,
      hydrationStatus: entry.hydrationStatus,
      hydrationError: entry.hydrationError,
      title: entry.title,
      erfNumber: entry.erfNumber,
      suburb: entry.suburb,
      extentM2: entry.extentM2,
      valuationZar: entry.valuationZar,
      monthlyRatesZar: entry.monthlyRatesZar,
      zoningCode: entry.zoningCode,
      zoningName: entry.zoningName,
      zoningCategory: entry.zoningCategory,
    })),
  });
}

export const AIComparisonSummary: React.FC<AIComparisonSummaryProps> = ({ items, dossier }) => {
  const [insight, setInsight] = useState<string | null>(null);
  const [citations, setCitations] = useState<GroundingCitation[]>([]);
  const [insightFingerprint, setInsightFingerprint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const entries = useMemo(
    () => dossier?.entries ?? items.map((item) => normalizeParcelToDossierEntry(item)),
    [dossier?.entries, items]
  );

  const currentFingerprint = useMemo(
    () => buildDossierFingerprint(entries, dossier?.weights),
    [entries, dossier?.weights]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (entries.length < 2 && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      requestSeqRef.current += 1;
      setLoading(false);
    }
  }, [entries.length]);

  const isStale = Boolean(
    insight && insightFingerprint !== null && insightFingerprint !== currentFingerprint
  );

  const fetchInsights = async () => {
    if (entries.length < 2) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestId = ++requestSeqRef.current;
    const requestFingerprint = currentFingerprint;

    setLoading(true);
    setError(null);
    try {
      const scoreById = new Map((dossier?.scores ?? []).map((s) => [s.id, s]));

      const summaries = entries.map((entry) => {
        const scrubbed = geminiService.scrubParcelData({
          id: entry.id,
          erfNumber: entry.erfNumber ?? entry.id,
          suburb: entry.suburb ?? entry.allotmentArea ?? 'Unknown',
          zoning: entry.zoningCode ?? entry.zoningName ?? 'Unknown',
          areaSqm: entry.extentM2 ?? undefined,
          valuationZar: entry.valuationZar ?? undefined,
        } as unknown as ParcelRecord);

        const score = scoreById.get(entry.id);
        const primaryUses = entry.dmsRules?.primaryUses.slice(0, 4).join(', ') || 'Unknown';
        const controls = entry.dmsRules
          ? [
              entry.dmsRules.maxFloorFactor !== null ? `FAR ${entry.dmsRules.maxFloorFactor}` : null,
              entry.dmsRules.maxCoveragePct !== null ? `Coverage ${entry.dmsRules.maxCoveragePct}%` : null,
              entry.dmsRules.maxHeightM !== null ? `Height ${entry.dmsRules.maxHeightM}m` : null,
            ]
              .filter(Boolean)
              .join(', ')
          : '';

        return [
          `${entry.title} (Erf ${scrubbed.erfNumber ?? entry.erfNumber ?? 'unknown'})`,
          `Extent: ${entry.extentM2 !== null ? `${Math.round(entry.extentM2)} m2` : 'unknown'}`,
          `Valuation: ${entry.valuationZar !== null ? `R${Math.round(entry.valuationZar)}` : 'unknown'}`,
          `Monthly Rates: ${entry.monthlyRatesZar !== null ? `R${Math.round(entry.monthlyRatesZar)}/mo` : 'unknown'}`,
          `Zoning: ${entry.zoningCode ?? entry.zoningName ?? 'unknown'} (${entry.zoningCategory ?? 'unknown'})`,
          `DMS 2015 Primary Uses: ${primaryUses}`,
          controls ? `Controls: ${controls}` : null,
          score && score.total !== null ? `Scenario Rank #${score.rank} (${score.total}/100)` : null,
        ]
          .filter(Boolean)
          .join(' | ');
      });

      const prompt = `Compare these Cape Town properties and provide a concise underwriting summary of their key differences, highlighting commercial vs residential suitability based strictly on the observed dossier data below:\n\n${summaries.join('\n')}`;

      const zoningCodes = Array.from(
        new Set(
          entries
            .map((e) => e.zoningCode?.trim().toUpperCase())
            .filter((z): z is string => Boolean(z))
        )
      );
      const primarySuburb = entries.find((e) => e.suburb)?.suburb ?? undefined;
      const primaryErf = entries.find((e) => e.erfNumber)?.erfNumber ?? undefined;
      let capturedCitations: GroundingCitation[] = [];

      const text = await geminiService.generateText(
        prompt,
        'You are an expert Cape Town real estate spatial analyst.',
        controller.signal,
        {
          ragContext: {
            enabled: true,
            erfNumber: primaryErf,
            suburb: primarySuburb,
            zoningCodes: zoningCodes.length > 0 ? zoningCodes : undefined,
            query: `Cape Town DMS 2015 underwriting comparison ${zoningCodes.join(' ')} ${primarySuburb ?? ''} commercial residential bulk development rules`.trim(),
            includeBylaws: true,
            includeWorkspaceNotes: true,
            limit: 6,
          },
          onGroundingCitations: (nextCitations) => {
            capturedCitations = nextCitations;
          },
        }
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        requestSeqRef.current !== requestId
      ) {
        return;
      }
      if (!text) throw new Error('Failed to generate insight from Gemini');
      setInsight(text);
      setCitations(capturedCitations);
      setInsightFingerprint(requestFingerprint);
    } catch (e: unknown) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        requestSeqRef.current !== requestId
      ) {
        return;
      }
      setError(e instanceof Error ? e.message : 'Unable to generate comparison insight.');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (mountedRef.current && requestSeqRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  if (entries.length < 2) {
    return null;
  }

  return (
    <div className="bg-primary-tint border border-primary-tint rounded-lg p-5 mb-6 shadow-sm">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="text-sm font-semibold text-fg-primary-tint flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary-500" aria-hidden="true" />
          AI Comparison Insights
        </h3>
        <Button
          type="button"
          size="sm"
          onClick={fetchInsights}
          className="bg-primary-600 hover:bg-primary-700"
        >
          {(insight || loading) && (
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
          )}
          {insight || loading ? 'Regenerate' : 'Generate Insight'}
        </Button>
      </div>

      {isStale && (
        <InlineAlert variant="warning" className="my-2 text-xs">
          This summary may be out of date because the compared parcels, municipal data, or scenario weights changed. Click Regenerate to refresh.
        </InlineAlert>
      )}

      {loading && (
        <div className="flex items-center gap-2 text-primary-600 text-sm py-4">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Analyzing dossier data...
        </div>
      )}

      {error && (
        <InlineAlert variant="error" className="my-2 text-sm">
          Error: {error}
        </InlineAlert>
      )}

      {insight && (
        <div className="space-y-3 mt-3">
          <div
            className={`prose prose-sm max-w-none text-surface-800 bg-surface-50 p-4 rounded border border-primary-100 shadow-sm ${
              loading ? 'opacity-60' : ''
            }`}
          >
            {insight}
          </div>
          <GroundingCitationsBar citations={citations} />
        </div>
      )}
    </div>
  );
};
