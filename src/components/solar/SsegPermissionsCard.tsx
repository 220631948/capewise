/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/components/solar/SsegPermissionsCard.tsx
 * PURPOSE:
 *   Interactive SSEG (Small-Scale Embedded Generation) and heritage pre-check
 *   card rendered inside the Solar Insights workbench. Submits installer-supplied
 *   breaker, inverter, distributor, export, and heritage inputs to
 *   POST /api/solar/permissions/assess and renders the live
 *   SolarPermissionsChecklist with PROPOSED_REFERENCE advisory links.
 *
 * RESPONSIBILITIES:
 *   - Capture main circuit breaker rating (kVA), inverter capacity (kVA),
 *     electricity distributor, export intent, off-grid flag, HPOZ flag,
 *     optional structure age, and optional suburb.
 *   - Call POST /api/solar/permissions/assess and render loading, error, and
 *     live SolarPermissionsChecklist states.
 *   - Display every official link as an advisory PROPOSED_REFERENCE without
 *     asserting statutory compliance or approval.
 *
 * ARCHITECTURE ROLE:
 *   Child card inside InsightsTab. Shares controlled permissionsInput state
 *   with InsightsTab so the exact same inputs propagate into
 *   POST /api/solar/reports/dossier.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  ShieldCheck,
  ExternalLink,
  AlertCircle,
  Loader2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Button,
} from '@/components/ui';
import { resolveApiUrl } from '@/utils/apiConfig';
import type { SolarPermissionsChecklist } from '@/types/solarReport';

export interface SsegPermissionsFormState {
  suburb: string;
  inverterCapacityKva: number;
  mainCircuitBreakerRatingKva: number;
  exportIntended: boolean;
  offGrid: boolean;
  heritageProtectionZone: boolean;
  structureAgeYears: string;
  distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';
}

export interface SsegPermissionsPayload {
  suburb: string;
  inverterCapacityKva: number;
  mainCircuitBreakerRatingKva: number;
  exportIntended: boolean;
  offGrid: boolean;
  heritageProtectionZone: boolean;
  structureAgeYears?: number;
  distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';
}

export function buildPermissionsPayload(
  form: SsegPermissionsFormState
): SsegPermissionsPayload {
  const trimmedAge = form.structureAgeYears.trim();
  const parsedAge = trimmedAge.length > 0 ? Number(trimmedAge) : undefined;
  const validAge =
    parsedAge !== undefined && Number.isFinite(parsedAge) && parsedAge >= 0
      ? parsedAge
      : undefined;

  return {
    suburb: form.suburb.trim() || 'unspecified',
    inverterCapacityKva: form.inverterCapacityKva,
    mainCircuitBreakerRatingKva: form.mainCircuitBreakerRatingKva,
    exportIntended: form.offGrid ? false : form.exportIntended,
    offGrid: form.offGrid,
    heritageProtectionZone: form.heritageProtectionZone,
    ...(validAge !== undefined ? { structureAgeYears: validAge } : {}),
    distributor: form.distributor,
  };
}

interface SsegPermissionsCardProps {
  siteId: string;
  value: SsegPermissionsFormState;
  onChange: (next: SsegPermissionsFormState) => void;
  checklist: SolarPermissionsChecklist | null;
  onChecklistChange: (next: SolarPermissionsChecklist | null) => void;
  buildAuthHeaders: (includeJson?: boolean) => Promise<Record<string, string>>;
}

function formatSsegCategory(category: SolarPermissionsChecklist['ssegCategory']): string {
  switch (category) {
    case 'GRID_TIED_FEED_IN':
      return 'Grid-Tied (Feed-In)';
    case 'GRID_TIED_NO_FEED_IN':
      return 'Grid-Tied (No Feed-In)';
    case 'OFF_GRID':
      return 'Off-Grid';
  }
}

