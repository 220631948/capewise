/**
 * ============================================================
 * FILE: src/components/map/OsintVerificationModal.tsx
 * PURPOSE:
 *   Modal that lets the user verify or flag an OSINT finding, recording the
 *   verification result against the intelligence record.
 *
 * RESPONSIBILITIES:
 *   - Collect verification verdict/reason for an OSINT item
 *   - Persist verification via useOSINTVerification
 *   - Provide confirmation feedback
 *
 * ARCHITECTURE ROLE:
 *   Quality-control step in the OSINT intelligence pipeline.
 *
 * KEY ELEMENTS:
 *   - OsintVerificationModal component
 *   - useOSINTVerification hook
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Dialog, Button, Textarea)
 *   - useOSINTVerification hook
 *
 * DATA FLOW:
 *   Input:
 *     Target OSINT record + verification input.
 *   Output:
 *     Verification persisted + modal confirmation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed 0 coordinate fallbacks, enforced EPSG:4326 bounds and origin [0, 0]
 *     validation via coordinateGuards (NULL_ISLAND_EPSILON_1E4), and guarded saveVerification
 *     against missing feature IDs and non-point geometries.
 *   - 2026-11-29 (unslop pass 7): verification-reason placeholder shortened and
 *     ellipsis dropped (C7).
 *   - Verification history is retained for auditability.
 *
 * AI AGENT NOTES:
 *   - Do not auto-verify; require explicit user action.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { useOSINTVerification } from '@/hooks/useOSINTVerification';
import { useToast } from '@/components/ui/useToast';
import {
  extractPointCoordinates,
  getFeatureGeometryType,
  isPointGeometry,
  resolveOsintFeatureId,
  validateOsintCoordinateInputs,
} from '@/utils/osintFeature';

export type SaveOsintVerificationFn = (
  layerId: string,
  featureId: string,
  originalCoords: [number, number],
  newCoords: [number, number],
  reason: string,
) => Promise<void>;

export interface OsintVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  featureInfo: { layerId: string; feature: any } | null;
  onVerifyComplete?: () => void;
  /** Optional dependency injection override for deterministic unit testing. */
  saveVerificationFn?: SaveOsintVerificationFn;
}

export interface OsintVerificationModalContentProps
  extends Omit<OsintVerificationModalProps, 'saveVerificationFn'> {
  saveVerification: SaveOsintVerificationFn;
}

function getInitialCoordinateStrings(feature: unknown): { lat: string; lng: string } {
  const pointCoords = extractPointCoordinates(feature);
  if (!pointCoords) {
    return { lat: '', lng: '' };
  }
  return {
    lng: String(pointCoords[0]),
    lat: String(pointCoords[1]),
  };
}

