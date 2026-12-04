export type UserDbCreate = {
  id: string;
  username: string;
  email: string | null;
  display_name: string;
  auth_provider: string;
  password_hash: string | null;
  is_active: boolean;
  is_admin: boolean;
  created_at: Date;
  updated_at: Date;
};

export type UserDbResult = UserDbCreate & { last_login_at: Date | null };

export type RefreshSessionDb = {
  id: string;
  family_id: string;
  user_id: string;
  token_hash: string;
  issued_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  replaced_by: string | null;
  revoked_at: Date | null;
};

export type AuthDatabase = {
  countUsers(): Promise<number>;
  createUser(user: UserDbCreate): Promise<UserDbResult>;
  getUser(id: string): Promise<UserDbResult | null>;
  /** Case-insensitive. */
  getUserByUsername(username: string): Promise<UserDbResult | null>;
  /** Case-insensitive. */
  getUserByEmail(email: string): Promise<UserDbResult | null>;
  updateUserLastLogin(id: string, at: Date): Promise<void>;

  createRefreshSession(session: RefreshSessionDb): Promise<void>;
  getRefreshSessionByTokenHash(tokenHash: string): Promise<RefreshSessionDb | null>;
  /** Marks a session used. Returns false if it was already used or revoked. */
  consumeRefreshSession(id: string, at: Date, replacedBy: string): Promise<boolean>;
  revokeRefreshSessionFamily(familyId: string, at: Date): Promise<void>;
};
