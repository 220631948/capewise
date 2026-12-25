/**
 * ============================================================
 * FILE: src/components/valuation/useObjectorParticularsForm.ts
 * PURPOSE:
 *   Shared React hook managing MPRA Section 49 objector particulars
 *   form state, signed-in profile autofill, active parcel postal-address
 *   synchronization, touched-field tracking, and memoized validation
 *   for both ValuationAppealStudioDrawer and ValuationAppealsPage.
 *
 * RESPONSIBILITIES:
 *   - Own the six ObjectorDetails fields (fullName, idOrRegistrationNumber,
 *     role, contactPhone, emailAddress, postalAddress)
 *   - Prefill fullName and emailAddress from auth profile on mount and
 *     asynchronous resolution without overwriting manual user edits
 *   - Sync postalAddress from the active parcel address until the user
 *     manually edits postalAddress
 *   - Track touchedFields, submit-attempt state, and editedFieldsRef
 *   - Memoize validateObjectorDetails() and expose markFieldTouched,
 *     getFieldError, isValid, sanitized, and attemptSubmit
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation appeal form controller consumed by
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx and
 *   src/pages/app/ValuationAppealsPage.tsx alongside
 *   src/components/valuation/ObjectorParticularsFieldset.tsx.
 *
 * KEY ELEMENTS:
 *   - UseObjectorParticularsFormOptions interface
 *   - ObjectorParticularsFormController interface
 *   - useObjectorParticularsForm() hook
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo, useRef, useCallback)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/objectorValidation (validateObjectorDetails, ObjectorFieldName, ...)
 *   - @/types/valuationAppeal (ObjectorDetails)
 *
 * DATA FLOW:
 *   Input:
 *     Active parcel address and signed-in auth user (from AuthContext or override)
 *   Output:
 *     Controlled form values, field mutators, error selectors, and
 *     validated/sanitized ObjectorDetails payload for MPRA packet submission
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from ValuationAppealStudioDrawer.tsx and
 *     ValuationAppealsPage.tsx to eliminate duplicated objector state,
 *     auth autofill, postal-address sync, and validation logic.
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  validateObjectorDetails,
  type ObjectorFieldName,
  type ObjectorValidationErrors,
  type ObjectorValidationResult,
} from '@/lib/objectorValidation';
import type { ObjectorDetails } from '@/types/valuationAppeal';

export interface ObjectorAuthProfile {
  displayName?: string | null;
  email?: string | null;
}

export interface UseObjectorParticularsFormOptions {
  /** Active parcel street/postal address synced until the user edits postalAddress. */
  parcelAddress?: string | null;
  /**
   * Optional auth profile override (primarily for isolated unit tests).
   * When omitted, reads `user` from AuthContext via `useOptionalAuth()`.
   */
  authUser?: ObjectorAuthProfile | null;
}

export type EditableObjectorField =
  | 'fullName'
  | 'idOrRegistrationNumber'
  | 'role'
  | 'contactPhone'
  | 'emailAddress'
  | 'postalAddress';

export interface ObjectorParticularsFormController {
  values: ObjectorDetails;
  setField: <K extends EditableObjectorField>(field: K, value: ObjectorDetails[K]) => void;
  touchedFields: Partial<Record<ObjectorFieldName, boolean>>;
  hasAttemptedSubmit: boolean;
  markFieldTouched: (field: ObjectorFieldName) => void;
  getFieldError: (field: ObjectorFieldName) => string | undefined;
  attemptSubmit: () => boolean;
  validation: ObjectorValidationResult;
  isValid: boolean;
  errors: ObjectorValidationErrors;
  sanitized: ObjectorDetails;
}

export function useObjectorParticularsForm(
  options: UseObjectorParticularsFormOptions = {}
): ObjectorParticularsFormController {
  const auth = useOptionalAuth();
  const activeUser: ObjectorAuthProfile | null =
    options.authUser !== undefined ? options.authUser : (auth?.user ?? null);
  const parcelAddress = options.parcelAddress ?? '';

  const [fullName, setFullName] = useState(() => activeUser?.displayName?.trim() || '');
  const [idOrRegistrationNumber, setIdOrRegistrationNumber] = useState('');
  const [role, setRole] = useState<ObjectorDetails['role']>('OWNER');
  const [contactPhone, setContactPhone] = useState('');
  const [emailAddress, setEmailAddress] = useState(() => activeUser?.email?.trim() || '');
  const [postalAddress, setPostalAddress] = useState(() => parcelAddress || '');
  const [touchedFields, setTouchedFields] = useState<Partial<Record<ObjectorFieldName, boolean>>>(
    {}
  );
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const editedFieldsRef = useRef({
    fullName: false,
    emailAddress: false,
    postalAddress: false,
  });

  // Populate name and email from auth if resolved asynchronously without overwriting user edits
  useEffect(() => {
    const displayName = activeUser?.displayName?.trim();
    if (displayName && !editedFieldsRef.current.fullName) {
      setFullName((prev) => (prev.trim() ? prev : displayName));
    }
    const email = activeUser?.email?.trim();
    if (email && !editedFieldsRef.current.emailAddress) {
      setEmailAddress((prev) => (prev.trim() ? prev : email));
    }
  }, [activeUser?.displayName, activeUser?.email]);

  // Sync postal address from active parcel until manually customized by the user
  useEffect(() => {
    if (!editedFieldsRef.current.postalAddress) {
      setPostalAddress(parcelAddress || '');
    }
  }, [parcelAddress]);

  const setField = useCallback(
    <K extends EditableObjectorField>(field: K, value: ObjectorDetails[K]) => {
      switch (field) {
        case 'fullName':
          editedFieldsRef.current.fullName = true;
          setFullName(value as string);
          break;
        case 'idOrRegistrationNumber':
          setIdOrRegistrationNumber(value as string);
          break;
        case 'role':
          setRole(value as ObjectorDetails['role']);
          break;
        case 'contactPhone':
          setContactPhone(value as string);
          break;
        case 'emailAddress':
          editedFieldsRef.current.emailAddress = true;
          setEmailAddress(value as string);
          break;
        case 'postalAddress':
          editedFieldsRef.current.postalAddress = true;
          setPostalAddress(value as string);
          break;
      }
    },
    []
  );

  const values: ObjectorDetails = useMemo(
    () => ({
      fullName,
      idOrRegistrationNumber,
      role,
      contactPhone,
      emailAddress,
      postalAddress,
    }),
    [fullName, idOrRegistrationNumber, role, contactPhone, emailAddress, postalAddress]
  );

  const validation = useMemo(() => validateObjectorDetails(values), [values]);

  const markFieldTouched = useCallback((field: ObjectorFieldName) => {
    setTouchedFields((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }, []);

  const getFieldError = useCallback(
    (field: ObjectorFieldName): string | undefined =>
      hasAttemptedSubmit || touchedFields[field] ? validation.errors[field] : undefined,
    [hasAttemptedSubmit, touchedFields, validation.errors]
  );

  const attemptSubmit = useCallback((): boolean => {
    setHasAttemptedSubmit(true);
    return validation.isValid;
  }, [validation.isValid]);

  return {
    values,
    setField,
    touchedFields,
    hasAttemptedSubmit,
    markFieldTouched,
    getFieldError,
    attemptSubmit,
    validation,
    isValid: validation.isValid,
    errors: validation.errors,
    sanitized: validation.sanitized,
  };
}
