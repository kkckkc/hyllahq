const BASE = 'http://app.invalid';

/** Limits post-login redirects to paths within the app. */
export const safeRedirect = (target: string | undefined) => {
  if (!target?.startsWith('/')) return '/';
  // Resolving catches protocol-relative forms such as //host and /\host
  const url = new URL(target, BASE);
  if (url.origin !== BASE || url.pathname.startsWith('//') || url.pathname === '/login') return '/';
  return `${url.pathname}${url.search}${url.hash}`;
};
