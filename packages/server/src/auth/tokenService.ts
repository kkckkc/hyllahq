export type TokenType = 'access' | 'refresh';

export type TokenClaims = { sub: string } & (
  | { type: 'access'; devSwitcherFamilyId?: string }
  | { type: 'refresh' }
);

export type TokenService = {
  sign(claims: TokenClaims): string;
  /** Returns null if the token is invalid or expired. */
  verify(token: string): TokenClaims | null;
  expirySeconds(type: TokenType): number;
};
