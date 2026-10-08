# To-Do — CapeWise Superpowers Grill Session

## Workstream A: Browser Evidence Audit (chrome-devtools + playwright MCP)
- [ ] Navigate / (landing) — capture console, screenshots
- [ ] Navigate /app/map — capture console, a11y audit, screenshots  
- [ ] Navigate /app/deals — check C1 fake data issue
- [ ] Navigate /app/analytics, /app/compare, /admin-dashboard
- [ ] Run Lighthouse on /app/map
- [ ] Run Lighthouse on / (landing)

## Workstream B: Alert/Confirm → Toast Migration (remaining files)
- [ ] SiteAssemblyStudio.tsx — replace alert() with toast
- [ ] TenantDashboard.tsx — audit and replace
- [ ] SuperAdminUsersPage.tsx — audit and replace
- [ ] TenantRolesPage.tsx — audit and replace
- [ ] TenantUsersPage.tsx — audit and replace
- [ ] PropertyWorkspacePanel.tsx — replace window.confirm
- [ ] SavedMapsPage.tsx — replace window.confirm
- [ ] Verify Toaster is mounted at root (main.tsx / App.tsx)
- [ ] Git commit: "fix(ui): replace all remaining alert()/confirm() with Toast/ConfirmDialog"

## Workstream C: Bundle Splitting (C3 CRITICAL)
- [ ] Audit current vite.config.ts manualChunks vs dist/ actual output
- [ ] Fix manualChunks to actually emit GIS/motion/recharts separate chunks
- [ ] Verify with `npm run build` — check dist/ chunk sizes
- [ ] Git commit: "perf(build): fix vite manualChunks to emit proper GIS bundle split"

## Workstream D: Design Token Hardening
- [ ] Verify surface-950 definition in src/index.css
- [ ] Check dark-mode contrast ratios (surface-300/400 on dark bg)
- [ ] Add missing token definitions
- [ ] Git commit: "fix(tokens): define surface-950, fix dark-mode contrast"

## Workstream E: Auth Route Protection (H8)
- [ ] Check App.tsx for 8 unprotected /app/* routes
- [ ] Wrap through RequireAuth
- [ ] Git commit: "fix(auth): protect all /app/* routes through RequireAuth"

## Workstream F: Accessibility Foundation
- [ ] Verify skip link exists/add if missing
- [ ] aria-busy on loading Button
- [ ] role=switch on PermissionToggle
- [ ] role=progressbar on Progress
- [ ] MotionConfig reducedMotion="user" at app root
- [ ] Live regions for async status
- [ ] Git commit: "fix(a11y): skip link, ARIA on controls, reducedMotion config"
