import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { ServerConfig } from '../config';
import type { TokenClaims, TokenService } from './tokenService';

export const createJwtTokenService = (config: ServerConfig['jwt']): TokenService => {
  const expirySeconds: TokenService['expirySeconds'] = type =>
    type === 'access' ? config.accessExpirySeconds : config.refreshExpirySeconds;

  return {
    expirySeconds,

    sign: claims =>
      jwt.sign(claims, config.secret, {
        algorithm: 'HS256',
        expiresIn: expirySeconds(claims.type),
        // Makes every token unique, also when issued within the same second
        jwtid: randomUUID()
      }),

    verify: token => {
      try {
        return jwt.verify(token, config.secret, {
          algorithms: ['HS256']
        }) as TokenClaims;
      } catch {
        return null;
      }
    }
  };
};
