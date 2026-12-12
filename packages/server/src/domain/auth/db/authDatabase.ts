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
  /** A person signs in; a service account only uses API tokens. Defaults to `person`. */
  kind?: UserKind;
  /** The workspace a service account belongs to; null for people. */
  service_workspace_id?: string | null;
};

export type UserKind = 'person' | 'service';

export type UserDbResult = Required<UserDbCreate> & {
  last_login_at: Date | null;
};

export type UserDbUpdate = Partial<
  Pick<UserDbCreate, 'email' | 'display_name' | 'is_active' | 'is_admin' | 'password_hash'>
>;

export type SessionOrigin = 'login' | 'dev-switcher';

export type RefreshSessionDb = {
  id: string;
  family_id: string;
  user_id: string;
  origin: SessionOrigin;
  token_hash: string;
  issued_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  replaced_by: string | null;
  revoked_at: Date | null;
};

export type ThrottleDb = {
  key: string;
  failures: number;
  lockouts: number;
  window_started_at: Date;
  last_attempt_at: Date | null;
  locked_until: Date | null;
};

export type SecurityEventType =
  | 'login_succeeded'
  | 'login_failed'
  | 'login_locked'
  | 'refresh_token_reused'
  | 'user_created'
  | 'user_updated'
  | 'user_deactivated'
  | 'password_changed'
  | 'api_token_created'
  | 'api_token_revoked'
  | 'api_token_rejected'
  | 'webhook_created'
  | 'webhook_deleted'
  | 'webhook_secret_rotated';

export type SecurityEventDb = {
  id: string;
  occurred_at: Date;
  type: SecurityEventType;
  username: string;
  /** The subject of the event, such as the account whose token was revoked. */
  user_id: string | null;
  client_ip: string | null;
  actor_user_id: string | null;
  target_token_id: string | null;
};

export type SecurityEventCreateDb = Omit<SecurityEventDb, 'actor_user_id' | 'target_token_id'> &
  Partial<Pick<SecurityEventDb, 'actor_user_id' | 'target_token_id'>>;

export type AuthDatabase = {
  countUsers(): Promise<number>;
  createUser(user: UserDbCreate): Promise<UserDbResult>;
  getUser(id: string): Promise<UserDbResult | null>;
  /** Case-insensitive. */
  getUserByUsername(username: string): Promise<UserDbResult | null>;
  /** Case-insensitive. */
  getUserByEmail(email: string): Promise<UserDbResult | null>;
  updateUserLastLogin(id: string, at: Date): Promise<void>;
  /** Oldest first. */
  listUsers(): Promise<UserDbResult[]>;
  /** The service accounts of a workspace, oldest first. */
  listServiceAccounts(workspaceId: string): Promise<UserDbResult[]>;
  /** Applies the given fields. Returns null if the user does not exist. */
  updateUser(id: string, changes: UserDbUpdate, at: Date): Promise<UserDbResult | null>;

  createRefreshSession(session: RefreshSessionDb): Promise<void>;
  getRefreshSessionById(id: string): Promise<RefreshSessionDb | null>;
  getRefreshSessionByTokenHash(tokenHash: string): Promise<RefreshSessionDb | null>;
  /** Marks a session used. Returns false if it was already used or revoked. */
  consumeRefreshSession(id: string, at: Date, replacedBy: string): Promise<boolean>;
  revokeRefreshSessionFamily(familyId: string, at: Date): Promise<void>;
  revokeDevSwitcherRefreshSessions(at: Date): Promise<void>;
  /** Ends every login of the user. */
  revokeUserRefreshSessions(userId: string, at: Date): Promise<void>;

  /**
   * Returns the counter for a key, creating an empty one if missing. Within a transaction it
   * stays locked until commit.
   */
  lockThrottle(key: string, now: Date): Promise<ThrottleDb>;
  saveThrottle(throttle: ThrottleDb): Promise<void>;
  deleteThrottle(key: string): Promise<void>;
  /** Deletes counters with no attempt or lock since the given time. */
  deleteStaleThrottles(before: Date): Promise<void>;

  createSecurityEvent(event: SecurityEventCreateDb): Promise<void>;
  /** Oldest first. */
  listSecurityEvents(): Promise<SecurityEventDb[]>;
  deleteSecurityEventsBefore(before: Date): Promise<void>;
};
