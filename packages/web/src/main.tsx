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
import { I18nProvider } from './i18n/I18nProvider';
import { t } from './i18n/i18n';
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

  flushSync(() => root.render(<p role="status">{t('common.switchingUser')}</p>));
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
        <I18nProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </I18nProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>
);
