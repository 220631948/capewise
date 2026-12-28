/**
 * ============================================================
 * FILE: src/test/index.ts
 * PURPOSE:
 *   Barrel export for shared unit test harness helpers under `src/test/`.
 *
 * RESPONSIBILITIES:
 *   - Re-export JSDOM lifecycle helpers (`createJsdomEnv`, `withJsdom`)
 *   - Re-export composable React test wrappers (`TestProviders`, `StubAuthProvider`, `TestRouterWrapper`)
 *   - Re-export Firebase/Firestore teardown helpers (`teardownFirebase`, `registerFirebaseTeardown`)
 *
 * ARCHITECTURE ROLE:
 *   Single import entry point (`@/test`) for unit test suites.
 *
 * KEY ELEMENTS:
 *   - jsdomHarness, reactWrappers, firebaseTeardown re-exports
 *
 * DEPENDENCIES:
 *   - ./jsdomHarness, ./reactWrappers, ./firebaseTeardown
 *
 * DATA FLOW:
 *   Input:  N/A (pure re-export barrel)
 *   Output: Shared test helper exports
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as the shared unit test harness entry point.
 * ============================================================
 */

export {
  createJsdomEnv,
  withJsdom,
  type JsdomContext,
  type JsdomEnv,
  type JsdomHarnessOptions,
} from './jsdomHarness';
export {
  createStubAuthContextValue,
  StubAuthProvider,
  TestProviders,
  TestRouterWrapper,
  type StubAuthContextValue,
  type StubAuthProviderProps,
  type TestProvidersProps,
  type TestRouterWrapperProps,
} from './reactWrappers';
export { registerFirebaseTeardown, teardownFirebase } from './firebaseTeardown';
