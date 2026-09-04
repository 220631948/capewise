/**
 * ============================================================
 * FILE: src/hooks/useSpatialValidation.ts
 * PURPOSE:
 *   Validates geometry structures using SpatialComputationService, exposing a
 *   structured validation state and async-style results.
 *   Supports resetting validation state between checks.
 *
 * RESPONSIBILITIES:
 *   - Run geometry validation through the spatial computation service
 *   - Track validity, self-intersections, coordinate counts, and bbox
 *   - Surface crash-level errors as invalid results
 *   - Reset validation state
 *
 * ARCHITECTURE ROLE:
 *   UI-facing wrapper over spatial topology validation, feeding drawing/import
 *   workflows.
 *
 * KEY ELEMENTS:
 *   - SpatialValidationState interface
 *   - useSpatialValidation(), validateGeometry, resetValidation
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - ../services/SpatialComputationService (validateGeometry)
 *
 * DATA FLOW:
 *   Input:
 *     geometry (any GeoJSON-style object)
 *   Output:
 *     SpatialValidationState fields + validation result
 *
 * CHANGE NOTES:
 *   - Service exceptions are mapped to isValid:false with a descriptive reason
 *   - Designed for async callers even though the service call is synchronous
 *   - 2026-09-03: Added explicit casts from unknown to typed values returned
 *     by SpatialComputationService.validateGeometry (geometryType, boundingBox,
 *     coordinateCount, errorReason) to satisfy SpatialValidationState contract.
 *
 * AI AGENT NOTES:
 *   - Keep result fields aligned with SpatialComputationService.validateGeometry.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import { SpatialComputationService } from '../services/SpatialComputationService';

export interface SpatialValidationState {
  isValid: boolean | null;
  errorReason: string | null;
  geometryType: string | null;
  coordinateCount: number;
  hasSelfIntersection: boolean;
  boundingBox: [number, number, number, number] | null;
  isValidating: boolean;
}

export function useSpatialValidation() {
  const [validationState, setValidationState] = useState<SpatialValidationState>({
    isValid: null,
    errorReason: null,
    geometryType: null,
    coordinateCount: 0,
    hasSelfIntersection: false,
    boundingBox: null,
    isValidating: false
  });

  const validateGeometry = useCallback(async (geometry: any) => {
    setValidationState(prev => ({ ...prev, isValidating: true }));
    
    try {
      // Simulate/Handle dynamic async safety checks
      const result = SpatialComputationService.validateGeometry(geometry);
      
      setValidationState({
        isValid: result.isValid,
        errorReason: result.errorReason as string | null,
        geometryType: result.geometryType as string | null,
        coordinateCount: result.coordinateCount as number,
        hasSelfIntersection: result.hasSelfIntersection,
        boundingBox: result.boundingBox as [number, number, number, number] | null,
        isValidating: false
      });
      
      return result;
    } catch (err: any) {
      const errorResult = {
        isValid: false,
        errorReason: `Structural evaluation crash: ${err.message}`,
        geometryType: null,
        coordinateCount: 0,
        hasSelfIntersection: false,
        boundingBox: null
      };
      
      setValidationState({
        ...errorResult,
        isValidating: false
      });
      
      return errorResult;
    }
  }, []);

  const resetValidation = useCallback(() => {
    setValidationState({
      isValid: null,
      errorReason: null,
      geometryType: null,
      coordinateCount: 0,
      hasSelfIntersection: false,
      boundingBox: null,
      isValidating: false
    });
  }, []);

  return {
    ...validationState,
    validateGeometry,
    resetValidation
  };
}
