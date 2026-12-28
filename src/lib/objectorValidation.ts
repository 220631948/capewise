/**
 * ============================================================
 * FILE: src/lib/objectorValidation.ts
 * PURPOSE:
 *   Pure client-side validation for MPRA Section 49 objector
 *   particulars (ObjectorDetails) shared by the Valuation Appeals
 *   page and the Valuation Appeal Studio map drawer.
 *
 * RESPONSIBILITIES:
 *   - Require non-empty trimmed values for fullName,
 *     idOrRegistrationNumber, contactPhone, emailAddress, and
 *     postalAddress
 *   - Validate email syntax, South African ID / CIPC company /
 *     Trust registration formats, and phone number structure
 *   - Reject legacy placeholder literals and .test / example
 *     domains so non-lodgeable defaults cannot pass validation
 *   - Return structured field-level errors and sanitized values
 *
 * ARCHITECTURE ROLE:
 *   Shared domain validation helper consumed by
 *   src/pages/app/ValuationAppealsPage.tsx and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ObjectorFieldName, ObjectorValidationErrors, ObjectorValidationResult
 *   - validateObjectorDetails()
 *
 * DEPENDENCIES:
 *   - @/types/valuationAppeal (ObjectorDetails)
 *
 * DATA FLOW:
 *   Input:
 *     ObjectorDetails form state from UI components
 *   Output:
 *     { isValid, errors, sanitized } validation result
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to enforce MPRA Section 49 objector
 *     lodgeability across both valuation appeal workflows.
 * ============================================================
 */

import type { ObjectorDetails } from '@/types/valuationAppeal';

export type ObjectorFieldName =
  | 'fullName'
  | 'idOrRegistrationNumber'
  | 'contactPhone'
  | 'emailAddress'
  | 'postalAddress';

export type ObjectorValidationErrors = Partial<Record<ObjectorFieldName, string>>;

export interface ObjectorValidationResult {
  isValid: boolean;
  errors: ObjectorValidationErrors;
  sanitized: ObjectorDetails;
}

const PLACEHOLDER_NAMES = new Set([
  'registered property owner',
  'property owner',
  'test owner',
  'placeholder',
  'n/a',
  'na',
  'tbd',
  'unknown',
]);

const PLACEHOLDER_IDS = new Set([
  '8001015009087',
  '8501015024088',
]);

const PLACEHOLDER_PHONE_DIGITS = new Set([
  '27214001111',
  '270214001111',
  '0214001111',
]);

const PLACEHOLDER_EMAILS = new Set([
  'owner@capewise.test',
  'rates-appeal@capewise.co.za',
  'rates-appeals@capewise.co.za',
]);

const PLACEHOLDER_ADDRESSES = new Set([
  'n/a',
  'na',
  'tbd',
  'unknown',
  'placeholder',
]);

const DISALLOWED_EMAIL_TLDS = ['.test', '.example', '.invalid', '.localhost'];
const DISALLOWED_EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SA_ID_REGEX = /^\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{7}$/;
const SA_COMPANY_REG_REGEX = /^(?:CK\s*)?\d{4}\/\d{6}\/\d{2}$/i;
const SA_TRUST_REG_REGEX = /^IT\s*\d{3,8}\/\d{2,4}$/i;
const PHONE_ALLOWED_CHARS_REGEX = /^[+\d()\s-]+$/;

function isValidSaIdOrRegistrationNumber(value: string): boolean {
  if (/^[\d\s-]+$/.test(value)) {
    const digitsOnly = value.replace(/[\s-]+/g, '');
    return SA_ID_REGEX.test(digitsOnly);
  }
  return SA_COMPANY_REG_REGEX.test(value) || SA_TRUST_REG_REGEX.test(value);
}

function isPlaceholderEmail(email: string): boolean {
  const lower = email.toLowerCase();
  if (PLACEHOLDER_EMAILS.has(lower)) {
    return true;
  }
  const atIndex = lower.lastIndexOf('@');
  if (atIndex === -1) {
    return false;
  }
  const domain = lower.slice(atIndex + 1);
  if (DISALLOWED_EMAIL_DOMAINS.has(domain)) {
    return true;
  }
  return DISALLOWED_EMAIL_TLDS.some((tld) => domain.endsWith(tld));
}