export const OsintVerificationModalContent: React.FC<OsintVerificationModalContentProps> = ({
  isOpen,
  onClose,
  featureInfo,
  onVerifyComplete,
  saveVerification: persistVerification,
}) => {
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const initialCoords = getInitialCoordinateStrings(featureInfo?.feature);
  const [lat, setLat] = useState<string>(initialCoords.lat);
  const [lng, setLng] = useState<string>(initialCoords.lng);
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Sync inputs whenever featureInfo changes without falling back to "0"
  useEffect(() => {
    if (featureInfo) {
      const next = getInitialCoordinateStrings(featureInfo.feature);
      setLat(next.lat);
      setLng(next.lng);
      setReason('');
      setValidationError(null);
    }
  }, [featureInfo]);

  if (!featureInfo) return null;

  const featureId = resolveOsintFeatureId(featureInfo.feature);
  const isPoint = isPointGeometry(featureInfo.feature);
  const geometryType = getFeatureGeometryType(featureInfo.feature);

  const eligibilityError = !isPoint
    ? `Location overrides are only supported for Point features (current geometry: ${geometryType ?? 'none'}).`
    : !featureId
      ? 'This feature does not have a stable record ID (OBJECTID or id), so a location correction cannot be saved.'
      : null;

  const handleSave = async () => {
    if (!featureInfo) return;

    if (eligibilityError || !featureId) {
      const message =
        eligibilityError ?? 'This feature cannot be verified because it lacks a stable record ID.';
      setValidationError(message);
      toast({
        title: 'Verification Unavailable',
        description: message,
        variant: 'warning',
      });
      return;
    }

    const coordCheck = validateOsintCoordinateInputs(lat, lng);
    if (!coordCheck.valid || !coordCheck.coords) {
      const message =
        coordCheck.error ?? 'Please enter valid numeric latitude and longitude coordinates.';
      setValidationError(message);
      toast({
        title: 'Invalid Coordinates',
        description: message,
        variant: 'warning',
      });
      return;
    }

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      const message = 'Please provide a reason for the location override.';
      setValidationError(message);
      toast({
        title: 'Justification Required',
        description: message,
        variant: 'warning',
      });
      return;
    }

    setValidationError(null);
    setLoading(true);
    try {
      const strippedLayerId = featureInfo.layerId.replace(/^layer-/, '');
      const originalCoords = extractPointCoordinates(featureInfo.feature) ?? coordCheck.coords;

      await persistVerification(
        strippedLayerId,
        featureId,
        originalCoords,
        coordCheck.coords,
        trimmedReason,
      );

      toast({
        title: 'Location Corrected',
        description: 'OSINT location override saved successfully.',
        variant: 'success',
      });
      onVerifyComplete?.();
      onClose();
    } catch (e: unknown) {
      const errMsg =
        e instanceof Error && e.message
          ? e.message
          : 'An error occurred while saving verification.';
      setValidationError(errMsg);
      toast({
        title: 'Error Saving Location',
        description: errMsg,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const canSubmit = !loading && !eligibilityError && reason.trim().length > 0;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md bg-elevated border-border-default text-fg-primary">
        <DialogHeader>
          <DialogTitle className="text-fg-primary">Correct Location (OSINT Verification)</DialogTitle>
          <DialogDescription className="text-fg-secondary text-xs">
            Enter verified WGS84 latitude and longitude coordinates for this point feature.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {eligibilityError && (
            <div
              role="alert"
              data-testid="osint-verification-eligibility-error"
              className="rounded-md border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning"
            >
              {eligibilityError}
            </div>
          )}

          {validationError && validationError !== eligibilityError && (
            <div
              role="alert"
              data-testid="osint-verification-validation-error"
              className="rounded-md border border-state-error/30 bg-state-error/10 p-3 text-xs text-state-error"
            >
              {validationError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor="osint-verify-lat" className="text-sm font-medium text-fg-primary">
                Latitude
              </label>
              <Input
                id="osint-verify-lat"
                type="number"
                step="any"
                value={lat}
                disabled={loading || Boolean(eligibilityError)}
                onChange={(e) => {
                  setLat(e.target.value);
                  setValidationError(null);
                }}
                placeholder="-33.918"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="osint-verify-lng" className="text-sm font-medium text-fg-primary">
                Longitude
              </label>
              <Input
                id="osint-verify-lng"
                type="number"
                step="any"
                value={lng}
                disabled={loading || Boolean(eligibilityError)}
                onChange={(e) => {
                  setLng(e.target.value);
                  setValidationError(null);
                }}
                placeholder="18.423"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="osint-verify-reason" className="text-sm font-medium text-fg-primary">
              Verification Reason
            </label>
            <Textarea
              id="osint-verify-reason"
              placeholder="e.g. Confirmed via street view that the entrance is actually 20m north"
              value={reason}
              disabled={loading || Boolean(eligibilityError)}
              onChange={(e) => {
                setReason(e.target.value);
                setValidationError(null);
              }}
              rows={4}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={!canSubmit}>
            {loading ? 'Saving...' : 'Save Correction'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const OsintVerificationModal: React.FC<OsintVerificationModalProps> = ({
  saveVerificationFn,
  ...rest
}) => {
  const { saveVerification } = useOSINTVerification();
  return (
    <OsintVerificationModalContent
      {...rest}
      saveVerification={saveVerificationFn ?? saveVerification}
    />
  );
};
