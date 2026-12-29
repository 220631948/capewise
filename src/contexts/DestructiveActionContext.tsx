/**
 * ============================================================
 * FILE: src/contexts/DestructiveActionContext.tsx
 * PURPOSE:
 *   Shared workspace destructive-action coordinator mounted in AppRouteShell.
 *   Standardizes single-item deletes on a 5-second deferred undo toast via
 *   Toaster/ToastAction and routes bulk or high-impact destructive actions
 *   through a single shared ConfirmDialog.
 *
 * RESPONSIBILITIES:
 *   - Track pending deferred-delete keys across all /app/* views so deleted
 *     items hide immediately and stay synchronized across panels/pages
 *   - Schedule 5-second undo timers with ToastAction controls, cancelling and
 *     restoring on Undo or committing on expiration
 *   - Roll back optimistic visibility and display a destructive error toast if
 *     a backend delete fails
 *   - Flush uncancelled pending deletes cleanly when the workspace shell unmounts
 *   - Coordinate a shared ConfirmDialog for bulk or high-impact actions
 *
 * ARCHITECTURE ROLE:
 *   Workspace-scoped React context mounted once inside AppRouteShell.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_UNDO_DELAY_MS (5000)
 *   - DestructiveActionProvider
 *   - useDestructiveAction
 *   - DeferredDeleteOptions / ConfirmDestructiveOptions
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui/ConfirmDialog (ConfirmDialog)
 *   - @/components/ui/Toast (ToastAction)
 *   - @/components/ui/useToast (toast, useToast)
 *
 * DATA FLOW:
 *   Input:
 *     deferDelete(options) and confirmAction(options) calls from /app/* views
 *   Output:
 *     pendingDeleteKeys state, undo toasts, ConfirmDialog modal, backend commits
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Integrated automatic DOM neighbor/landmark focus fallback
 *     into deferDelete so all deferred deletions recover keyboard focus on the
 *     next animation frame without per-page ref wiring (WCAG 2.2 SC 2.4.3).
 *   - 2026-12-25: Removed uncoordinated setTimeout on deferred Undo deletes;
 *     default DEFAULT_UNDO_DELAY_MS to Infinity (persistent/user-dismissible)
 *     and bind permanent deletion commit to the Radix Toast onOpenChange(false)
 *     lifecycle unless Undo is activated, while preserving unmount flush
 *     (WCAG 2.2 SC 2.2.1 G198 / G4).
 *   - 2026-12-24: Created shared destructive-action provider and hook to
 *     eliminate one-click permanent deletes and duplicated undo timers.
 *
 * AI AGENT NOTES:
 *   - Scope keys by entity type (e.g., `drawing:${id}`, `annotation:${id}`) to
 *     prevent cross-collection collisions in pendingDeleteKeys.
 * ============================================================
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastAction } from '@/components/ui/Toast';
import { toast as imperativeToast, useToast } from '@/components/ui/useToast';
import { captureDeletionFocusContext, scheduleRestoreDeletionFocus } from '@/lib/focusFallback';

export const DEFAULT_UNDO_DELAY_MS = Infinity;

export interface DeferredDeleteOptions {
  /** Scoped key identifying the pending item, e.g. `drawing:${id}` */
  key: string;
  /** Toast title shown during the undo window */
  title: string;
  /** Toast description shown during the undo window */
  description?: string;
  /** Accessible alt text for the ToastAction Undo control */
  undoAltText?: string;
  /** Error toast title if the backend commit fails */
  errorTitle?: string;
  /** Fallback error message when the thrown error has no message */
  errorDescriptionFallback?: string;
  /** Optional override for undo window duration (defaults to 5000ms) */
  delayMs?: number;
  /** Optional immediate side effect when optimistically hiding the item */
  onOptimisticHide?: () => void;
  /** Optional restore side effect when the user clicks Undo */
  onUndo?: () => void;
  /** Backend delete mutation executed after the undo window expires */
  onCommit: () => Promise<void> | void;
  /** Optional callback run after onCommit resolves while mounted */
  onCommitted?: () => void;
  /** Optional rollback callback run if onCommit rejects */
  onError?: (err: unknown) => void;
}

export interface ConfirmDestructiveOptions {
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
  errorTitle?: string;
  onConfirm: () => Promise<void> | void;
  onCancel?: () => void;
}

export interface DestructiveActionContextValue {
  deferDelete: (options: DeferredDeleteOptions) => void;
  undoDelete: (key: string) => void;
  isPendingDelete: (key: string) => boolean;
  pendingDeleteKeys: ReadonlySet<string>;
  confirmAction: (options: ConfirmDestructiveOptions) => void;
  flushPendingDeletes: () => void;
}

interface PendingDeleteEntry {
  dismissToast: () => void;
  options: DeferredDeleteOptions;
}

