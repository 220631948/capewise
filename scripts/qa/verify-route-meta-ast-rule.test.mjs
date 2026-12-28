/**
 * ============================================================
 * FILE: scripts/qa/verify-route-meta-ast-rule.test.mjs
 * PURPOSE:
 *   ESLint RuleTester suite for `custom-rules/require-route-meta-and-title`.
 *   Verifies that the AST rule enforces `APP_ROUTE_TITLES` parity and
 *   `useRouteMeta` usage across public and `/app/*` routes (both direct
 *   `<Route>` JSX elements and manifest-driven routes) without regex slicing.
 *
 * RESPONSIBILITIES:
 *   - Verify valid public routes, `/app/*` routes, redirect `<Navigate>`
 *     routes, and manifest-driven routes pass cleanly
 *   - Verify unmapped `/app/*` routes fail with `missingAppRouteTitle`
 *   - Verify mounted public or `/app/*` pages omitting `useRouteMeta` fail
 *     with `missingUseRouteMeta`
 *   - Verify `/app/*` pages passing `description` to `useRouteMeta` fail
 *     with `forbiddenAppRouteDescription`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe test suite (`npm run test:discover`). Replaces
 *   the regex parsers formerly in `scripts/app-route-titles.static.test.ts`
 *   and `scripts/route-meta-coverage.static.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import { createRequire } from 'node:module';
import { RuleTester } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const requireRouteMetaAndTitle = require('../../eslint-rules/require-route-meta-and-title.cjs');

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parser: tsParser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
});

const VALID_PUBLIC_PAGE = `
  import { useRouteMeta } from '@/hooks/useRouteMeta';
  export const LandingPage = () => {
    useRouteMeta({ title: 'CapeWise GIS', description: 'Cape Town spatial intelligence.' });
    return <main />;
  };
`;

const VALID_APP_PAGE = `
  import { useRouteMeta } from '@/hooks/useRouteMeta';
  export const MapPage = () => {
    useRouteMeta({ title: 'Map' });
    return <div />;
  };
`;

const MISSING_META_PAGE = `
  export const UnMetaPage = () => <div />;
`;

const APP_PAGE_WITH_DESCRIPTION = `
  import { useRouteMeta } from '@/hooks/useRouteMeta';
  export const LeakyAppPage = () => {
    useRouteMeta({ title: 'Dashboard', description: 'Should not set SEO description on /app/*' });
    return <div />;
  };
`;

ruleTester.run('require-route-meta-and-title', requireRouteMetaAndTitle, {
  valid: [
    {
      name: 'valid public route, mapped /app/* route, and redirect route',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/map'],
          virtualFiles: {
            '@/pages/Landing': VALID_PUBLIC_PAGE,
            '@/pages/app/MapPage': VALID_APP_PAGE,
          },
        },
      ],
      code: `
        import { lazy } from 'react';
        import { Routes, Route, Navigate } from 'react-router';
        import { LandingPage } from '@/pages/Landing';
        const MapPage = lazy(() => import('@/pages/app/MapPage').then((m) => ({ default: m.MapPage })));

        export default function App() {
          return (
            <Routes>
              <Route element={<PublicLayout />}>
                <Route path="/" element={<LandingPage />} />
                <Route path="/legacy" element={<Navigate to="/" replace />} />
              </Route>
              <Route path="/app" element={<AppRouteShell />}>
                <Route path="map" element={<MapPage />} />
                <Route path="old-map" element={<Navigate to="/app/map" replace />} />
              </Route>
            </Routes>
          );
        }
      `,
    },
    {
      name: 'valid manifest-driven /app/* routes with matching titles and useRouteMeta',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/map'],
          manifestRoutes: [
            { path: 'map', fullPath: '/app/map', disposition: 'nav' },
            { path: 'areas', fullPath: '/app/areas', disposition: 'redirect' },
          ],
          virtualFiles: {
            '@/pages/app/MapPage': VALID_APP_PAGE,
          },
        },
      ],
      code: `
        import { lazy } from 'react';
        import { Routes, Route } from 'react-router';
        const MapPage = lazy(() => import('@/pages/app/MapPage').then((m) => ({ default: m.MapPage })));
        const APP_ROUTE_COMPONENTS = { map: MapPage };
        export default function App() {
          return (
            <Routes>
              <Route path="/app" element={<AppRouteShell />}>
                {PUBLIC_APP_ROUTES.map((r) => <Route key={r.path} path={r.path} element={render(r)} />)}
              </Route>
            </Routes>
          );
        }
      `,
    },
  ],
  invalid: [
    {
      name: 'new /app/* route missing from APP_ROUTE_TITLES',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/map'],
          virtualFiles: {
            '@/pages/app/MapPage': VALID_APP_PAGE,
          },
        },
      ],
      code: `
        import { Routes, Route } from 'react-router';
        import { MapPage } from '@/pages/app/MapPage';
        export default function App() {
          return (
            <Routes>
              <Route path="/app" element={<AppRouteShell />}>
                <Route path="unmapped-feature" element={<MapPage />} />
              </Route>
            </Routes>
          );
        }
      `,
      errors: [{ messageId: 'missingAppRouteTitle' }],
    },
    {
      name: 'manifest-driven /app/* route missing from APP_ROUTE_TITLES',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/map'],
          manifestRoutes: [
            { path: 'map', fullPath: '/app/map', disposition: 'nav' },
            { path: 'new-lab', fullPath: '/app/new-lab', disposition: 'nav' },
          ],
          virtualFiles: {
            '@/pages/app/MapPage': VALID_APP_PAGE,
          },
        },
      ],
      code: `
        import { Routes, Route } from 'react-router';
        import { MapPage } from '@/pages/app/MapPage';
        const APP_ROUTE_COMPONENTS = { map: MapPage };
        export default function App() {
          return (
            <Routes>
              <Route path="/app" element={<AppRouteShell />}>
                {PROTECTED_APP_ROUTES.map((r) => <Route key={r.path} path={r.path} element={render(r)} />)}
              </Route>
            </Routes>
          );
        }
      `,
      errors: [{ messageId: 'missingAppRouteTitle' }],
    },
    {
      name: 'mounted page component omits useRouteMeta()',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/unmeta'],
          virtualFiles: {
            '@/pages/app/UnMetaPage': MISSING_META_PAGE,
          },
        },
      ],
      code: `
        import { Routes, Route } from 'react-router';
        import { UnMetaPage } from '@/pages/app/UnMetaPage';
        export default function App() {
          return (
            <Routes>
              <Route path="/app" element={<AppRouteShell />}>
                <Route path="unmeta" element={<UnMetaPage />} />
              </Route>
            </Routes>
          );
        }
      `,
      errors: [{ messageId: 'missingUseRouteMeta' }],
    },
    {
      name: 'authenticated /app/* page component passes description to useRouteMeta()',
      filename: 'src/App.tsx',
      options: [
        {
          titles: ['/app/dashboard'],
          virtualFiles: {
            '@/pages/app/LeakyAppPage': APP_PAGE_WITH_DESCRIPTION,
          },
        },
      ],
      code: `
        import { Routes, Route } from 'react-router';
        import { LeakyAppPage } from '@/pages/app/LeakyAppPage';
        export default function App() {
          return (
            <Routes>
              <Route path="/app" element={<AppRouteShell />}>
                <Route path="dashboard" element={<LeakyAppPage />} />
              </Route>
            </Routes>
          );
        }
      `,
      errors: [{ messageId: 'forbiddenAppRouteDescription' }],
    },
  ],
});
