import { defineHandler } from 'h3';

export const securityHeaders = defineHandler(event => {
  event.res.headers.set('X-Content-Type-Options', 'nosniff');
  event.res.headers.set('X-Frame-Options', 'DENY');
  event.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
});
