/**
 * ============================================================
 * FILE: src/hooks/useDebouncedValue.ts
 * PURPOSE:
 *   Effect-driven debounce hook that schedules value updates strictly inside
 *   useEffect (never during render), preventing React 19 unmounted-fiber
 *   state-update warnings under Suspense or StrictMode.
 *
 * RESPONSIBILITIES:
 *   - Return the initial value synchronously on mount without starting timers
 *   - Compare serialized value keys so fresh object literals with identical
 *     payloads do not re-trigger timers across unrelated renders
 *   - Clean up pending timers deterministically on unmount or dependency change
 *
 * ARCHITECTURE ROLE:
 *   Shared client hook replacing render-phase debounce timers across map
 *   persistence and search inputs.
 *
 * KEY ELEMENTS:
 *   - useDebouncedValue<T>(value, delayMs)
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useRef)
 * ============================================================
 */
import { useEffect, useRef, useState } from 'react';

function serializeDebounceKey(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return `s:${value}`;
  if (typeof value === 'number' || typeof value === 'boolean') return `p:${String(value)}`;
  try {
    return `j:${JSON.stringify(value)}`;
  } catch {
    return `o:${String(value)}`;
  }
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  const latestValueRef = useRef<T>(value);
  latestValueRef.current = value;

  const valueKey = serializeDebounceKey(value);
  const committedKeyRef = useRef<string>(valueKey);

  useEffect(() => {
    if (valueKey === committedKeyRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      committedKeyRef.current = valueKey;
      setDebounced(latestValueRef.current);
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [valueKey, delayMs]);

  return debounced;
}
