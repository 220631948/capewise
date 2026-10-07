# Progress — Live In-Place Patch & Replay

## Completed Fixes

### 1. SignInPage.tsx — Dev-login signInWithCustomToken (DONE)
- **Root cause:** `handleDevAuth` used `setDevUser()` mock path only; never called `signInWithCustomToken` so Firebase client had no real auth state for Firestore security rules.
- **Fix:** Added `signInWithCustomToken(auth, data.customToken)` before setting dev user.
- **File:** `src/pages/SignInPage.tsx`

### 2. SuperAdminUsersPage.tsx — Auth timing gate (DONE)
- **Root cause:** `fetchUsersAndDiagnostics()` fired immediately on mount via `useEffect([], [])` before `auth.currentUser` resolved, causing `false for 'get' @ L119` Firestore denial and 401 on admin API.
- **Fix:** Gate `useEffect` on `isAuthReady` from `useAuth()`.
- **File:** `src/pages/app/SuperAdminUsersPage.tsx`

### 3. MapPage.tsx — Preference write throttling (DONE)
- **Root cause:** Four `useEffect` hooks (activeLayers, opacities, mapTheme, baseMap) called `updatePreferences()` immediately on every state change with no debounce, producing 57+ Firestore writes during map interactions.
- **Fix:** Added 2000ms `setTimeout` debounce with cleanup to all four effects, matching the existing viewState pattern and the AGENTS.md >= 2000ms contract.
- **File:** `src/pages/app/MapPage.tsx`

### 4. EnvironmentalContext.tsx — Opacity persistence debounce (DONE)
- **Root cause:** Opacity changes pushed to `updatePreferences()` immediately (comment said "debouncing might be good here").
- **Fix:** Added 2000ms `setTimeout` debounce with cleanup.
- **File:** `src/contexts/EnvironmentalContext.tsx`

### 5. MapPage.tsx — Double semicolons cleanup (DONE)
- **File:** `src/pages/app/MapPage.tsx` line 1456

## Build Status
- Awaiting `npm run build` result...

## Next Steps
- [ ] Verify build passes cleanly
- [ ] Browser replay: test SuperAdmin `/app/admin-users` loads without errors
- [ ] Browser replay: test standard user `/app/map` Firestore write count
- [ ] Update QA artifacts
