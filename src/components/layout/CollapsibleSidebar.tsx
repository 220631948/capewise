'use client';

/**
 * ============================================================
 * FILE: src/components/layout/CollapsibleSidebar.tsx
 * PURPOSE:
 *   Main workspace sidebar navigation. Provides grouped, collapsible nav
 *   menus that adapt to the user's role (super admin / tenant admin /
 *   general) and browse mode, plus the tenant switcher, user card, and
 *   sign-out control.
 *
 * RESPONSIBILITIES:
 *   - Render role-aware nav groups with expand/collapse state (Miller's Law grouping).
 *   - Gate nav items by RBAC (public flag, roles array, admin status).
 *   - Provide admin browse-mode toggle, tenant switcher, and user session footer.
 *   - Animate collapse to a 64px icon rail.
 *
 * ARCHITECTURE ROLE:
 *   Persistent app shell navigation for the authenticated workspace.
 *
 * KEY ELEMENTS:
 *   - CollapsibleSidebar (exported React.FC) with isCollapsed/onToggle/fluid props.
 *   - navGroups computed per role/browseMode; expandedGroups state.
 *   - Embedded TenantSwitcher and SignOutButton.
 *
 * DEPENDENCIES:
 *   - react-router (NavLink, useLocation); motion/react; lucide-react.
 *   - @/contexts/AuthContext (useAuth), @/contexts/useProfile (role/browse helpers).
 *   - ./TenantSwitcher; ../auth/SignOutButton; @/lib/utils (cn).
 *
 * DATA FLOW:
 *   Input:
 *     isCollapsed, onToggle, className, fluid props; auth/profile context.
 *   Output:
 *     Navigation links; browseMode toggle; context-based rendering.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Aligned sidebar brand header on primary-600 MapPin icon and CapeWise GIS label to match AppLayout; removed animate-spin-slow from Admin Suite Globe icon.
 *   - 2026-12-21: Locked sidebar items (and /app/profile in bottomNavItems) now
 *     route guests to /sign-in with state={{ from: { pathname: item.to, search: '', hash: '' } }}
 *     instead of rendering disabled buttons; added optional onNavigate callback to
 *     close mobile drawers and passed return location state from footer Sign In.
 *   - 2026-11-12: Brand text "CAPEWISE GIS SYSTEM PORTAL"→"CapeWise / Cape Town property intelligence".
 *   - Begins with a 'use client'; directive (must stay line 1).
 *   - 2026-10-28 (B3): reverted the interim neutral-900/800 dark pin to the auto-flipping
 *     surface ramp (bg-surface-50 dark:bg-surface-100). Light theme gets light chrome;
 *     the neutral-* family has no @theme entry and cannot flip. Accents use -600/-700 in
 *     light and dark:-400 pairs because the panel is now light in light mode.
 *   - Locked (unauthenticated) items render disabled with a lock icon.
 *   - Super admin and tenant admin suites are role-switched via browseMode.
 *   - Accessibility: meta labels sit at text-surface-500/600 on the surface panel; surface-500
 *     fails AA at 10px on tinted cards, so ensure any added meta text uses surface-600.
 *   - Collapse toggle: min-h 44px + focus-visible:ring-2 focus-ring (2026-09)
 *   - TRACK R2: verification removed from Studio; data-status + verification live in admin-gated Diagnostics Lab (routes preserved)
 *   - TRACK R3: added Command Center (/app/dashboard) + Compare Selected (/app/compare) to Pipelines (orphan discovery fix, no new routes)
 *   - TRACK R4: added Library — All Saved (/app/library); 5 Studio routes kept as deep-links
 *   - 2026-09-03: Consolidated standard navigation groups into Spatial & Planning, Pipelines & Work,
 *     and Workspace Library; merged fragmented sub-page links into unified Library workspace.
 *   - 2026-09-13: Added `fluid?: boolean` prop supporting zero-shift integration into
 *     react-resizable-panels horizontal Group panel (id="sidebar").
 *
 * AI AGENT NOTES:
 *   - Large presentational shell; route list is static per role group.
 *   - Toggle button 44px touch target; focus ring via --focus-ring token.
 *   - Hide-not-delete: never delete routes/files for dedup; use sidebar hide/gate + Navigate redirects only.
 *   - Lab group is adminOnly; standard users reach diagnostics via direct URL (preserved routes).
 * ============================================================
 */
