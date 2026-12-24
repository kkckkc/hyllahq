import type {
  RegistrationProblem,
  RegistrationStatus,
  RegistryEnvironment
} from '@hyllahq/api-types/passportRegistry';
import type { LotDb } from '../../lots/db/lotsDatabase';

/** How a channel reaches the EU registry. The secrets are encrypted private keys. */
export type PassportRegistryDb = {
  workspace_id: string;
  channel_code: string;
  environment: RegistryEnvironment;
  registrant: string;
  client_id: string | null;
  /** The key in use, which a connection test accepted */
  key_id: string | null;
  key_public: string | null;
  key_secret: string | null;
  key_created_at: Date | null;
  /** The key that takes over once a connection test succeeds with it */
  next_key_id: string | null;
  next_key_public: string | null;
  next_key_secret: string | null;
  next_key_created_at: Date | null;
  /** Batteries added from here on are registered by themselves; null for none */
  auto_since: Date | null;
  connected_at: Date | null;
  /** Why the registry denied access; nothing is sent while it is set */
  connection_error: string | null;
  /** When the registrant, which the passports name, last changed */
  updated_at: Date;
};

export type PassportRegistrationDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  environment: RegistryEnvironment;
  record_id: string;
  item_id: string;
  serial: string;
  identifier: string;
  status: RegistrationStatus;
  registration_id: string | null;
  problems: RegistrationProblem[];
  submission_id: string | null;
  created_at: Date;
  updated_at: Date;
  registered_at: Date | null;
};

export type RegistrySubmissionDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  environment: RegistryEnvironment;
  idempotency_key: string;
  /** The exact body of the request */
  body: string;
  /** sending: not known to have arrived; processing: accepted, with a task to follow */
  status: 'sending' | 'processing' | 'done';
  task_id: string | null;
  /** Counts from 1, one more for each time the registry failed on it and it was sent anew */
  attempt: number;
  polls: number;
  created_at: Date;
  updated_at: Date;
};

export type RegistrationFilter = {
  record_id?: string | undefined;
  status?: RegistrationStatus | undefined;
  after?: string | undefined;
  limit: number;
};

/** What becomes of a registration that was queued or submitted. */
export type RegistrationOutcome = Pick<PassportRegistrationDb, 'status'> &
  Partial<
    Pick<PassportRegistrationDb, 'registration_id' | 'problems' | 'submission_id' | 'registered_at'>
  >;

/** Registration of battery passports in the EU registry. Writes run in a transaction. */
export type PassportRegistryDatabase = {
  getRegistry(workspaceId: string, channelCode: string): Promise<PassportRegistryDb | null>;
  /** Those of every workspace. */
  listRegistries(): Promise<PassportRegistryDb[]>;
  /** Throws `foreign` for an unknown channel. */
  saveRegistry(registry: PassportRegistryDb): Promise<void>;

  /** The registrations of serial items in an environment, through whichever channel. */
  listItemRegistrations(
    workspaceId: string,
    environment: RegistryEnvironment,
    itemIds: readonly string[]
  ): Promise<PassportRegistrationDb[]>;
  /** Those of a channel in an environment, in id order. */
  listRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    filter: RegistrationFilter
  ): Promise<PassportRegistrationDb[]>;
  countRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment
  ): Promise<Record<RegistrationStatus, number>>;
  /**
   * Active serial items, in id order, that have no registration in the environment. With
   * `retry` also those whose registration is `not_ready` or `failed`; with `since` only those
   * created then or later.
   */
  listUnregisteredItems(
    workspaceId: string,
    environment: RegistryEnvironment,
    filter: {
      record_id?: string | undefined;
      since?: Date | undefined;
      retry: boolean;
      after?: string | undefined;
      limit: number;
    }
  ): Promise<LotDb[]>;
  /**
   * Queues a registration, or an earlier one of the item again when it is `not_ready` or
   * `failed`. False when it is on its way or registered already.
   */
  queueRegistration(registration: PassportRegistrationDb): Promise<boolean>;
  /** Queues again those of the channel that were found not ready before a time. */
  requeueNotReady(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    before: Date,
    at: Date
  ): Promise<number>;
  /** Puts a queued registration in a submission with its final identifier. False if not queued. */
  claimRegistration(
    id: string,
    submissionId: string,
    identifier: string,
    at: Date
  ): Promise<boolean>;
  /** Changes a registration that has the status `from`. False when it no longer has it. */
  settleRegistration(
    id: string,
    from: RegistrationStatus,
    outcome: RegistrationOutcome,
    at: Date
  ): Promise<boolean>;
  listSubmissionRegistrations(submissionId: string): Promise<PassportRegistrationDb[]>;

  createSubmission(submission: RegistrySubmissionDb): Promise<void>;
  getSubmission(id: string): Promise<RegistrySubmissionDb | null>;
  /** Those of the channel that are not done, oldest first. */
  listOpenSubmissions(workspaceId: string, channelCode: string): Promise<RegistrySubmissionDb[]>;
  /**
   * Saves a submission that still is where it was read, at `from`. False, with nothing saved,
   * when another run has moved it on.
   */
  updateSubmission(
    submission: RegistrySubmissionDb,
    from: Pick<RegistrySubmissionDb, 'status' | 'idempotency_key' | 'polls'>
  ): Promise<boolean>;
};
