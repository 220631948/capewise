/**
 * ============================================================
 * FILE: src/hooks/useVectorSchemaValidation.ts
 * PURPOSE:
 *   Validates a vector tile feature schema using the validateVectorTileSchema
 *   utility and exposes the structured result.
 *   Provides a clear function to reset validation state.
 *
 * RESPONSIBILITIES:
 *   - Run schema validation over a features array
 *   - Track and expose the SchemaValidationResult
 *   - Clear prior validation results
 *
 * ARCHITECTURE ROLE:
 *   Thin hook bridging schema validation utilities into layer management UI.
 *
 * KEY ELEMENTS:
 *   - useVectorSchemaValidation()
 *   - validate(features), clearValidation
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - ../utils/validateVectorTileSchema (validateVectorTileSchema,
 *       SchemaValidationResult)
 *
 * DATA FLOW:
 *   Input:
 *     features: any[]
 *   Output:
 *     SchemaValidationResult (or null) + validate/clearValidation
 *
 * CHANGE NOTES:
 *   - Validates whatever feature array shape is passed by the caller.
 *   - 2026-09-08: Added layerId forwarding to validateVectorTileSchema.
 *
 * AI AGENT NOTES:
 *   - Keep result shape aligned with validateVectorTileSchema.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import {
  validateVectorTileSchema,
  SchemaValidationResult,
} from '../utils/validateVectorTileSchema';

export function useVectorSchemaValidation() {
  const [validationResult, setValidationResult] = useState<SchemaValidationResult | null>(null);

  const validate = useCallback((features: any[], layerId?: string) => {
    const result = validateVectorTileSchema(features, layerId);
    setValidationResult(result);
    return result;
  }, []);

  const clearValidation = useCallback(() => {
    setValidationResult(null);
  }, []);

  return { validationResult, validate, clearValidation };
}
