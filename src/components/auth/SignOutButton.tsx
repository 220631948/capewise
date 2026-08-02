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
      className={`flex items-center gap-2 text-[11px] font-medium text-zinc-400 hover:text-red-400 hover:bg-red-950/15 transition-all cursor-pointer border border-transparent ${className || ''}`}
    >
      <LogOut className="w-3.5 h-3.5 shrink-0" />
      <span>Sign Out Session</span>
    </Button>
  );
};