interface ConfirmDialogState {
  open: boolean;
  isLoading: boolean;
  options: ConfirmDestructiveOptions | null;
}

const DestructiveActionContext = createContext<DestructiveActionContextValue | null>(null);

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * Fallback used only when a component is rendered in an isolated unit test
 * without DestructiveActionProvider mounted.
 */
const FALLBACK_CONTEXT_VALUE: DestructiveActionContextValue = {
  deferDelete: (options) => {
    const focusContext = captureDeletionFocusContext(
      typeof document !== 'undefined' ? document.activeElement : null,
    );
    options.onOptimisticHide?.();
    if (focusContext.triggerEl) {
      scheduleRestoreDeletionFocus(focusContext);
    }
    const delay = options.delayMs ?? DEFAULT_UNDO_DELAY_MS;
    let settled = false;
    const handle = imperativeToast({
      title: options.title,
      description: options.description,
      duration: delay,
      onOpenChange: (open) => {
        if (!open && !settled) {
          settled = true;
          void Promise.resolve(options.onCommit())
            .then(() => {
              options.onCommitted?.();
            })
            .catch((err: unknown) => {
              options.onError?.(err);
              const msg =
                err instanceof Error
                  ? err.message
                  : options.errorDescriptionFallback ?? 'Delete failed.';
              imperativeToast({
                title: options.errorTitle ?? 'Delete failed',
                description: msg,
                variant: 'destructive',
              });
            });
        }
      },
      action: (
        <ToastAction
          altText={options.undoAltText ?? 'Undo deletion'}
          onClick={() => {
            settled = true;
            options.onUndo?.();
            handle.dismiss();
          }}
        >
          Undo
        </ToastAction>
      ),
    });
  },
  undoDelete: () => {},
  isPendingDelete: () => false,
  pendingDeleteKeys: EMPTY_SET,
  confirmAction: (options) => {
    void Promise.resolve(options.onConfirm()).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Action failed.';
      imperativeToast({
        title: options.errorTitle ?? 'Action failed',
        description: msg,
        variant: 'destructive',
      });
    });
  },
  flushPendingDeletes: () => {},
};

export interface DestructiveActionProviderProps {
  children?: React.ReactNode;
  /** Default undo delay in milliseconds (defaults to 5000ms). */
  defaultDelayMs?: number;
}

