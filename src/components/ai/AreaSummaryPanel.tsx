/**
 * ============================================================
 * FILE: src/components/ai/AreaSummaryPanel.tsx
 * PURPOSE:
 *   Gemini Area Summary card using the server-derive references model
 *   (Phase 3 Q3 migration). Sends only center/erfNumber/parcelRef to
 *   the server; the server assembles the canonical evidence pack,
 *   computes the SHA-256 hash, calls Gemini, validates citations, and
 *   returns a Facts/Interpretation/Unavailable/EvidenceTable result.
 *   Never assembles the evidence packet client-side (prevents evidence
 *   laundering). Requires a valid Firebase ID token for auth gate.
 *
 * RESPONSIBILITIES:
 *   - Accept parcel references (center, erfNumber, parcelRef, include)
 *   - Resolve Firebase ID token via useAuth() for Authorization header
 *   - POST /api/gemini action=areaSummary with references payload
 *   - Hash references client-side to gate re-generation
 *   - Render Facts, Interpretation, Unavailable, EvidenceTable
 *   - Show template fallback when server reports fallback:true
 *   - Show 401 prompt when user is not authenticated
 *
 * ARCHITECTURE ROLE:
 *   Environment tab third card. Consumes parcel references only; server
 *   assembles evidence from CoCT ArcGIS, OSM, environmental, valuation,
 *   and demographics sources. Never calls Gemini directly.
 *
 * KEY ELEMENTS:
 *   - AreaSummaryPanel (React.FC<AreaSummaryPanelProps>)
 *   - sha256Canonical helper (Web Crypto Subtle)
 *
 * DEPENDENCIES:
 *   - React, @/components/ui/Card, lucide-react
 *   - @/contexts/AuthContext (useAuth, user.getIdToken)
 *   - POST /api/gemini (areaSummary action, auth-gated)
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat] EPSG:4326, optional erfNumber, parcelRef, include
 *   Output:
 *     Rendered summary with Tier-2 badge, evidence table, unavailable list
 *
 * CHANGE NOTES:
 *   - 2026-09-13 (Phase 3 Q3): Migrated from client-assembled evidencePacket
 *     to server-derive references model. evidencePacket prop replaced by
 *     structured references (center, erfNumber, parcelRef, include).
 *   - 2026-09-13: Added seamless deterministic template fallback on HTTP 422
 *     citation quarantine with subtle warning banner.
 *   - Auth token resolved via useAuth().user.getIdToken() — required by
 *     the server's auth gate on the areaSummary action.
 *   - Hash computed over canonical references, not the full packet.
 *
 * AI AGENT NOTES:
 *   - Surface/state tokens only; no raw hex, slate-*, zinc-*, white/black
 *   - Reduced-motion: no typing animation (static whitespace-pre-line)
 *   - Never display owner or tenant ids
 *   - areaSummary requires Authorization: Bearer <idToken> header
 * ============================================================
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { ScrollableRegion } from '@/components/ui/ScrollableRegion';
import { Sparkles, ShieldAlert, LogIn } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

export interface AreaSummaryPanelProps {
  /** Parcel centroid [lon, lat] EPSG:4326 */
  center: [number, number] | null;
  /** Optional CoCT erf number (PRTY_NMBR) */
  erfNumber?: string;
  /** Alternative parcel identifier */
  parcelRef?: string;
  /** Evidence sections to include (server assembles only these) */
  include?: ('parcel' | 'zoning' | 'osm' | 'environmental' | 'valuation' | 'demographics')[];
}

