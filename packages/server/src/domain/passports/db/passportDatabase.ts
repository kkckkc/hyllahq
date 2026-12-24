import type { PassportAudience } from '@hyllahq/api-types/passportAccess';

/** Minimum time between recorded uses of an access code. */
export const USE_RECORD_INTERVAL_MS = 60_000;

export type ChannelPassportDb = {
  channel_code: string;
  /** Whether the passport of each record can be read without signing in. */
  public: boolean;
  /** The attribute holding the GTIN of the record's Digital Link; null when there is none. */
  gtin_attribute: string | null;
  batch_attribute: string | null;
  serial_attribute: string | null;
  /** Where the Digital Link resolves to, with placeholders; null for the passport page. */
  target_template: string | null;
  /** Whether every active serial item of a record has a passport of its own. */
  serial_items: boolean;
};

/** A code that opens the restricted data of a channel's passports to one reader. */
export type PassportGrantDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  /** Who it was given to */
  name: string;
  audience: PassportAudience;
  /** The records it is limited to; empty for all of the channel */
  record_ids: string[];
  /** sha256 of the code, hex. The code itself is never stored. */
  code_hash: string;
  /** The start of the code, to tell codes apart in a list */
  prefix: string;
  created_at: Date;
  created_by: string | null;
  expires_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
};

/** Which channels publish a digital product passport. Errors are DatabaseErrors: `foreign` for an unknown channel. */
export type PassportDatabase = {
  /** The passport settings of a channel; null when it is not a passport channel. */
  getPassport(workspaceId: string, channelCode: string): Promise<ChannelPassportDb | null>;
  listPassports(workspaceId: string): Promise<ChannelPassportDb[]>;
  /** Makes the channel a passport channel, or changes its settings. */
  setPassport(workspaceId: string, passport: ChannelPassportDb): Promise<void>;
  /** Stops the channel publishing a passport. False when it did not. */
  removePassport(workspaceId: string, channelCode: string): Promise<boolean>;

  /** Throws `unique` for a hash in use. */
  createGrant(grant: PassportGrantDb): Promise<void>;
  /** Newest first, with those that are expired or revoked. */
  listGrants(workspaceId: string, channelCode: string): Promise<PassportGrantDb[]>;
  getGrantByHash(hash: string): Promise<PassportGrantDb | null>;
  /** The revoked grant; null when the channel has none with the id or it is already revoked. */
  revokeGrant(
    workspaceId: string,
    channelCode: string,
    id: string,
    at: Date
  ): Promise<PassportGrantDb | null>;
  /** Records the first use, or a use at least one interval after the last one recorded. */
  recordGrantUse(id: string, at: Date): Promise<void>;
};
