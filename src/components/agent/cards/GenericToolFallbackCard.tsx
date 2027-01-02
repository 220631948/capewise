/**
 * ============================================================
 * FILE: src/components/agent/cards/GenericToolFallbackCard.tsx
 * PURPOSE:
 *   Structured semantic-token fallback summary card rendered inside
 *   UnifiedIntelligenceRail for any registered agent-core tool JSON
 *   payload that does not have a dedicated typed card component.
 *
 * RESPONSIBILITIES:
 *   - Format the source tool name into a readable heading with raw identifier
 *   - Extract a status/verdict/tier badge when present on the payload
 *   - Surface up to 6 key scalar metrics without dumping raw nested geometry
 *   - Provide an accessible expandable detail toggle showing bounded JSON
 *
 * ARCHITECTURE ROLE:
 *   Default fallback renderer dispatched by AgentToolCardRegistry.tsx.
 *
 * KEY ELEMENTS:
 *   - GenericToolFallbackCardProps
 *   - GenericToolFallbackCard (React.FC<GenericToolFallbackCardProps>)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui/Badge
 *   - @/lib/utils (cn)
 *   - @/utils/formatters (formatNumberZa)
 *
 * DATA FLOW:
 *   Input: sourceToolName: string, payload: Record<string, unknown>
 *   Output: Accessible semantic-token fallback card with expandable JSON detail
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for structured fallback rendering across all
 *     31 registered agent-core tools.
 *
 * AI AGENT NOTES:
 *   - Use only semantic tokens from src/index.css (bg-elevated, bg-subtle,
 *     border-border-default, fg-primary, fg-secondary, primary-*, state-*).
 *   - Never use raw hex colors, surface-* classes, or sub-11px copy.
 * ============================================================
 */

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { formatNumberZa } from '@/utils/formatters';

export interface GenericToolFallbackCardProps {
  sourceToolName: string;
  payload: Record<string, unknown>;
  className?: string;
}

const STATUS_KEYS = [
  'verdict',
  'status',
  'evidenceTier',
  'tier',
  'mode',
  'grade',
  'classification',
  'eligibility',
] as const;

const IGNORED_METRIC_KEYS = new Set<string>([
  ...STATUS_KEYS,
  'geometry',
  'mergedGeometry',
  'features',
  'elements',
  'results',
  'clauses',
  'workspaceRecords',
  'comparables',
  'parcels',
  'bbox',
  'coordinates',
  'center',
  'note',
  'remark',
  'statutoryNotice',
  'disclaimer',
  'provenance',
]);

const MAX_JSON_CHARS = 8_000;

function formatToolTitle(toolName: string): string {
  const acronyms: Record<string, string> = {
    coct: 'CoCT',
    cct: 'CoCT',
    osm: 'OSM',
    stac: 'STAC',
    ndvi: 'NDVI',
    rag: 'RAG',
    udz: 'UDZ',
    mcda: 'MCDA',
    env: 'Environment',
    dms: 'DMS',
  };

  return toolName
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (acronyms[lower]) return acronyms[lower];
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function formatMetricLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatMetricValue(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (Math.abs(value) >= 1000 || Number.isInteger(value)) {
      return formatNumberZa(Math.round(value * 100) / 100);
    }
    return String(Math.round(value * 1000) / 1000);
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.length > 64 ? `${trimmed.slice(0, 61)}...` : trimmed;
  }
  if (Array.isArray(value)) {
    return `${formatNumberZa(value.length)} item${value.length === 1 ? '' : 's'}`;
  }
  return null;
}

function extractStatusBadge(
  payload: Record<string, unknown>
): { label: string; variant: 'success' | 'warning' | 'destructive' | 'info' } | null {
  for (const key of STATUS_KEYS) {
    const raw = payload[key];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const label = raw.trim();
    const upper = label.toUpperCase();

    if (
      upper.includes('ERROR') ||
      upper.includes('FAIL') ||
      upper.includes('UNAVAILABLE') ||
      upper.includes('HIGH_RISK') ||
      upper.includes('RESTRICTED')
    ) {
      return { label, variant: 'destructive' };
    }
    if (
      upper.includes('WARN') ||
      upper.includes('PARTIAL') ||
      upper.includes('PENDING') ||
      upper.includes('UNKNOWN') ||
      upper.includes('FALLBACK') ||
      upper.includes('CONDITIONAL')
    ) {
      return { label, variant: 'warning' };
    }
    if (
      upper.includes('OK') ||
      upper.includes('PASS') ||
      upper.includes('ELIGIBLE') ||
      upper.includes('VERIFIED') ||
      upper.includes('TIER_1') ||
      upper.includes('COMPLETE')
    ) {
      return { label, variant: 'success' };
    }
    return { label, variant: 'info' };
  }
  return null;
}

