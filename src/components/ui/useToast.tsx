/**
 * ============================================================
 * FILE: src/components/ui/useToast.tsx
 * PURPOSE:
 *   State management for the toast notification system: a singleton
 *   reducer holds the toast queue and exposes a toast() function plus
 *   a useToast() hook for reading state and dismissing toasts.
 *
 * RESPONSIBILITIES:
 *   - Maintain a global toast queue (max 3) with add/update/dismiss/remove actions
 *   - Auto-dismiss toasts after 5000ms
 *   - Expose useToast() hook and imperative toast() helper
 *
 * ARCHITECTURE ROLE:
 *   State layer backing Toast.tsx / Toaster.tsx; used app-wide.
 *
 * KEY ELEMENTS:
 *   - useToast hook, toast helper, reducer, dispatch
 *   - ToasterToast type, actionTypes
 *
 * DEPENDENCIES:
 *   - @/components/ui/Toast (ToastActionElement, ToastProps types)
 *
 * DATA FLOW:
 *   Input:
 *     toast({title, description, variant, action, ...}) calls
 *   Output:
 *     Reducer state consumed by Toaster; returns {id, dismiss, update}
 *
 * CHANGE NOTES:
 *   - TOAST_LIMIT = 3; TOAST_REMOVE_DELAY = 5000ms
 *   - 2026-12-21: Promptly remove dismissed toasts and clear per-toast timers
 *     so Undo ToastAction dismiss() closes immediately while auto-dismiss still
 *     keeps undo toasts visible for the full 5-second recovery window.
 *
 * AI AGENT NOTES:
 *   - Use the exported toast() outside React components (non-hook call)
 * ============================================================
 */

import * as React from 'react';
import type { ToastActionElement, ToastProps } from '@/components/ui/Toast';

const TOAST_LIMIT = 3;
const TOAST_REMOVE_DELAY = 5000;

type ToasterToast = ToastProps & {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: ToastActionElement;
};

const actionTypes = {
  ADD_TOAST: 'ADD_TOAST',
  UPDATE_TOAST: 'UPDATE_TOAST',
  DISMISS_TOAST: 'DISMISS_TOAST',
  REMOVE_TOAST: 'REMOVE_TOAST',
} as const;

let count = 0;
function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER;
  return count.toString();
}

type ActionType = typeof actionTypes;

type Action =
  | { type: ActionType['ADD_TOAST']; toast: ToasterToast }
  | { type: ActionType['UPDATE_TOAST']; toast: Partial<ToasterToast> }
  | { type: ActionType['DISMISS_TOAST']; toastId?: ToasterToast['id'] }
  | { type: ActionType['REMOVE_TOAST']; toastId?: ToasterToast['id'] };

interface State {
  toasts: ToasterToast[];
}

const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

const clearToastTimeout = (toastId?: string) => {
  if (toastId === undefined) {
    toastTimeouts.forEach((timeout) => clearTimeout(timeout));
    toastTimeouts.clear();
    return;
  }
  const existing = toastTimeouts.get(toastId);
  if (existing !== undefined) {
    clearTimeout(existing);
    toastTimeouts.delete(toastId);
  }
};

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case 'ADD_TOAST': {
      const combined = [action.toast, ...state.toasts];
      const kept = combined.slice(0, TOAST_LIMIT);
      combined.slice(TOAST_LIMIT).forEach((evicted) => clearToastTimeout(evicted.id));
      return { ...state, toasts: kept };
    }
    case 'UPDATE_TOAST':
      return {
        ...state,
        toasts: state.toasts.map((t) => (t.id === action.toast.id ? { ...t, ...action.toast } : t)),
      };
    case 'DISMISS_TOAST': {
      const { toastId } = action;
      clearToastTimeout(toastId);
      if (toastId === undefined) {
        return { ...state, toasts: [] };
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== toastId),
      };
    }
    case 'REMOVE_TOAST':
      clearToastTimeout(action.toastId);
      if (action.toastId === undefined) return { ...state, toasts: [] };
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.toastId) };
  }
};

const listeners: Array<(state: State) => void> = [];
let memoryState: State = { toasts: [] };

function dispatch(action: Action) {
  memoryState = reducer(memoryState, action);
  listeners.forEach((listener) => listener(memoryState));
}

type Omit<T, K> = Pick<T, Exclude<keyof T, K>>;
type ToastData = Omit<ToasterToast, 'id'>;

function toast({ ...props }: ToastData) {
  const id = genId();
  const dismiss = () => dispatch({ type: 'DISMISS_TOAST', toastId: id });
  const duration = props.duration ?? TOAST_REMOVE_DELAY;
  const userOnOpenChange = props.onOpenChange;

  dispatch({
    type: 'ADD_TOAST',
    toast: {
      ...props,
      id,
      open: true,
      duration,
      variant: props.variant || 'default',
      onOpenChange: (open) => {
        userOnOpenChange?.(open);
        if (!open) dismiss();
      },
    },
  });

  if (Number.isFinite(duration) && duration > 0) {
    const timeout = setTimeout(() => {
      toastTimeouts.delete(id);
      dismiss();
    }, duration);
    toastTimeouts.set(id, timeout);
  }

  return {
    id,
    dismiss,
    update: (p: ToasterToast) => dispatch({ type: 'UPDATE_TOAST', toast: { ...p, id } }),
  };
}

function useToast() {
  const [state, setState] = React.useState<State>(memoryState);

  React.useEffect(() => {
    listeners.push(setState);
    return () => {
      const index = listeners.indexOf(setState);
      if (index > -1) listeners.splice(index, 1);
    };
  }, []);

  return {
    ...state,
    toast,
    dismiss: (toastId?: string) => dispatch({ type: 'DISMISS_TOAST', toastId }),
  };
}

export { useToast, toast };
