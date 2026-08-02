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
