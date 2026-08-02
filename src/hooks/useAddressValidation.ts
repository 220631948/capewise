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
