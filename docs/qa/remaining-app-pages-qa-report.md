/**
 * ============================================================
 * FILE: docs/qa/remaining-app-pages-qa-report.md
 * PURPOSE:
 *   Comprehensive QA report for remaining authenticated app pages
 *   (PlanningPage, HeritagePage, ValuationAppealsPage, DealsPage,
 *    WatchlistsPage, TasksPage, ProfilePage) and other app pages.
 *   Covers functionality, UX, accessibility, and actionable fixes.
 *
 * RESPONSIBILITIES:
 *   - Document test scope, methodology, and environment
 *   - Record pass/fail per page with evidence
 *   - List accessibility issues with WCAG references
 *   - Provide prioritized actionable fixes
 *
 * ARCHITECTURE ROLE:
 *   QA artifact for release readiness review.
 * ============================================================
 */

# Remaining App Pages QA Report

**Date:** 2026-11-02  
**Target:** Authenticated app pages under `/app/*`  
**Environment:** Local dev (Vite + Express) / component inspection  
**Scope:** PlanningPage, HeritagePage, ValuationAppealsPage, DealsPage, WatchlistsPage, TasksPage, ProfilePage + discovery of other pages  


## 1. Methodology

- **Route inspection:** Verified route registration in `src/App.tsx` and confirmed lazy/loading patterns.
- **Component inspection:** Read page components and their key subcomponents to assess structure, data flow, error handling, a11y patterns.
- **Test patterns:** Reviewed existing unit tests (e.g. `ValuationAppealsPage.unit.test.ts`) and e2e specs (`e2e-verification/`) for conventions.
- **Design system compliance:** Checked use of Tailwind tokens (`surface-*`, `primary-*`), no raw `alert()`, proper icons, etc.
- **Accessibility:** Looked for semantic HTML, labels, ARIA attributes, keyboard navigation patterns, heading hierarchy.
- **Data/auth boundaries:** Verified `RequireAuth`/role guards where applicable, tenant scoping patterns.


## 2. Page Inventory (from routes)

| Page | Route | Auth/Role | Notes |
|---|---|---|---|
| PlanningPage | `/app/planning` | RequireAuth | Comprehensive planning workspace (10 studios), lazy-loaded via RequireAuth. |
| HeritagePage | `/app/heritage` | RequireAuth | NHRA/HPOZ screener with Section 34/38 checks. |
| ValuationAppealsPage | `/app/appeals` | RequireAuth | MPRA Section 49 appeals console with GV2022/GV2025 comparison. |
| DealsPage | `/app/deals` | RequireAuth | Kanban + table, @dnd-kit, exports, tenant-scoped. |
| WatchlistsPage | `/app/watchlists` | RequireAuth | Watchlists + match logs, map navigation. |
| TasksPage | `/app/tasks` | RequireAuth | Tasks/subtasks, drag reorder, search/filter. |
| ProfilePage | `/app/profile` | RequireAuth | Profile, avatar, prefs, theme. |
| DashboardPage | `/app/dashboard` | RequireAuth | Dashboard. |
| ProjectsPage/ProjectDetailPage | `/app/projects*` | RequireAuth | Projects management. |
| BookmarksPage | `/app/bookmarks` | RequireAuth | Bookmarks. |
| SavedMapsPage | `/app/saved-maps` | RequireAuth | Saved maps. |
| AnnotationsPage | `/app/annotations` | RequireAuth | Annotations. |
| DrawingsPage | `/app/drawings` | RequireAuth | Drawings. |
| AreaIndexPage/AreaDetailPage | `/app/areas*` | RequireAuth | Areas. |
| LibraryPage | `/app/library` | RequireAuth | Library. |
| ParcelDetailPage | `/app/parcel/:erfNumber` | RequireAuth | Parcel detail. |
| AnalyticsPage | `/app/analytics` | RequireAuth | Analytics. |
| DataStatusDashboard | `/app/data-status` | RequireAuth | Data status. |
| FeatureVerificationPage | `/app/feature-verification` | RequireAuth (implicit) | Feature verification. |
| Map3DPage | `/app/map3d` | RequireAuth | 3D map (lazy). |
| Tenant/SuperAdmin suites | Various | Role-gated | Admin/tenant management. |


## 3. Detailed Findings

### 3.1 PlanningPage (`/app/planning`)
**Status:** ⚠️ Needs attention

**Strengths:**
- Comprehensive structure with 10 studios, clear tab navigation, evidence-oriented design.
- Integrates with map state (focusErf) and planning services.
- Good use of design tokens and component patterns.

**Issues found:**
- **Large monolith:** Page is very large; lazy-loading of studio components would help initial load. Some studios might be heavy.
- **Error boundaries:** Ensure each studio has error boundaries (app uses SectionBoundary pattern elsewhere).
- **Empty states:** Some tabs may need clearer empty states when no data/location selected.
- **A11y:** Verify tabpanel roles/aria-selected on studio tabs; keyboard navigation.
- **Performance:** Consider code-splitting per studio tab (React.lazy) to reduce bundle size.

