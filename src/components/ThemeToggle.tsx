/**
 * ============================================================
 * FILE: src/components/ThemeToggle.tsx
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
 * ============================================================
 * FILE: src/components/ThemeToggle.tsx
 * PURPOSE:
 *   Three-state theme switcher (light / dark / system) rendered as a
 *   segmented button group for the app shell.
 *
 * RESPONSIBILITIES:
 *   - Renders Sun, Moon, and Monitor buttons for the three modes.
 *   - Reflects the active theme from ThemeContext and calls `setTheme`
 *     on click, using `default` variant for the active mode and `ghost`
 *     for inactive ones.
 *
 * ARCHITECTURE ROLE:
 *   Consumed in top navigation/header chrome; pairs with the design
 *   system's surface/focus-ring tokens defined in `src/index.css`.
 *
 * KEY ELEMENTS:
 *   - `ThemeToggle` — React.FC (named export).
 *
 * DEPENDENCIES:
 *   - react
 *   - `useTheme` from '@/contexts/ThemeContext'
 *   - `Button` from '@/components/ui/Button'
 *   - lucide-react (Sun, Moon, Monitor)
 *
 * DATA FLOW:
 *   Input:
 *     `theme` from ThemeContext.
 *   Output:
 *     `setTheme('light' | 'dark' | 'system')` on button click.
 *
 * CHANGE NOTES:
 *   - Active button uses `variant="default"`, inactive `variant="ghost"`.
 *
 * AI AGENT NOTES:
 *   - Theme persistence is owned by ThemeContext; do not duplicate it.
 *   - Follow design-system surface tokens; avoid raw white/black classes.
 * ============================================================
 */

import React from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { Button } from '@/components/ui/Button';
import { Sun, Moon, Monitor } from 'lucide-react';

export const ThemeToggle: React.FC = () => {
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex items-center gap-1 p-1 bg-surface-100 rounded-lg">
      <Button
        variant={theme === 'light' ? 'default' : 'ghost'}
        size="sm"
        onClick={() => setTheme('light')}
        className="h-8 w-8 p-0"
      >
        <Sun className="h-4 w-4" />
      </Button>
      <Button
        variant={theme === 'dark' ? 'default' : 'ghost'}
        size="sm"
        onClick={() => setTheme('dark')}
        className="h-8 w-8 p-0"
      >
        <Moon className="h-4 w-4" />
      </Button>
      <Button
        variant={theme === 'system' ? 'default' : 'ghost'}
        size="sm"
        onClick={() => setTheme('system')}
        className="h-8 w-8 p-0"
      >
        <Monitor className="h-4 w-4" />
      </Button>
    </div>
  );
};
