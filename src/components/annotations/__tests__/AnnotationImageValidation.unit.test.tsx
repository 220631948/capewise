/**
 * ============================================================
 * FILE: src/components/annotations/__tests__/AnnotationImageValidation.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that AnnotationCard and AnnotationEditor enforce
 *   parsed HTTPS storage URL validation for annotation image attachments.
 *
 * RESPONSIBILITIES:
 *   - Verify AnnotationCard renders <img> only for trusted HTTPS storage URLs
 *     and omits <img> for untrusted, relative, or dangerous-scheme URLs
 *   - Verify AnnotationEditor displays an inline validation error, omits the
 *     preview image, and disables saving when a disallowed image URL is entered
 *   - Verify AnnotationEditor enables saving and passes sanitized imageUrl to
 *     onSave when a valid storage URL is entered or the field is cleared
 *
 * ARCHITECTURE ROLE:
 *   Offline JSDOM unit test auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - AnnotationCard image sanitization tests
 *   - AnnotationEditor inline error, preview, and save-blocking tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - AnnotationCard, AnnotationEditor
 *
 * DATA FLOW:
 *   Input:  Annotation props and user-entered imageUrl values
 *   Output: Verified DOM assertions and onSave payload assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added to verify CodeQL #670 DOM XSS mitigation in
 *     AnnotationEditor and AnnotationCard.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network requests).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AnnotationCard } from '@/components/annotations/AnnotationCard';
import { AnnotationEditor } from '@/components/annotations/AnnotationEditor';
import { AuthProvider } from '@/contexts/AuthContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import type { Annotation } from '@/hooks/useAnnotations';

async function withDom(
  fn: (doc: Document, win: JSDOM['window'], mount: (el: React.ReactElement) => Promise<void>) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/annotations',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevHTMLInputElement = (globalThis as Record<string, unknown>).HTMLInputElement;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevSessionStorage = (globalThis as Record<string, unknown>).sessionStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).sessionStorage = dom.window.sessionStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const mount = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
  };

  try {
    await fn(dom.window.document, dom.window, mount);
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).sessionStorage = prevSessionStorage;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeAnnotation(imageUrl: string | null): Annotation {
  return {
    id: 'ann-1',
    ownerUid: 'user-1',
    parcelId: 'ERF-1234',
    targetType: 'parcel',
    targetId: 'ERF-1234',
    title: 'Site photo',
    body: 'Observation note',
    imageUrl,
    projectId: null,
    sourceRefs: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function setInputValue(win: JSDOM['window'], input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
}

test('AnnotationCard renders <img> for trusted HTTPS storage URLs and omits <img> for disallowed URLs', async () => {
  await withDom(async (doc, _win, mount) => {
    const trustedAzure = 'https://capewise.blob.core.windows.net/app-uploads/users/u1/photo.png';
    await mount(
      React.createElement(AnnotationCard, {
        annotation: makeAnnotation(trustedAzure),
        onEdit: () => {},
        onDelete: () => {},
        onView: () => {},
      }),
    );

    const img = doc.querySelector('img');
    assert.ok(img, 'Expected <img> for trusted Azure Blob Storage URL');
    assert.strictEqual(img.getAttribute('src'), trustedAzure);

    const disallowedUrls = [
      'https://evil.example/tracker.png',
      'http://firebasestorage.googleapis.com/v0/b/capewise/o/photo.png',
      '/api/internal/image.png',
      'javascript:alert(1)',
    ];

    for (const badUrl of disallowedUrls) {
      await mount(
        React.createElement(AnnotationCard, {
          annotation: makeAnnotation(badUrl),
          onEdit: () => {},
          onDelete: () => {},
          onView: () => {},
        }),
      );
      assert.strictEqual(
        doc.querySelector('img'),
        null,
        `AnnotationCard must omit <img> for disallowed URL: ${badUrl}`,
      );
    }
  });
});

test('AnnotationEditor blocks invalid image URLs with inline error and allows valid HTTPS storage URLs', async () => {
  await withDom(async (doc, win, mount) => {
    const savedPayloads: Array<{ imageUrl: string | null }> = [];
    const validFirebase =
      'https://firebasestorage.googleapis.com/v0/b/capewise/o/users%2Fu1%2Fphoto.png?alt=media';

    await mount(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            WorkspaceProvider,
            null,
            React.createElement(AnnotationEditor, {
              targetType: 'parcel',
              targetId: 'ERF-1234',
              initialTitle: 'Corner erf',
              initialBody: 'Check setback',
              projectId: null,
              onSave: (data) => {
                savedPayloads.push({ imageUrl: data.imageUrl });
              },
              onClose: () => {},
            }),
          ),
        ),
      ),
    );

    const imageInput = doc.getElementById('annotation-image-url-input') as HTMLInputElement;
    const findSaveButton = () =>
      Array.from(doc.querySelectorAll('button')).find((b) =>
        /Save Annotation|Update Annotation/.test(b.textContent ?? ''),
      ) as HTMLButtonElement;

    // Enter a disallowed third-party URL
    await act(async () => {
      setInputValue(win, imageInput, 'https://evil.example/pixel.png');
    });

    assert.strictEqual(doc.querySelector('img'), null, 'Preview image must not render for disallowed URL');
    const errorEl = doc.getElementById('annotation-image-url-error');
    assert.ok(errorEl, 'Inline validation error should be visible');
    assert.strictEqual(imageInput.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(findSaveButton().disabled, true, 'Save button must be disabled for invalid URL');

    // Enter a valid Firebase Storage HTTPS URL
    await act(async () => {
      setInputValue(win, imageInput, `  ${validFirebase}  `);
    });

    assert.strictEqual(doc.getElementById('annotation-image-url-error'), null, 'Error should clear for valid URL');
    const previewImg = doc.querySelector('img');
    assert.ok(previewImg, 'Preview image should render for trusted HTTPS storage URL');
    assert.strictEqual(previewImg.getAttribute('src'), validFirebase);
    assert.strictEqual(findSaveButton().disabled, false, 'Save button should be enabled for valid URL');

    await act(async () => {
      findSaveButton().click();
    });
    assert.strictEqual(savedPayloads.length, 1);
    assert.strictEqual(savedPayloads[0].imageUrl, validFirebase);

    // Clearing the URL should also remain valid and pass null
    await act(async () => {
      setInputValue(win, imageInput, '');
    });
    assert.strictEqual(findSaveButton().disabled, false);
    await act(async () => {
      findSaveButton().click();
    });
    assert.strictEqual(savedPayloads.length, 2);
    assert.strictEqual(savedPayloads[1].imageUrl, null);
  });
});
