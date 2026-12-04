import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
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

export const router = createRouter({
  routeTree: rootRoute.addChildren([loginRoute, protectedRoute.addChildren([homeRoute])])
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
