'use client';
/**
 * ============================================================
 * FILE: src/components/workspace/CollapsibleSidebar.tsx
 * PURPOSE:
 *   Primary left-hand navigation rail for the GIS workspace. Groups
 *   routes into collapsible sections (Spatial Suite, Pipelines &
 *   Work, Studio & Save, Administration) and supports collapsing to
 *   an icon rail. Locks navigation entries that require sign-in and
 *   hides admin-only sections from non-admin users.
 *
 * RESPONSIBILITIES:
 *   - Render grouped NavLink navigation with expand/collapse state
 *   - Gate entries behind auth state and admin role
 *   - Render the user session card and SignOutButton
 *
 * ARCHITECTURE ROLE:
 *   Layout component composed by WorkspaceLayout; used both in the
 *   desktop rail and inside the mobile drawer.
 *
 * KEY ELEMENTS:
 *   - CollapsibleSidebar (React.FC component)
 *   - navGroups / bottomNavItems route config arrays
 *
 * DEPENDENCIES:
 *   - react-router (NavLink, useLocation)
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react icons
 *   - @/lib/utils (cn), @/contexts/AuthContext, @/contexts/useProfile
 *   - ../auth/SignOutButton
 *
 * DATA FLOW:
 *   Input:
 *     isCollapsed: boolean, onToggle: () => void, className?: string
 *   Output:
 *     Rendered motion.aside navigation rail
 *
 * CHANGE NOTES:
 *   - 'use client' directive must remain line 1.
 *   - Locked items point to '#' when the user is not signed in.
 *   - Accessibility: increased category header and user email contrast to text-surface-400 for WCAG AA compliance.
 *
 * AI AGENT NOTES:
 *   - Admin section visibility depends on isAdmin from useProfile.
 * ============================================================
 */
