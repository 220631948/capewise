/**
 * ============================================================
 * FILE: src/pages/share/SharedComparePage.tsx
 * PURPOSE:
 *   Public read-only comparison snapshot viewer mounted at
 *   /share/compare/:token outside TenantAuthGuard and RequireAuth.
 *
 * RESPONSIBILITIES:
 *   - Resolve signed snapshot token via GET /api/share/snapshots/:token
 *   - Render tenant white-label branding header and statutory disclaimer
 *   - Display frozen scenario weights (extent, affordability, evidence)
 *     and deterministic ScenarioScore rankings
 *   - Render side-by-side comparison columns via LiveCompareColumn in
 *     strictly read-only mode (no remove, clear, add, or workspace links)
 *   - Apply <meta name="robots" content="noindex, nofollow">
 *   - Fail closed on invalid (401) or expired/revoked (410) tokens with
 *     zero tenant branding or comparison data leaked
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public route mounted in src/App.tsx outside /app and PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SharedComparePage (named export)
 *   - SharedComparePageProps (optional fetchImpl/resolveSnapshotFn for unit tests)
 *
 * DEPENDENCIES:
 *   - react-router (useParams)
 *   - @/hooks/useRouteMeta
 *   - @/components/share/SharedSnapshotChrome
 *   - @/components/compare/LiveCompareColumn
 *   - @/services/comparisonDossierService (scoreComparisonDossierEntries, normalizeParcelToDossierEntry)
 *   - @/services/share/snapshotShareClient (resolvePublicSnapshot)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial read-only comparison snapshot page.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import {
  Bookmark,
  Building2,
  Component,
  Info,
  LayoutDashboard,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  SharedSnapshotChrome,
  SharedSnapshotStateView,
} from '@/components/share/SharedSnapshotChrome';
import { LiveCompareColumn } from '@/components/compare/LiveCompareColumn';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import {
  normalizeParcelToDossierEntry,
  scoreComparisonDossierEntries,
  type ComparisonDossierEntry,
} from '@/services/comparisonDossierService';
import type { CompareItem, CompareItemType } from '@/contexts/CompareContext';
import {
  resolvePublicSnapshot,
  type PublicSnapshotResolution,
} from '@/services/share/snapshotShareClient';
import type {
  CompareSnapshotPayload,
  PublicSnapshotResponse,
} from '@/services/share/snapshotShareTypes';
import { normalizeAreaSlug } from '@/utils/areaSlug';

export interface SharedComparePageProps {
  resolveSnapshotFn?: typeof resolvePublicSnapshot;
}

const SectionLabel = ({ icon, label }: { icon: React.ReactElement; label: string }) => (
  <div className="flex items-center gap-2 text-surface-900 font-semibold h-[220px] opacity-80 pt-4 px-2 select-none border-b border-transparent">
    {React.cloneElement(icon, {
      className: 'w-5 h-5 text-surface-400',
    } as React.SVGProps<SVGSVGElement>)}
    {label}
  </div>
);

const getCompareIcon = (type: CompareItemType) => {
  switch (type) {
    case 'parcel':
      return <Component className="w-5 h-5 text-primary-500" aria-hidden="true" />;
    case 'area':
      return <MapIcon className="w-5 h-5 text-state-success" aria-hidden="true" />;
    case 'saved-map':
      return <LayoutDashboard className="w-5 h-5 text-primary-500" aria-hidden="true" />;
    case 'bookmark':
      return <Bookmark className="w-5 h-5 text-state-warning" aria-hidden="true" />;
  }
};

function buildEntriesFromPayload(payload: CompareSnapshotPayload): {
  items: CompareItem[];
  entries: ComparisonDossierEntry[];
} {
  if (Array.isArray(payload.entries) && payload.entries.length > 0) {
    const items: CompareItem[] = payload.entries.map((entry) => ({
      id: entry.id,
      type: entry.type,
      title: entry.title,
      projectId: entry.projectId ?? null,
    }));
    return { items, entries: payload.entries };
  }

  const items: CompareItem[] = [
    ...(payload.parcelIds ?? []).map((id) => ({
      id,
      type: 'parcel' as const,
      title: `Erf ${id.replace(/^cct-/i, '')}`,
      projectId: null,
    })),
    ...(payload.areaIds ?? []).map((slug) => ({
      id: slug,
      type: 'area' as const,
      title: normalizeAreaSlug(slug).replace(/\b\w/g, (c) => c.toUpperCase()) || slug,
      projectId: null,
    })),
  ];

  const entries = items.map((item) => normalizeParcelToDossierEntry(item));
  return { items, entries };
}

export const SharedComparePage: React.FC<SharedComparePageProps> = ({
  resolveSnapshotFn = resolvePublicSnapshot,
}) => {
  const { token = '' } = useParams<{ token: string }>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'invalid' | 'error'>(
    'loading'
  );
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<PublicSnapshotResponse | null>(null);

  useRouteMeta({
    title: snapshot
      ? `${snapshot.title} — ${snapshot.branding.agencyName}`
      : 'Shared Comparison Snapshot',
    robots: 'noindex, nofollow',
  });

  const loadSnapshot = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(undefined);
    setSnapshot(null);

    const result: PublicSnapshotResolution = await resolveSnapshotFn(token, 'compare');
    if (result.ok === true) {
      setSnapshot(result.snapshot);
      setStatus('ready');
      return;
    }

    setErrorMessage(result.message);
    if (result.status === 410) {
      setStatus('expired');
    } else if (result.status === 401 || result.status === 404) {
      setStatus('invalid');
    } else {
      setStatus('error');
    }
  }, [token, resolveSnapshotFn]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const comparePayload = useMemo(
    () => (snapshot?.kind === 'compare' ? (snapshot.payload as CompareSnapshotPayload) : null),
    [snapshot]
  );

  const { items, entries } = useMemo(() => {
    if (!comparePayload) return { items: [], entries: [] };
    return buildEntriesFromPayload(comparePayload);
  }, [comparePayload]);

  const scores = useMemo(() => {
    if (!comparePayload || entries.length === 0) return [];
    return scoreComparisonDossierEntries(entries, comparePayload.weights);
  }, [comparePayload, entries]);

  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries]
  );
  const scoreById = useMemo(() => new Map(scores.map((s) => [s.id, s])), [scores]);
  const leader = scores.length > 0 ? scores[0] : null;

  if (status !== 'ready' || !snapshot || !comparePayload) {
    return (
      <SharedSnapshotStateView
        mode={status === 'ready' ? 'invalid' : status}
        message={errorMessage}
        onRetry={status === 'error' ? () => void loadSnapshot() : undefined}
      />
    );
  }

  const weights = comparePayload.weights;

  return (
    <ConnectionHealthProvider>
      <SharedSnapshotChrome
        title={snapshot.title}
        heading={
          <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
            {snapshot.title}
          </h1>
        }
        subtitle={`Comparing ${items.length} ${items.length === 1 ? 'target' : 'targets'} in read-only mode`}
        createdAt={snapshot.createdAt}
        expiresAt={snapshot.expiresAt}
        branding={snapshot.branding}
      >
      <div className="space-y-6">
        <section
          aria-label="Scenario weighting summary"
          className="rounded-xl border border-surface-200 bg-surface-100 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-surface-900">
                Scenario weighting (frozen at capture)
              </h2>
              <p className="text-xs text-surface-600">
                Deterministic ranking computed from observed property and area records.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="rounded-md border border-surface-200 bg-surface-50 px-2.5 py-1 text-surface-800">
                Extent: {weights.extent}/5
              </span>
              <span className="rounded-md border border-surface-200 bg-surface-50 px-2.5 py-1 text-surface-800">
                Affordability: {weights.affordability}/5
              </span>
              <span className="rounded-md border border-surface-200 bg-surface-50 px-2.5 py-1 text-surface-800">
                Evidence: {weights.evidence}/5
              </span>
            </div>
          </div>

          {leader && leader.total !== null ? (
            <div
              role="status"
              className="rounded-lg border border-primary-500/20 bg-primary-500/5 p-3 space-y-1.5"
            >
              <p className="text-sm font-bold text-surface-900">
                Leading: {leader.label} — {leader.total}/100 (rank 1 of {scores.length})
              </p>
              <ol className="space-y-1">
                {scores.map((s) => (
                  <li key={s.id} className="font-mono text-xs text-surface-700">
                    #{s.rank} {s.label} — {s.total ?? 'insufficient data'}/100
                    {s.missing.length > 0 ? ` (missing ${s.missing.join(', ')})` : ''}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <p className="text-xs text-surface-500">
              Scenario ranking requires at least two targets with observed extent or valuation fields.
            </p>
          )}
        </section>

        <section
          aria-label="Comparison matrix"
          className="flex gap-6 pb-8 overflow-x-auto"
        >
          <div className="w-48 shrink-0 flex flex-col gap-6 pt-[72px]">
            <SectionLabel icon={<Info />} label="Summary" />
            <SectionLabel icon={<Building2 />} label="Planning & Zoning" />
            <SectionLabel icon={<Tag />} label="Market & Activity" />
            <SectionLabel icon={<MapPin />} label="Context & Accessibility" />
            <SectionLabel icon={<MessageSquare />} label="Notes" />
            <SectionLabel icon={<ShieldCheck />} label="Provenance" />
          </div>

          {items.map((item) => (
            <LiveCompareColumn
              key={item.id}
              item={item}
              entry={entryById.get(item.id)}
              score={scoreById.get(item.id)}
              getIcon={getCompareIcon}
              getProjectName={() => 'Shared Snapshot'}
              readOnly
            />
          ))}
        </section>
      </div>
      </SharedSnapshotChrome>
    </ConnectionHealthProvider>
  );
};
