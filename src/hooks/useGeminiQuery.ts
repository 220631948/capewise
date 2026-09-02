/**
 * ============================================================
 * FILE: src/hooks/useGeminiQuery.ts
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
 * FILE: src/hooks/useGeminiQuery.ts
 * PURPOSE:
 *   Parses a natural-language query into structured spatial filters using the
 *   Gemini-backed geminiService.
 *   Exposes loading and error state around the parse request.
 *
 * RESPONSIBILITIES:
 *   - Call geminiService.parseSpatialQuery for a given query string
 *   - Surface loading/error state to callers
 *
 * ARCHITECTURE ROLE:
 *   Thin hook bridging AI-powered NL query parsing into map filtering UI.
 *
 * KEY ELEMENTS:
 *   - useGeminiQuery()
 *   - parseQuery(query) -> SpatialQueryFilters | null
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - @/services/geminiService (geminiService, SpatialQueryFilters)
 *
 * DATA FLOW:
 *   Input:
 *     free-text query
 *   Output:
 *     structured SpatialQueryFilters (or null) plus loading/error state
 *
 * CHANGE NOTES:
 *   - Returns null on parse failure rather than throwing.
 *
 * AI AGENT NOTES:
 *   - Depends on backend Gemini proxy reachability; errors propagate as strings.
 * ============================================================
 */
import { useState } from 'react';
import { geminiService, SpatialQueryFilters } from '@/services/geminiService';

export function useGeminiQuery() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parseQuery = async (query: string): Promise<SpatialQueryFilters | null> => {
    setLoading(true);
    setError(null);
    try {
      const filters = await geminiService.parseSpatialQuery(query);
      if (!filters) {
        throw new Error('Failed to parse query filters');
      }
      return filters;
    } catch (err: any) {
      setError(err.message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  return { parseQuery, loading, error };
}
