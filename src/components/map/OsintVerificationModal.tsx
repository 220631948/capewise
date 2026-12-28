/**
 * ============================================================
 * FILE: src/components/map/OsintVerificationModal.tsx
 * PURPOSE:
 *   Modal that lets the user verify or correct coordinates for a Point OSINT
 *   feature, recording the verified override against the intelligence record.
 *
 * RESPONSIBILITIES:
 *   - Collect verified EPSG:4326 latitude/longitude and analyst justification
 *   - Enforce EPSG:4326 bounds, reject Null Island [0, 0], guard non-point
 *     geometries, and guard missing stable feature IDs
 *   - Persist verification via useOSINTVerification
 *   - Provide confirmation and validation feedback
 *
 * ARCHITECTURE ROLE:
 *   Quality-control step in the OSINT intelligence pipeline.
 *
 * KEY ELEMENTS:
 *   - OsintVerificationModal component
 *   - validateOsintVerificationInput (exported pure validation helper)
 *   - getInitialCoordinateStrings (exported pure helper)
 *   - useOSINTVerification hook
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Dialog, Button, Input, Textarea)
 *   - @/utils/coordinateGuards (isValidLngLat, isWithinWgs84Bounds, isNullIsland, extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/utils/osintFeatureHelpers (resolveOsintFeatureId)
 *   - useOSINTVerification hook
 *
 * DATA FLOW:
 *   Input:
 *     Target OSINT record + coordinate override input + analyst reason.
 *   Output:
 *     Validated [lng, lat] verification persisted + modal confirmation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened coordinate validation with coordinateGuards.ts
 *     (EPSG:4326 bounds + Null Island rejection), replaced 0 coordinate defaults
 *     with empty strings, and guarded missing feature IDs and non-point geometries.
 *   - 2026-11-29 (unslop pass 7): verification-reason placeholder shortened and
 *     ellipsis dropped (C7).
 *   - Verification history is retained for auditability.
 *
 * AI AGENT NOTES:
 *   - Do not auto-verify; require explicit user action.
 *   - Always transmit coordinates to saveVerification in [lng, lat] EPSG:4326 order.
 * ============================================================
 */
import React, { useId, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { useOSINTVerification } from '@/hooks/useOSINTVerification';
import { useToast } from '@/components/ui/useToast';
import {
  extractValidLngLat,
  isNullIsland,
  isValidLngLat,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import { resolveOsintFeatureId, type OsintFeatureLike } from '@/utils/osintFeatureHelpers';

export interface OsintVerificationFeatureInfo {
  layerId: string;
  feature: OsintFeatureLike | null | undefined;
}

export interface OsintVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  featureInfo: OsintVerificationFeatureInfo | null;
  onVerifyComplete?: () => void;
}

export type OsintVerificationValidationResult =
  | {
      ok: true;
      featureId: string;
      strippedLayerId: string;
      originalCoords: [number, number];
      newCoords: [number, number];
      reason: string;
    }
  | {
      ok: false;
      title: string;
      description: string;
    };

/**
 * Extracts initial latitude/longitude input strings from a Point feature.
 * Returns empty strings when coordinates are missing, non-point, invalid, or Null Island.
 */
export function getInitialCoordinateStrings(
  featureInfo: OsintVerificationFeatureInfo | null,
): { lat: string; lng: string } {
  const geom = featureInfo?.feature?.geometry;
  if (!geom || geom.type !== 'Point') {
    return { lat: '', lng: '' };
  }
  const valid = extractValidLngLat(geom.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!valid) {
    return { lat: '', lng: '' };
  }
  return {
    lng: String(valid[0]),
    lat: String(valid[1]),
  };
}

/**
 * Pure validator for OSINT coordinate override submissions.
 * Enforces Point geometry, stable feature ID, valid EPSG:4326 bounds,
 * Null Island [0, 0] rejection, and non-empty analyst justification.
 */
export function validateOsintVerificationInput(
  featureInfo: OsintVerificationFeatureInfo | null,
  latInput: string,
  lngInput: string,
  reasonInput: string,
): OsintVerificationValidationResult {
  if (!featureInfo || !featureInfo.feature) {
    return {
      ok: false,
      title: 'Missing Feature',
      description: 'No feature is selected for location verification.',
    };
  }

  const geom = featureInfo.feature.geometry;
  if (!geom || geom.type !== 'Point') {
    return {
      ok: false,
      title: 'Unsupported Geometry',
      description: 'Location coordinate overrides are only supported for Point features.',
    };
  }

  const featureId = resolveOsintFeatureId(featureInfo.feature);
  if (!featureId) {
    return {
      ok: false,
      title: 'Missing Feature Identifier',
      description: 'This record does not have a stable feature ID and cannot be verified.',
    };
  }

  const originalCoords = extractValidLngLat(geom.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!originalCoords) {
    return {
      ok: false,
      title: 'Invalid Source Coordinates',
      description: 'The original feature coordinates are missing or outside valid EPSG:4326 bounds.',
    };
  }

  const trimmedLat = latInput.trim();
  const trimmedLng = lngInput.trim();
  if (!trimmedLat || !trimmedLng) {
    return {
      ok: false,
      title: 'Invalid Coordinates',
      description: 'Please enter valid numeric latitude and longitude coordinates.',
    };
  }

  const parsedLat = Number(trimmedLat);
  const parsedLng = Number(trimmedLng);

  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
    return {
      ok: false,
      title: 'Invalid Coordinates',
      description: 'Please enter valid numeric latitude and longitude coordinates.',
    };
  }

  if (!isWithinWgs84Bounds(parsedLng, parsedLat)) {
    return {
      ok: false,
      title: 'Coordinates Out of Range',
      description: 'Latitude must be between -90 and 90, and longitude must be between -180 and 180.',
    };
  }

  if (isNullIsland(parsedLng, parsedLat, NULL_ISLAND_EPSILON_1E4) || !isValidLngLat(parsedLng, parsedLat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      ok: false,
      title: 'Null Island Rejected',
      description: 'Coordinates at or near [0, 0] (Null Island) are not permitted.',
    };
  }

  const trimmedReason = reasonInput.trim();
  if (!trimmedReason) {
    return {
      ok: false,
      title: 'Justification Required',
      description: 'Please provide a reason for the location override.',
    };
  }

  const strippedLayerId = featureInfo.layerId.replace(/^layer-/, '');

  return {
    ok: true,
    featureId,
    strippedLayerId,
    originalCoords,
    newCoords: [parsedLng, parsedLat],
    reason: trimmedReason,
  };
}

