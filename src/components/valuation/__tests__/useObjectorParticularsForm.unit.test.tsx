/**
 * ============================================================
 * FILE: src/components/valuation/__tests__/useObjectorParticularsForm.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useObjectorParticularsForm verifying async auth
 *   profile autofill, parcel-address synchronization, user-edit
 *   preservation, and memoized MPRA Section 49 validation gating.
 *
 * RESPONSIBILITIES:
 *   - Verify fullName and emailAddress prefill when auth resolves asynchronously
 *   - Verify manual edits to fullName, emailAddress, and postalAddress are
 *     never overwritten by subsequent auth updates or parcel switches
 *   - Verify postalAddress syncs from active parcel address while unedited
 *   - Verify field errors remain hidden until blur (markFieldTouched) or
 *     submit attempt (attemptSubmit)
 *   - Verify attemptSubmit() blocks invalid submissions and returns true
 *     with trimmed sanitized values when valid
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the shared MPRA Section 49 objector form hook.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 hook test harness for useObjectorParticularsForm
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../useObjectorParticularsForm
 *
 * DATA FLOW:
 *   Input: authUser transitions, parcelAddress transitions, field mutations
 *   Output: assertions on values, touched/submit error visibility, and validation state
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created unit test suite for useObjectorParticularsForm.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  useObjectorParticularsForm,
  type ObjectorAuthProfile,
  type ObjectorParticularsFormController,
} from '../useObjectorParticularsForm';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
    },
  };
}

test('prefills fullName and emailAddress when auth resolves asynchronously without overwriting user edits', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  let latest!: ObjectorParticularsFormController;

  function Harness({
    authUser,
    parcelAddress,
  }: {
    authUser: ObjectorAuthProfile | null;
    parcelAddress?: string;
  }) {
    latest = useObjectorParticularsForm({ authUser, parcelAddress });
    return React.createElement('div', null, latest.values.fullName);
  }

  try {
    // 1. Mount before auth resolves
    await act(async () => {
      root.render(
        React.createElement(Harness, { authUser: null, parcelAddress: '5 Retreat Road, Cape Town' })
      );
    });
    assert.equal(latest.values.fullName, '');
    assert.equal(latest.values.emailAddress, '');
    assert.equal(latest.values.postalAddress, '5 Retreat Road, Cape Town');

    // 2. User edits fullName manually before auth resolves
    await act(async () => {
      latest.setField('fullName', 'Custom Objector');
    });
    assert.equal(latest.values.fullName, 'Custom Objector');

    // 3. Auth resolves asynchronously -> fills unedited emailAddress, preserves edited fullName
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          authUser: { displayName: 'Naledi Jacobs', email: 'naledi@capetown.co.za' },
          parcelAddress: '5 Retreat Road, Cape Town',
        })
      );
    });
    assert.equal(
      latest.values.fullName,
      'Custom Objector',
      'edited fullName must not be overwritten by auth'
    );
    assert.equal(
      latest.values.emailAddress,
      'naledi@capetown.co.za',
      'unedited emailAddress must autofill from auth'
    );

    // 4. User edits emailAddress -> later auth change must not overwrite it
    await act(async () => {
      latest.setField('emailAddress', 'custom@firm.co.za');
    });
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          authUser: { displayName: 'Other User', email: 'other@capetown.co.za' },
          parcelAddress: '5 Retreat Road, Cape Town',
        })
      );
    });
    assert.equal(
      latest.values.emailAddress,
      'custom@firm.co.za',
      'edited emailAddress must not be overwritten'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('syncs postalAddress from active parcel until the user manually edits postalAddress', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  let latest!: ObjectorParticularsFormController;

  function Harness({ parcelAddress }: { parcelAddress?: string }) {
    latest = useObjectorParticularsForm({ authUser: null, parcelAddress });
    return React.createElement('div', null, latest.values.postalAddress);
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness, { parcelAddress: '5 Retreat Road, Cafda Village' }));
    });
    assert.equal(latest.values.postalAddress, '5 Retreat Road, Cafda Village');

    // Switching parcel updates postalAddress when unedited
    await act(async () => {
      root.render(React.createElement(Harness, { parcelAddress: '12 Wale Street, Bo-Kaap' }));
    });
    assert.equal(latest.values.postalAddress, '12 Wale Street, Bo-Kaap');

    // User manually edits postalAddress
    await act(async () => {
      latest.setField('postalAddress', 'PO Box 4201, Cape Town 8000');
    });
    assert.equal(latest.values.postalAddress, 'PO Box 4201, Cape Town 8000');

    // Switching parcel again must NOT overwrite user-edited postalAddress
    await act(async () => {
      root.render(React.createElement(Harness, { parcelAddress: '99 Victoria Road, Camps Bay' }));
    });
    assert.equal(
      latest.values.postalAddress,
      'PO Box 4201, Cape Town 8000',
      'manually edited postalAddress must persist across parcel switches'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('gates validation errors on blur/submit and returns trimmed sanitized ObjectorDetails when valid', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  let latest!: ObjectorParticularsFormController;

  function Harness() {
    latest = useObjectorParticularsForm({ authUser: null, parcelAddress: '' });
    return React.createElement('div', null, String(latest.isValid));
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    // Initially invalid, but errors are hidden until blur or submit attempt
    assert.equal(latest.isValid, false);
    assert.equal(latest.getFieldError('fullName'), undefined);
    assert.equal(latest.getFieldError('contactPhone'), undefined);

    // Blurring a single field reveals only that field's error
    await act(async () => {
      latest.markFieldTouched('fullName');
    });
    assert.equal(latest.getFieldError('fullName'), 'Full legal name is required.');
    assert.equal(latest.getFieldError('contactPhone'), undefined);

    // Attempting submit reveals all errors and returns false
    let submitResult = true;
    await act(async () => {
      submitResult = latest.attemptSubmit();
    });
    assert.equal(submitResult, false);
    assert.equal(latest.hasAttemptedSubmit, true);
    assert.ok(latest.getFieldError('idOrRegistrationNumber'));
    assert.ok(latest.getFieldError('contactPhone'));
    assert.ok(latest.getFieldError('emailAddress'));
    assert.ok(latest.getFieldError('postalAddress'));

    // Fill valid values with surrounding whitespace
    await act(async () => {
      latest.setField('fullName', '  Naledi Jacobs  ');
      latest.setField('idOrRegistrationNumber', ' 8805125009084 ');
      latest.setField('role', 'AUTHORIZED_REPRESENTATIVE');
      latest.setField('contactPhone', ' +27 82 555 0192 ');
      latest.setField('emailAddress', ' naledi@jacobs-law.co.za ');
      latest.setField('postalAddress', ' 14 Kloof Street, Gardens, Cape Town ');
    });

    assert.equal(latest.isValid, true);
    assert.equal(latest.getFieldError('fullName'), undefined);
    assert.equal(latest.getFieldError('idOrRegistrationNumber'), undefined);
    assert.equal(latest.getFieldError('contactPhone'), undefined);
    assert.equal(latest.getFieldError('emailAddress'), undefined);
    assert.equal(latest.getFieldError('postalAddress'), undefined);

    let validSubmitResult = false;
    await act(async () => {
      validSubmitResult = latest.attemptSubmit();
    });
    assert.equal(validSubmitResult, true);
    assert.deepEqual(latest.sanitized, {
      fullName: 'Naledi Jacobs',
      idOrRegistrationNumber: '8805125009084',
      role: 'AUTHORIZED_REPRESENTATIVE',
      contactPhone: '+27 82 555 0192',
      emailAddress: 'naledi@jacobs-law.co.za',
      postalAddress: '14 Kloof Street, Gardens, Cape Town',
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