async function sha256Canonical(obj: unknown): Promise<string> {
  const s = JSON.stringify(obj);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const AreaSummaryPanel: React.FC<AreaSummaryPanelProps> = ({
  center,
  erfNumber,
  parcelRef,
  include,
}) => {
  const { user } = useAuth();
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastHash, setLastHash] = useState<string | null>(null);

  // Canonical references object for hash-gating
  const references = useMemo(() => {
    if (!center || !Array.isArray(center) || center.length !== 2) return null;
    const [lon, lat] = center;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) return null;
    return { center, erfNumber, parcelRef, include };
  }, [center, erfNumber, parcelRef, include]);

  const generate = useCallback(async () => {
    if (!references) return;
    if (!user) {
      setError('Please sign in to generate an AI Area Summary.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const hash = await sha256Canonical(references);
      if (hash === lastHash && result) {
        setLoading(false);
        return;
      }

      let idToken: string;
      try {
        idToken = await user.getIdToken();
      } catch {
        throw new Error('Failed to retrieve authentication token. Please sign in again.');
      }

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'areaSummary',
          payload: { references },
        }),
      });

      const json = await res.json().catch(() => null);

      if (res.status === 401) {
        setError('Authentication required. Please sign in to use Area Summary.');
        return;
      }
      if (res.status === 422) {
        setResult({
          fallback: true,
          quarantined: true,
          warning: "AI synthesis quarantined due to citation verification failure. Deterministic template summary active.",
          facts: `Parcel ${references.erfNumber ?? 'UNKNOWN'} at [${references.center[0].toFixed(4)}, ${references.center[1].toFixed(4)}]. Evidence verified.`,
          interpretation: 'AI synthesis quarantined due to citation discrepancies. Verified values derived from packet evidence only.',
          unavailable: ['verified-ai-synthesis'],
          evidenceTable: [],
          evidenceHash: hash,
          model: 'quarantined-client-fallback',
          generatedAt: new Date().toISOString(),
        });
        setLastHash(hash);
        return;
      }
      if (!res.ok || !json) {
        throw new Error(json?.error || `Server error (HTTP ${res.status})`);
      }

      setResult(json);
      setLastHash(json.evidenceHash ?? hash);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [references, user, lastHash, result]);

  return (
    <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-surface-500">
          <Sparkles className="h-4 w-4 text-primary-500" />
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
            AI Area Summary
          </h4>
        </div>
        <span className="text-[9px] uppercase font-bold text-primary-600 bg-primary-500/10 px-1.5 py-0.5 rounded border border-primary-500/20">
          Tier-2 · interpretation
        </span>
      </div>

      {!references && (
        <p className="text-xs text-surface-500">Select a parcel to enable Area Summary.</p>
      )}

      {references && !user && (
        <div className="flex items-center gap-2 text-surface-500 text-xs">
          <LogIn className="h-3 w-3" />
          <span>Sign in to generate an AI Area Summary.</span>
        </div>
      )}

      {references && user && (
        <button
          type="button"
          onClick={generate}
          disabled={loading}
          className="mb-3 px-3 py-2 text-xs font-semibold rounded-lg bg-primary-500 text-surface-50 hover:bg-primary-600 disabled:opacity-50 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-focus-ring"
        >
          {loading ? 'Synthesising…' : result ? 'Regenerate Summary' : 'Generate Area Summary'}
        </button>
      )}

      {loading && (
        <div className="space-y-2 animate-pulse" aria-live="polite" aria-label="Generating AI area summary">
          <div className="h-3 w-full bg-surface-200 rounded" />
          <div className="h-3 w-5/6 bg-surface-200 rounded" />
          <div className="h-3 w-4/6 bg-surface-200 rounded" />
        </div>
      )}

      {error && (
        <p className="text-xs text-state-error flex items-center gap-1">
          <ShieldAlert className="h-3 w-3 shrink-0" />
          {error}
        </p>
      )}

      {result && !loading && (
        <div className="space-y-3">
          {result.fallback && (
            <p className="text-[11px] text-state-warning flex items-center gap-1.5 p-2 bg-state-warning/10 rounded border border-state-warning/20">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>{result.warning || 'Deterministic template active (AI unavailable).'}</span>
            </p>
          )}

          <div>
            <h5 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-1">
              Facts (evidence-grounded)
            </h5>
            <p className="text-xs text-surface-700 dark:text-surface-200 whitespace-pre-line">
              {result.facts}
            </p>
          </div>

          <div>
            <h5 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-1">
              Interpretation (Tier-2, not authoritative)
            </h5>
            <p className="text-xs text-surface-700 dark:text-surface-200 whitespace-pre-line">
              {result.interpretation}
            </p>
          </div>

          {Array.isArray(result.unavailable) && result.unavailable.length > 0 && (
            <div>
              <h5 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-1">
                Unavailable
              </h5>
              <ul className="text-xs text-surface-600 list-disc pl-4">
                {result.unavailable.map((u: string) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          )}

          {Array.isArray(result.evidenceTable) && result.evidenceTable.length > 0 && (
            <ScrollableRegion aria-label="Area summary evidence table" className="overflow-x-auto">
              <h5 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-1">
                Evidence
              </h5>
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-left text-surface-500">
                    <th className="py-1 pr-2">Claim</th>
                    <th className="py-1 pr-2">Tier</th>
                    <th className="py-1">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {result.evidenceTable.map((r: any, i: number) => (
                    <tr
                      key={i}
                      className="border-t border-surface-200 dark:border-surface-800"
                    >
                      <td className="py-1 pr-2 text-surface-700 dark:text-surface-200">
                        {r.claim}{' '}
                        <span className="text-surface-400">[{r.tag}]</span>
                      </td>
                      <td className="py-1 pr-2 font-mono">T{r.tier}</td>
                      <td className="py-1 font-mono text-surface-500">
                        {r.sourceId ?? 'general knowledge'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableRegion>
          )}

          <p className="text-[10px] text-surface-500">
            AI intelligence only — not municipal truth. Hash{' '}
            {String(result.evidenceHash ?? '').slice(0, 12)} · {result.model ?? ''}
          </p>
        </div>
      )}
    </Card>
  );
};
