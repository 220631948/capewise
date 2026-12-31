/**
 * ============================================================
 * FILE: src/components/commercial/PublicParcelLookupCard.tsx
 * PURPOSE:
 *   Unified guest parcel lookup card shared across /second-dwelling,
 *   /str-screener, and /rates. Composes CoctAddressAutocompleteInput with
 *   configurable manual Erf + suburb lookup and optional SG26 zoning
 *   feasibility lookup, syncing resolved or cleared parcels with
 *   PublicParcelContext.
 *
 * RESPONSIBILITIES:
 *   - Render CoctAddressAutocompleteInput for live Cape Town street-address search
 *   - Support manual Erf + suburb lookup via GET /api/commercial/lookup/erf
 *   - Support optional SG26 lookup via GET /api/permitwise/parcels/:sg26/zoning-feasibility
 *   - Handle 409 suburb disambiguation buttons, 404/503 graceful notices, and
 *     missing-zoning warnings without fabricating a default SR1 zoning code
 *   - Provide a Clear parcel action that resets local state and PublicParcelContext
 *   - Use semantic design tokens from src/index.css only (no surface-950) and
 *     maintain 44px minimum touch targets
 *
 * ARCHITECTURE ROLE:
 *   Shared guest parcel acquisition component mounted by
 *   SecondDwellingScreenerPanel, StrScreenerPage, and RatesCalculatorPanel.
 *
 * KEY ELEMENTS:
 *   - PublicParcelLookupCard (exported React.FC)
 *   - ResolvedPublicParcel (exported interface)
 *   - PublicParcelGuestPreview (exported interface)
 *   - PublicParcelLookupCardProps (exported interface)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *   - lucide-react
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/contexts/PublicParcelContext (useOptionalPublicParcel)
 *   - @/services/permitwise/sg26 (isValidSg26)
 *   - @/services/permitwise/dms2015RulesMatrix (DmsUseEntry)
 *
 * DATA FLOW:
 *   Input: initial parcel hints, optional headerAction and renderResolvedExtras slots
 *   Output: ResolvedPublicParcel via onParcelResolved, missing-zoning callbacks,
 *           clear-parcel callbacks, and PublicParcelContext updates
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to unify guest parcel lookup across /second-dwelling,
 *     /str-screener, and /rates.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default SR1 zoning code when lookup responses omit zoning.
 *   - Keep surface-950 and raw surface-* classes out of this shared component;
 *     use semantic tokens from src/index.css only.
 *   - Do not use React.FormEvent (use React.SyntheticEvent).
 * ============================================================
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  CoctAddressAutocompleteInput,
  type CoctAddressSuggestion,
} from '@/components/commercial/CoctAddressAutocompleteInput';
import { useOptionalPublicParcel } from '@/contexts/PublicParcelContext';
import { isValidSg26 } from '@/services/permitwise/sg26';
import type { DmsUseEntry } from '@/services/permitwise/dms2015RulesMatrix';

export interface PublicParcelGuestPreview {
  sg26: string;
  zoningCode: string;
  zoningName: string;
  erfNumber?: number;
  allotmentArea?: string;
  erfAreaSqm?: number;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  requiresAuthForFullMatrix: boolean;
  signUpCtaMessage?: string;
  statutoryNotice?: string;
}

export interface ResolvedPublicParcel {
  sg26Code: string | null;
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
  guestPreview?: PublicParcelGuestPreview | null;
}

export interface MissingZoningNotice {
  sg26: string | null;
  erfNumber: string | null;
  suburb: string | null;
  message: string;
}

export interface PublicParcelLookupCardProps {
  idPrefix: string;
  heading: string;
  description: string;
  variant?: 'default' | 'editorial';
  enableErfLookup?: boolean;
  enableSg26Lookup?: boolean;
  erfSubmitLabel?: string;
  sg26SubmitLabel?: string;
  initialErf?: string;
  initialSuburb?: string;
  initialSg26?: string;
  hasActiveParcel?: boolean;
  headerAction?: React.ReactNode;
  renderResolvedExtras?: (parcel: ResolvedPublicParcel) => React.ReactNode;
  onParcelResolved?: (parcel: ResolvedPublicParcel) => void;
  onMissingZoning?: (notice: MissingZoningNotice) => void;
  onParcelCleared?: () => void;
}

type LastLookupAction =
  | { kind: 'erf'; erf: string; suburb: string }
  | { kind: 'sg26'; sg26: string }
  | null;

export const PublicParcelLookupCard: React.FC<PublicParcelLookupCardProps> = ({
  idPrefix,
  heading,
  description,
  variant = 'editorial',
  enableErfLookup = true,
  enableSg26Lookup = false,
  erfSubmitLabel = 'Look up Erf',
  sg26SubmitLabel = 'Look up parcel',
  initialErf = '',
  initialSuburb = '',
  initialSg26 = '',
  hasActiveParcel = false,
  headerAction,
  renderResolvedExtras,
  onParcelResolved,
  onMissingZoning,
  onParcelCleared,
}) => {
  const publicParcel = useOptionalPublicParcel();

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [sg26Input, setSg26Input] = useState<string>(initialSg26);

  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [isLookingUpSg26, setIsLookingUpSg26] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupMissingZoning, setLookupMissingZoning] = useState<boolean>(false);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [resolvedParcel, setResolvedParcel] = useState<ResolvedPublicParcel | null>(null);
  const [lastLookupAction, setLastLookupAction] = useState<LastLookupAction>(null);
  const [autocompleteKey, setAutocompleteKey] = useState<number>(0);

  const requestCounterRef = useRef<number>(0);

  // Sync controlled initial hints if they change externally (e.g., route query change)
  useEffect(() => {
    setErfInput(initialErf);
  }, [initialErf]);

  useEffect(() => {
    setSuburbInput(initialSuburb);
  }, [initialSuburb]);

  useEffect(() => {
    setSg26Input(initialSg26);
  }, [initialSg26]);

  const commitResolvedParcel = useCallback(
    (parcel: ResolvedPublicParcel) => {
      setResolvedParcel(parcel);
      setLookupError(null);
      setLookupMissingZoning(false);
      setAmbiguousSuburbs([]);
      if (parcel.erfNumber) setErfInput(parcel.erfNumber);
      if (parcel.suburb) setSuburbInput(parcel.suburb);
      if (parcel.sg26Code) setSg26Input(parcel.sg26Code);

      publicParcel?.setParcel({
        erf: parcel.erfNumber || null,
        suburb: parcel.suburb || null,
        sg26: parcel.sg26Code || null,
        zoning: parcel.zoning || null,
        extentM2: parcel.extentM2,
      });

      onParcelResolved?.(parcel);
    },
    [publicParcel, onParcelResolved]
  );

  const handleSg26Lookup = useCallback(
    async (rawSg26?: string, fallbackSuggestion?: CoctAddressSuggestion) => {
      const candidate = (rawSg26 ?? sg26Input).trim().toUpperCase();
      setLookupError(null);
      setLookupMissingZoning(false);
      setAmbiguousSuburbs([]);

      if (!candidate) {
        setLookupError(
          'Enter a 21- or 26-character SG26 parcel code to hydrate zoning and extent.'
        );
        return;
      }

      if (!isValidSg26(candidate)) {
        setLookupError(
          'Invalid SG26 format. Cape Town SG26 codes are 21 or 26 alphanumeric characters (for example C01600070000102900000).'
        );
        return;
      }

      if (typeof fetch !== 'function') {
        setLookupError(
          'Live parcel lookup is unavailable in this environment. You can still enter parcel inputs manually below.'
        );
        return;
      }

      const requestId = ++requestCounterRef.current;
      setLastLookupAction({ kind: 'sg26', sg26: candidate });
      setIsLookingUpSg26(true);

      try {
        const url = `/api/permitwise/parcels/${encodeURIComponent(candidate)}/zoning-feasibility`;
        const response = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });

        if (requestCounterRef.current !== requestId) return;

        const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

        if (response.status === 400 && payload.code === 'MISSING_PARCEL_FACTS') {
          if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
            commitResolvedParcel({
              sg26Code: candidate,
              erfNumber: fallbackSuggestion.erfNumber.trim(),
              suburb: fallbackSuggestion.suburb.trim(),
              zoning: fallbackSuggestion.zoning.trim(),
              extentM2:
                typeof fallbackSuggestion.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2)
                  ? fallbackSuggestion.extentM2
                  : null,
              address: fallbackSuggestion.address.trim(),
              guestPreview: null,
            });
            return;
          }
          const message =
            typeof payload.error === 'string'
              ? payload.error
              : 'No verified DMS zoning code is indexed for this SG26 parcel. CapeWise does not fabricate a default zoning code.';
          setResolvedParcel(null);
          setLookupMissingZoning(true);
          setLookupError(message);
          publicParcel?.setParcel({
            sg26: candidate,
            erf: fallbackSuggestion?.erfNumber || null,
            suburb: fallbackSuggestion?.suburb || null,
            zoning: null,
          });
          onMissingZoning?.({
            sg26: candidate,
            erfNumber: fallbackSuggestion?.erfNumber || null,
            suburb: fallbackSuggestion?.suburb || null,
            message,
          });
          return;
        }

        if (!response.ok || payload.success === false) {
          // If an address suggestion already carried a verified zoning code, hydrate from it
          if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
            commitResolvedParcel({
              sg26Code: candidate,
              erfNumber: fallbackSuggestion.erfNumber.trim(),
              suburb: fallbackSuggestion.suburb.trim(),
              zoning: fallbackSuggestion.zoning.trim(),
              extentM2:
                typeof fallbackSuggestion.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2)
                  ? fallbackSuggestion.extentM2
                  : null,
              address: fallbackSuggestion.address.trim(),
              guestPreview: null,
            });
            return;
          }
          setResolvedParcel(null);
          setLookupError(
            typeof payload.error === 'string'
              ? payload.error
              : 'Parcel lookup could not be completed right now. You can still enter parcel details manually below.'
          );
          return;
        }

        const baseZone = payload.baseZone as { code?: string; name?: string } | undefined;
        const resolvedZoneCode =
          typeof baseZone?.code === 'string' && baseZone.code.trim()
            ? baseZone.code.trim().toUpperCase()
            : '';

        if (!resolvedZoneCode) {
          const message =
            'Parcel record did not include a verified zoning code. CapeWise will not assume SR1.';
          setResolvedParcel(null);
          setLookupMissingZoning(true);
          setLookupError(message);
          publicParcel?.setParcel({
            sg26: candidate,
            erf: fallbackSuggestion?.erfNumber || null,
            suburb: fallbackSuggestion?.suburb || null,
            zoning: null,
          });
          onMissingZoning?.({
            sg26: candidate,
            erfNumber: fallbackSuggestion?.erfNumber || null,
            suburb: fallbackSuggestion?.suburb || null,
            message,
          });
          return;
        }

        const resolvedArea =
          typeof payload.erfAreaSqm === 'number' &&
          Number.isFinite(payload.erfAreaSqm) &&
          payload.erfAreaSqm > 0
            ? Math.round(payload.erfAreaSqm)
            : typeof fallbackSuggestion?.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2) &&
                fallbackSuggestion.extentM2 > 0
              ? Math.round(fallbackSuggestion.extentM2)
              : null;

        const resolvedErf =
          payload.erfNumber !== undefined && payload.erfNumber !== null
            ? String(payload.erfNumber).trim()
            : (fallbackSuggestion?.erfNumber ?? '').trim();

        const resolvedSuburb =
          typeof payload.allotmentArea === 'string' && payload.allotmentArea.trim()
            ? payload.allotmentArea.trim()
            : (fallbackSuggestion?.suburb ?? '').trim();

        const guestPreview: PublicParcelGuestPreview = {
          sg26: candidate,
          zoningCode: resolvedZoneCode,
          zoningName: typeof baseZone?.name === 'string' ? baseZone.name : resolvedZoneCode,
          erfNumber: typeof payload.erfNumber === 'number' ? payload.erfNumber : undefined,
          allotmentArea: resolvedSuburb || undefined,
          erfAreaSqm: resolvedArea ?? undefined,
          primaryUses: Array.isArray(payload.primaryUses)
            ? (payload.primaryUses as DmsUseEntry[])
            : [],
          additionalUses: Array.isArray(payload.additionalUses)
            ? (payload.additionalUses as DmsUseEntry[])
            : [],
          requiresAuthForFullMatrix: payload.requiresAuthForFullMatrix !== false,
          signUpCtaMessage:
            typeof payload.signUpCtaMessage === 'string' ? payload.signUpCtaMessage : undefined,
          statutoryNotice:
            typeof payload.statutoryNotice === 'string' ? payload.statutoryNotice : undefined,
        };

        commitResolvedParcel({
          sg26Code: candidate,
          erfNumber: resolvedErf,
          suburb: resolvedSuburb,
          zoning: resolvedZoneCode,
          extentM2: resolvedArea,
          address: fallbackSuggestion?.address?.trim() ?? '',
          guestPreview,
        });
      } catch {
        if (requestCounterRef.current !== requestId) return;
        if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
          commitResolvedParcel({
            sg26Code: candidate,
            erfNumber: fallbackSuggestion.erfNumber.trim(),
            suburb: fallbackSuggestion.suburb.trim(),
            zoning: fallbackSuggestion.zoning.trim(),
            extentM2:
              typeof fallbackSuggestion.extentM2 === 'number' &&
              Number.isFinite(fallbackSuggestion.extentM2)
                ? fallbackSuggestion.extentM2
                : null,
            address: fallbackSuggestion.address.trim(),
            guestPreview: null,
          });
          return;
        }
        setResolvedParcel(null);
        setLookupError(
          'Unable to reach the parcel zoning service. Check your connection or enter parcel details manually below.'
        );
      } finally {
        if (requestCounterRef.current === requestId) {
          setIsLookingUpSg26(false);
        }
      }
    },
    [sg26Input, publicParcel, onMissingZoning, commitResolvedParcel]
  );

  const handleErfLookup = useCallback(
    async (
      overrideErf?: string,
      overrideSuburb?: string,
      fallbackSuggestion?: CoctAddressSuggestion
    ) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      setLookupError(null);
      setLookupMissingZoning(false);
      setAmbiguousSuburbs([]);

      if (!erfQuery) {
        setLookupError('Enter an Erf number to look up City of Cape Town parcel details.');
        return;
      }

      if (typeof fetch !== 'function') {
        setLookupError(
          'Live parcel lookup is unavailable in this environment. You can still enter parcel details manually below.'
        );
        return;
      }

      const requestId = ++requestCounterRef.current;
      setLastLookupAction({ kind: 'erf', erf: erfQuery, suburb: suburbQuery });
      setIsLookingUpErf(true);

      try {
        const params = new URLSearchParams({ erfNumber: erfQuery });
        if (suburbQuery) {
          params.set('suburb', suburbQuery);
        }
        const url = `/api/commercial/lookup/erf?${params.toString()}`;
        const response = await fetch(url);
        if (requestCounterRef.current !== requestId) return;

        const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

        if (response.status === 409) {
          const suburbs = Array.isArray(payload.suburbs)
            ? payload.suburbs.filter(
                (item): item is string => typeof item === 'string' && item.trim().length > 0
              )
            : [];
          if (suburbs.length > 0) {
            setAmbiguousSuburbs(suburbs);
          } else {
            setLookupError(
              'Multiple suburbs match this Erf number. Specify a suburb and try again, or enter parcel details manually below.'
            );
          }
          return;
        }

        if (response.status === 404) {
          if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
            commitResolvedParcel({
              sg26Code: fallbackSuggestion.sg26Code?.trim().toUpperCase() || null,
              erfNumber: fallbackSuggestion.erfNumber.trim() || erfQuery,
              suburb: fallbackSuggestion.suburb.trim() || suburbQuery,
              zoning: fallbackSuggestion.zoning.trim(),
              extentM2:
                typeof fallbackSuggestion.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2)
                  ? fallbackSuggestion.extentM2
                  : null,
              address: fallbackSuggestion.address.trim(),
              guestPreview: null,
            });
            return;
          }
          setResolvedParcel(null);
          setLookupError(
            suburbQuery
              ? `No City of Cape Town parcel found for Erf ${erfQuery} in ${suburbQuery}. Check the details or enter your parcel values manually below.`
              : `No City of Cape Town parcel found for Erf ${erfQuery}. Check the Erf number or enter your parcel values manually below.`
          );
          return;
        }

        if (response.status === 503 || !response.ok) {
          if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
            commitResolvedParcel({
              sg26Code: fallbackSuggestion.sg26Code?.trim().toUpperCase() || null,
              erfNumber: fallbackSuggestion.erfNumber.trim() || erfQuery,
              suburb: fallbackSuggestion.suburb.trim() || suburbQuery,
              zoning: fallbackSuggestion.zoning.trim(),
              extentM2:
                typeof fallbackSuggestion.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2)
                  ? fallbackSuggestion.extentM2
                  : null,
              address: fallbackSuggestion.address.trim(),
              guestPreview: null,
            });
            return;
          }
          setResolvedParcel(null);
          setLookupError(
            'City of Cape Town cadastre lookup is temporarily unavailable. You can still enter your parcel values manually below.'
          );
          return;
        }

        const nextErf =
          typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
            ? payload.erfNumber.trim()
            : erfQuery;
        const nextSuburb =
          typeof payload.suburb === 'string' && payload.suburb.trim()
            ? payload.suburb.trim()
            : suburbQuery;
        const nextSg26 =
          typeof payload.sg26Code === 'string' && payload.sg26Code.trim()
            ? payload.sg26Code.trim().toUpperCase()
            : fallbackSuggestion?.sg26Code?.trim().toUpperCase() || null;
        const nextZoning =
          typeof payload.zoning === 'string' && payload.zoning.trim()
            ? payload.zoning.trim()
            : (fallbackSuggestion?.zoning ?? '').trim();
        const nextExtent =
          typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
            ? payload.extentM2
            : typeof fallbackSuggestion?.extentM2 === 'number' &&
                Number.isFinite(fallbackSuggestion.extentM2)
              ? fallbackSuggestion.extentM2
              : null;
        const nextAddress =
          typeof payload.address === 'string' && payload.address.trim()
            ? payload.address.trim()
            : fallbackSuggestion?.address?.trim() ?? '';

        if (!nextZoning) {
          const message =
            'Parcel record did not include a verified zoning code. CapeWise will not assume SR1.';
          setErfInput(nextErf);
          setSuburbInput(nextSuburb);
          if (nextSg26) setSg26Input(nextSg26);
          setResolvedParcel(null);
          setLookupMissingZoning(true);
          setLookupError(message);
          publicParcel?.setParcel({
            erf: nextErf || null,
            suburb: nextSuburb || null,
            sg26: nextSg26,
            zoning: null,
            extentM2: nextExtent,
          });
          onMissingZoning?.({
            sg26: nextSg26,
            erfNumber: nextErf || null,
            suburb: nextSuburb || null,
            message,
          });
          return;
        }

        if (enableSg26Lookup && nextSg26 && isValidSg26(nextSg26)) {
          setIsLookingUpErf(false);
          setErfInput(nextErf);
          setSuburbInput(nextSuburb);
          setSg26Input(nextSg26);
          await handleSg26Lookup(nextSg26, {
            sg26Code: nextSg26,
            erfNumber: nextErf,
            suburb: nextSuburb,
            zoning: nextZoning,
            extentM2: nextExtent ?? undefined,
            address: nextAddress,
          });
          return;
        }

        commitResolvedParcel({
          sg26Code: nextSg26,
          erfNumber: nextErf,
          suburb: nextSuburb,
          zoning: nextZoning,
          extentM2: nextExtent,
          address: nextAddress,
          guestPreview: null,
        });
      } catch {
        if (requestCounterRef.current !== requestId) return;
        if (fallbackSuggestion && fallbackSuggestion.zoning && fallbackSuggestion.zoning.trim()) {
          commitResolvedParcel({
            sg26Code: fallbackSuggestion.sg26Code?.trim().toUpperCase() || null,
            erfNumber: fallbackSuggestion.erfNumber.trim() || erfQuery,
            suburb: fallbackSuggestion.suburb.trim() || suburbQuery,
            zoning: fallbackSuggestion.zoning.trim(),
            extentM2:
              typeof fallbackSuggestion.extentM2 === 'number' &&
              Number.isFinite(fallbackSuggestion.extentM2)
                ? fallbackSuggestion.extentM2
                : null,
            address: fallbackSuggestion.address.trim(),
            guestPreview: null,
          });
          return;
        }
        setResolvedParcel(null);
        setLookupError(
          'Unable to reach City of Cape Town cadastre lookup. You can still enter your parcel values manually below.'
        );
      } finally {
        if (requestCounterRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [
      erfInput,
      suburbInput,
      enableSg26Lookup,
      handleSg26Lookup,
      publicParcel,
      onMissingZoning,
      commitResolvedParcel,
    ]
  );

  const handleSelectAddressMatch = useCallback(
    (match: CoctAddressSuggestion) => {
      const nextErf = (match.erfNumber ?? '').trim();
      const nextSuburb = (match.suburb ?? '').trim();
      const nextSg26 = (match.sg26Code ?? '').trim().toUpperCase();
      const nextZoning = (match.zoning ?? '').trim();

      setErfInput(nextErf);
      setSuburbInput(nextSuburb);
      if (nextSg26) {
        setSg26Input(nextSg26);
      }

      if (enableSg26Lookup && nextSg26 && isValidSg26(nextSg26)) {
        void handleSg26Lookup(nextSg26, match);
        return;
      }

      if (enableErfLookup && nextErf) {
        void handleErfLookup(nextErf, nextSuburb, match);
        return;
      }

      if (nextZoning) {
        commitResolvedParcel({
          sg26Code: nextSg26 || null,
          erfNumber: nextErf,
          suburb: nextSuburb,
          zoning: nextZoning,
          extentM2:
            typeof match.extentM2 === 'number' && Number.isFinite(match.extentM2)
              ? match.extentM2
              : null,
          address: (match.address ?? '').trim(),
          guestPreview: null,
        });
        return;
      }

      const message =
        'Address match did not include a verified zoning code. CapeWise will not assume SR1.';
      setResolvedParcel(null);
      setLookupMissingZoning(true);
      setLookupError(message);
      publicParcel?.setParcel({
        erf: nextErf || null,
        suburb: nextSuburb || null,
        sg26: nextSg26 || null,
        zoning: null,
        extentM2:
          typeof match.extentM2 === 'number' && Number.isFinite(match.extentM2)
            ? match.extentM2
            : null,
      });
      onMissingZoning?.({
        sg26: nextSg26 || null,
        erfNumber: nextErf || null,
        suburb: nextSuburb || null,
        message,
      });
    },
    [
      enableSg26Lookup,
      enableErfLookup,
      handleSg26Lookup,
      handleErfLookup,
      commitResolvedParcel,
      publicParcel,
      onMissingZoning,
    ]
  );

  const handleSelectAmbiguousSuburb = (selectedSuburb: string) => {
    setSuburbInput(selectedSuburb);
    void handleErfLookup(erfInput, selectedSuburb);
  };

  const handleRetryLastLookup = () => {
    if (!lastLookupAction) return;
    if (lastLookupAction.kind === 'sg26') {
      void handleSg26Lookup(lastLookupAction.sg26);
    } else {
      void handleErfLookup(lastLookupAction.erf, lastLookupAction.suburb);
    }
  };

  const handleClearParcel = () => {
    requestCounterRef.current += 1;
    setErfInput('');
    setSuburbInput('');
    setSg26Input('');
    setResolvedParcel(null);
    setLookupError(null);
    setLookupMissingZoning(false);
    setAmbiguousSuburbs([]);
    setIsLookingUpErf(false);
    setIsLookingUpSg26(false);
    setLastLookupAction(null);
    setAutocompleteKey((prev) => prev + 1);
    publicParcel?.clearParcel();
    onParcelCleared?.();
  };

  const showClearButton = Boolean(
    resolvedParcel ||
      hasActiveParcel ||
      publicParcel?.hasActiveParcel ||
      erfInput.trim() ||
      suburbInput.trim() ||
      sg26Input.trim()
  );

  const headingId = `${idPrefix}-parcel-lookup-heading`;
  const inputClasses =
    'w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3.5 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2
            id={headingId}
            className="text-base font-bold text-fg-primary flex items-center gap-2"
          >
            <MapPin className="w-4 h-4 text-primary-400 shrink-0" aria-hidden="true" />
            {heading}
          </h2>
          <p className="text-xs text-fg-secondary leading-relaxed">{description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showClearButton && (
            <button
              type="button"
              onClick={handleClearParcel}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 py-2 text-xs font-semibold text-fg-secondary hover:border-primary-500 hover:text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Clear parcel
            </button>
          )}
          {headerAction}
        </div>
      </div>

      <CoctAddressAutocompleteInput
        key={autocompleteKey}
        id={`${idPrefix}-street-address-input`}
        label="Search by Cape Town street address"
        variant={variant}
        suburbHint={suburbInput}
        onSelectMatch={handleSelectAddressMatch}
      />

      {enableErfLookup && (
        <form
          onSubmit={(e: React.SyntheticEvent) => {
            e.preventDefault();
            void handleErfLookup();
          }}
          className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end"
        >
          <div className="space-y-1.5">
            <label
              htmlFor={`${idPrefix}-erf-input`}
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Erf Number
            </label>
            <input
              id={`${idPrefix}-erf-input`}
              type="text"
              value={erfInput}
              onChange={(e) => setErfInput(e.target.value)}
              placeholder="e.g. 1234"
              className={`${inputClasses} font-mono`}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${idPrefix}-suburb-input`}
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Suburb (Optional)
            </label>
            <input
              id={`${idPrefix}-suburb-input`}
              type="text"
              value={suburbInput}
              onChange={(e) => setSuburbInput(e.target.value)}
              placeholder="e.g. Sea Point, Camps Bay"
              className={inputClasses}
            />
          </div>

          <button
            type="submit"
            disabled={isLookingUpErf}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover disabled:opacity-60 px-4 py-2 text-xs font-semibold text-fg-on-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {isLookingUpErf ? (
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{isLookingUpErf ? 'Looking up...' : erfSubmitLabel}</span>
          </button>
        </form>
      )}

      {enableSg26Lookup && (
        <form
          onSubmit={(e: React.SyntheticEvent) => {
            e.preventDefault();
            void handleSg26Lookup();
          }}
          className="flex flex-col sm:flex-row gap-3 items-end pt-1 border-t border-border-subtle"
        >
          <div className="flex-1 w-full space-y-1.5">
            <label
              htmlFor={`${idPrefix}-sg26-input`}
              className="block text-xs font-semibold uppercase tracking-wider text-fg-secondary"
            >
              Or enter 21- / 26-character SG26 Parcel Code
            </label>
            <input
              id={`${idPrefix}-sg26-input`}
              type="text"
              value={sg26Input}
              onChange={(e) => setSg26Input(e.target.value)}
              placeholder="e.g. C01600070000102900000"
              autoComplete="off"
              className={`${inputClasses} font-mono`}
            />
          </div>
          <button
            type="submit"
            disabled={isLookingUpSg26}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-border-control bg-muted hover:border-primary-500 hover:text-primary-400 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {isLookingUpSg26 ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Looking up...</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{sg26SubmitLabel}</span>
              </>
            )}
          </button>
        </form>
      )}

      {ambiguousSuburbs.length > 0 && (
        <div
          role="region"
          aria-label="Suburb disambiguation"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3.5 space-y-2.5"
        >
          <p className="text-xs font-semibold text-state-warning flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            Multiple suburbs match Erf {erfInput.trim()}. Select your suburb to continue:
          </p>
          <div className="flex flex-wrap gap-2">
            {ambiguousSuburbs.map((suburbOption) => (
              <button
                key={suburbOption}
                type="button"
                onClick={() => handleSelectAmbiguousSuburb(suburbOption)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {suburbOption}
              </button>
            ))}
          </div>
        </div>
      )}

      {lookupError && (
        <div
          role="alert"
          className={`rounded-lg border p-3.5 text-xs flex items-start justify-between gap-3 ${
            lookupMissingZoning
              ? 'border-state-warning/40 bg-state-warning/10 text-fg-primary'
              : 'border-state-error/40 bg-state-error/10 text-state-error'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {lookupMissingZoning ? (
              <AlertTriangle
                className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <p className="font-semibold">
                {lookupMissingZoning ? 'Parcel zoning code not available' : 'Parcel lookup notice'}
              </p>
              <p className={lookupMissingZoning ? 'text-fg-secondary leading-relaxed' : 'leading-relaxed'}>
                {lookupError}
              </p>
            </div>
          </div>
          {!lookupMissingZoning && lastLookupAction && (
            <button
              type="button"
              onClick={handleRetryLastLookup}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted px-3 py-1.5 text-xs font-semibold text-fg-primary hover:border-primary-500 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}

      {resolvedParcel && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-primary-500/30 bg-muted/70 p-4 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <p className="font-semibold text-fg-primary flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
                <span>
                  Resolved Erf {resolvedParcel.erfNumber || 'Parcel'}
                  {resolvedParcel.suburb ? ` · ${resolvedParcel.suburb}` : ''}
                </span>
              </p>
              {resolvedParcel.address && (
                <p className="text-fg-secondary">{resolvedParcel.address}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              {resolvedParcel.zoning && (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-primary">
                  <Building2 className="w-3 h-3 text-primary-400" aria-hidden="true" />
                  {resolvedParcel.zoning}
                </span>
              )}
              {resolvedParcel.extentM2 !== null && (
                <span className="inline-flex items-center rounded-md border border-border-default bg-elevated px-2 py-0.5 text-fg-primary">
                  {Math.round(resolvedParcel.extentM2).toLocaleString('en-ZA')} m²
                </span>
              )}
              {resolvedParcel.sg26Code && (
                <span className="text-fg-secondary">{resolvedParcel.sg26Code}</span>
              )}
            </div>
          </div>

          {renderResolvedExtras?.(resolvedParcel)}
        </div>
      )}
    </section>
  );
};
