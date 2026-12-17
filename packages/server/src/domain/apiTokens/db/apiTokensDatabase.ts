/** Minimum time between recorded uses of a token. */
export const USE_RECORD_INTERVAL_MS = 60_000;

export type ApiTokenDb = {
  id: string;
  user_id: string;
  workspace_id: string;
  name: string;
  /** sha256 of the secret, hex. The secret itself is never stored. */
  token_hash: string;
  /** The start of the secret, to tell tokens apart in a list */
  prefix: string;
  capabilities: string[];
  /** Limits records to these catalogs; empty for all */
  catalogs: string[];
  /** Limits values to these locales; empty for all */
  locales: string[];
  /** Limits values to attributes in these groups (ids); empty for all */
  attribute_groups: string[];
  /** Reads and proposes changes, and writes nothing directly */
  propose_only: boolean;
  created_at: Date;
  expires_at: Date | null;
  last_used_at: Date | null;
  last_used_ip: string | null;
  revoked_at: Date | null;
  /** Who issued it: the owner, or an administrator for a service account; null when unknown */
  created_by: string | null;
};

export type ApiTokensDatabase = {
  /** Throws DatabaseError `unique` for a hash in use and `foreign` for an unknown user or workspace. */
  createToken(token: ApiTokenDb): Promise<void>;
  getTokenByHash(hash: string): Promise<ApiTokenDb | null>;
  getToken(id: string): Promise<ApiTokenDb | null>;
  /** Newest first. */
  listUserTokens(userId: string): Promise<ApiTokenDb[]>;
  /** False when the token is unknown or already revoked. */
  revokeToken(id: string, at: Date): Promise<boolean>;
  /** Atomically records the first use or a use at least one interval later. Returns whether it wrote. */
  recordUse(id: string, at: Date, ip: string | null): Promise<boolean>;
  /**
   * Remembers that the token was used from the address. `new` when it is one the token was not
   * used from before, `first` when it is the only one it has been used from.
   */
  addTokenIp(id: string, ip: string, at: Date): Promise<'first' | 'new' | 'known'>;
};
