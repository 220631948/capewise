/**
 * ============================================================
 * FILE: src/components/valuation/ObjectorParticularsFieldset.tsx
 * PURPOSE:
 *   Shared accessible `<fieldset>` component rendering all six MPRA
 *   Section 49 objector particulars controls with standardized labels,
 *   legal capacity options, explicit dark-mode surface styling, and
 *   WCAG 2.2 AA validation error bindings.
 *
 * RESPONSIBILITIES:
 *   - Own the six `useId()` bindings connecting labels, controls, and
 *     inline `role="alert"` error messages via `aria-describedby`
 *   - Render standardized legend, `SA ID / Registration #` label,
 *     `Authorized Representative` option, and explicit `dark:*` classes
 *   - Support `compact` (drawer) and `standard` (page) density layouts
 *     without duplicating markup or drifting accessibility semantics
 *   - Trigger `markFieldTouched` on blur and bind `aria-invalid`
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation appeal form view consumed by
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx (`compact`)
 *   and src/pages/app/ValuationAppealsPage.tsx (`standard`).
 *
 * KEY ELEMENTS:
 *   - ObjectorFieldsetDensity type ('compact' | 'standard')
 *   - ObjectorParticularsFieldsetProps interface
 *   - ObjectorParticularsFieldset component
 *
 * DEPENDENCIES:
 *   - react (useId)
 *   - ./useObjectorParticularsForm (ObjectorParticularsFormController)
 *   - @/types/valuationAppeal (ObjectorDetails)
 *
 * DATA FLOW:
 *   Input:
 *     `form` controller from useObjectorParticularsForm() and optional `density`
 *   Output:
 *     Accessible fieldset DOM with controlled inputs and inline validation alerts
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from ValuationAppealStudioDrawer.tsx and
 *     ValuationAppealsPage.tsx; standardized legend, SA ID label,
 *     Authorized Representative role text, and dark-mode input classes.
 * ============================================================
 */

import React, { useId } from 'react';
import type { ObjectorDetails } from '@/types/valuationAppeal';
import type { ObjectorParticularsFormController } from './useObjectorParticularsForm';

export type ObjectorFieldsetDensity = 'compact' | 'standard';

export interface ObjectorParticularsFieldsetProps {
  form: Pick<
    ObjectorParticularsFormController,
    'values' | 'setField' | 'markFieldTouched' | 'getFieldError'
  >;
  /** Layout spacing preset: `'compact'` for the map drawer, `'standard'` for the appeals page. */
  density?: ObjectorFieldsetDensity;
}

const INPUT_BASE_CLASSES =
  'w-full border bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 placeholder:text-surface-400 dark:placeholder:text-surface-500 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

const INPUT_VALID_BORDER = 'border-surface-300 dark:border-surface-700';
const INPUT_ERROR_BORDER = 'border-state-error';

