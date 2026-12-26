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
import { fetchWithAuthRetry } from '@/utils/apiConfig';

export const useAddressValidation = () => {
    const [isValidating, setIsValidating] = useState(false);
    const [result, setResult] = useState<any>(null);
    const [error, setError] = useState<string | null>(null);

    const validateAddress = async (addressLines: string[]) => {
        setIsValidating(true);
        setError(null);
        try {
            const response = await fetchWithAuthRetry('/api/maps/addressvalidation', {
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
