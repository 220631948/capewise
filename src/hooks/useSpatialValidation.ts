/**
 * ============================================================
 * FILE: src/hooks/useSpatialValidation.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
        errorReason: result.errorReason,
        geometryType: result.geometryType,
        coordinateCount: result.coordinateCount,
        hasSelfIntersection: result.hasSelfIntersection,
        boundingBox: result.boundingBox,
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
