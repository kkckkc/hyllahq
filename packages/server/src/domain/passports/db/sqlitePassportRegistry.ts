import type { RegistrationStatus, RegistryEnvironment } from '@hyllahq/api-types/passportRegistry';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import { toLot } from '../../lots/db/sqliteLots';
import { NO_REGISTRATIONS } from './noRegistrations';
import type {
  PassportRegistrationDb,
  PassportRegistryDatabase,
  PassportRegistryDb,
  RegistrationFilter,
  RegistrationOutcome,
  RegistrySubmissionDb
} from './passportRegistryDatabase';

type Row = Record<string, unknown>;

const date = (value: unknown) => new Date(value as string);
const toDate = (value: unknown) => (value === null ? null : date(value));

const REGISTRY_COLUMNS = [
  'workspace_id',
  'channel_code',
  'environment',
  'registrant',
  'client_id',
  'key_id',
  'key_public',
  'key_secret',
  'key_created_at',
  'next_key_id',
  'next_key_public',
  'next_key_secret',
  'next_key_created_at',
  'auto_since',
  'connected_at',
  'connection_error',
  'updated_at'
] as const satisfies readonly (keyof PassportRegistryDb)[];

const toRegistry = (row: Row): PassportRegistryDb => ({
  ...(row as PassportRegistryDb),
  key_created_at: toDate(row['key_created_at']),
  next_key_created_at: toDate(row['next_key_created_at']),
  auto_since: toDate(row['auto_since']),
  connected_at: toDate(row['connected_at']),
  updated_at: date(row['updated_at'])
});

const toRegistration = (row: Row): PassportRegistrationDb => ({
  ...(row as PassportRegistrationDb),
  problems: JSON.parse(row['problems'] as string) as PassportRegistrationDb['problems'],
  created_at: date(row['created_at']),
  updated_at: date(row['updated_at']),
  registered_at: toDate(row['registered_at'])
});

const toSubmission = (row: Row): RegistrySubmissionDb => ({
  ...(row as RegistrySubmissionDb),
  created_at: date(row['created_at']),
  updated_at: date(row['updated_at'])
});

const stored = (value: unknown) => (value instanceof Date ? value.toISOString() : value);
const marks = (count: number) => Array(count).fill('?').join(', ');