import React, { useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import {
  type LucideIcon,
  Map,
  MapPin,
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
  Users,
  Shield,
  LayoutGrid,
  LayoutDashboard,
  Library,
  ChevronDown,
  HelpCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { TenantSwitcher } from './TenantSwitcher';
import { SignOutButton } from '../auth/SignOutButton';
import { Button } from '@/components/ui/Button';

interface CollapsibleSidebarProps {
  isCollapsed: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
  className?: string;
  fluid?: boolean;
}

export const CollapsibleSidebar: React.FC<CollapsibleSidebarProps> = ({
  isCollapsed,
  onToggle,
  onNavigate,
  className,
  fluid = false,
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { profile, isAdmin, isSuperAdmin, isTenantAdmin, browseMode, toggleBrowseMode } =
    useProfile();
  const location = useLocation();

  // Collapsible navigational grouping state (Miller's Law)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    spatial: true,
    pipelines: false,
    studio: false,
    lab: false,
    superadmin: true,
    tenantadmin: true,
  });

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  // Nav Groups structured cleanly (Chunking) - altered dynamically depending on Role and BrowseMode
  let navGroups: Array<{
    key: string;
    label: string;
    adminOnly?: boolean;
    items: Array<{
      to: string;
      icon: LucideIcon;
      label: string;
      public: boolean;
      roles?: string[]; // RBAC restriction array
    }>;
  }>;

  if (isSuperAdmin && browseMode === 'admin') {
    navGroups = [
      {
        key: 'superadmin',
        label: 'Super Admin Suite',
        items: [
          {
            to: '/app/admin-dashboard',
            icon: LayoutGrid,
            label: 'SuperAdmin Dashboard',
            public: false,
          },
          { to: '/app/admin-tenants', icon: Building2, label: 'Tenants Directory', public: false },
          { to: '/app/admin-users', icon: Users, label: 'All Platform Users', public: false },
          { to: '/app/admin-roles', icon: Shield, label: 'Security & Roles', public: false },
          {
            to: '/app/admin-impersonation-logs',
            icon: Database,
            label: 'Impersonation Logs',
            public: false,
          },
        ],
      },
    ];
  } else if (isTenantAdmin && browseMode === 'admin') {
    navGroups = [
      {
        key: 'tenantadmin',
        label: 'Tenant Admin Suite',
        items: [
          {
            to: '/app/tenant-dashboard',
            icon: LayoutGrid,
            label: 'Tenant Dashboard',
            public: false,
          },
          { to: '/app/team', icon: Users, label: 'Organization Team', public: false },
          { to: '/app/roles', icon: Shield, label: 'Roles & Security', public: false },
          { to: '/app/permissions', icon: Lock, label: 'Permissions Catalog', public: false },
          { to: '/app/settings', icon: LayoutGrid, label: 'Org Settings', public: false },
        ],
      },
    ];
  } else {
    navGroups = [
      {
        key: 'spatial',
        label: 'Spatial & Planning',
        items: [
          { to: '/app/map', icon: Map, label: 'Interactive Map', public: true },
          { to: '/app/planning', icon: Building2, label: 'Planning Observatory', public: false },
          { to: '/app/map3d', icon: Globe, label: '3D Explorer', public: true },
          { to: '/app/areas', icon: Layers, label: 'Areas & Precincts', public: false },
          { to: '/app/appeals', icon: CheckSquare, label: 'Valuation Appeals', public: false },
        ],
      },
      {
        key: 'pipelines',
        label: 'Pipelines & Work',
        items: [
          { to: '/app/dashboard', icon: LayoutDashboard, label: 'Command Center', public: false },
          { to: '/app/deals', icon: FolderKanban, label: 'Deal Board', public: false },
          { to: '/app/projects', icon: FolderKanban, label: 'Projects & Tasks', public: false },
          { to: '/app/analytics', icon: LineChart, label: 'Market Analytics', public: false },
        ],
      },
      {
        key: 'studio',
        label: 'Workspace Library',
        items: [{ to: '/app/library', icon: Library, label: 'Library — All Saved', public: false }],
      },
      {
        key: 'lab',
        label: 'Diagnostics Lab',
        adminOnly: true,
        items: [
          // TRACK R2 (hide-not-delete lab-gate): data-status + verification moved out of Studio group.
          // Routes preserved; sidebar gated to admins (standard users reach via direct URL only).
          { to: '/app/data-status', icon: Database, label: 'Source Health', public: false },
          { to: '/app/verification', icon: CheckSquare, label: 'Diagnostics Lab', public: false },
        ],
      },
    ];
  }

  const bottomNavItems = [
    { to: '/sources', icon: Database, label: 'Source Catalog', public: true },
    { to: '/support', icon: HelpCircle, label: 'Help & Support', public: true },
    { to: '/app/profile', icon: User, label: 'Profile Settings', public: false },
  ];

  const handleLockedItemClick = (targetPath: string) => {
    navigate('/sign-in', {
      state: { from: { pathname: targetPath, search: '', hash: '' } },
    });
    onNavigate?.();
  };

  return (
    <motion.aside
      id="workspace-sidebar"
      aria-label="Workspace Sidebar"
      initial={fluid ? undefined : { width: isCollapsed ? 64 : 260 }}
      animate={fluid ? undefined : { width: isCollapsed ? 64 : 260 }}
      transition={fluid ? undefined : { type: 'spring', stiffness: 300, damping: 30 }}
      className={cn(
        'relative flex flex-col h-full bg-surface-50 dark:bg-surface-100 border-r border-surface-200 dark:border-surface-300 text-surface-900 select-none z-[var(--z-tool-strip,30)] font-sans shadow-2xl',
        fluid ? 'w-full' : 'shrink-0',
        className
      )}
    >
      {/* Brand Header */}
      <div className="flex items-center justify-between h-16 px-4 border-b border-surface-200 dark:border-surface-300 shrink-0 bg-surface-50/50 dark:bg-surface-100/50">
        <Link
          to="/app/map"
          aria-label="CapeWise GIS — go to map"
          className="flex min-h-[44px] items-center gap-3 overflow-hidden rounded-lg hover:opacity-80 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center text-white shrink-0 shadow-sm">
            <MapPin className="h-4.5 w-4.5" aria-hidden="true" />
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
                <span className="font-bold text-sm tracking-tight text-surface-900">
                  CapeWise GIS
                </span>
                <span className="font-mono text-[9px] tracking-widest text-surface-500 mt-0.5">
                  Cape Town property intelligence
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </Link>

        {/* Toggle Collapse Button Desktop */}
        <button
          onClick={onToggle}
          id="toggle-sidebar-button"
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden md:inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-1.5 rounded-lg bg-surface-100/80 dark:bg-surface-200/80 border border-surface-200 dark:border-surface-300 hover:bg-surface-200 dark:hover:bg-surface-300 text-surface-600 hover:text-surface-900 transition-all cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Mode Selector for Admins */}
      {isAdmin && (
        <div className="px-3 pt-3.5 pb-1 shrink-0">
          <div className="p-2.5 w-full rounded-lg bg-surface-100/60 dark:bg-surface-200/60 border border-surface-200/80 dark:border-surface-300/80 flex flex-col gap-2">
            {!isCollapsed && (
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-widest text-surface-500 px-0.5 font-bold">
                <span>View Mode</span>
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded text-[8px] tracking-wide font-semibold',
                    browseMode === 'admin'
                      ? 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/25'
                      : 'bg-state-info/10 text-state-info border border-state-info/25'
                  )}
                >
                  {browseMode === 'admin' ? 'ADMIN PANEL' : 'MAP & GIS'}
                </span>
              </div>
            )}
            <button
              onClick={toggleBrowseMode}
              className={cn(
                'w-full flex items-center gap-2 py-2 px-3 rounded-md text-xs font-semibold cursor-pointer transition-all border shadow-sm',
                isCollapsed ? 'justify-center px-0 h-10 w-10 mx-auto' : 'justify-center',
                browseMode === 'admin'
                  ? 'bg-surface-100 dark:bg-surface-200 hover:bg-surface-200/80 dark:hover:bg-surface-300/80 text-surface-900 border-surface-200/80 dark:border-surface-300/80 hover:text-surface-900'
                  : 'bg-primary-600 hover:bg-primary-500 text-white border-primary-500 shadow-primary-950/20'
              )}
              title={browseMode === 'admin' ? 'Browse as general user' : 'Return to Admin suite'}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {!isCollapsed && (
                <span className="truncate">
                  {browseMode === 'admin' ? 'Browse General Map' : 'Go to Admin Suite'}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Main Navigation - Miller's Law enforced (grouped cleanly) */}
      <nav
        aria-label="Sidebar Navigation"
        className="flex-1 py-4 px-3 flex flex-col gap-2.5 overflow-y-auto overflow-x-hidden Scrollbar-thin"
      >
        {navGroups.map((group) => {
          if (group.adminOnly && !isAdmin) return null;

          const isOpen = expandedGroups[group.key] || isCollapsed; // Auto open when collapsed for simplified hovers

          return (
            <div key={group.key} className="flex flex-col gap-0.5">
              {/* Category Header */}
              {!isCollapsed ? (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={expandedGroups[group.key]}
                  aria-label={`Toggle ${group.label} section`}
                  className="w-full flex items-center justify-between px-2 py-1 text-left text-surface-600 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-md"
                >
                  <span className="font-mono text-[9px] uppercase tracking-widest font-bold text-surface-500">
                    {group.label}
                  </span>
                  <ChevronDown
                    className={cn(
                      'w-3 h-3 transition-transform duration-200 text-surface-500',
                      expandedGroups[group.key] ? 'rotate-180' : ''
                    )}
                  />
                </button>
              ) : (
                <div className="h-px bg-surface-100 dark:bg-surface-200 my-1.5" />
              )}

              {/* Group items wrapper with height animation */}
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={
                      isCollapsed ? { opacity: 1, height: 'auto' } : { opacity: 0, height: 0 }
                    }
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.18 }}
                    className="overflow-hidden flex flex-col gap-0.5 mt-1"
                  >
                    {group.items.map((item) => {
                      const userRole = profile?.role || 'user';
                      const hasAccess =
                        item.public ||
                        isSuperAdmin ||
                        isTenantAdmin ||
                        !item.roles ||
                        item.roles.includes(userRole);

                      if (!hasAccess) return null;

                      const isLocked = !user && !item.public;
                      const isActive = location.pathname === item.to;

                      return (
                        <React.Fragment key={item.to}>
                          {isLocked ? (
                            // Locked (sign-in-required) item: route guests to /sign-in
                            // with return-path state so they land on the requested view after auth.
                            <button
                              key={item.to}
                              type="button"
                              onClick={() => handleLockedItemClick(item.to)}
                              title={`Sign in to access ${item.label}`}
                              aria-label={`${item.label} — sign in required`}
                              className={cn(
                                'relative flex items-center gap-3 rounded-lg py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                                isCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3.5',
                                'cursor-pointer hover:bg-surface-100/60 dark:hover:bg-surface-200/60 text-surface-600 hover:text-surface-900'
                              )}
                            >
                              <item.icon className="h-4 w-4 shrink-0 z-[var(--z-status,10)] transition-colors text-surface-500 group-hover:text-surface-900" />
                              <AnimatePresence initial={false}>
                                {!isCollapsed && (
                                  <motion.span
                                    initial={{ opacity: 0, width: 0 }}
                                    animate={{ opacity: 1, width: 'auto' }}
                                    exit={{ opacity: 0, width: 0 }}
                                    transition={{ duration: 0.12 }}
                                    className="z-[var(--z-status,10)] truncate tracking-wide flex-1 text-xs"
                                  >
                                    {item.label}
                                  </motion.span>
                                )}
                              </AnimatePresence>
                              <Lock
                                className="w-3 h-3 text-surface-500 ml-auto shrink-0 z-[var(--z-status,10)]"
                                aria-hidden="true"
                              />
                            </button>
                          ) : (
                            <NavLink
                              key={item.to}
                              to={item.to}
                              onClick={() => onNavigate?.()}
                              className={cn(
                                'relative flex items-center gap-3 rounded-lg py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden',
                                isCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3.5',
                                isActive
                                  ? 'bg-surface-100/90 dark:bg-surface-200/90 text-surface-900 border-l-2 border-primary-500 rounded-l-none'
                                  : 'hover:bg-surface-100/50 dark:hover:bg-surface-200/50 text-surface-600 hover:text-surface-900'
                              )}
                              title={item.label}
                            >
                              {/* Inner soft glow */}
                              {isActive && (
                                <div className="absolute inset-0 bg-gradient-to-r from-primary-500/10 to-primary-400/5 pointer-events-none" />
                              )}

                              <item.icon
                                className={cn(
                                  'h-4 w-4 shrink-0 z-[var(--z-status,10)] transition-colors',
                                  isActive
                                    ? 'text-primary-600 dark:text-primary-400'
                                    : 'text-surface-500 group-hover:text-surface-900'
                                )}
                              />

                              <AnimatePresence initial={false}>
                                {!isCollapsed && (
                                  <motion.span
                                    initial={{ opacity: 0, width: 0 }}
                                    animate={{ opacity: 1, width: 'auto' }}
                                    exit={{ opacity: 0, width: 0 }}
                                    transition={{ duration: 0.12 }}
                                    className="z-[var(--z-status,10)] truncate tracking-wide flex-1 text-xs"
                                  >
                                    {item.label}
                                  </motion.span>
                                )}
                              </AnimatePresence>

                              {/* Lock Indicator */}
                              {isLocked && !isCollapsed && (
                                <Lock className="w-3 h-3 text-surface-500 ml-auto shrink-0 z-[var(--z-status,10)]" />
                              )}
                            </NavLink>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </nav>

      {/* User Session Block / Footer */}
      <div className="p-3 border-t border-surface-200 dark:border-surface-300 bg-surface-50/90 dark:bg-surface-100/90 shrink-0 flex flex-col gap-2.5">
        {/* Bottom utility links catalog */}
        <div className="flex flex-col gap-0.5 mb-1.5">
          {bottomNavItems.map((item) => {
            const isLocked = !user && !item.public;
            const isActive = location.pathname === item.to;

            if (isLocked) {
              return (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => handleLockedItemClick(item.to)}
                  title={`Sign in to access ${item.label}`}
                  aria-label={`${item.label} — sign in required`}
                  className={cn(
                    'relative flex items-center gap-3 rounded-lg py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    isCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3.5',
                    'cursor-pointer hover:bg-surface-100/60 dark:hover:bg-surface-200/60 text-surface-600 hover:text-surface-900'
                  )}
                >
                  <item.icon className="h-4 w-4 shrink-0 z-[var(--z-status,10)] transition-colors text-surface-500 group-hover:text-surface-900" />
                  <AnimatePresence initial={false}>
                    {!isCollapsed && (
                      <motion.span
                        initial={{ opacity: 0, width: 0 }}
                        animate={{ opacity: 1, width: 'auto' }}
                        exit={{ opacity: 0, width: 0 }}
                        transition={{ duration: 0.12 }}
                        className="z-[var(--z-status,10)] truncate tracking-wide flex-1 text-xs"
                      >
                        {item.label}
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <Lock
                    className="w-3 h-3 text-surface-500 ml-auto shrink-0 z-[var(--z-status,10)]"
                    aria-hidden="true"
                  />
                </button>
              );
            }

            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => onNavigate?.()}
                className={cn(
                  'relative flex items-center gap-3 rounded-lg min-h-[44px] py-2 transition-all duration-200 group text-sm font-medium w-full overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isCollapsed ? 'px-0 justify-center min-w-[44px] w-11 mx-auto' : 'px-3.5',
                  isActive
                    ? 'bg-surface-100 dark:bg-surface-200 text-surface-900 border-l-2 border-primary-500 rounded-l-none'
                    : 'hover:bg-surface-100/40 dark:hover:bg-surface-200/40 text-surface-600 hover:text-surface-900',
                  'cursor-pointer'
                )}
                title={item.label}
              >
                <item.icon
                  className={cn(
                    'h-4 w-4 shrink-0 z-[var(--z-status,10)] transition-colors',
                    isActive
                      ? 'text-primary-600 dark:text-primary-400'
                      : 'text-surface-500 group-hover:text-surface-900'
                  )}
                />

                <AnimatePresence initial={false}>
                  {!isCollapsed && (
                    <motion.span
                      initial={{ opacity: 0, width: 0 }}
                      animate={{ opacity: 1, width: 'auto' }}
                      exit={{ opacity: 0, width: 0 }}
                      transition={{ duration: 0.12 }}
                      className="z-[var(--z-status,10)] truncate tracking-wide flex-1 text-xs"
                    >
                      {item.label}
                    </motion.span>
                  )}
                </AnimatePresence>
              </NavLink>
            );
          })}
        </div>

        {/* Workspace/Tenant Switcher Partition Selection */}
        <div className="py-2.5 border-t border-surface-200/60 dark:border-surface-300/60">
          <TenantSwitcher isCollapsed={isCollapsed} />
        </div>

        {/* User Card */}
        <div
          title={
            user
              ? `${user.displayName || 'User'} (${user.email || ''})`
              : 'Sign in to access your workspace'
          }
          className={cn(
            'flex items-center gap-3 border-t border-surface-200/60 dark:border-surface-300/60 pt-2.5',
            isCollapsed ? 'justify-center' : 'px-1 text-left'
          )}
        >
          {!user ? (
            // Signed out: Sign In action instead of the green 'U' avatar (CAPE-019)
            <Button
              type="button"
              onClick={() => {
                navigate('/sign-in', { state: { from: location } });
                onNavigate?.();
              }}
              variant="secondary"
              size="sm"
              className={cn(
                'shrink-0 text-xs font-semibold cursor-pointer',
                isCollapsed ? 'w-10 h-10 px-0 rounded-full' : 'px-3'
              )}
              aria-label="Sign in"
            >
              {isCollapsed ? <User className="h-4 w-4" aria-hidden="true" /> : 'Sign In'}
            </Button>
          ) : user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Profile'}
              className="w-8 h-8 rounded-full border border-surface-200 dark:border-surface-300 object-cover shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-primary-700 dark:text-primary-300 flex items-center justify-center text-xs font-semibold shrink-0">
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
                <span className="text-xs font-semibold text-surface-900 truncate leading-none mb-1">
                  {!user ? 'Guest' : user?.displayName || 'Advisory Agent'}
                </span>
                {user && (
                  <span className="text-[10px] font-mono text-surface-500 truncate lowercase">
                    {user?.email || 'portal-default@capewise.gov'}
                  </span>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Quick actions or Sign Out */}
        {user && (
          <SignOutButton
            isCollapsed={isCollapsed}
            className={
              isCollapsed ? 'mt-1' : 'w-full justify-start text-surface-900 hover:text-state-error'
            }
          />
        )}
      </div>
    </motion.aside>
  );
};
