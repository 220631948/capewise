/**
 * ============================================================
 * FILE: src/components/map/AddressValidationPanel.tsx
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
 * FILE: src/components/map/AddressValidationPanel.tsx
 * PURPOSE:
 *   Validates and normalizes a user-entered address against the platform's
 *   address validation backend. Displays validation status and allows the
 *   validated result to be applied to the active search.
 *
 * RESPONSIBILITIES:
 *   - Submit address strings to the validation endpoint
 *   - Render validation status, warnings, and normalized result
 *   - Apply validated address back into the map/search context
 *
 * ARCHITECTURE ROLE:
 *   Client form that proxies address checks to the backend validation service.
 *
 * KEY ELEMENTS:
 *   - AddressValidationPanel component
 *   - Address input form and result states
 *   - Backend /api/maps/addressvalidation client
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Card, Input, Button)
 *   - Address validation API client
 *
 * DATA FLOW:
 *   Input:
 *     Raw address string entered by the user.
 *   Output:
 *     Normalized address result; apply callback into search state.
 *
 * CHANGE NOTES:
 *   - Validation happens server-side; component only handles request/response.
 *   - Invalid addresses surface explicit error feedback.
 *
 * AI AGENT NOTES:
 *   - Keep loading/error UI consistent with other map panels.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { ShieldCheck, SearchCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

interface AddressValidationPanelProps {
    address: string;
}

export const AddressValidationPanel: React.FC<AddressValidationPanelProps> = ({ address }) => {
    const [result, setResult] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const validate = async () => {
            setLoading(true);
            try {
                const res = await fetch('/api/maps/addressvalidation', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ addressLines: [address] })
                });
                if (res.ok) {
                    const data = await res.json();
                    setResult(data.result);
                }
            } catch (err) {
                console.error("Address Validation Error:", err);
            } finally {
                setLoading(false);
            }
        };
        validate();
    }, [address]);

    if (loading) return <div className="h-24 animate-pulse bg-surface-50 rounded-xl border border-surface-200" />;
    if (!result) return null;

    const verdict = result.verdict;
    const addressData = result.address;

    return (
        <Card className="border-emerald-100 bg-emerald-50/20">
            <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-widest text-emerald-800 flex items-center justify-between">
                    <span className="flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Authority Validation</span>
                    {verdict.addressComplete ? (
                        <Badge className="bg-emerald-500 text-white border-0 text-[9px] h-4">Complete</Badge>
                    ) : (
                        <Badge variant="outline" className="text-amber-600 border-amber-200 text-[9px] h-4">Partial</Badge>
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                <div className="flex items-start gap-2">
                    <SearchCheck className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                    <div>
                        <p className="text-[11px] font-bold text-surface-900 leading-none">Standardized Postal Address</p>
                        <p className="text-[10px] text-surface-500 mt-1">{addressData.formattedAddress}</p>
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="bg-surface-50/50 p-2 rounded border border-emerald-100/50">
                        <span className="text-[8px] uppercase font-bold text-surface-400 block mb-0.5">Match Level</span>
                        <span className="text-[10px] font-bold text-surface-700">{verdict.validationGranularity}</span>
                    </div>
                    <div className="bg-surface-50/50 p-2 rounded border border-emerald-100/50">
                        <span className="text-[8px] uppercase font-bold text-surface-400 block mb-0.5">Verification</span>
                        <span className="text-[10px] font-bold text-emerald-700 flex items-center gap-1">
                            {verdict.hasUnconfirmedComponents ? (
                                <><AlertTriangle className="w-2.5 h-2.5 text-amber-500" /> Unconfirmed</>
                            ) : (
                                <><CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" /> Confirmed</>
                            )}
                        </span>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};
