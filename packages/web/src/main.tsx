import '@hyllahq/components/tokens.css';
import { initTheme } from '@hyllahq/components/theme/theme';
import { ToastProvider } from '@hyllahq/components/Toast';
import { TooltipProvider } from '@hyllahq/components/Tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { onSessionExpired } from './lib/apiClient';
import { queryClient } from './lib/queryClient';
import { router } from './router';

onSessionExpired(() => {
  const { pathname, href } = router.state.location;
  if (pathname === '/login') return;
  queryClient.clear();
  router.navigate({ to: '/login', search: { redirect: href } });
});

initTheme();

createRoot(document.getElementById('root')!).render(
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
