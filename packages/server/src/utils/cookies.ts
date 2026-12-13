import { type H3Event, setCookie } from 'h3';

export const ACCESS_TOKEN_COOKIE = 'hq_access_token';
export const REFRESH_TOKEN_COOKIE = 'hq_refresh_token';
export const OIDC_FLOW_COOKIE = 'hq_oidc_flow';

// Covers both refresh and logout, which each need the refresh token
const REFRESH_COOKIE_PATH = '/api/auth';

const OIDC_COOKIE_PATH = '/api/auth/oidc';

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

/** Holds a sign-in that is under way at the identity provider; `maxAge` 0 removes it. */
export const setOidcFlowCookie = (
  event: H3Event,
  secure: boolean,
  value: string,
  maxAge: number
) => {
  setCookie(event, OIDC_FLOW_COOKIE, value, options(secure, OIDC_COOKIE_PATH, maxAge));
};
