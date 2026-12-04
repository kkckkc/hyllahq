import { type H3Event, setCookie } from 'h3';

export const ACCESS_TOKEN_COOKIE = 'hq_access_token';
export const REFRESH_TOKEN_COOKIE = 'hq_refresh_token';

// Covers both refresh and logout, which each need the refresh token
const REFRESH_COOKIE_PATH = '/api/auth';

const options = (secure: boolean, path: string, maxAge: number) => ({
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path,
  maxAge
});

export const setAuthCookies = (
  event: H3Event,
  secure: boolean,
  access: { token: string; maxAge: number },
  refresh: { token: string; maxAge: number }
) => {
  setCookie(event, ACCESS_TOKEN_COOKIE, access.token, options(secure, '/', access.maxAge));
  setCookie(
    event,
    REFRESH_TOKEN_COOKIE,
    refresh.token,
    options(secure, REFRESH_COOKIE_PATH, refresh.maxAge)
  );
};

export const clearAuthCookies = (event: H3Event, secure: boolean) => {
  setAuthCookies(event, secure, { token: '', maxAge: 0 }, { token: '', maxAge: 0 });
};
