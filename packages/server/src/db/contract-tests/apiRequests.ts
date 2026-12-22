import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createAdminUser } from '../../domain/auth/createAdminUser';
import type { DatabaseAdapter } from '../database';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const credentials = { username: 'admin', password: 'correct horse' };

/** Signs in an administrator and returns a function that sends requests to the API. */
export const signIn = async (db: DatabaseAdapter) => {
  const passwordHasher = argon2PasswordHasher;
  await createAdminUser(db, passwordHasher, credentials);
  const app = createApp({
    db,
    passwordHasher,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  if (login.status !== 200) throw new Error(`Signing in returned ${login.status}`);
  const cookie = login.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  return async (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
};

/** Waits for the checkpoint, and fails when the request finishes without reaching it. */
export const reachCheckpoint = (checkpoint: Promise<void>, request: Promise<Response>) =>
  Promise.race([
    checkpoint,
    request.then(response => {
      throw new Error(
        `PATCH returned ${response.status} before reaching its transaction checkpoint`
      );
    })
  ]);
