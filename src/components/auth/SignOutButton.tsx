/**
 * ============================================================
 * FILE: src/components/auth/SignOutButton.tsx
 * PURPOSE:
 *   Renders a lightweight sign-out button that terminates the Firebase
 *   auth session and navigates the user back to the sign-in page.
 *
 * RESPONSIBILITIES:
 *   - Invoke useAuth().logout() on click.
 *   - Navigate to '/signin' after a successful logout.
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
 *   - @/components/ui (Button), lucide-react (LogOut).
 *
 * DATA FLOW:
 *   Input:
 *     Optional className prop.
 *   Output:
 *     Button click triggers logout + navigation.
 *
 * CHANGE NOTES:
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
import { Button } from '@/components/ui';
import { LogOut } from 'lucide-react';

export const SignOutButton: React.FC<{ className?: string }> = ({ className }) => {
  const { logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    try {
      await logout();
      navigate('/signin');
    } catch (error) {
      console.error('[SignOutButton] Session termination failed:', error);
    }
  };

  return (
    <Button
      variant="ghost"
      onClick={handleSignOut}
      aria-label="Sign Out Session"
      className={`flex items-center gap-2 text-[11px] font-medium text-surface-700 dark:text-surface-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-950/15 transition-all cursor-pointer border border-transparent ${className || ''}`}
    >
      <LogOut className="w-3.5 h-3.5 shrink-0" />
      <span>Sign Out Session</span>
    </Button>
  );
};
