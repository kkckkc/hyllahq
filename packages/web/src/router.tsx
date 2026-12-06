import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { AttributesPage } from './attributes/AttributesPage';
import { CategoryTreesPage } from './categories/CategoryTreesPage';
import { RelationTypesPage } from './relations/RelationTypesPage';
import { EntityTypesPage } from './entities/EntityTypesPage';
import { LoginScreen } from './auth/LoginScreen';
import { safeRedirect } from './auth/safeRedirect';
import { currentUserQuery } from './auth/session';
import { queryClient } from './lib/queryClient';
import { AppShell } from './routes/AppShell';
import { HomePage } from './routes/HomePage';

const rootRoute = createRootRoute();

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
    typeof search['redirect'] === 'string' ? { redirect: search['redirect'] } : {},
  beforeLoad: async ({ search }) => {
    if (await queryClient.ensureQueryData(currentUserQuery)) {
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  component: () => <LoginScreen redirectTo={safeRedirect(loginRoute.useSearch().redirect)} />
});

// Everything under this route requires a signed in user
const protectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'protected',
  beforeLoad: async ({ location }) => {
    if (!(await queryClient.ensureQueryData(currentUserQuery))) {
      throw redirect({ to: '/login', search: { redirect: location.href } });
    }
  },
  component: AppShell
});

const homeRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/',
  component: HomePage
});

const attributesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/attributes',
  component: AttributesPage
});

const entityTypesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/entity-types',
  component: EntityTypesPage
});

const categoryTreesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/category-trees',
  component: CategoryTreesPage
});

const relationTypesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/relation-types',
  component: RelationTypesPage
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    loginRoute,
    protectedRoute.addChildren([
      homeRoute,
      attributesRoute,
      entityTypesRoute,
      categoryTreesRoute,
      relationTypesRoute
    ])
  ])
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