export const OsintVerificationModal: React.FC<OsintVerificationModalProps> = ({
  isOpen,
  onClose,
  featureInfo,
  onVerifyComplete,
}) => {
  const { saveVerification } = useOSINTVerification();
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const latInputId = useId();
  const lngInputId = useId();
  const reasonInputId = useId();

  const initialCoords = getInitialCoordinateStrings(featureInfo);
  const [lat, setLat] = useState<string>(initialCoords.lat);
  const [lng, setLng] = useState<string>(initialCoords.lng);
  const [reason, setReason] = useState('');

  // Update inputs if featureInfo changes
  React.useEffect(() => {
    if (featureInfo) {
      const next = getInitialCoordinateStrings(featureInfo);
      setLat(next.lat);
      setLng(next.lng);
      setReason('');
    }
  }, [featureInfo]);

  const isNonPoint = Boolean(featureInfo?.feature && featureInfo.feature.geometry?.type !== 'Point');
  const missingFeatureId = Boolean(featureInfo?.feature && !resolveOsintFeatureId(featureInfo.feature));
  const isBlocked = isNonPoint || missingFeatureId;

  const handleSave = async () => {
    const validation = validateOsintVerificationInput(featureInfo, lat, lng, reason);
    if (!validation.ok) {
      const failure = validation as Extract<OsintVerificationValidationResult, { ok: false }>;
      toast({
        title: failure.title,
        description: failure.description,
        variant: 'warning',
      });
      return;
    }

    const valid = validation as Extract<OsintVerificationValidationResult, { ok: true }>;
    setLoading(true);
    try {
      await saveVerification(
        valid.strippedLayerId,
        valid.featureId,
        valid.originalCoords,
        valid.newCoords,
        valid.reason,
      );

      toast({
        title: 'Location Corrected',
        description: 'OSINT location override saved successfully.',
        variant: 'success',
      });
      onVerifyComplete?.();
      onClose();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'An error occurred while saving verification.';
      toast({
        title: 'Error Saving Location',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  if (!featureInfo) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md bg-elevated text-fg-primary border-border-default">
        <DialogHeader>
          <DialogTitle>Correct Location (OSINT Verification)</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {isBlocked && (
            <div
              role="alert"
              className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning"
            >
              {isNonPoint
                ? 'Location coordinate overrides are only supported for Point features.'
                : 'This feature lacks a stable record ID and cannot be verified.'}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor={latInputId} className="text-sm font-medium text-fg-primary">
                Latitude
              </label>
              <Input
                id={latInputId}
                type="number"
                step="any"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="-33.918"
                disabled={isBlocked}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={lngInputId} className="text-sm font-medium text-fg-primary">
                Longitude
              </label>
              <Input
                id={lngInputId}
                type="number"
                step="any"
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                placeholder="18.423"
                disabled={isBlocked}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor={reasonInputId} className="text-sm font-medium text-fg-primary">
              Verification Reason
            </label>
            <Textarea
              id={reasonInputId}
              placeholder="e.g. Confirmed via street view that the entrance is actually 20m north"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              disabled={isBlocked}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={loading || isBlocked || !reason.trim()}>
            {loading ? 'Saving...' : 'Save Correction'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