const VALID_OBJECTOR_ROLES = new Set<ObjectorDetails['role']>([
  'OWNER',
  'AUTHORIZED_REPRESENTATIVE',
  'TENANT',
  'ASSET_MANAGER',
]);

export function validateObjectorDetails(details: Partial<ObjectorDetails> | null | undefined): ObjectorValidationResult {
  const fullName = typeof details?.fullName === 'string' ? details.fullName.trim() : '';
  const idOrRegistrationNumber =
    typeof details?.idOrRegistrationNumber === 'string' ? details.idOrRegistrationNumber.trim() : '';
  const contactPhone = typeof details?.contactPhone === 'string' ? details.contactPhone.trim() : '';
  const emailAddress = typeof details?.emailAddress === 'string' ? details.emailAddress.trim() : '';
  const postalAddress = typeof details?.postalAddress === 'string' ? details.postalAddress.trim() : '';
  const representativeCapacity =
    typeof details?.representativeCapacity === 'string' ? details.representativeCapacity.trim() : '';
  const role: ObjectorDetails['role'] =
    details?.role && VALID_OBJECTOR_ROLES.has(details.role) ? details.role : 'OWNER';

  const errors: ObjectorValidationErrors = {};

  if (!fullName) {
    errors.fullName = 'Full legal name is required.';
  } else if (fullName.length < 2) {
    errors.fullName = 'Enter the objector’s full legal name.';
  } else if (PLACEHOLDER_NAMES.has(fullName.toLowerCase())) {
    errors.fullName = 'Replace placeholder name with the actual objector’s full legal name.';
  }

  const compactId = idOrRegistrationNumber.replace(/[\s-]+/g, '');
  if (!idOrRegistrationNumber) {
    errors.idOrRegistrationNumber = 'South African ID or registration number is required.';
  } else if (PLACEHOLDER_IDS.has(compactId)) {
    errors.idOrRegistrationNumber = 'Replace placeholder ID with a valid South African ID or registration number.';
  } else if (!isValidSaIdOrRegistrationNumber(idOrRegistrationNumber)) {
    errors.idOrRegistrationNumber =
      'Enter a valid 13-digit SA ID, CIPC registration (YYYY/NNNNNN/NN), or Trust number (ITNNNN/YYYY).';
  }

  const phoneDigits = contactPhone.replace(/\D/g, '');
  if (!contactPhone) {
    errors.contactPhone = 'Contact phone number is required.';
  } else if (PLACEHOLDER_PHONE_DIGITS.has(phoneDigits)) {
    errors.contactPhone = 'Replace placeholder phone number with a real contact number.';
  } else if (!PHONE_ALLOWED_CHARS_REGEX.test(contactPhone) || phoneDigits.length < 9 || phoneDigits.length > 15) {
    errors.contactPhone = 'Enter a valid South African or international phone number.';
  }

  if (!emailAddress) {
    errors.emailAddress = 'Email address is required.';
  } else if (!BASIC_EMAIL_REGEX.test(emailAddress)) {
    errors.emailAddress = 'Enter a valid email address.';
  } else if (isPlaceholderEmail(emailAddress)) {
    errors.emailAddress = 'Enter a real email address (test and placeholder addresses are not accepted).';
  }

  if (!postalAddress) {
    errors.postalAddress = 'Postal address is required.';
  } else if (postalAddress.length < 5 || PLACEHOLDER_ADDRESSES.has(postalAddress.toLowerCase())) {
    errors.postalAddress = 'Enter a complete postal address for municipal correspondence.';
  }

  const sanitized: ObjectorDetails = {
    fullName,
    idOrRegistrationNumber,
    role,
    contactPhone,
    emailAddress,
    postalAddress,
    ...(representativeCapacity ? { representativeCapacity } : {}),
  };

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    sanitized,
  };
}