export const ObjectorParticularsFieldset: React.FC<ObjectorParticularsFieldsetProps> = ({
  form,
  density = 'standard',
}) => {
  const objectorNameId = useId();
  const objectorIdNumberId = useId();
  const objectorRoleId = useId();
  const objectorPhoneId = useId();
  const objectorEmailId = useId();
  const objectorAddressId = useId();

  const { values, setField, markFieldTouched, getFieldError } = form;
  const isCompact = density === 'compact';

  const fieldsetClassName = isCompact
    ? 'space-y-2.5 p-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30 text-xs'
    : 'space-y-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50/70 dark:bg-surface-800/30 p-3.5';

  const labelClassName = isCompact
    ? 'mb-0.5 block text-[10px] font-medium text-surface-600 dark:text-surface-400'
    : 'mb-1 block text-xs font-medium text-surface-700 dark:text-surface-300';

  const twoColumnGridClassName = isCompact
    ? 'grid grid-cols-2 gap-2'
    : 'grid grid-cols-1 gap-3 sm:grid-cols-2';

  const controlSpacingClassName = isCompact ? 'rounded p-2' : 'rounded-xl px-3 py-2';

  const inputClass = (hasError: boolean) =>
    `${INPUT_BASE_CLASSES} ${controlSpacingClassName} ${
      hasError ? INPUT_ERROR_BORDER : INPUT_VALID_BORDER
    }`;

  const fullNameError = getFieldError('fullName');
  const idNumberError = getFieldError('idOrRegistrationNumber');
  const contactPhoneError = getFieldError('contactPhone');
  const emailError = getFieldError('emailAddress');
  const postalAddressError = getFieldError('postalAddress');

  return (
    <fieldset className={fieldsetClassName}>
      <legend className="px-1 text-xs font-semibold text-surface-900 dark:text-surface-100">
        Objector Particulars (MPRA Section 49)
      </legend>

      <div>
        <label htmlFor={objectorNameId} className={labelClassName}>
          Full Legal Name{' '}
          <span className="text-state-error" aria-hidden="true">
            *
          </span>
        </label>
        <input
          id={objectorNameId}
          type="text"
          required
          autoComplete="name"
          value={values.fullName}
          onChange={(e) => setField('fullName', e.target.value)}
          onBlur={() => markFieldTouched('fullName')}
          placeholder="e.g. Thabo Mokoena"
          aria-invalid={Boolean(fullNameError)}
          aria-describedby={fullNameError ? `${objectorNameId}-error` : undefined}
          className={inputClass(Boolean(fullNameError))}
        />
        {fullNameError && (
          <p
            id={`${objectorNameId}-error`}
            role="alert"
            className="mt-1 text-[11px] text-state-error"
          >
            {fullNameError}
          </p>
        )}
      </div>

      <div className={twoColumnGridClassName}>
        <div>
          <label htmlFor={objectorIdNumberId} className={labelClassName}>
            SA ID / Registration #{' '}
            <span className="text-state-error" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id={objectorIdNumberId}
            type="text"
            required
            value={values.idOrRegistrationNumber}
            onChange={(e) => setField('idOrRegistrationNumber', e.target.value)}
            onBlur={() => markFieldTouched('idOrRegistrationNumber')}
            placeholder="13-digit ID or YYYY/NNNNNN/NN"
            aria-invalid={Boolean(idNumberError)}
            aria-describedby={idNumberError ? `${objectorIdNumberId}-error` : undefined}
            className={inputClass(Boolean(idNumberError))}
          />
          {idNumberError && (
            <p
              id={`${objectorIdNumberId}-error`}
              role="alert"
              className="mt-1 text-[11px] text-state-error"
            >
              {idNumberError}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={objectorRoleId} className={labelClassName}>
            Legal Capacity
          </label>
          <select
            id={objectorRoleId}
            value={values.role}
            onChange={(e) => setField('role', e.target.value as ObjectorDetails['role'])}
            className={inputClass(false)}
          >
            <option value="OWNER">Registered Owner</option>
            <option value="AUTHORIZED_REPRESENTATIVE">Authorized Representative</option>
            <option value="TENANT">Liable Tenant</option>
            <option value="ASSET_MANAGER">Asset Manager</option>
          </select>
        </div>
      </div>

      <div className={twoColumnGridClassName}>
        <div>
          <label htmlFor={objectorPhoneId} className={labelClassName}>
            Contact Phone{' '}
            <span className="text-state-error" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id={objectorPhoneId}
            type="tel"
            required
            autoComplete="tel"
            value={values.contactPhone}
            onChange={(e) => setField('contactPhone', e.target.value)}
            onBlur={() => markFieldTouched('contactPhone')}
            placeholder="e.g. +27 82 555 0192"
            aria-invalid={Boolean(contactPhoneError)}
            aria-describedby={contactPhoneError ? `${objectorPhoneId}-error` : undefined}
            className={inputClass(Boolean(contactPhoneError))}
          />
          {contactPhoneError && (
            <p
              id={`${objectorPhoneId}-error`}
              role="alert"
              className="mt-1 text-[11px] text-state-error"
            >
              {contactPhoneError}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={objectorEmailId} className={labelClassName}>
            Email Address{' '}
            <span className="text-state-error" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id={objectorEmailId}
            type="email"
            required
            autoComplete="email"
            value={values.emailAddress}
            onChange={(e) => setField('emailAddress', e.target.value)}
            onBlur={() => markFieldTouched('emailAddress')}
            placeholder="e.g. name@domain.co.za"
            aria-invalid={Boolean(emailError)}
            aria-describedby={emailError ? `${objectorEmailId}-error` : undefined}
            className={inputClass(Boolean(emailError))}
          />
          {emailError && (
            <p
              id={`${objectorEmailId}-error`}
              role="alert"
              className="mt-1 text-[11px] text-state-error"
            >
              {emailError}
            </p>
          )}
        </div>
      </div>

      <div>
        <label htmlFor={objectorAddressId} className={labelClassName}>
          Postal Address{' '}
          <span className="text-state-error" aria-hidden="true">
            *
          </span>
        </label>
        <input
          id={objectorAddressId}
          type="text"
          required
          autoComplete="street-address"
          value={values.postalAddress}
          onChange={(e) => setField('postalAddress', e.target.value)}
          onBlur={() => markFieldTouched('postalAddress')}
          placeholder="Postal or street address for municipal notices"
          aria-invalid={Boolean(postalAddressError)}
          aria-describedby={postalAddressError ? `${objectorAddressId}-error` : undefined}
          className={inputClass(Boolean(postalAddressError))}
        />
        {postalAddressError && (
          <p
            id={`${objectorAddressId}-error`}
            role="alert"
            className="mt-1 text-[11px] text-state-error"
          >
            {postalAddressError}
          </p>
        )}
      </div>
    </fieldset>
  );
};
