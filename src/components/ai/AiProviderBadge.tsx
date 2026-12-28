/**
 * ============================================================
 * FILE: src/components/ai/AiProviderBadge.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * AiProviderBadge.tsx
 *
 * Visual indicator and toggle for the dual-AI provider architecture.
 * Shows whether Firebase AI Logic SDK (PATH A) or the Gemini proxy
 * (PATH B) is currently selected.  Designed to embed in any AI panel.
 */
import React, { useState, useEffect, useId, useRef, useCallback } from 'react';
import { Cpu, Cloud, Zap, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AiProvider } from '@/lib/firebaseAi';
import { firebaseAi } from '@/lib/firebaseAi';
import { usePopupKeyboard } from '@/hooks/usePopupKeyboard';

interface AiProviderBadgeProps {
  /** Currently selected provider. */
  provider: AiProvider;
  /** Called when the user switches provider. */
  onChange?: (p: AiProvider) => void;
  /** Whether to render an interactive dropdown (default false = display-only). */
  interactive?: boolean;
  className?: string;
}

const PROVIDERS: { value: AiProvider; label: string; sublabel: string }[] = [
  {
    value: 'firebase-ai',
    label: 'Firebase AI Logic',
    sublabel: 'On-device → Cloud SDK',
  },
  {
    value: 'proxy',
    label: 'Gemini Proxy',
    sublabel: '/api/gemini server',
  },
];

export const AiProviderBadge: React.FC<AiProviderBadgeProps> = ({
  provider,
  onChange,
  interactive = false,
  className,
}) => {
  const [open, setOpen] = useState(false);
  const [onDeviceCapable, setOnDeviceCapable] = useState(false);
  const badgeDescId = useId();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  const { onKeyDown: handleListboxKeyDown } = usePopupKeyboard({
    isOpen: interactive && open,
    onClose: handleClose,
    containerRef: listboxRef,
    triggerRef,
    itemSelector: '[role="option"]',
    initialFocusStrategy: 'selected-or-first',
  });

  useEffect(() => {
    const meta = firebaseAi.getMetadata();
    setOnDeviceCapable(meta.onDeviceCapable);
  }, []);

  const current = PROVIDERS.find((p) => p.value === provider) ?? PROVIDERS[0];
  const isFirebaseAi = provider === 'firebase-ai';

  const badge = (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => interactive && setOpen((v) => !v)}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
          isFirebaseAi
            ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300'
            : 'bg-muted text-fg-secondary',
          interactive && 'cursor-pointer hover:bg-primary-200 dark:hover:bg-primary-800/60',
          className,
        )}
        aria-describedby={badgeDescId}
        aria-haspopup={interactive ? 'listbox' : undefined}
        aria-expanded={interactive ? open : undefined}
        aria-controls={interactive ? listboxId : undefined}
      >
        {isFirebaseAi ? (
          onDeviceCapable ? (
            <Cpu className="h-3 w-3" aria-hidden />
          ) : (
            <Zap className="h-3 w-3" aria-hidden />
          )
        ) : (
          <Cloud className="h-3 w-3" aria-hidden />
        )}
        <span>{current.label}</span>
        {onDeviceCapable && isFirebaseAi && (
          <span className="text-[10px] font-normal opacity-70">· on-device</span>
        )}
        {interactive && <ChevronDown className="h-3 w-3 opacity-60" aria-hidden />}
      </button>
      <span id={badgeDescId} className="sr-only">
        {`AI provider${interactive ? '. Click to change' : ''}`}
      </span>
    </>
  );

  if (!interactive) return badge;

  return (
    <div className="relative inline-block">
      {badge}
      {open && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          {/* Dropdown */}
          <ul
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            aria-label="Select AI provider"
            onKeyDown={handleListboxKeyDown}
            className={cn(
              'absolute left-0 top-full z-50 mt-1 min-w-[200px] rounded-xl border',
              'border-border-default',
              'bg-elevated',
              'shadow-lg shadow-surface-900/10 dark:shadow-surface-900/40',
              'py-1',
            )}
          >
            {PROVIDERS.map((p) => (
              <li key={p.value} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={p.value === provider}
                  onClick={() => {
                    onChange?.(p.value);
                    setOpen(false);
                  }}
                  className={cn(
                    'flex w-full cursor-pointer flex-col px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring',
                    'hover:bg-muted',
                    p.value === provider && 'text-primary-600 dark:text-primary-400',
                  )}
                >
                  <span className="font-medium">{p.label}</span>
                  <span className="text-xs text-fg-secondary">
                    {p.sublabel}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default AiProviderBadge;