export const DestructiveActionProvider: React.FC<DestructiveActionProviderProps> = ({
  children,
  defaultDelayMs = DEFAULT_UNDO_DELAY_MS,
}) => {
  const { toast } = useToast();
  const [pendingDeleteKeys, setPendingDeleteKeys] = useState<Set<string>>(() => new Set());
  const [confirmState, setConfirmState] = useState<ConfirmDialogState>({
    open: false,
    isLoading: false,
    options: null,
  });

  const pendingEntriesRef = useRef<Map<string, PendingDeleteEntry>>(new Map());
  const focusCancelRef = useRef<Set<() => void>>(new Set());
  const isMountedRef = useRef(true);

  const removePendingKey = useCallback((key: string) => {
    setPendingDeleteKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  const commitEntry = useCallback(
    async (options: DeferredDeleteOptions) => {
      try {
        await options.onCommit();
        if (isMountedRef.current) {
          removePendingKey(options.key);
          options.onCommitted?.();
        }
      } catch (err: unknown) {
        if (isMountedRef.current) {
          removePendingKey(options.key);
        }
        options.onError?.(err);
        const msg =
          err instanceof Error
            ? err.message
            : options.errorDescriptionFallback ?? 'Failed to complete deletion.';
        toast({
          title: options.errorTitle ?? 'Delete failed',
          description: msg,
          variant: 'destructive',
        });
      }
    },
    [removePendingKey, toast],
  );

  const undoDelete = useCallback(
    (key: string) => {
      const entry = pendingEntriesRef.current.get(key);
      if (!entry) return;
      pendingEntriesRef.current.delete(key);
      removePendingKey(key);
      entry.options.onUndo?.();
      entry.dismissToast();
    },
    [removePendingKey],
  );

  const deferDelete = useCallback(
    (options: DeferredDeleteOptions) => {
      const focusContext = captureDeletionFocusContext(
        typeof document !== 'undefined' ? document.activeElement : null,
      );

      const existing = pendingEntriesRef.current.get(options.key);
      if (existing) {
        pendingEntriesRef.current.delete(options.key);
        existing.dismissToast();
      }

      setPendingDeleteKeys((prev) => {
        const next = new Set(prev);
        next.add(options.key);
        return next;
      });

      options.onOptimisticHide?.();

      if (focusContext.triggerEl) {
        let cancelFn: (() => void) | null = null;
        cancelFn = scheduleRestoreDeletionFocus(focusContext);
        if (cancelFn) {
          const trackedCancel = cancelFn;
          const wrappedCancel = () => {
            trackedCancel();
            focusCancelRef.current.delete(wrappedCancel);
          };
          focusCancelRef.current.add(wrappedCancel);
        }
      }

      const delay = options.delayMs ?? defaultDelayMs;

      const toastHandle = toast({
        title: options.title,
        description: options.description,
        duration: delay,
        onOpenChange: (open) => {
          if (!open) {
            const pending = pendingEntriesRef.current.get(options.key);
            if (!pending) return;
            pendingEntriesRef.current.delete(options.key);
            void commitEntry(pending.options);
          }
        },
        action: (
          <ToastAction
            altText={options.undoAltText ?? 'Undo deletion'}
            onClick={() => undoDelete(options.key)}
          >
            Undo
          </ToastAction>
        ),
      });

      pendingEntriesRef.current.set(options.key, {
        dismissToast: toastHandle.dismiss,
        options,
      });
    },
    [commitEntry, defaultDelayMs, toast, undoDelete],
  );

  const flushPendingDeletes = useCallback(() => {
    const entries = pendingEntriesRef.current;
    entries.forEach((entry, key) => {
      entries.delete(key);
      entry.dismissToast();
      void Promise.resolve(entry.options.onCommit()).catch((err: unknown) => {
        entry.options.onError?.(err);
        const msg =
          err instanceof Error
            ? err.message
            : entry.options.errorDescriptionFallback ?? 'Failed to complete deletion.';
        toast({
          title: entry.options.errorTitle ?? 'Delete failed',
          description: msg,
          variant: 'destructive',
        });
      });
    });
    if (isMountedRef.current) {
      setPendingDeleteKeys((prev) => (prev.size === 0 ? prev : new Set()));
    }
  }, [toast]);

  useEffect(() => {
    isMountedRef.current = true;
    const focusCancels = focusCancelRef.current;
    return () => {
      isMountedRef.current = false;
      focusCancels.forEach((cancel) => cancel());
      focusCancels.clear();
      flushPendingDeletes();
    };
  }, [flushPendingDeletes]);

  const isPendingDelete = useCallback(
    (key: string) => pendingDeleteKeys.has(key),
    [pendingDeleteKeys],
  );

  const confirmAction = useCallback((options: ConfirmDestructiveOptions) => {
    setConfirmState({
      open: true,
      isLoading: false,
      options,
    });
  }, []);

  const handleConfirm = useCallback(() => {
    const opts = confirmState.options;
    if (!opts) return;

    const result = opts.onConfirm();
    if (result && typeof (result as Promise<void>).then === 'function') {
      setConfirmState((prev) => ({ ...prev, isLoading: true }));
      return (result as Promise<void>)
        .then(() => {
          if (isMountedRef.current) {
            setConfirmState({ open: false, isLoading: false, options: null });
          }
        })
        .catch((err: unknown) => {
          if (isMountedRef.current) {
            setConfirmState({ open: false, isLoading: false, options: null });
          }
          const msg = err instanceof Error ? err.message : 'Action failed.';
          toast({
            title: opts.errorTitle ?? 'Action failed',
            description: msg,
            variant: 'destructive',
          });
        });
    } else {
      setConfirmState({ open: false, isLoading: false, options: null });
    }
  }, [confirmState.options, toast]);

  const value = useMemo<DestructiveActionContextValue>(
    () => ({
      deferDelete,
      undoDelete,
      isPendingDelete,
      pendingDeleteKeys,
      confirmAction,
      flushPendingDeletes,
    }),
    [
      deferDelete,
      undoDelete,
      isPendingDelete,
      pendingDeleteKeys,
      confirmAction,
      flushPendingDeletes,
    ],
  );

  return (
    <DestructiveActionContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={confirmState.open}
        onOpenChange={(open) => {
          if (!open && !confirmState.isLoading) {
            setConfirmState((prev) => ({ ...prev, open: false }));
          }
        }}
        title={confirmState.options?.title ?? 'Are you sure?'}
        description={confirmState.options?.description ?? 'This action cannot be undone.'}
        confirmText={confirmState.options?.confirmText ?? 'Confirm'}
        cancelText={confirmState.options?.cancelText ?? 'Cancel'}
        variant={confirmState.options?.variant ?? 'destructive'}
        isLoading={confirmState.isLoading}
        onConfirm={handleConfirm}
        onCancel={confirmState.options?.onCancel}
      />
    </DestructiveActionContext.Provider>
  );
};

export function useDestructiveAction(): DestructiveActionContextValue {
  const ctx = useContext(DestructiveActionContext);
  return ctx ?? FALLBACK_CONTEXT_VALUE;
}
