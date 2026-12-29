/**
 * ============================================================
 * FILE: src/utils/checkoutFormSubmit.ts
 * PURPOSE:
 *   Browser helper that submits server-signed PayFast checkout payloads
 *   via a hidden HTML POST form so buyer emails, merchant keys, and parcel
 *   metadata are never placed in URL query strings or browser history.
 *
 * RESPONSIBILITIES:
 *   - Build a hidden <form method="POST"> with hidden <input> fields
 *   - Support same-tab or named-popup submission targets
 *   - Submit the form and clean up the detached node if needed
 *
 * ARCHITECTURE ROLE:
 *   Shared client checkout helper consumed by BillingPlansTab,
 *   CommercialSnapshotCheckoutModal, and useBillingEntitlementCore.
 *
 * KEY ELEMENTS:
 *   - CheckoutPostSession
 *   - submitCheckoutPostForm
 *
 * DEPENDENCIES:
 *   - Browser DOM (document)
 *
 * DATA FLOW:
 *   Input: actionUrl, signed key/value fields, optional window target
 *   Output: Submitted hidden HTMLFormElement
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial browser POST checkout form submission helper.
 * ============================================================
 */

export interface CheckoutPostSession {
  checkoutUrl: string;
  checkoutMethod?: 'GET' | 'POST';
  checkoutFormFields?: Record<string, string>;
}

/**
 * Creates a hidden HTML form with POST method and hidden inputs for each signed
 * checkout field, appends it to document.body, and submits it immediately.
 */
export function submitCheckoutPostForm(
  actionUrl: string,
  fields: Record<string, string>,
  target?: string
): HTMLFormElement {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = actionUrl;
  form.style.display = 'none';
  if (target) {
    form.target = target;
  }

  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
  return form;
}