export class SqlitePassportRegistryDatabase
  extends SqliteDatabaseBase
  implements PassportRegistryDatabase
{
  async getRegistry(workspaceId: string, channelCode: string) {
    return this.get(
      'SELECT * FROM passport_registry WHERE workspace_id = ? AND channel_code = ?',
      [workspaceId, channelCode],
      toRegistry
    );
  }

  async listRegistries() {
    return this.all(
      'SELECT * FROM passport_registry ORDER BY workspace_id, channel_code',
      [],
      toRegistry
    );
  }

  async saveRegistry(registry: PassportRegistryDb) {
    this.run(
      `INSERT INTO passport_registry (${REGISTRY_COLUMNS.join(', ')})
       VALUES (${marks(REGISTRY_COLUMNS.length)})
       ON CONFLICT (workspace_id, channel_code) DO UPDATE SET
         ${REGISTRY_COLUMNS.slice(2)
           .map(column => `${column} = excluded.${column}`)
           .join(', ')}`,
      REGISTRY_COLUMNS.map(column => stored(registry[column]))
    );
  }

  async listItemRegistrations(
    workspaceId: string,
    environment: RegistryEnvironment,
    itemIds: readonly string[]
  ) {
    if (itemIds.length === 0) return [];
    return this.all(
      `SELECT * FROM passport_registration
       WHERE workspace_id = ? AND environment = ? AND item_id IN (${marks(itemIds.length)})`,
      [workspaceId, environment, ...itemIds],
      toRegistration
    );
  }

  async listRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    filter: RegistrationFilter
  ) {
    const where = ['workspace_id = ?', 'channel_code = ?', 'environment = ?'];
    const params: unknown[] = [workspaceId, channelCode, environment];
    const add = (condition: string, value: unknown) => {
      if (value === undefined) return;
      where.push(condition);
      params.push(value);
    };
    add('record_id = ?', filter.record_id);
    add('status = ?', filter.status);
    add('id > ?', filter.after);
    return this.all(
      `SELECT * FROM passport_registration WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`,
      [...params, filter.limit],
      toRegistration
    );
  }

  async countRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment
  ) {
    const counts = { ...NO_REGISTRATIONS };
    this.all(
      `SELECT status, COUNT(*) AS n FROM passport_registration
       WHERE workspace_id = ? AND channel_code = ? AND environment = ? GROUP BY status`,
      [workspaceId, channelCode, environment],
      row => {
        counts[row['status'] as RegistrationStatus] = row['n'] as number;
      }
    );
    return counts;
  }

  async listUnregisteredItems(
    workspaceId: string,
    environment: RegistryEnvironment,
    filter: Parameters<PassportRegistryDatabase['listUnregisteredItems']>[2]
  ) {
    const where = [
      'l.workspace_id = ?',
      "l.kind = 'serial'",
      "l.status = 'active'",
      filter.retry ? "(r.id IS NULL OR r.status IN ('not_ready', 'failed'))" : 'r.id IS NULL'
    ];
    const params: unknown[] = [environment, workspaceId];
    const add = (condition: string, value: unknown) => {
      if (value === undefined) return;
      where.push(condition);
      params.push(value);
    };
    add('l.entity_id = ?', filter.record_id);
    add('l.created_at >= ?', stored(filter.since));
    add('l.id > ?', filter.after);
    return this.all(
      `SELECT l.* FROM lot l
       LEFT JOIN passport_registration r
         ON r.workspace_id = l.workspace_id AND r.environment = ? AND r.item_id = l.id
       WHERE ${where.join(' AND ')} ORDER BY l.id LIMIT ?`,
      [...params, filter.limit],
      toLot
    );
  }

  async queueRegistration(registration: PassportRegistrationDb) {
    return (
      this.run(
        `INSERT INTO passport_registration
           (id, workspace_id, channel_code, environment, record_id, item_id, serial, identifier,
            status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
         ON CONFLICT (workspace_id, environment, item_id) DO UPDATE SET
           channel_code = excluded.channel_code, record_id = excluded.record_id,
           serial = excluded.serial, identifier = excluded.identifier, status = 'queued',
           problems = '[]', submission_id = NULL, updated_at = excluded.updated_at
         WHERE passport_registration.status IN ('not_ready', 'failed')`,
        [
          registration.id,
          registration.workspace_id,
          registration.channel_code,
          registration.environment,
          registration.record_id,
          registration.item_id,
          registration.serial,
          registration.identifier,
          registration.created_at.toISOString(),
          registration.updated_at.toISOString()
        ]
      ).changes > 0
    );
  }

  async requeueNotReady(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    before: Date,
    at: Date
  ) {
    return this.run(
      `UPDATE passport_registration SET status = 'queued', updated_at = ?
       WHERE workspace_id = ? AND channel_code = ? AND environment = ? AND status = 'not_ready'
         AND updated_at < ?`,
      [at.toISOString(), workspaceId, channelCode, environment, before.toISOString()]
    ).changes;
  }

  async claimRegistration(id: string, submissionId: string, identifier: string, at: Date) {
    return (
      this.run(
        `UPDATE passport_registration
         SET status = 'submitted', submission_id = ?, identifier = ?, problems = '[]', updated_at = ?
         WHERE id = ? AND status = 'queued'`,
        [submissionId, identifier, at.toISOString(), id]
      ).changes > 0
    );
  }

  async settleRegistration(
    id: string,
    from: RegistrationStatus,
    outcome: RegistrationOutcome,
    at: Date
  ) {
    return (
      this.run(
        `UPDATE passport_registration
         SET status = ?, registration_id = ?, problems = ?, submission_id = ?, registered_at = ?,
             updated_at = ?
         WHERE id = ? AND status = ?`,
        [
          outcome.status,
          outcome.registration_id ?? null,
          JSON.stringify(outcome.problems ?? []),
          outcome.submission_id ?? null,
          outcome.registered_at?.toISOString() ?? null,
          at.toISOString(),
          id,
          from
        ]
      ).changes > 0
    );
  }

  async listSubmissionRegistrations(submissionId: string) {
    return this.all(
      'SELECT * FROM passport_registration WHERE submission_id = ? ORDER BY id',
      [submissionId],
      toRegistration
    );
  }

  async createSubmission(submission: RegistrySubmissionDb) {
    this.run(
      `INSERT INTO passport_registry_submission
         (id, workspace_id, channel_code, environment, idempotency_key, body, status, task_id,
          attempt, polls, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        submission.id,
        submission.workspace_id,
        submission.channel_code,
        submission.environment,
        submission.idempotency_key,
        submission.body,
        submission.status,
        submission.task_id,
        submission.attempt,
        submission.polls,
        submission.created_at.toISOString(),
        submission.updated_at.toISOString()
      ]
    );
  }

  async getSubmission(id: string) {
    return this.get('SELECT * FROM passport_registry_submission WHERE id = ?', [id], toSubmission);
  }

  async listOpenSubmissions(workspaceId: string, channelCode: string) {
    return this.all(
      `SELECT * FROM passport_registry_submission
       WHERE workspace_id = ? AND channel_code = ? AND status IN ('sending', 'processing')
       ORDER BY created_at, id`,
      [workspaceId, channelCode],
      toSubmission
    );
  }

  async updateSubmission(
    submission: RegistrySubmissionDb,
    from: Pick<RegistrySubmissionDb, 'status' | 'idempotency_key' | 'polls'>
  ) {
    return (
      this.run(
        `UPDATE passport_registry_submission
         SET idempotency_key = ?, body = ?, status = ?, task_id = ?, attempt = ?, polls = ?,
             updated_at = ?
         WHERE id = ? AND status = ? AND idempotency_key = ? AND polls = ?`,
        [
          submission.idempotency_key,
          submission.body,
          submission.status,
          submission.task_id,
          submission.attempt,
          submission.polls,
          submission.updated_at.toISOString(),
          submission.id,
          from.status,
          from.idempotency_key,
          from.polls
        ]
      ).changes > 0
    );
  }
}
