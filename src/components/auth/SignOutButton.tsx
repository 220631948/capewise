/**
 * ============================================================
 * FILE: src/components/auth/SignOutButton.tsx
 * PURPOSE:
 *   Renders a lightweight sign-out button that terminates the Firebase
 *   auth session and navigates the user back to the sign-in page.
 *
 * RESPONSIBILITIES:
 *   - Invoke useAuth().logout() on click.
 *   - Clear any pending auth return-context snapshot in sessionStorage.
 *   - Navigate to '/sign-in' after a successful logout without setting returnTo.
 *   - Log failures to the console without crashing the UI.
 *
 * ARCHITECTURE ROLE:
 *   Small reusable auth control used wherever session termination is needed.
 *
 * KEY ELEMENTS:
 *   - SignOutButton (exported React.FC) accepting an optional className.
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (useAuth.logout), react-router (useNavigate).
 *   - @/components/ui/Button (Button), lucide-react (LogOut).
 *
 * DATA FLOW:
 *   Input:
 *     Optional className prop.
 *   Output:
 *     Button click triggers logout + navigation.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Imported Button directly from @/components/ui/Button instead
 *     of the @/components/ui barrel to keep motion/react components out of
 *     CollapsibleSidebar and AppRouteShell.
 *   - 2026-12-30: Clear pending auth return-context snapshot on explicit sign-out
 *     and switch redirect target from legacy /signin alias to canonical /sign-in.
 *   - 2026-11-12: "Sign Out Session"→"Sign out" (aria-label, title, visible text).
 *   - Uses ghost Button variant with red hover styling.
 *   - Accessibility: adaptive text-surface-600 dark:text-surface-400 for WCAG AA contrast on both light headers and dark sidebars.
 *
 * AI AGENT NOTES:
 *   - No form semantics; standalone button for header/menu placement.
 * ============================================================
 */
import React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/Button';
import { LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clearAuthReturnContext } from '@/utils/authReturnContext';

export interface SignOutButtonProps {
  className?: string;
  isCollapsed?: boolean;
}

export const SignOutButton: React.FC<SignOutButtonProps> = ({ className, isCollapsed = false }) => {
  const { logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    try {
      clearAuthReturnContext();
      await logout();
      navigate('/sign-in');
    } catch (error) {
      console.error('[SignOutButton] Session termination failed:', error);
    }
  };

  if (isCollapsed) {
    return (
      <Button
        variant="ghost"
        onClick={handleSignOut}
        aria-label="Sign out"
        title="Sign out"
        className={cn(
          "h-10 w-10 p-0 mx-auto flex items-center justify-center text-surface-500 hover:text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg transition-all cursor-pointer rounded-lg border border-transparent focus-visible:ring-2 focus-visible:ring-focus-ring",
          className
        )}
      >
        <LogOut className="w-4 h-4 shrink-0" />
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      onClick={handleSignOut}
      aria-label="Sign out"
      title="Sign out"
      className={cn(
        "flex items-center gap-2 text-[11px] font-medium text-surface-600 hover:text-state-error hover:bg-state-error/15 dark:hover:bg-state-error-bg transition-all cursor-pointer border border-transparent focus-visible:ring-2 focus-visible:ring-focus-ring",
        className
      )}
    >
      <LogOut className="w-3.5 h-3.5 shrink-0" />
      <span>Sign out</span>
    </Button>
  );
};
