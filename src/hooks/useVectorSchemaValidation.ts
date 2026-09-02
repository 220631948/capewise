/**
 * ============================================================
 * FILE: src/hooks/useVectorSchemaValidation.ts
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
 *
 * AI AGENT NOTES:
 *   - Keep result shape aligned with validateVectorTileSchema.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import { validateVectorTileSchema, SchemaValidationResult } from '../utils/validateVectorTileSchema';

export function useVectorSchemaValidation() {
  const [validationResult, setValidationResult] = useState<SchemaValidationResult | null>(null);

  const validate = useCallback((features: any[]) => {
    const result = validateVectorTileSchema(features);
    setValidationResult(result);
    return result;
  }, []);

  const clearValidation = useCallback(() => {
    setValidationResult(null);
  }, []);

  return { validationResult, validate, clearValidation };
}