export const SsegPermissionsCard: React.FC<SsegPermissionsCardProps> = ({
  siteId,
  value,
  onChange,
  checklist,
  onChecklistChange,
  buildAuthHeaders,
}) => {
  const [assessing, setAssessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAssessing(true);
    setError(null);

    try {
      const headers = await buildAuthHeaders(true);
      const payload = buildPermissionsPayload(value);

      const response = await fetch(resolveApiUrl('/api/solar/permissions/assess'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          siteId,
          ...payload,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.checklist) {
        throw new Error(
          data?.error || `Permissions assessment failed (HTTP ${response.status}).`
        );
      }

      onChecklistChange(data.checklist as SolarPermissionsChecklist);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to evaluate SSEG and heritage requirements.'
      );
    } finally {
      setAssessing(false);
    }
  };

  return (
    <Card className="bg-surface-100 border-surface-200 shadow-sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <div>
              <CardTitle className="text-base text-surface-900 font-bold">
                SSEG &amp; Heritage Pre-Check
              </CardTitle>
              <CardDescription className="text-xs text-surface-600">
                Enter site breaker, inverter, distributor, and known heritage flags. These exact inputs are forwarded into generated PDF dossiers.
              </CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="text-xs bg-surface-50 text-surface-700 border-surface-300">
            PROPOSED_REFERENCE Advisory
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="sseg-breaker-kva"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Main Breaker (kVA)
              </label>
              <input
                id="sseg-breaker-kva"
                type="number"
                min={1}
                step={0.1}
                required
                value={value.mainCircuitBreakerRatingKva}
                onChange={(e) =>
                  onChange({
                    ...value,
                    mainCircuitBreakerRatingKva: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                placeholder="e.g. 13.8"
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sseg-inverter-kva"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Inverter Capacity (kVA)
              </label>
              <input
                id="sseg-inverter-kva"
                type="number"
                min={0.5}
                step={0.5}
                required
                value={value.inverterCapacityKva}
                onChange={(e) =>
                  onChange({
                    ...value,
                    inverterCapacityKva: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                placeholder="e.g. 8.0"
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sseg-distributor"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Supply Authority
              </label>
              <select
                id="sseg-distributor"
                value={value.distributor}
                onChange={(e) =>
                  onChange({
                    ...value,
                    distributor: e.target.value as 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT',
                  })
                }
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="CITY_OF_CAPE_TOWN">City of Cape Town</option>
                <option value="ESKOM_DIRECT">Eskom Direct</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sseg-structure-age"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Building Age (yrs, opt.)
              </label>
              <input
                id="sseg-structure-age"
                type="number"
                min={0}
                step={1}
                value={value.structureAgeYears}
                onChange={(e) =>
                  onChange({
                    ...value,
                    structureAgeYears: e.target.value,
                  })
                }
                placeholder="Unknown (>60 yrs triggers heritage review)"
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-center">
            <div className="space-y-1.5">
              <label
                htmlFor="sseg-suburb"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Suburb (optional)
              </label>
              <input
                id="sseg-suburb"
                type="text"
                value={value.suburb}
                onChange={(e) => onChange({ ...value, suburb: e.target.value })}
                placeholder="e.g. Gardens"
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <label className="flex items-center gap-2 min-h-6 text-xs text-surface-800 cursor-pointer pt-4">
              <input
                id="sseg-export-intended"
                type="checkbox"
                checked={value.exportIntended && !value.offGrid}
                disabled={value.offGrid}
                onChange={(e) =>
                  onChange({ ...value, exportIntended: e.target.checked })
                }
                className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span>Grid feed-in / export intended</span>
            </label>

            <label className="flex items-center gap-2 min-h-6 text-xs text-surface-800 cursor-pointer pt-4">
              <input
                id="sseg-off-grid"
                type="checkbox"
                checked={value.offGrid}
                onChange={(e) =>
                  onChange({
                    ...value,
                    offGrid: e.target.checked,
                    exportIntended: e.target.checked ? false : value.exportIntended,
                  })
                }
                className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span>Off-grid (no utility tie)</span>
            </label>

            <label className="flex items-center gap-2 min-h-6 text-xs text-surface-800 cursor-pointer pt-4">
              <input
                id="sseg-hpoz"
                type="checkbox"
                checked={value.heritageProtectionZone}
                onChange={(e) =>
                  onChange({ ...value, heritageProtectionZone: e.target.checked })
                }
                className="h-4 w-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <span>Property in known HPOZ</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-200">
            <span className="text-xs text-surface-500">
              Advisory pre-check only — does not constitute statutory approval or compliance certification.
            </span>
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={
                assessing ||
                value.mainCircuitBreakerRatingKva <= 0 ||
                value.inverterCapacityKva <= 0
              }
              className="gap-1.5"
            >
              {assessing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Assessing SSEG…</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Check SSEG &amp; Heritage</span>
                </>
              )}
            </Button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {checklist && (
          <div className="space-y-3 pt-3 border-t border-surface-200">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                  SSEG Category
                </div>
                <div className="text-xs font-semibold text-surface-900 mt-0.5">
                  {formatSsegCategory(checklist.ssegCategory)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-50 border border-surface-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                  SSEG Application / City Approval
                </div>
                <div className="text-xs font-semibold text-surface-900 mt-0.5 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  <span>
                    {checklist.ssegApplicationRequired ? 'Application Required' : 'Not Required'}
                    {' · '}
                    {checklist.requiresCityApproval ? 'CoCT Approval' : 'No CoCT Approval'}
                  </span>
                </div>
              </div>
              <div
                className={`p-2.5 rounded-lg border ${
                  checklist.heritageReviewTriggered
                    ? 'bg-state-warning-bg border-state-warning-border'
                    : 'bg-surface-50 border-surface-200'
                }`}
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                  Heritage Review (NHRA Section 34 / HPOZ)
                </div>
                <div className="text-xs font-semibold text-surface-900 mt-0.5 flex items-center gap-1.5">
                  {checklist.heritageReviewTriggered ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-state-warning" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
                  )}
                  <span>{checklist.heritageReviewTriggered ? 'Review Triggered' : 'Not Triggered'}</span>
                </div>
              </div>
            </div>

            {checklist.heritageReviewTriggered && checklist.heritageReason && (
              <div className="p-2.5 rounded-lg bg-state-warning-bg border border-state-warning-border text-xs text-surface-800">
                <span className="font-semibold text-state-warning">Heritage Advisory: </span>
                {checklist.heritageReason}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-surface-700">
                Recommended Next Steps
              </div>
              <ul className="list-disc pl-5 space-y-1 text-xs text-surface-700">
                {checklist.recommendedNextSteps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-surface-700">
                Official Advisory References
              </div>
              <div className="space-y-1.5">
                {checklist.officialReferences.map((ref) => (
                  <div
                    key={ref.url}
                    className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-surface-50 border border-surface-200 text-xs"
                  >
                    <a
                      href={ref.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary-600 hover:underline font-medium flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                    >
                      <span>{ref.title}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                    <Badge
                      variant="outline"
                      className="text-[10px] bg-surface-100 text-surface-600 border-surface-300 font-mono"
                    >
                      {ref.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
