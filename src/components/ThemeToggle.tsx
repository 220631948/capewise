/**
 * ============================================================
 * FILE: src/components/ThemeToggle.tsx
 * PURPOSE:
 *   Reusable, accessible theme toggle component. Switches the entire
 *   application between Light and Dark modes immediately. Supports both
 *   a 1-click header button toggle (default) and a 3-way segmented control.
 *
 * RESPONSIBILITIES:
 *   - Provide 1-click toggle between light and dark mode for header chrome.
 *   - Resolve system preference state when in 'system' mode.
 *   - Provide accessible labels, aria states (aria-label, aria-pressed, title),
 *     and keyboard focus indicators adhering to WCAG 2.2 AA.
 *   - Support optional segmented variant for settings/profile contexts.
 *
 * ARCHITECTURE ROLE:
 *   Global UI component consumed by AppLayout.tsx in top navbar and available
 *   across the app. Shares state with ThemeContext and ProfilePage.
 *
 * KEY ELEMENTS:
 *   - ThemeToggle — React.FC<ThemeToggleProps> (named export)
 *   - ThemeToggleProps — { variant?: 'button' | 'segmented', className?: string }
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useCallback)
 *   - useTheme from '@/contexts/ThemeContext'
 *   - lucide-react (Sun, Moon, Monitor)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     `theme` and `setTheme` from ThemeContext; optional variant prop.
 *   Output:
 *     Calls `setTheme('light' | 'dark' | 'system')` on user interaction.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added 1-click header toggle button (44x44px minimum target,
 *     accessible aria-label, Sun/Moon icon swap with WCAG AA contrast).
 *   - Preserved segmented variant for backwards compatibility.
 *   - Added system preference detection for seamless 1-click flipping.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and focus-ring tokens only.
 *   - Never hardcode raw hex or non-standard Tailwind shades.
 *   - Minimum touch target is 44px to satisfy WCAG 2.5.5 / 2.5.8.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { Sun, Moon, Monitor } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ThemeToggleProps {
  variant?: 'button' | 'segmented';
  className?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  variant = 'button',
  className = '',
}) => {
  const { theme, setTheme } = useTheme();
  const [systemIsDark, setSystemIsDark] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemIsDark(mediaQuery.matches);

    const handler = (e: MediaQueryListEvent) => {
      setSystemIsDark(e.matches);
    };

    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, []);

  const isDarkEffective = theme === 'dark' || (theme === 'system' && systemIsDark);

  const handleToggle = useCallback(() => {
    // If currently dark (either explicit dark or system dark), switch to light.
    // Otherwise switch to dark.
    setTheme(isDarkEffective ? 'light' : 'dark');
  }, [isDarkEffective, setTheme]);

  if (variant === 'segmented') {
    return (
      <div 
        role="radiogroup" 
        aria-label="Select color theme" 
        className={cn("flex items-center gap-1 p-1 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700", className)}
      >
        <button
          type="button"
          role="radio"
          aria-checked={theme === 'light'}
          aria-label="Light mode"
          title="Light mode"
          onClick={() => setTheme('light')}
          className={cn(
            "min-h-[36px] min-w-[36px] p-1.5 rounded-md flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            theme === 'light'
              ? "bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-50 shadow-xs font-semibold"
              : "text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 hover:bg-surface-50/50 dark:hover:bg-surface-900/50"
          )}
        >
          <Sun className="h-4 w-4" />
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={theme === 'dark'}
          aria-label="Dark mode"
          title="Dark mode"
          onClick={() => setTheme('dark')}
          className={cn(
            "min-h-[36px] min-w-[36px] p-1.5 rounded-md flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            theme === 'dark'
              ? "bg-surface-50 dark:bg-surface-900 text-state-warning shadow-xs font-semibold"
              : "text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 hover:bg-surface-50/50 dark:hover:bg-surface-900/50"
          )}
        >
          <Moon className="h-4 w-4" />
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={theme === 'system'}
          aria-label="System default theme"
          title="System default theme"
          onClick={() => setTheme('system')}
          className={cn(
            "min-h-[36px] min-w-[36px] p-1.5 rounded-md flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            theme === 'system'
              ? "bg-surface-50 dark:bg-surface-900 text-primary-500 shadow-xs font-semibold"
              : "text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 hover:bg-surface-50/50 dark:hover:bg-surface-900/50"
          )}
        >
          <Monitor className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={isDarkEffective ? "Switch to light theme (currently dark)" : "Switch to dark theme (currently light)"}
      aria-pressed={isDarkEffective}
      title={isDarkEffective ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2.5 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 hover:bg-surface-100 dark:hover:bg-surface-700 text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-50 relative transition-all duration-150 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0 group",
        className
      )}
    >
      {isDarkEffective ? (
        <Sun className="h-4 w-4 text-state-warning group-hover:text-state-warning transition-transform group-hover:rotate-45 group-active:scale-110 duration-200" />
      ) : (
        <Moon className="h-4 w-4 text-surface-600 dark:text-surface-300 group-hover:text-surface-900 dark:group-hover:text-surface-50 transition-transform group-hover:-rotate-12 group-active:scale-110 duration-200" />
      )}
      <span className="sr-only">
        {isDarkEffective ? "Switch to light theme" : "Switch to dark theme"}
      </span>
    </button>
  );
};