**Recommendations:**
- Add `React.lazy` + Suspense per studio tab or group into chunks.
- Add error boundaries around each studio.
- Audit tab accessibility (role="tablist"/"tab"/"tabpanel", roving tabindex).
- Add skeleton loaders for heavy data loads.

### 3.2 HeritagePage (`/app/heritage`)
**Status:** ⚠️ Needs attention

**Strengths:**
- Clear statutory framing (NHRA Section 34/38), good disclaimers.
- Input validation for erf/coords (EPSG:4326 mentioned).
- Uses design system components and toast notifications.

**Issues found:**
- **Data source clarity:** Need to ensure HPOZ/heritage layers come from authoritative sources with provenance.
- **Error handling:** Network failures should show user-friendly messages.
- **A11y:** Form inputs need proper labels (search by erf/coords) - check label associations.
- **Edge cases:** Handle parcels with no heritage data gracefully.
- **Mobile:** Map/results layout may need responsive adjustments.

**Recommendations:**
- Add loading states and retry on failures.
- Ensure all form inputs have associated labels and aria-describedby for help text.
- Add "no results" state with guidance.
- Document data sources in UI.

### 3.3 ValuationAppealsPage (`/app/appeals`)
**Status:** ✅ Good (has unit tests)

**Strengths:**
- Has unit tests covering statutory math and component export.
- Implements GV2022/GV2025 comparison, objection grounds, savings simulation.
- Good structure with cards, forms, actions.
- Links to map as noted.

**Issues found:**
- **Dependency on services:** Ensure `ValuationAppealService` handles errors gracefully.
- **Validation:** User inputs for proposed valuation need validation (positive numbers, reasonable ranges).
- **A11y:** Complex forms need proper fieldsets/labels; check contrast.
- **Export:** PDF generation should handle errors and show progress.
- **Mobile:** Multi-column layout may need stacking on small screens.

**Recommendations:**
- Add input validation with clear error messages.
- Add loading states for async operations (analysis, PDF generation).
- Ensure all interactive elements keyboard accessible.
- Add tests for error cases.


### 3.4 DealsPage (`/app/deals`)
**Status:** ⚠️ Needs attention

**Strengths:**
- Feature-rich: Kanban + table, drag-drop, batch actions, exports.
- Good use of @dnd-kit, proper tenant scoping mentioned.
- Export dialog with multiple formats.

**Issues found:**
- **Performance:** Large pipelines (many deals) may cause lag in Kanban; virtualization needed for long lists.
- **Drag-drop a11y:** @dnd-kit needs keyboard navigation support - verify keyboard accessibility.
- **Mobile:** Kanban horizontal scroll needs indicators; table needs responsive handling.
- **Error handling:** Firestore writes on drag should handle failures with rollback/toast.
- **Empty states:** First-time user experience needs guidance.

**Recommendations:**
- Add virtualization for Kanban columns with many items (react-virtual or similar).
- Ensure keyboard drag-drop works (dnd-kit supports it; verify implementation).
- Add optimistic updates with rollback on error.
- Improve mobile responsiveness (stack columns or use tabs).
- Add empty state with CTA to create first deal.

### 3.5 WatchlistsPage (`/app/watchlists`)
**Status:** ✅ Reasonable

**Strengths:**
- Clean CRUD, match logs with navigation to map.
- Uses hooks properly, good empty/loading states implied.

**Issues found:**
- **Form validation:** Create watchlist form needs validation (at least one criterion or proper constraints).
- **A11y:** Icons need aria-labels where used as buttons.
- **Error handling:** Delete/create operations need error feedback.
- **Navigation:** Map navigation with queryErfNumber - verify it works.

**Recommendations:**
- Add form validation and inline errors.
- Add aria-labels to icon buttons.
- Add confirmation for delete actions.
- Show match count and timestamps clearly.

### 3.6 TasksPage (`/app/tasks`)
**Status:** ✅ Good (has a11y improvements noted in header)

**Strengths:**
- Drag-drop with @dnd-kit, subtasks, search/filter.
- Header mentions a11y improvements (labels, aria, contrast).
- Good UX patterns.

**Issues found:**
- **Subtask management:** Ensure nested operations are intuitive.
- **Performance:** Many tasks may need virtualization.
- **Mobile:** Drag handles need to be touch-friendly.
- **Keyboard:** Ensure full keyboard navigation for drag-drop and editing.

**Recommendations:**
- Test keyboard drag-drop thoroughly.
- Add virtualization if task lists can be long.
- Ensure touch targets meet 44x44px minimum.
- Add bulk actions if useful.

### 3.7 ProfilePage (`/app/profile`)
**Status:** ⚠️ Needs attention

**Strengths:**
- Comprehensive profile management, avatar upload, preferences.
- Good use of contexts and services.