import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { 
  type LucideIcon,
  Map, 
  Globe, 
  LineChart, 
  FolderKanban, 
  CheckSquare, 
  ChevronLeft, 
  ChevronRight,
  User,
  Database,
  Building2,
  Lock,
  Layers,
  MessageSquare,
  Bookmark,
  Bell,
  MapPin,
  Pencil,
  Users,
  Shield,
  LayoutGrid,
  ChevronDown
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { SignOutButton } from '../auth/SignOutButton';

interface CollapsibleSidebarProps {
  isCollapsed: boolean;
  onToggle: () => void;
  className?: string;
}

export const CollapsibleSidebar: React.FC<CollapsibleSidebarProps> = ({
  isCollapsed,
  onToggle,
  className
}) => {
  const { user } = useAuth();
  const { isAdmin } = useProfile();
  const location = useLocation();

  // Collapsible navigational grouping state (Miller's Law)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    spatial: true,
    pipelines: false,
    studio: false,
    management: false
  });

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups(prev => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  };

  // Nav Groups structured cleanly (Chunking)
  const navGroups = [
    {
      key: 'spatial',
      label: 'Spatial Suite',
      items: [
        { to: '/app/map', icon: Map, label: 'Interactive Map', public: true },
        { to: '/app/map3d', icon: Globe, label: '3D Explorer', public: true },
        { to: '/app/areas', icon: Layers, label: 'Areas & Precincts', public: false },
      ]
    },
    {
      key: 'pipelines',
      label: 'Pipelines & Work',
      items: [
        { to: '/app/analytics', icon: LineChart, label: 'Market Analytics', public: true },
        { to: '/app/deals', icon: FolderKanban, label: 'Deal Board', public: false },
        { to: '/app/projects', icon: FolderKanban, label: 'Projects', public: false },
        { to: '/app/tasks', icon: CheckSquare, label: 'Tasks & Checklists', public: false },
      ]
    },
    {
      key: 'studio',
      label: 'Studio & Save',
      items: [
        { to: '/app/drawings', icon: Pencil, label: 'Drawings', public: false },
        { to: '/app/annotations', icon: MessageSquare, label: 'Notes', public: false },
        { to: '/app/bookmarks', icon: Bookmark, label: 'Bookmarks', public: false },
        { to: '/app/saved-maps', icon: MapPin, label: 'Saved Maps', public: false },
        { to: '/app/watchlists', icon: Bell, label: 'Alert Watchlists', public: false },
        { to: '/app/verification', icon: CheckSquare, label: 'Feature Verifier', public: false },
      ]
    },
    {
      key: 'management',
      label: 'Administration',
      adminOnly: true,
      items: [
        { to: '/app/team', icon: Users, label: 'Organization Team', public: false },
        { to: '/app/roles', icon: Shield, label: 'Roles & Security', public: false },
        { to: '/app/permissions', icon: Lock, label: 'Permissions Catalog', public: false },
        { to: '/app/settings', icon: LayoutGrid, label: 'Org Settings', public: false },
      ]
    }
  ];

  const bottomNavItems: Array<{ to: string; icon: LucideIcon; label: string }> = [
    { to: '/sources', icon: Database, label: 'Source Catalog' },
    { to: '/app/profile', icon: User, label: 'Profile Settings' },
  ];

  return (
    <motion.aside
      id="workspace-sidebar"
      aria-label="Workspace Sidebar"
      initial={{ width: isCollapsed ? 64 : 260 }}
      animate={{ width: isCollapsed ? 64 : 260 }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      className={cn(
        "relative flex flex-col h-full bg-surface-950 border-r border-surface-900 text-surface-300 select-none z-30 font-sans shadow-2xl shrink-0",
        className
      )}
    >
      {/* Brand Header */}
      <div className="flex items-center justify-between h-16 px-4 border-b border-surface-900 shrink-0 bg-surface-950/50">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="w-8 h-8 rounded-md bg-emerald-600 flex items-center justify-center text-white shrink-0 relative overflow-hidden group">
            <div className="absolute inset-0 bg-gradient-to-tr from-emerald-600 to-cyan-500 opacity-80 group-hover:scale-110 transition-transform duration-300" />
            <Building2 className="h-4.5 w-4.5 z-10 text-emerald-50" />
          </div>
          
          <AnimatePresence initial={false}>
            {!isCollapsed && (
              <motion.div
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.15 }}
                className="flex flex-col font-display leading-tight shrink-0"
              >
                <span className="font-bold text-xs tracking-wider text-white">
                  CAPEWISE GIS
                </span>
                <span className="font-mono text-[9px] uppercase tracking-widest text-surface-500 mt-0.5">
                  SYSTEM PORTAL
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Toggle Collapse Button Desktop */}
        <button
          onClick={onToggle}
          id="toggle-sidebar-button"
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden md:flex p-1.5 rounded-lg bg-surface-900/60 border border-surface-800 hover:bg-surface-800 text-surface-400 hover:text-white transition-all cursor-pointer shadow-sm"
        >
          {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Main Navigation - Miller's Law enforced (grouped cleanly) */}
      <div className="flex-1 py-4 px-3 flex flex-col gap-2.5 overflow-y-auto overflow-x-hidden Scrollbar-thin">
        {navGroups.map((group) => {
          if (group.adminOnly && !isAdmin) return null;
          
          const isOpen = expandedGroups[group.key] || isCollapsed; // Auto open when collapsed for simplified hovers
          
          return (
            <div key={group.key} className="flex flex-col gap-0.5">
              {/* Category Header */}
              {!isCollapsed ? (
                <button
                  onClick={() => toggleGroup(group.key)}
                  className="w-full flex items-center justify-between px-2 py-1 text-left text-surface-300 hover:text-surface-100 transition-colors cursor-pointer"
                >
                  <span className="font-mono text-[9px] uppercase tracking-widest font-bold text-surface-300">
                    {group.label}
                  </span>
                  <ChevronDown className={cn("w-3 h-3 transition-transform duration-200 text-surface-300", expandedGroups[group.key] ? "rotate-180" : "")} />
                </button>
              ) : (
                <div className="h-px bg-surface-900 my-1.5" />
              )}

              {/* Group items wrapper with height animation */}
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={isCollapsed ? { opacity: 1, height: 'auto' } : { opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.18 }}
                    className="overflow-hidden flex flex-col gap-0.5 mt-1"
                  >
                    {group.items.map((item) => {
                      const isLocked = !user && !item.public;
                      const isActive = location.pathname === item.to;

                      return (
                        <NavLink
                          key={item.to}
                          to={isLocked ? '#' : item.to}
                          className={cn(
                            "relative flex items-center gap-3 rounded-lg py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden",
                            isCollapsed ? "px-0 justify-center h-10 w-10 mx-auto" : "px-3.5",
                            isActive 
                              ? "bg-surface-900/90 text-white border-l-2 border-emerald-500 rounded-l-none" 
                              : "hover:bg-surface-900/45 text-surface-400 hover:text-surface-100",
                            isLocked ? "cursor-not-allowed opacity-40 hover:bg-transparent" : "cursor-pointer"
                          )}
                          title={isLocked ? "Sign in required" : item.label}
                        >
                          {/* Inner soft glow */}
                          {isActive && (
                            <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/5 to-cyan-500/5 pointer-events-none" />
                          )}

                          <item.icon className={cn(
                            "h-4 w-4 shrink-0 z-10 transition-colors",
                            isActive ? "text-emerald-400" : "text-surface-400 group-hover:text-surface-200"
                          )} />

                          <AnimatePresence initial={false}>
                            {!isCollapsed && (
                              <motion.span
                                initial={{ opacity: 0, width: 0 }}
                                animate={{ opacity: 1, width: 'auto' }}
                                exit={{ opacity: 0, width: 0 }}
                                transition={{ duration: 0.12 }}
                                className="z-10 truncate tracking-wide flex-1 text-xs"
                              >
                                {item.label}
                              </motion.span>
                            )}
                          </AnimatePresence>

                          {/* Lock Indicator */}
                          {isLocked && !isCollapsed && (
                            <Lock className="w-3 h-3 text-surface-700 ml-auto shrink-0 z-10" />
                          )}
                        </NavLink>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {/* User Session Block / Footer */}
      <div className="p-3 border-t border-surface-900 bg-surface-950/70 shrink-0 flex flex-col gap-2.5">
        
        {/* Bottom utility links catalog */}
        <div className="flex flex-col gap-0.5 mb-1.5">
          {bottomNavItems.map((item) => {
            const isActive = location.pathname === item.to;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cn(
                  "relative flex items-center gap-3 rounded-lg py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden",
                  isCollapsed ? "px-0 justify-center h-10 w-10 mx-auto" : "px-3.5",
                  isActive 
                    ? "bg-surface-900 text-white border-l-2 border-cyan-500 rounded-l-none"
                    : "hover:bg-surface-900/30 text-surface-400 hover:text-surface-100",
                  "cursor-pointer"
                )}
                title={item.label}
              >
                <item.icon className={cn(
                  "h-4 w-4 shrink-0 z-10 transition-colors",
                  isActive ? "text-cyan-400" : "text-surface-400 group-hover:text-surface-200"
                )} />

                <AnimatePresence initial={false}>
                  {!isCollapsed && (
                    <motion.span
                      initial={{ opacity: 0, width: 0 }}
                      animate={{ opacity: 1, width: 'auto' }}
                      exit={{ opacity: 0, width: 0 }}
                      transition={{ duration: 0.12 }}
                      className="z-10 truncate tracking-wide flex-1 text-xs"
                    >
                      {item.label}
                    </motion.span>
                  )}
                </AnimatePresence>
              </NavLink>
            );
          })}
        </div>

        {/* User Card */}
        <div className={cn(
          "flex items-center gap-3 border-t border-surface-900/60 pt-2.5",
          isCollapsed ? "justify-center" : "px-1 text-left"
        )}>
          {user?.photoURL ? (
            <img 
              src={user.photoURL} 
              alt={user.displayName || 'Profile'} 
              className="w-8 h-8 rounded-full border border-surface-800 object-cover shrink-0" 
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-surface-900 border border-surface-800 text-emerald-400 flex items-center justify-center text-xs font-semibold shrink-0">
              {user?.displayName?.charAt(0) || user?.email?.charAt(0) || 'U'}
            </div>
          )}

          <AnimatePresence initial={false}>
            {!isCollapsed && (
              <motion.div
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.12 }}
                className="flex flex-col min-w-0"
              >
                <span className="text-xs font-semibold text-surface-200 truncate leading-none mb-1">
                  {user?.displayName || 'Advisory Agent'}
                </span>
                <span className="text-[10px] font-mono text-surface-300 truncate lowercase">
                  {user?.email || 'portal-default@capewise.gov'}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Quick actions or Sign Out */}
        {user && !isCollapsed && (
          <SignOutButton className="w-full justify-start text-surface-200 hover:text-red-400" />
        )}
      </div>
    </motion.aside>
  );
};
