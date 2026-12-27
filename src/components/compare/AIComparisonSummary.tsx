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
 *   - 2026-12-26: Added dependency-key invalidation on parcel/hydration/weight
 *     changes, monotonic `requestIdRef` stale-response guard, and Regenerate action.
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
} from '@/services/comparisonDossierService';
import type { ParcelRecord } from '@/types/domain';
import { Button } from '../ui/Button';
import { InlineAlert } from '../ui/InlineAlert';
import { geminiService } from '@/services/geminiService';

export interface AIComparisonSummaryProps {
  items: CompareItem[];
  dossier?: ComparisonDossier;
}

export const AIComparisonSummary: React.FC<AIComparisonSummaryProps> = ({ items, dossier }) => {
  const [insight, setInsight] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entries = useMemo(
    () => dossier?.entries ?? items.map((item) => normalizeParcelToDossierEntry(item)),
    [dossier?.entries, items]
  );

  const inputKey = useMemo(() => {
    const entryKey = entries
      .map((entry) => `${entry.id}:${entry.hydrationStatus}`)
      .join('|');
    const weightsKey = dossier?.weights
      ? `${dossier.weights.extent},${dossier.weights.affordability},${dossier.weights.evidence}`
      : 'default';
    return `${entryKey}#${weightsKey}`;
  }, [entries, dossier?.weights]);

  const requestIdRef = useRef(0);
  const prevInputKeyRef = useRef(inputKey);

  useEffect(() => {
    if (prevInputKeyRef.current === inputKey) return;
    prevInputKeyRef.current = inputKey;
    requestIdRef.current += 1;
    setInsight(null);
    setError(null);
    setLoading(false);
  }, [inputKey]);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
    };
  }, []);

  const fetchInsights = async () => {
    if (entries.length < 2) return;
    const requestId = ++requestIdRef.current;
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

      const text = await geminiService.generateText(
        prompt,
        'You are an expert Cape Town real estate spatial analyst.'
      );
      if (requestIdRef.current !== requestId) return;
      if (!text) throw new Error('Failed to generate insight from Gemini');
      setInsight(text);
    } catch (e: unknown) {
      if (requestIdRef.current !== requestId) return;
      setError(e instanceof Error ? e.message : 'Unable to generate comparison insight.');
    } finally {
      if (requestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  if (entries.length < 2) {
    return null;
  }

  return (
    <div className="bg-primary-50 border border-primary-200 rounded-lg p-5 mb-6 shadow-sm">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-primary-900 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary-500" aria-hidden="true" />
          AI Comparison Insights
        </h3>
        {!loading && (
          <Button
            size="sm"
            variant={insight ? 'outline' : 'primary'}
            onClick={fetchInsights}
            className={insight ? undefined : 'bg-primary-600 hover:bg-primary-700'}
          >
            {insight ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Regenerate
              </>
            ) : (
              'Generate Insight'
            )}
          </Button>
        )}
      </div>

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

      {insight && !loading && (
        <div className="prose prose-sm max-w-none text-surface-800 bg-surface-50 p-4 rounded border border-primary-100 shadow-sm mt-3">
          {insight}
        </div>
      )}
    </div>
  );
};
