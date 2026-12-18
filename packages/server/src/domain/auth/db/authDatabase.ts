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
  /** The interface language; this and the two below are null until the user has been seen. */
  ui_language: string | null;
  time_zone: string | null;
  format_locale: string | null;
};

export type UserDbUpdate = Partial<
  Pick<UserDbCreate, 'email' | 'display_name' | 'is_active' | 'is_admin' | 'password_hash'> &
    Pick<UserDbResult, 'ui_language' | 'time_zone' | 'format_locale'>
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
  | 'api_token_new_location'
  | 'webhook_created'
  | 'webhook_deleted'
  | 'webhook_secret_rotated'
  | 'invite_created'
  | 'invite_revoked'
  | 'invite_accepted'
  | 'invite_declined'
  | 'password_reset_requested'
  | 'password_reset_completed'
  | 'identity_linked';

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

export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'revoked';

/** A role held for some catalogs, locales and/or attribute groups only. */
export type InviteScopedRoleDb = {
  role: string;
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
};

export type InviteDb = {
  id: string;
  workspace_id: string;
  /** Lower case. */
  email: string;
  roles: string[];
  scoped_roles: InviteScopedRoleDb[];
  /** Null until the email has been sent. */
  token_hash: string | null;
  status: InviteStatus;
  invited_by: string;
  created_at: Date;
  expires_at: Date;
  sent_at: Date | null;
  send_failed: boolean;
  /** Set for an invite to a supplier of the workspace, which gives no role in it. */
  supplier_id: string | null;
};

export type InviteDbUpdate = Partial<
  Pick<InviteDb, 'token_hash' | 'expires_at' | 'sent_at' | 'send_failed'>
>;

export type PasswordResetDb = {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
};

/** An account at an identity provider that signs in as a user. */
export type IdentityDb = {
  issuer: string;
  subject: string;
  user_id: string;
  created_at: Date;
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
  /** Oldest first. */
  listUsers(): Promise<UserDbResult[]>;
  /** The service accounts of a workspace, oldest first. */
  listServiceAccounts(workspaceId: string): Promise<UserDbResult[]>;
  /** Applies the given fields. Returns null if the user does not exist. */
  updateUser(id: string, changes: UserDbUpdate, at: Date): Promise<UserDbResult | null>;

  getIdentity(issuer: string, subject: string): Promise<IdentityDb | null>;
  /** Fails with `unique` if the identity is taken, or the user has one from the issuer. */
  createIdentity(identity: IdentityDb): Promise<void>;
  listUserIdentities(userId: string): Promise<IdentityDb[]>;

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
  /**
   * Shows the event in the audit log of the workspace given, or else of every workspace the user
   * is a member of. Returns the workspaces.
   */
  linkSecurityEvent(
    eventId: string,
    to: { workspaceId?: string | undefined; userId: string | null }
  ): Promise<string[]>;
  /** Oldest first. */
  listSecurityEvents(): Promise<SecurityEventDb[]>;
  deleteSecurityEventsBefore(before: Date): Promise<void>;

  /** Fails with `unique` if the workspace has a pending invite for the address. */
  createInvite(invite: InviteDb): Promise<void>;
  getInvite(id: string): Promise<InviteDb | null>;
  getInviteByTokenHash(tokenHash: string): Promise<InviteDb | null>;
  getPendingInvite(workspaceId: string, email: string): Promise<InviteDb | null>;
  /** The invites to members that are pending or were declined, oldest first. */
  listOpenInvites(workspaceId: string): Promise<InviteDb[]>;
  /** The invites to a supplier that are pending or were declined, oldest first. */
  listSupplierInvites(supplierId: string): Promise<InviteDb[]>;
  updateInvite(id: string, changes: InviteDbUpdate): Promise<void>;
  /**
   * Gives an invite that is in one of the states `from` its final state. Returns false if it was
   * in none, so that a link can only be used once.
   */
  closeInvite(id: string, status: InviteStatus, from?: InviteStatus[]): Promise<boolean>;
  deleteInvitesExpiredBefore(before: Date): Promise<void>;

  createPasswordReset(reset: PasswordResetDb): Promise<void>;
  getPasswordResetByTokenHash(tokenHash: string): Promise<PasswordResetDb | null>;
  /** Marks a reset used. Returns false if it already was. */
  consumePasswordReset(id: string, at: Date): Promise<boolean>;
  /** Makes every outstanding reset link of the user unusable. */
  consumeUserPasswordResets(userId: string, at: Date): Promise<void>;
  deletePasswordResetsExpiredBefore(before: Date): Promise<void>;
};