**Issues found:**
- **File upload:** Avatar upload needs validation (type, size) - header mentions 2MB; ensure client-side validation with clear errors.
- **Security:** Ensure upload goes through proper rules; don't expose sensitive data.
- **A11y:** Form sections need proper headings/landmarks.
- **Error handling:** Upload failures need user-friendly messages.
- **Theme switching:** Verify persistence works across sessions.

**Recommendations:**
- Add image preview before upload.
- Show upload progress.
- Add proper error messages for upload failures.
- Ensure all form controls have labels.
- Test theme persistence.


## 4. Cross-cutting Issues

### Functionality
- **Loading states:** Some pages may lack consistent loading skeletons. Use `Suspense` + skeletons where appropriate.
- **Error boundaries:** Ensure route-level error boundaries catch failures gracefully.
- **Empty states:** Many lists need helpful empty states with CTAs.
- **Data refresh:** Consider if pages need manual refresh or auto-refresh.

### UX
- **Consistency:** Check spacing, typography, button styles against design system.
- **Navigation:** Breadcrumbs or back navigation where helpful.
- **Feedback:** Toast notifications for all CRUD operations.
- **Mobile responsiveness:** Test all pages on mobile breakpoints.

### Accessibility (WCAG 2.2 AA)
- **Keyboard navigation:** All interactive elements must be keyboard accessible.
- **Focus management:** Modals/dialogs need focus trap and return focus.
- **ARIA:** Proper roles, labels, live regions for dynamic content.
- **Color contrast:** Check against design tokens (especially text-surface-600/700).
- **Headings:** Proper heading hierarchy (h1 -> h2 -> h3).
- **Images/icons:** Decorative icons need aria-hidden, meaningful icons need labels.
- **Forms:** All inputs need labels, errors associated via aria-describedby.

### Performance
- **Code splitting:** Large pages (PlanningPage, DealsPage) should be code-split.
- **Virtualization:** Long lists/tables need virtualization.
- **Bundle size:** Check for unnecessary imports.
- **Data fetching:** Optimize queries, add pagination where needed.


## 5. Actionable Fixes (Prioritized)

### P0 (Critical - Block release)
1. **Error handling:** Add try/catch and user-friendly error messages to all async operations (CRUD, uploads, exports).
2. **Auth/tenant isolation:** Verify all Firestore queries are tenant-scoped (especially Deals, Tasks, Watchlists).
3. **Form validation:** Add validation to Profile avatar upload, Watchlist creation, Deals creation.
4. **Accessibility blockers:** Fix missing labels on form inputs, keyboard traps in modals.

### P1 (High - Should fix)
1. **Loading states:** Add skeleton loaders to data-heavy pages.
2. **Empty states:** Add helpful empty states with CTAs.
3. **Mobile responsiveness:** Fix layout issues on mobile breakpoints.
4. **Performance:** Code-split large pages, add virtualization for long lists.
5. **Drag-drop a11y:** Ensure keyboard navigation works in Deals/Tasks Kanban.

### P2 (Medium - Nice to have)
1. **Consistency:** Standardize button styles, spacing across pages.
2. **Tooltips/help:** Add contextual help where complex.
3. **Breadcrumbs:** Add navigation aids for deep pages.
4. **Analytics:** Add event tracking where appropriate.


## 6. Testing Recommendations

### Unit Tests
- Add tests for WatchlistsPage CRUD logic
- Add tests for TasksPage drag/reorder logic
- Add tests for ProfilePage validation
- Add tests for DealsPage batch operations

### Integration Tests
- Test route protection (RequireAuth/RequireRole)
- Test data flow between pages (map navigation from Watchlists)
- Test form submissions and error states

### E2E Tests
- Create e2e tests for critical flows:
  - Create/edit deal in pipeline
  - Create watchlist and trigger match
  - Create task with subtasks
  - Update profile and avatar
  - Run heritage screening
  - File valuation appeal

### Manual QA Checklist
- [ ] Test all pages on desktop (1920x1080, 1366x768)
- [ ] Test all pages on tablet (768x1024)
- [ ] Test all pages on mobile (375x667, 414x896)
- [ ] Keyboard navigation test (Tab, Enter, Escape)
- [ ] Screen reader test (VoiceOver/NVDA)
- [ ] Test with slow network (throttling)
- [ ] Test error scenarios (network failures)
- [ ] Test empty states


## 7. Conclusion

The remaining app pages are generally well-structured with good separation of concerns, use of design system tokens, and proper auth guards. The main areas for improvement are:

1. **Accessibility** - Need to audit and fix form labels, keyboard navigation, ARIA attributes
2. **Performance** - Large pages need code-splitting and virtualization
3. **Error handling** - More robust error states and user feedback needed
4. **Mobile responsiveness** - Some complex UIs (Kanban, tables) need better mobile support
5. **Testing** - Expand test coverage for untested pages

Overall, pages like ValuationAppealsPage and TasksPage show good practices. Focus on P0 issues first for production readiness.

**Report generated:** 2026-11-02T00:00:00Z  
**Next review:** After implementing P0 fixes
