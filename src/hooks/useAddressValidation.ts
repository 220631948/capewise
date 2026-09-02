/**
 * ============================================================
 * FILE: src/hooks/useAddressValidation.ts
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
 * FILE: src/hooks/useAddressValidation.ts
 * PURPOSE:
 *   Provides a React hook that validates a set of address lines against the
 *   server-side Google Maps Address Validation proxy endpoint.
 *   Exposes validation state so UI components can show loading/result/error.
 *
 * RESPONSIBILITIES:
 *   - POST address lines to /api/maps/addressvalidation
 *   - Track isValidating, result, and error state during the request
 *
 * ARCHITECTURE ROLE:
 *   Client-side data-access hook bridging the UI layer to a proxied Google
 *   Maps Platform address validation API.
 *
 * KEY ELEMENTS:
 *   - useAddressValidation()
 *   - validateAddress(addressLines)
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - fetch to /api/maps/addressvalidation (server proxy)
 *
 * DATA FLOW:
 *   Input:
 *     addressLines: string[] describing the address to validate
 *   Output:
 *     data.result from the API (or null on failure), plus isValidating/error state
 *
 * CHANGE NOTES:
 *   - result is typed as any (untyped backend payload)
 *   - errors surface via e.message string
 *
 * AI AGENT NOTES:
 *   - Endpoint lives on the app's backend proxy, not directly against Google.
 * ============================================================
 */
import { useState } from 'react';

export const useAddressValidation = () => {
    const [isValidating, setIsValidating] = useState(false);
    const [result, setResult] = useState<any>(null);
    const [error, setError] = useState<string | null>(null);

    const validateAddress = async (addressLines: string[]) => {
        setIsValidating(true);
        setError(null);
        try {
            const response = await fetch('/api/maps/addressvalidation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ addressLines })
            });
            const data = await response.json();
            setResult(data.result);
            return data.result;
        } catch (e: any) {
            setError(e.message);
            return null;
        } finally {
            setIsValidating(false);
        }
    };

    return { validateAddress, isValidating, result, error };
};
