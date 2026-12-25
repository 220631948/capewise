/**
 * ============================================================
 * FILE: src/components/solar/InsightsTab.tsx
 * PURPOSE:
 *   Preview state for the Solar Insights feasibility workbench on /app/solar.
 *   Exposes the planned assessment configuration inputs while honestly
 *   disabling live assessment runs and report downloads until backend
 *   orchestration is wired, and retains self-serve upgrade routing for
 *   sealed reports.
 *
 * RESPONSIBILITIES:
 *   - Render planned assessment configuration controls (system kWp, battery kWh,
 *     azimuth, tilt, distributor)
 *   - Disable assessment execution with an explicit preview notice (no simulated
 *     setTimeout runs or static LIVE provenance figures)
 *   - Dispatch COMMERCIAL_CHECKOUT_EVENT for sealed report plan upgrades
 *
 * ARCHITECTURE ROLE:
 *   Insights tab of /app/solar authenticated preview shell.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Removed simulated 1500ms setTimeout assessment run, static LIVE
 *     metrics, internal spec tags (D-22/D-23, D-24, OQ4), placeholder Trends cards,
 *     and no-op Plain Report download button while preserving sealed-report upgrade
 *     checkout routing.
 *   - 2026-12-24: Dispatched COMMERCIAL_CHECKOUT_EVENT with feature 'solar_sealed_report'
 *     so sealed-report upgrade clicks route through role-aware self-serve billing, and
 *     updated paywall notice/CTA copy accordingly.
 *   - 2026-12-21: Removed internal ticket IDs from user-facing paywall copy,
 *     enabled the Request Entitlement button when non-entitled, and routed
 *     clicks to /pilot?intent=single_dossier&source=solar_sealed_report.
 * ============================================================
 */

import React, { useState } from 'react';
import { Zap, Lock, Clock } from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Button,
} from '@/components/ui';
import { COMMERCIAL_CHECKOUT_EVENT } from '@/layouts/useCommercialCheckoutRouting';

type Distributor = 'coct' | 'eskom' | 'both';

interface AssessmentConfig {
  systemKwp: number;
  batteryKwh: number;
  azimuth: number;
  tilt: number;
  distributor: Distributor;
}

export const InsightsTab: React.FC = () => {
  const [config, setConfig] = useState<AssessmentConfig>({
    systemKwp: 5,
    batteryKwh: 10,
    azimuth: 0,
    tilt: 15,
    distributor: 'both',
  });

  const handleUpgradeSealedReport = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
          detail: { feature: 'solar_sealed_report' },
        })
      );
    }
  };

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Preview / Backend Integration Notice */}
      <Card className="p-4 bg-surface-100 border border-surface-200 shadow-sm">
        <div className="flex items-start gap-3">
          <Clock className="h-4 w-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-surface-900 font-semibold">
                Live solar feasibility assessments are not yet connected
              </p>
              <Badge
                variant="outline"
                className="text-[11px] bg-surface-50 text-surface-600 border-surface-300"
              >
                Preview Only
              </Badge>
            </div>
            <p className="text-xs text-surface-600 mt-1">
              You can inspect the planned assessment parameters below, but running live PVGIS,
              tariff dispatch, and plain PDF report downloads is disabled until frontend-to-backend
              integration is complete.
            </p>
          </div>
        </div>
      </Card>

      {/* Assessment Configuration (Preview) */}
      <Card className="bg-surface-100 border-surface-200 shadow-sm">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg text-surface-900 font-bold">
                Assessment Configuration
              </CardTitle>
              <CardDescription className="text-xs text-surface-600">
                Preview of system sizing and distributor inputs for upcoming live solar assessments.
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="text-xs bg-surface-50 text-surface-600 border-surface-200"
            >
              Execution Disabled in Preview
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label
                htmlFor="solar-system-kwp"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                System Size (kWp)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="solar-system-kwp"
                  type="number"
                  value={config.systemKwp}
                  onChange={(e) =>
                    setConfig({ ...config, systemKwp: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full p-2 bg-surface-50 border border-surface-200 rounded-lg text-sm text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">kWp</span>
              </div>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="solar-battery-kwh"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Battery (kWh)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="solar-battery-kwh"
                  type="number"
                  value={config.batteryKwh}
                  onChange={(e) =>
                    setConfig({ ...config, batteryKwh: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full p-2 bg-surface-50 border border-surface-200 rounded-lg text-sm text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">kWh</span>
              </div>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="solar-azimuth"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Azimuth (°)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="solar-azimuth"
                  type="number"
                  value={config.azimuth}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      azimuth: Math.max(0, Math.min(360, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full p-2 bg-surface-50 border border-surface-200 rounded-lg text-sm text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">0 = North</span>
              </div>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="solar-tilt"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider"
              >
                Tilt (°)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="solar-tilt"
                  type="number"
                  value={config.tilt}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      tilt: Math.max(0, Math.min(90, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full p-2 bg-surface-50 border border-surface-200 rounded-lg text-sm text-surface-900 focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">0 = flat</span>
              </div>
            </div>
            <div className="space-y-2 flex flex-col justify-end">
              <span className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Distributor
              </span>
              <div className="flex gap-2">
                {(['coct', 'eskom', 'both'] as const).map((d) => (
                  <Button
                    key={d}
                    type="button"
                    variant={config.distributor === d ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setConfig({ ...config, distributor: d })}
                    className="flex-1 text-xs uppercase tracking-wider font-medium"
                  >
                    {d.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-surface-200">
            <span className="text-xs text-surface-500">
              Assessment execution will activate once live dispatch and financing endpoints are
              wired.
            </span>
            <Button type="button" disabled className="flex items-center gap-2">
              <Zap className="h-4 w-4" aria-hidden="true" />
              <span>Run Assessment (Unavailable in Preview)</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Sealed Report Entitlement Notice */}
      <Card className="p-4 bg-state-warning-bg border border-state-warning-border shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Lock className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm text-surface-900 font-medium">
                Sealed reports require a paid plan
              </p>
              <p className="text-xs text-surface-700 mt-1">
                Once live assessments are active, plain reports will be included and sealed reports
                will bind the evidence manifest with a SHA-256 cryptographic seal for formal
                submissions.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleUpgradeSealedReport}
            className="shrink-0 bg-surface-50 border-surface-300 text-surface-900 hover:bg-surface-100"
          >
            <Lock className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            Upgrade for Sealed Report
          </Button>
        </div>
      </Card>
    </div>
  );
};
