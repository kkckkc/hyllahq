import '@hyllahq/components/tokens.css';
import { initTheme } from '@hyllahq/components/theme/theme';
import { ToastProvider } from '@hyllahq/components/Toast';
import { TooltipProvider } from '@hyllahq/components/Tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { PUBLIC_PATHS } from './auth/publicPaths';
import { onDevUserSwitch } from './dev/devUserSwitchEvents';
import { onSessionExpired } from './lib/apiClient';
import { queryClient } from './lib/queryClient';
import { installPlugins, plugins } from './plugins';
import { router } from './router';

initTheme();
installPlugins(plugins);

const root = createRoot(document.getElementById('root')!);
let reloadingForDevUserSwitch = false;

onDevUserSwitch(initiatedHere => {
  if (reloadingForDevUserSwitch) return;
  reloadingForDevUserSwitch = true;

  flushSync(() => root.render(<p role="status">Switching user…</p>));
  queryClient.clear();
  // A fresh document also discards router state and other account-specific UI state.
  if (initiatedHere) window.location.replace('/');
  else window.location.reload();
});

onSessionExpired(() => {
  const { pathname, href } = router.state.location;
  if (PUBLIC_PATHS.includes(pathname) || reloadingForDevUserSwitch) return;
  queryClient.clear();
  router.navigate({ to: '/login', search: { redirect: href } });
});

root.render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>
);
