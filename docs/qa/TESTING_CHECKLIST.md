<!--
FILE: docs/qa/TESTING_CHECKLIST.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Comprehensive Testing Checklist

## Routes to Test

### Public Routes
- [ ] / (Landing)
- [ ] /signin
- [ ] /signup
- [ ] /register-tenant
- [ ] /sources
- [ ] /sources/:id
- [ ] /verify-report
- [ ] /planning/rezoning-wizard

### Authenticated Routes - /app/*
- [ ] /app/dashboard
- [ ] /app/map
- [ ] /app/map-3d
- [ ] /app/projects
- [ ] /app/projects/:id
- [ ] /app/library
- [ ] /app/bookmarks
- [ ] /app/saved-maps
- [ ] /app/drawings
- [ ] /app/annotations
- [ ] /app/parcel/:id
- [ ] /app/area-index
- [ ] /app/area/:id
- [ ] /app/planning
- [ ] /app/heritage
- [ ] /app/valuation-appeals
- [ ] /app/deals
- [ ] /app/watchlists
- [ ] /app/tasks
- [ ] /app/profile
- [ ] /app/analytics
- [ ] /app/feature-verification
- [ ] /app/data-status

### Admin Routes
- [ ] /app/tenants
- [ ] /app/tenants/:id
- [ ] /app/tenants/:id/add-user
- [ ] /app/tenants/:id/roles
- [ ] /app/tenants/:id/roles/:roleId
- [ ] /app/tenants/:id/roles/:roleId/edit
- [ ] /app/tenants/:id/users
- [ ] /app/tenants/:id/users/:userId/role
- [ ] /app/tenants/:id/settings
- [ ] /app/superadmin/users
- [ ] /app/superadmin/roles
- [ ] /app/superadmin/dashboard
- [ ] /app/tenant-dashboard
- [ ] /app/impersonation-logs

## Testing Areas
- [ ] Functionality
- [ ] UI/UX Consistency
- [ ] Responsiveness (mobile/tablet/desktop)
- [ ] Accessibility (keyboard nav, ARIA, contrast)
- [ ] Performance (LCP, FCP, TTI, CLS)
- [ ] Memory leaks
- [ ] Console errors/warnings
- [ ] Network requests
- [ ] SEO (meta tags, structured data)
- [ ] Security (authz/authn)
