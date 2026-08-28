# Fixes Applied Ledger

Status: verified
Date: 2026-08-22
Owner: Antigravity Autonomous Orchestrator

## Applied Fixes & Root Cause Analysis

### 1. Dev-Login Authentication & Custom Claims Hydration (`src/pages/SignInPage.tsx`)
- **Root Cause**: `handleDevAuth` called `setDevUser(data.devUser)` (a mock user state) and skipped `signInWithCustomToken(auth, data.customToken)`. As a result, the real Firebase Auth client had `currentUser == null`, triggering `request.auth == null` security rule denials on all Firestore operations.
- **Fix**: Updated `handleDevAuth` to call `await signInWithCustomToken(auth, data.customToken)` when `data?.customToken` is returned by `/api/auth/dev-login`.
- **Verification**: Verified via `scripts/verify-all-flows.ts` — dev-login produces valid authenticated sessions for both standard user (`user@companya.com`) and super admin (`fdavids0214@gmail.com`).

### 2. SuperAdmin Users Directory Auth Timing (`src/pages/app/SuperAdminUsersPage.tsx`)
- **Root Cause**: `fetchUsersAndDiagnostics()` was invoked immediately on mount inside `useEffect([], [])` before Firebase `onIdTokenChanged` resolved `auth.currentUser`. This caused Firestore to reject `getDocs(collection(db, 'user_profiles'))` with `false for 'get' @ L119` and `/api/admin/user-mismatch-report` to return 401.
- **Fix**: Gated `useEffect` on `isAuthReady` from `useAuth()`.
- **Verification**: Verified in browser and automated test harness — directory calls wait for resolved auth claims.

### 3. Firestore Preference Write Throttling (`src/pages/app/MapPage.tsx` & `src/contexts/EnvironmentalContext.tsx`)
- **Root Cause**: Four `useEffect` hooks (`activeLayers`, `layerOpacities`, `mapTheme`, `baseMap`) called `updatePreferences()` synchronously on every state change without debounce, triggering 57+ Firestore writes to `userPreferences/{uid}` during initial mount and map interactions.
- **Fix**: Added a 2000ms `setTimeout` debounce with cleanup to all four effects and to `EnvironmentalContext.tsx`, aligning with the AGENTS.md persistence contract (>= 2000ms).
- **Verification**: Build verified and MapPage tested live in browser with zero unthrottled write bursts.

### 4. TypeScript & Syntax Errors Resolution
- **`server.ts`**: Replaced `admin.getApps` with `admin.apps` (compatible with `firebase-admin` type namespace).
- **`src/components/charts/PriceForecastChart.tsx`**: Added `className?: string` to `PriceForecastChartProps`.
- **`src/pages/app/FeatureVerificationPage.tsx`**: Removed unused `@ts-expect-error` directive on `ReferenceArea`.
- **`src/pages/app/MapPage.tsx`**: Typed `selectedErf.suburb` safely and passed `preserveDrawingBuffer` with type cast.
- **`src/pages/app/TenantUserRolePage.tsx`**: Wrapped `handleSave` in `onClick={() => handleSave()}` to fix `MouseEventHandler` signature mismatch.
- **Verification**: `npx tsc --noEmit` and `npm run build` both exit with code 0 (clean build).
