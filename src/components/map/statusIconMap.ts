/**
 * ============================================================
 * FILE: src/components/map/statusIconMap.ts
 * PURPOSE:
 *   Shared status-icon lookup map pairing semantic health/warning
 *   states with distinct Lucide icon shapes, state-* text color
 *   tokens, and accessible text labels (WCAG 2.2 SC 1.4.1 / G182).
 *
 * RESPONSIBILITIES:
 *   - Map service health and data-rights states to distinct shapes
 *     (CheckCircle2, AlertTriangle, Loader2, XCircle)
 *   - Provide fallback resolution for unknown status values
 *
 * ARCHITECTURE ROLE:
 *   Lightweight map-UI helper mirroring defaultIconMap in
 *   src/components/ui/InlineAlert.tsx without adding a new React
 *   wrapper component to src/components/ui/.
 *
 * KEY ELEMENTS:
 *   - STATUS_ICON_MAP (named export)
 *   - getStatusIconSpec (named export)
 *   - StatusIconState, StatusIconSpec types
 *
 * DEPENDENCIES:
 *   - lucide-react (CheckCircle2, AlertTriangle, Loader2, XCircle)
 *
 * DATA FLOW:
 *   Input:  status string ('healthy' | 'degraded' | 'warning' | 'checking' | 'failed' | 'error')
 *   Output: StatusIconSpec { icon, colorClass, label, animateClass? }
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace color-only 8px status dots in
 *     SpatialDiagnosticsOverlay and LayerPanel with shape-coded icons
 *     and screen-reader labels.
 *
 * AI AGENT NOTES:
 *   - Always render icons with aria-hidden="true" paired with visible
 *     or sr-only status text so color is never the sole cue.
 * ============================================================
 */

import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

export type StatusIconState =
  | 'healthy'
  | 'degraded'
  | 'warning'
  | 'checking'
  | 'failed'
  | 'error';

export interface StatusIconSpec {
  icon: LucideIcon;
  colorClass: string;
  label: string;
  animateClass?: string;
}

export const STATUS_ICON_MAP: Record<StatusIconState, StatusIconSpec> = {
  healthy: {
    icon: CheckCircle2,
    colorClass: 'text-state-success',
    label: 'Healthy',
  },
  degraded: {
    icon: AlertTriangle,
    colorClass: 'text-state-warning',
    label: 'Degraded',
  },
  warning: {
    icon: AlertTriangle,
    colorClass: 'text-state-warning',
    label: 'Warning',
  },
  checking: {
    icon: Loader2,
    colorClass: 'text-state-warning',
    label: 'Checking',
    animateClass: 'animate-spin',
  },
  failed: {
    icon: XCircle,
    colorClass: 'text-state-error',
    label: 'Error',
  },
  error: {
    icon: XCircle,
    colorClass: 'text-state-error',
    label: 'Error',
  },
};

export function getStatusIconSpec(status: string): StatusIconSpec {
  if (status in STATUS_ICON_MAP) {
    return STATUS_ICON_MAP[status as StatusIconState];
  }
  return STATUS_ICON_MAP.error;
}
