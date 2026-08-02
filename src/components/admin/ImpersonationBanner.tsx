import React, { useState } from 'react';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useAuth } from '@/contexts/AuthContext';
import { LogOut, ShieldAlert, Loader2, UserCheck, Lock, Eye } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export const ImpersonationBanner = () => {
  const { isImpersonating, stopImpersonation, impersonatingAdminUid, impersonatorRole, isReadOnly } = useImpersonation();
  const { user } = useAuth();
  const [isStopping, setIsStopping] = useState(false);

  if (!isImpersonating) return null;

  const handleStop = async () => {
    setIsStopping(true);
    try {
      await stopImpersonation();
    } catch (e) {
      console.error('Failed to stop impersonation session:', e);
      setIsStopping(false);
    }
  };

  const impersonatedIdentifier = user?.displayName || user?.email || user?.uid || 'Target User';

  return (
    <div 
      id="impersonation-notification-bar"
      className="w-full shrink-0 z-50 bg-gradient-to-r from-amber-600 via-rose-600 to-amber-600 text-white shadow-lg border-b border-rose-700/60 font-sans transition-all duration-300"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-col sm:flex-row items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center justify-center bg-black/20 rounded-lg p-1.5 shrink-0 border border-white/20 shadow-inner">
            <ShieldAlert className="w-5 h-5 text-amber-200 animate-pulse" />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-xs min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="bg-amber-950/60 text-amber-200 border border-amber-400/30 px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shrink-0">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-ping" />
                Impersonating Session
              </span>
              {isReadOnly && (
                <span className="bg-zinc-900/60 text-zinc-200 border border-zinc-500/40 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5 text-zinc-300" />
                  Read-Only
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 truncate">
              <UserCheck className="w-3.5 h-3.5 text-amber-200 shrink-0" />
              <span className="font-semibold text-white truncate" title={impersonatedIdentifier}>
                {impersonatedIdentifier}
              </span>
              {impersonatingAdminUid && (
                <span className="text-[11px] text-amber-100/80 font-mono hidden md:inline">
                  (Admin: {impersonatingAdminUid}{impersonatorRole ? ` • ${impersonatorRole}` : ''})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden lg:inline-flex items-center gap-1 text-[10px] uppercase font-mono text-amber-100/70 bg-black/10 px-2 py-1 rounded">
            <Eye className="w-3 h-3 text-amber-300" />
            Audit Logging Active
          </span>

          <Button
            variant="outline"
            size="sm"
            onClick={handleStop}
            disabled={isStopping}
            className="bg-white text-rose-950 hover:bg-rose-50 border-white shadow-md font-bold text-xs h-8 px-3 gap-1.5 transition-all transform active:scale-95 cursor-pointer"
            id="end-impersonation-btn"
          >
            {isStopping ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-700" />
                <span>Ending...</span>
              </>
            ) : (
              <>
                <LogOut className="w-3.5 h-3.5 text-rose-700" />
                <span>End Impersonation</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
};