function extractKeyMetrics(
  payload: Record<string, unknown>
): Array<{ key: string; label: string; value: string }> {
  const metrics: Array<{ key: string; label: string; value: string }> = [];

  for (const [key, val] of Object.entries(payload)) {
    if (IGNORED_METRIC_KEYS.has(key)) continue;
    if (val === null || val === undefined) continue;
    if (typeof val === 'object' && !Array.isArray(val)) continue;

    const formatted = formatMetricValue(val);
    if (formatted === null) continue;

    metrics.push({
      key,
      label: formatMetricLabel(key),
      value: formatted,
    });
    if (metrics.length >= 6) break;
  }

  if (metrics.length < 6) {
    const arraySummaryKeys = [
      'features',
      'elements',
      'results',
      'clauses',
      'workspaceRecords',
      'comparables',
      'parcels',
    ];
    for (const key of arraySummaryKeys) {
      const val = payload[key];
      if (!Array.isArray(val)) continue;
      if (metrics.some((m) => m.key === key)) continue;
      metrics.push({
        key,
        label: formatMetricLabel(key),
        value: `${formatNumberZa(val.length)} item${val.length === 1 ? '' : 's'}`,
      });
      if (metrics.length >= 6) break;
    }
  }

  return metrics;
}

function formatBoundedJson(payload: Record<string, unknown>): string {
  try {
    const serialized = JSON.stringify(payload, null, 2);
    if (serialized.length <= MAX_JSON_CHARS) return serialized;
    return `${serialized.slice(0, MAX_JSON_CHARS)}\n... (truncated)`;
  } catch {
    return '{}';
  }
}

export const GenericToolFallbackCard: React.FC<GenericToolFallbackCardProps> = ({
  sourceToolName,
  payload,
  className,
}) => {
  const [expanded, setExpanded] = useState(false);

  const title = formatToolTitle(sourceToolName);
  const statusBadge = extractStatusBadge(payload);
  const metrics = extractKeyMetrics(payload);
  const detailId = `fallback-json-${sourceToolName.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  return (
    <section
      aria-label={`${title} tool summary`}
      data-testid="generic-tool-fallback-card"
      data-tool-name={sourceToolName}
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-3.5 space-y-3 text-xs text-fg-primary',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border-default">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-tint text-fg-primary-tint shrink-0">
            <Layers className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-fg-primary leading-tight truncate">
              {title}
            </h3>
            <p className="text-[11px] font-mono text-fg-secondary truncate">
              {sourceToolName}
            </p>
          </div>
        </div>

        {statusBadge && (
          <Badge
            variant={statusBadge.variant}
            data-testid="generic-fallback-status-badge"
            className="text-[11px]"
          >
            {statusBadge.label}
          </Badge>
        )}
      </div>

      {/* Key Metrics Grid */}
      {metrics.length > 0 && (
        <dl
          data-testid="generic-fallback-metrics"
          className="grid grid-cols-2 gap-2"
        >
          {metrics.map((metric) => (
            <div
              key={metric.key}
              className="rounded-lg border border-border-default bg-subtle px-2.5 py-1.5 min-w-0"
            >
              <dt className="text-[11px] text-fg-secondary truncate">
                {metric.label}
              </dt>
              <dd className="text-xs font-semibold text-fg-primary break-words">
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* Expandable JSON Detail */}
      <div className="pt-1 border-t border-border-default">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-controls={detailId}
          data-testid="generic-fallback-toggle-json"
          className="inline-flex min-h-6 w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-[11px] font-semibold text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <span>{expanded ? 'Hide structured payload' : 'View structured payload'}</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
        </button>

        {expanded && (
          <pre
            id={detailId}
            data-testid="generic-fallback-json-detail"
            className="mt-2 max-h-60 overflow-auto rounded-lg border border-border-default bg-canvas p-2.5 text-[11px] font-mono text-fg-primary whitespace-pre-wrap break-words"
          >
            {formatBoundedJson(payload)}
          </pre>
        )}
      </div>
    </section>
  );
};
