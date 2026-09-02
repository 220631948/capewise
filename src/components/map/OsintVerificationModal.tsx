/**
 * ============================================================
 * FILE: src/components/map/OsintVerificationModal.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - Verification history is retained for auditability.
 *
 * AI AGENT NOTES:
 *   - Do not auto-verify; require explicit user action.
 * ============================================================
 */
import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { useOSINTVerification } from '@/hooks/useOSINTVerification';
import { useToast } from '@/components/ui/useToast';

interface OsintVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  featureInfo: { layerId: string; feature: any } | null;
  onVerifyComplete?: () => void;
}

export const OsintVerificationModal: React.FC<OsintVerificationModalProps> = ({
  isOpen,
  onClose,
  featureInfo,
  onVerifyComplete
}) => {
  const { saveVerification } = useOSINTVerification();
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const initialLat = featureInfo?.feature?.geometry?.coordinates?.[1] || 0;
  const initialLng = featureInfo?.feature?.geometry?.coordinates?.[0] || 0;

  const [lat, setLat] = useState<string>(initialLat.toString());
  const [lng, setLng] = useState<string>(initialLng.toString());
  const [reason, setReason] = useState("");

  // Update inputs if featureInfo changes
  React.useEffect(() => {
    if (featureInfo) {
      setLat(featureInfo.feature.geometry?.coordinates?.[1]?.toString() || "0");
      setLng(featureInfo.feature.geometry?.coordinates?.[0]?.toString() || "0");
      setReason("");
    }
  }, [featureInfo]);

  const handleSave = async () => {
    if (!featureInfo) return;
    
    // basic validation
    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    
    if (isNaN(parsedLat) || isNaN(parsedLng)) {
      toast({
        title: "Invalid Coordinates",
        description: "Please enter valid numeric latitude and longitude coordinates.",
        variant: "warning",
      });
      return;
    }
    
    if (!reason.trim()) {
      toast({
        title: "Justification Required",
        description: "Please provide a reason for the location override.",
        variant: "warning",
      });
      return;
    }
    
    setLoading(true);
    try {
      const fId = featureInfo.feature.properties.OBJECTID || featureInfo.feature.properties.id;
      const strippedLayerId = featureInfo.layerId.replace('layer-', '');
      
      await saveVerification(
        strippedLayerId,
        fId.toString(),
        featureInfo.feature.geometry.coordinates,
        [parsedLng, parsedLat],
        reason
      );
      
      toast({
        title: "Location Corrected",
        description: "OSINT location override saved successfully.",
        variant: "success",
      });
      onVerifyComplete?.();
      onClose();
    } catch (e: any) {
      toast({
        title: "Error Saving Location",
        description: e.message || "An error occurred while saving verification.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  if (!featureInfo) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Correct Location (OSINT Verification)</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Latitude</label>
              <Input
                type="number"
                step="any"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="-33.918"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Longitude</label>
              <Input
                type="number"
                step="any"
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                placeholder="18.423"
              />
            </div>
          </div>
          
          <div className="space-y-2">
            <label className="text-sm font-medium">Verification Reason</label>
            <Textarea
              placeholder="e.g. Confirmed via street view that the entrance is actually 20m north..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={loading || !reason.trim()}>
            {loading ? 'Saving...' : 'Save Correction'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
