/**
 * ============================================================
 * FILE: src/components/workspace/__tests__/EditSavedItemDialog.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared EditSavedItemDialog workspace modal covering
 *   unlisted-project fallback rendering, submit locking and dismissal blocking
 *   while saving, error retry recovery, and form state reset when itemId changes.
 *
 * RESPONSIBILITIES:
 *   - Verify fallback "Current project (<id>)" option appears when initialProjectId
 *     is absent from the loaded projects list
 *   - Verify submit lock disables controls, prevents duplicate onSave calls, blocks
 *     dismissal while saving, and re-enables controls when onSave rejects
 *   - Verify switching itemId resets dirty field edits to the new item's initial values
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting EditSavedItemDialog behavior shared by
 *   BookmarksPage and SavedMapsPage.
 *
 * KEY ELEMENTS:
 *   - jsdom + createRoot + act harness
 *   - Focused unit tests for unlisted-project option, submit lock, and itemId reset
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/workspace/EditSavedItemDialog
 *   - @/hooks/useProjects
 *
 * DATA FLOW:
 *   Input: Mocked projectsHook, EditSavedItemDialogProps, and DOM events
 *   Output: Verified DOM options, button disabled states, onSave/onClose invocations
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for shared EditSavedItemDialog component.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { SavedProject, useProjects } from '@/hooks/useProjects';
import type {
  EditSavedItemDialogProps,
  EditSavedItemValues,
} from '@/components/workspace/EditSavedItemDialog';

function makeProjectsHook(projects: Array<{ id: string; title: string }>): typeof useProjects {
  return (() => ({
    projects: projects.map((p) => ({
      id: p.id,
      tenantId: 'tenant-1',
      ownerUid: 'user-1',
      title: p.title,
      description: '',
      status: 'active' as const,
      createdAt: null,
      updatedAt: null,
    })) as SavedProject[],
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => 'proj-new',
    updateProject: async () => {},
    deleteProject: async () => {},
    linkBookmark: async () => {},
    unlinkBookmark: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
    linkProjectParcel: async () => ({
      parcelId: '',
      erfNumber: '',
      suburb: '',
      source: 'live_coct',
      linkedAt: '',
    }),
    unlinkProjectParcel: async () => {},
  })) as unknown as typeof useProjects;
}

interface DomHarness {
  doc: Document;
  renderDialog: (props: EditSavedItemDialogProps) => Promise<void>;
  setValue: (el: Element | null, value: string) => Promise<void>;
  submitForm: (el: Element | null) => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  pressEscape: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/bookmarks',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  const ReactMod = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { EditSavedItemDialog } = await import('@/components/workspace/EditSavedItemDialog');

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    doc: dom.window.document,
    renderDialog: async (props) => {
      await ReactMod.act(async () => {
        root.render(ReactMod.createElement(EditSavedItemDialog, props));
      });
    },
    setValue: async (el, value) => {
      assert.ok(el, 'Expected form control to exist');
      await ReactMod.act(async () => {
        if (el instanceof dom.window.HTMLInputElement) {
          const setter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLInputElement.prototype,
            'value',
          )?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        } else if (el instanceof dom.window.HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLTextAreaElement.prototype,
            'value',
          )?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        } else if (el instanceof dom.window.HTMLSelectElement) {
          const setter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLSelectElement.prototype,
            'value',
          )?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        }
      });
    },
    submitForm: async (el) => {
      assert.ok(el, 'Expected form element to exist');
      await ReactMod.act(async () => {
        el.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected clickable element to exist');
      await ReactMod.act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      });
    },
    pressEscape: async () => {
      await ReactMod.act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      });
    },
  };

  try {
    await fn(harness);
  } finally {
    await ReactMod.act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.NodeFilter = prev.NodeFilter;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

function makeBaseProps(
  overrides: Partial<EditSavedItemDialogProps> = {},
): EditSavedItemDialogProps {
  return {
    itemId: 'item-1',
    dialogTitle: 'Edit Bookmark',
    dialogDescription: 'Update the label, notes, or project assignment for this bookmark.',
    primaryField: {
      id: 'edit-item-primary',
      name: 'label',
      label: 'Label',
      placeholder: 'Item name',
    },
    secondaryField: {
      id: 'edit-item-secondary',
      name: 'notes',
      label: 'Notes',
      placeholder: 'Item notes',
    },
    projectFieldId: 'edit-item-project',
    initialPrimaryValue: 'Original Title',
    initialSecondaryValue: 'Original Notes',
    initialProjectId: 'proj-1',
    projectsHook: makeProjectsHook([
      { id: 'proj-1', title: 'Atlantic Seaboard' },
      { id: 'proj-2', title: 'Southern Suburbs' },
    ]),
    onClose: () => {},
    onSave: async () => {},
    ...overrides,
  };
}

describe('EditSavedItemDialog', () => {
  it('renders fallback Current project option when initialProjectId is absent from projects', async () => {
    const saved: Array<{ id: string; updates: EditSavedItemValues }> = [];

    await withDom(async (h) => {
      await h.renderDialog(
        makeBaseProps({
          initialProjectId: 'proj-archived-99',
          onSave: async (id, updates) => {
            saved.push({ id, updates });
          },
        }),
      );

      const projectSelect = h.doc.getElementById('edit-item-project') as HTMLSelectElement | null;
      assert.ok(projectSelect, 'Project select should render');
      assert.equal(projectSelect.value, 'proj-archived-99');

      const optionTexts = Array.from(projectSelect.options).map((opt) => ({
        value: opt.value,
        text: opt.textContent,
      }));
      assert.deepEqual(optionTexts, [
        { value: '', text: 'Unassigned (No project)' },
        { value: 'proj-archived-99', text: 'Current project (proj-archived-99)' },
        { value: 'proj-1', text: 'Atlantic Seaboard' },
        { value: 'proj-2', text: 'Southern Suburbs' },
      ]);

      await h.submitForm(projectSelect.closest('form'));
      assert.deepEqual(saved, [
        {
          id: 'item-1',
          updates: {
            primary: 'Original Title',
            secondary: 'Original Notes',
            projectId: 'proj-archived-99',
          },
        },
      ]);
    });
  });

  it('locks submit and blocks dismissal while saving, then re-enables on error for retry', async () => {
    let resolveSave!: () => void;
    let rejectSave!: (err: Error) => void;
    let saveCalls = 0;
    let closeCalls = 0;

    await withDom(async (h) => {
      await h.renderDialog(
        makeBaseProps({
          onClose: () => {
            closeCalls += 1;
          },
          onSave: () => {
            saveCalls += 1;
            return new Promise<void>((resolve, reject) => {
              resolveSave = resolve;
              rejectSave = reject;
            });
          },
        }),
      );

      const form = h.doc.getElementById('edit-item-primary')?.closest('form') ?? null;
      assert.ok(form, 'Dialog form should render');

      // Start first save (remains pending)
      await h.submitForm(form);
      assert.equal(saveCalls, 1);

      const buttons = Array.from(h.doc.querySelectorAll('button'));
      const cancelBtn = buttons.find((b) => b.textContent?.trim() === 'Cancel') as
        | HTMLButtonElement
        | undefined;
      const submitBtn = buttons.find((b) => b.type === 'submit') as HTMLButtonElement | undefined;
      assert.ok(cancelBtn && submitBtn, 'Cancel and submit buttons should exist');
      assert.equal(cancelBtn.disabled, true, 'Cancel button should be disabled while submitting');
      assert.equal(submitBtn.disabled, true, 'Submit button should be disabled while submitting');
      assert.equal(submitBtn.textContent?.trim(), 'Saving...');

      // Duplicate submit and Escape dismissal are blocked while isSubmitting is true
      await h.submitForm(form);
      assert.equal(saveCalls, 1, 'Duplicate submit should be ignored while saving');
      await h.pressEscape();
      assert.equal(closeCalls, 0, 'Escape should not close dialog while saving');

      // Reject the save: dialog stays open and controls re-enable
      const ReactMod = await import('react');
      await ReactMod.act(async () => {
        rejectSave(new Error('Network timeout'));
        await Promise.resolve();
      });

      assert.equal(closeCalls, 0, 'Dialog should stay open when onSave rejects');
      assert.equal(cancelBtn.disabled, false, 'Cancel button should re-enable after failure');
      assert.equal(submitBtn.disabled, false, 'Submit button should re-enable after failure');
      assert.equal(submitBtn.textContent?.trim(), 'Save Changes');

      // Retry succeeds and closes dialog
      await h.submitForm(form);
      assert.equal(saveCalls, 2);
      await ReactMod.act(async () => {
        resolveSave();
        await Promise.resolve();
      });
      assert.equal(closeCalls, 1, 'Dialog should close after retry succeeds');
    });
  });

  it('resets dirty form values when itemId changes', async () => {
    await withDom(async (h) => {
      await h.renderDialog(
        makeBaseProps({
          itemId: 'item-1',
          initialPrimaryValue: 'First Item',
          initialSecondaryValue: 'First Notes',
          initialProjectId: 'proj-1',
        }),
      );

      const primaryInput = h.doc.getElementById('edit-item-primary') as HTMLInputElement | null;
      const secondaryInput = h.doc.getElementById('edit-item-secondary') as HTMLTextAreaElement | null;
      const projectSelect = h.doc.getElementById('edit-item-project') as HTMLSelectElement | null;
      assert.ok(primaryInput && secondaryInput && projectSelect);

      // Mutate form fields without saving
      await h.setValue(primaryInput, 'Unsaved Dirty Title');
      await h.setValue(secondaryInput, 'Unsaved Dirty Notes');
      await h.setValue(projectSelect, 'proj-2');
      assert.equal(primaryInput.value, 'Unsaved Dirty Title');
      assert.equal(secondaryInput.value, 'Unsaved Dirty Notes');
      assert.equal(projectSelect.value, 'proj-2');

      // Switch to a different itemId -> form must reset to the new item's initial values
      await h.renderDialog(
        makeBaseProps({
          itemId: 'item-2',
          initialPrimaryValue: 'Second Item',
          initialSecondaryValue: 'Second Notes',
          initialProjectId: null,
        }),
      );

      assert.equal(primaryInput.value, 'Second Item');
      assert.equal(secondaryInput.value, 'Second Notes');
      assert.equal(projectSelect.value, '');

      // Even if a third item shares the same initial values as the second item,
      // changing itemId after dirtying inputs must still reset the form.
      await h.setValue(primaryInput, 'Dirty Again');
      await h.renderDialog(
        makeBaseProps({
          itemId: 'item-3',
          initialPrimaryValue: 'Second Item',
          initialSecondaryValue: 'Second Notes',
          initialProjectId: null,
        }),
      );
      assert.equal(primaryInput.value, 'Second Item');
    });
  });
});
